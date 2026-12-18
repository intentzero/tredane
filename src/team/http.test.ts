import { describe, expect, it } from 'vitest'
import { createApp } from '../worker/app'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  createSyntheticStaffProfileReader,
  createSyntheticVerifiedEmailReader,
  synthAuthHeader,
  type AuthServices,
} from '../auth'
import {
  getMembership,
  INVITATION_RESEND_COOLDOWN_MS,
  INVITATION_RESEND_MAX,
  INVITATION_TTL_MS,
  listAuditForTenant,
} from '../db/admin'
import { createControllableClock } from '../db/clock'
import {
  createSimulatedEmailTransport,
  tokenFromInviteUrl,
  type SimulatedEmailTransport,
} from '../email'
import { hashToken } from '../db/tokens'
import type { ClinicEventPublisher } from '../realtime'

function testTeamApp(opts: { events?: ClinicEventPublisher } = {}) {
  const boot = bootAdminDb()
  const clock = createControllableClock(3_100_000_000_000)
  const transport = createSimulatedEmailTransport({ clock })
  const published: Array<Record<string, unknown>> = []
  const events: ClinicEventPublisher = opts.events ?? {
    async publishTenantEvent(input) {
      published.push(input as unknown as Record<string, unknown>)
      return { ok: true, seq: published.length, delivered: ['owner'], revoked: [] }
    },
  }
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({
      authorizedParties: ['http://localhost:5173'],
    }),
    authority: createSyntheticAuthorityReader(),
    adminDb: asyncFromSync(boot.db),
    verifiedEmails: createSyntheticVerifiedEmailReader(),
    staffProfiles: createSyntheticStaffProfileReader(),
  }
  const app = createApp({
    authServicesFactory: () => services,
    syncAdminDbFactory: () => boot.db,
    clockFactory: () => clock,
    emailFactory: () => transport,
    appBaseUrlFactory: () => 'http://localhost:5173',
    eventPublisherFactory: () => events,
  })
  return {
    app,
    boot,
    clock,
    transport,
    published,
    close: boot.close,
    auth: (userId: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      headers.set('Authorization', synthAuthHeader(userId))
      return { ...init, headers }
    },
  }
}

async function invite(
  ctx: ReturnType<typeof testTeamApp>,
  email: string,
  owner = 'user_synth_owner_a',
  tenantId = 'clinic-demo-a',
) {
  const res = await ctx.app.request(
    `http://localhost/api/tenants/${tenantId}/invitations`,
    ctx.auth(owner, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }),
  )
  return res
}

function lastToken(transport: SimulatedEmailTransport): string {
  const msg = transport.mailbox.at(-1)
  if (!msg || msg.template !== 'tenant_invitation') throw new Error('mailbox_empty')
  const token = tokenFromInviteUrl(msg.inviteUrl)
  if (!token) throw new Error('token_missing')
  return token
}

describe('HTTP — Equipe e convites (#25)', () => {
  it('owner convida; aceite com e-mail verificado; membership A; B preservado; token ausente na API/audit', async () => {
    const ctx = testTeamApp()
    try {
      const created = await invite(ctx, 'Invitee@Example.Test')
      expect(created.status).toBe(201)
      const createdBody = (await created.json()) as {
        invitation: { id: string; email: string }
        emailSent: boolean
      }
      expect(createdBody.emailSent).toBe(true)
      expect(createdBody.invitation.email).toBe('invitee@example.test')
      expect(JSON.stringify(createdBody)).not.toMatch(/token/i)

      const token = lastToken(ctx.transport)
      expect(token.length).toBeGreaterThan(20)

      const accept = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'invitee@example.test',
          },
          body: JSON.stringify({
            token,
            tenantId: 'clinic-demo-b',
            role: 'owner',
          }),
        }),
      )
      expect(accept.status).toBe(200)
      const accepted = (await accept.json()) as {
        membership: { tenantId: string; role: string }
        realtimeNotified: boolean
      }
      expect(accepted.membership).toMatchObject({
        tenantId: 'clinic-demo-a',
        role: 'attendant',
      })
      expect(accepted.realtimeNotified).toBe(true)
      expect(ctx.published).toHaveLength(1)
      expect(ctx.published[0]).toMatchObject({
        tenantId: 'clinic-demo-a',
        type: 'invitation.accepted',
        entityType: 'tenant_invitation',
        entityId: createdBody.invitation.id,
        audience: 'owners',
        eventId: `inv:accepted:${createdBody.invitation.id}`,
        payload: {
          invitationId: createdBody.invitation.id,
          clerkUserId: 'user_synth_invitee',
          role: 'attendant',
          status: 'accepted',
          email: 'invitee@example.test',
        },
      })

      expect(
        getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_invitee')?.role,
      ).toBe('attendant')
      // multi em B intacto
      expect(
        getMembership(ctx.boot.db, 'clinic-demo-b', 'user_synth_multi')?.status,
      ).toBe('active')

      const audit = listAuditForTenant(ctx.boot.db, 'clinic-demo-a')
      expect(JSON.stringify(audit)).not.toContain(token)

      // Replay
      const replay = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'invitee@example.test',
          },
          body: JSON.stringify({ token }),
        }),
      )
      expect(replay.status).toBe(409)
    } finally {
      ctx.close()
    }
  })

  it('aceite mantém membership se o DO falhar a publicar invitation.accepted', async () => {
    const ctx = testTeamApp({
      events: {
        async publishTenantEvent() {
          return { ok: false, error: 'do_publish_failed' }
        },
      },
    })
    try {
      const created = await invite(ctx, 'realtime.fail@example.test')
      expect(created.status).toBe(201)
      const token = lastToken(ctx.transport)
      const accept = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'realtime.fail@example.test',
          },
          body: JSON.stringify({ token }),
        }),
      )
      expect(accept.status).toBe(200)
      const body = (await accept.json()) as {
        membership: { tenantId: string; status: string }
        realtimeNotified: boolean
      }
      expect(body.realtimeNotified).toBe(false)
      expect(body.membership).toMatchObject({
        tenantId: 'clinic-demo-a',
        status: 'active',
      })
      expect(
        getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_invitee')?.status,
      ).toBe('active')
    } finally {
      ctx.close()
    }
  })

  it('aceite mantém membership se o publisher lançar excepção', async () => {
    const ctx = testTeamApp({
      events: {
        async publishTenantEvent() {
          throw new Error('do_boom')
        },
      },
    })
    try {
      const created = await invite(ctx, 'realtime.throw@example.test')
      expect(created.status).toBe(201)
      const token = lastToken(ctx.transport)
      const accept = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'realtime.throw@example.test',
          },
          body: JSON.stringify({ token }),
        }),
      )
      expect(accept.status).toBe(200)
      const body = (await accept.json()) as { realtimeNotified: boolean }
      expect(body.realtimeNotified).toBe(false)
      expect(
        getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_invitee')?.status,
      ).toBe('active')
    } finally {
      ctx.close()
    }
  })

  it('e-mail errado / não verificado nega sem consumir; expiração em expires_at', async () => {
    const ctx = testTeamApp()
    try {
      await invite(ctx, 'strict@example.test')
      const token = lastToken(ctx.transport)

      const wrong = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'other@example.test',
          },
          body: JSON.stringify({ token }),
        }),
      )
      expect(wrong.status).toBe(409)
      expect(await wrong.json()).toMatchObject({ error: 'invitation_email_mismatch' })

      const unverified = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_unverified', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': '',
          },
          body: JSON.stringify({ token }),
        }),
      )
      expect(unverified.status).toBe(403)
      expect(await unverified.json()).toMatchObject({
        error: 'invitation_email_unverified',
      })

      // Token ainda válido
      const stored = ctx.boot.db.get<{ status: string; token_hash: string }>(
        `SELECT status, token_hash FROM tenant_invitations WHERE normalized_email = ?`,
        'strict@example.test',
      )
      expect(stored?.status).toBe('pending')
      expect(stored?.token_hash).toBe(await hashToken(token))

      ctx.clock.advance(INVITATION_TTL_MS)
      const expired = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'strict@example.test',
          },
          body: JSON.stringify({ token }),
        }),
      )
      expect(expired.status).toBe(409)
      expect(await expired.json()).toMatchObject({ error: 'invitation_expired' })
    } finally {
      ctx.close()
    }
  })

  it('reenvio: rotação, cooldown, quota; bloqueio não invalida token vigente', async () => {
    const ctx = testTeamApp()
    try {
      const created = await invite(ctx, 'rotate@example.test')
      const body = (await created.json()) as { invitation: { id: string } }
      const invId = body.invitation.id
      const token1 = lastToken(ctx.transport)

      const resend1 = await ctx.app.request(
        `http://localhost/api/tenants/clinic-demo-a/invitations/${invId}/resend`,
        ctx.auth('user_synth_owner_a2', { method: 'POST' }),
      )
      expect(resend1.status).toBe(200)
      const token2 = lastToken(ctx.transport)
      expect(token2).not.toBe(token1)

      // Token antigo inválido
      const oldAccept = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'rotate@example.test',
          },
          body: JSON.stringify({ token: token1 }),
        }),
      )
      expect(oldAccept.status).toBe(409)

      // Cooldown — não invalida token2
      const cool = await ctx.app.request(
        `http://localhost/api/tenants/clinic-demo-a/invitations/${invId}/resend`,
        ctx.auth('user_synth_owner_a', { method: 'POST' }),
      )
      expect(cool.status).toBe(429)
      const coolBody = (await cool.json()) as {
        error: string
        retryAfterMs: number
      }
      expect(coolBody.error).toBe('invitation_resend_cooldown')
      expect(coolBody.retryAfterMs).toBeGreaterThan(0)

      const stillPending = ctx.boot.db.get<{ token_hash: string; status: string }>(
        `SELECT token_hash, status FROM tenant_invitations WHERE id = ?`,
        invId,
      )
      expect(stillPending?.status).toBe('pending')
      expect(stillPending?.token_hash).toBe(await hashToken(token2))

      for (let i = 0; i < INVITATION_RESEND_MAX - 1; i++) {
        ctx.clock.advance(INVITATION_RESEND_COOLDOWN_MS)
        const r = await ctx.app.request(
          `http://localhost/api/tenants/clinic-demo-a/invitations/${invId}/resend`,
          ctx.auth('user_synth_owner_a', { method: 'POST' }),
        )
        expect(r.status).toBe(200)
      }
      ctx.clock.advance(INVITATION_RESEND_COOLDOWN_MS)
      const sixth = await ctx.app.request(
        `http://localhost/api/tenants/clinic-demo-a/invitations/${invId}/resend`,
        ctx.auth('user_synth_owner_a', { method: 'POST' }),
      )
      expect(sixth.status).toBe(429)
      expect(await sixth.json()).toMatchObject({ error: 'invitation_resend_quota' })
    } finally {
      ctx.close()
    }
  })

  it('cancelamento por outro owner; attendant/owner B negados; cancel não remove membership', async () => {
    const ctx = testTeamApp()
    try {
      const created = await invite(ctx, 'cancel@example.test')
      const { invitation } = (await created.json()) as { invitation: { id: string } }
      const token = lastToken(ctx.transport)

      const asAttendant = await ctx.app.request(
        `http://localhost/api/tenants/clinic-demo-a/invitations/${invitation.id}/cancel`,
        ctx.auth('user_synth_attendant_a', { method: 'POST' }),
      )
      expect(asAttendant.status).toBe(403)

      const asOwnerB = await ctx.app.request(
        `http://localhost/api/tenants/clinic-demo-a/invitations/${invitation.id}/cancel`,
        ctx.auth('user_synth_owner_b', { method: 'POST' }),
      )
      expect(asOwnerB.status).toBe(403)

      const cancelled = await ctx.app.request(
        `http://localhost/api/tenants/clinic-demo-a/invitations/${invitation.id}/cancel`,
        ctx.auth('user_synth_owner_a2', { method: 'POST' }),
      )
      expect(cancelled.status).toBe(200)

      const after = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'cancel@example.test',
          },
          body: JSON.stringify({ token }),
        }),
      )
      expect(after.status).toBe(409)

      // Membership existente de attendant_a não muda
      expect(
        getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_attendant_a')?.status,
      ).toBe('active')
    } finally {
      ctx.close()
    }
  })

  it('corridas aceite × cancelamento e aceite × reenvio: um único efeito válido', async () => {
    const ctx = testTeamApp()
    try {
      const created = await invite(ctx, 'race@example.test')
      const { invitation } = (await created.json()) as { invitation: { id: string } }
      const token = lastToken(ctx.transport)

      const [acceptRes, cancelRes] = await Promise.all([
        ctx.app.request(
          'http://localhost/api/invitations/accept',
          ctx.auth('user_synth_invitee', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Synth-Verified-Email': 'race@example.test',
            },
            body: JSON.stringify({ token }),
          }),
        ),
        ctx.app.request(
          `http://localhost/api/tenants/clinic-demo-a/invitations/${invitation.id}/cancel`,
          ctx.auth('user_synth_owner_a2', { method: 'POST' }),
        ),
      ])

      const outcomes = [acceptRes.status, cancelRes.status].sort()
      // Um 200 e um 409 (ou ambos serializados com um sucesso)
      expect(outcomes.filter((s) => s === 200)).toHaveLength(1)
      expect(outcomes.some((s) => s === 409 || s === 200)).toBe(true)

      const status = ctx.boot.db.get<{ status: string }>(
        `SELECT status FROM tenant_invitations WHERE id = ?`,
        invitation.id,
      )?.status
      expect(['accepted', 'cancelled']).toContain(status)
      if (status === 'accepted') {
        expect(
          getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_invitee')?.status,
        ).toBe('active')
      } else {
        expect(
          getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_invitee'),
        ).toBeUndefined()
      }

      // Reenvio vs aceite com segundo convite
      const created2 = await invite(ctx, 'race2@example.test')
      const inv2 = (await created2.json()) as { invitation: { id: string } }
      const tokenA = lastToken(ctx.transport)
      ctx.clock.advance(INVITATION_RESEND_COOLDOWN_MS)

      const [accept2, resend2] = await Promise.all([
        ctx.app.request(
          'http://localhost/api/invitations/accept',
          ctx.auth('user_synth_invitee', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Synth-Verified-Email': 'race2@example.test',
            },
            body: JSON.stringify({ token: tokenA }),
          }),
        ),
        ctx.app.request(
          `http://localhost/api/tenants/clinic-demo-a/invitations/${inv2.invitation.id}/resend`,
          ctx.auth('user_synth_owner_a', { method: 'POST' }),
        ),
      ])
      // Exactamente um efeito vencedor coerente: membership OU token rodado
      const st2 = ctx.boot.db.get<{ status: string; token_hash: string }>(
        `SELECT status, token_hash FROM tenant_invitations WHERE id = ?`,
        inv2.invitation.id,
      )!
      if (accept2.status === 200) {
        expect(st2.status).toBe('accepted')
      } else if (resend2.status === 200) {
        expect(st2.status).toBe('pending')
        expect(st2.token_hash).not.toBe(await hashToken(tokenA))
      } else {
        // Ambos falharam só se o outro ganhou — pelo menos um 200
        expect([accept2.status, resend2.status].includes(200)).toBe(true)
      }
    } finally {
      ctx.close()
    }
  })

  it('owner gere equipe da própria clínica; lista marca ações DEC-103', async () => {
    const ctx = testTeamApp()
    try {
      const cross = await invite(
        ctx,
        'cross@example.test',
        'user_synth_owner_a',
        'clinic-demo-b',
      )
      expect(cross.status).toBe(403)

      const team = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/team',
        ctx.auth('user_synth_owner_a'),
      )
      expect(team.status).toBe(200)
      const body = (await team.json()) as {
        members: Array<{
          role: string
          displayName: string | null
          email: string | null
          professionalResourceId: string | null
          alsoAttendantFromFicha: boolean | null
          manageActions: {
            canRevoke: boolean
            canPromote?: boolean
            canDemote?: boolean
          }
        }>
        invitations: Array<{ id: string }>
      }
      expect(JSON.stringify(body)).not.toMatch(/token/i)
      const owners = body.members.filter((m) => m.role === 'owner')
      expect(owners.length).toBeGreaterThan(1)
      // Com ≥2 owners, demote/revoke de owner ficam liberados na lista.
      expect(owners.every((o) => o.manageActions.canDemote === true)).toBe(true)
      expect(owners.every((o) => o.manageActions.canRevoke === true)).toBe(true)
      const attendants = body.members.filter((m) => m.role === 'attendant')
      expect(attendants.every((a) => a.manageActions.canRevoke === true)).toBe(true)
      expect(attendants.every((a) => a.manageActions.canPromote === true)).toBe(true)

      // DEC-102: nome + e-mail (não só clerkUserId) na lista.
      const ownerA = body.members.find((m) => m.email === 'owner.a@example.test')
      expect(ownerA?.displayName).toBe('Bruno')
      const attendant = body.members.find((m) => m.email === 'attendant.a@example.test')
      expect(attendant?.displayName).toBe('Carla')
      expect(body.members.every((m) => typeof m.displayName === 'string' || m.displayName === null)).toBe(
        true,
      )
      expect(Array.isArray(body.invitations)).toBe(true)
      // DEC-204: vínculo ficha (vazio até ligar).
      expect(attendant?.professionalResourceId).toBeNull()
      expect(attendant?.alsoAttendantFromFicha).toBeNull()
    } finally {
      ctx.close()
    }
  })

  it('GET /team inclui professionalResourceId após ligar a ficha a um membro', async () => {
    const ctx = testTeamApp()
    try {
      const put = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/professional-logins/pro_carla',
        ctx.auth('user_synth_owner_a', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'attendant.a@example.test',
            alsoAttendant: true,
            clerkUserId: 'user_synth_attendant_a',
          }),
        }),
      )
      expect(put.status).toBe(200)
      const linked = (await put.json()) as { invitationSent: boolean; membershipRole: string }
      expect(linked.invitationSent).toBe(false)
      expect(linked.membershipRole).toBe('attendant')

      const team = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/team',
        ctx.auth('user_synth_owner_a'),
      )
      expect(team.status).toBe(200)
      const body = (await team.json()) as {
        members: Array<{
          email: string | null
          professionalResourceId: string | null
          alsoAttendantFromFicha: boolean | null
        }>
      }
      const attendant = body.members.find((m) => m.email === 'attendant.a@example.test')
      expect(attendant?.professionalResourceId).toBe('pro_carla')
      expect(attendant?.alsoAttendantFromFicha).toBe(true)

      const refuse = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/professional-logins/pro_solto',
        ctx.auth('user_synth_owner_a', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'solto@example.test', alsoAttendant: false }),
        }),
      )
      // DEC-371: sem membro, a ficha fica à espera e o convite sai com o papel da ficha.
      expect(refuse.status).toBe(200)
      expect(await refuse.json()).toMatchObject({
        login: { email: 'solto@example.test', clerkUserId: null },
        invitationSent: true,
        membershipRole: null,
      })
      const listed = (await (
        await ctx.app.request(
          'http://localhost/api/tenants/clinic-demo-a/team',
          ctx.auth('user_synth_owner_a'),
        )
      ).json()) as { invitations: Array<{ email: string; role: string }> }
      expect(listed.invitations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ email: 'solto@example.test', role: 'professional' }),
        ]),
      )
      // Salvar de novo não manda outro convite.
      const again = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/professional-logins/pro_solto',
        ctx.auth('user_synth_owner_a', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'solto@example.test', alsoAttendant: false }),
        }),
      )
      expect(again.status).toBe(200)
      expect(await again.json()).toMatchObject({ invitationSent: false })
    } finally {
      ctx.close()
    }
  })

  it('DEC-371: a ficha anula o convite dela ao trocar o e-mail ou ao sair, nunca o da Equipe', async () => {
    const ctx = testTeamApp()
    const status = (email: string) =>
      ctx.boot.db
        .all<{ status: string }>(
          `SELECT status FROM tenant_invitations
           WHERE tenant_id = 'clinic-demo-a' AND normalized_email = ? ORDER BY issued_at`,
          email,
        )
        .map((r) => r.status)
    const link = (resourceId: string, email: string) =>
      ctx.app.request(
        `http://localhost/api/tenants/clinic-demo-a/professional-logins/${resourceId}`,
        ctx.auth('user_synth_owner_a', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, alsoAttendant: false }),
        }),
      )
    const release = (resourceId: string) =>
      ctx.app.request(
        `http://localhost/api/tenants/clinic-demo-a/professional-logins/${resourceId}/release`,
        ctx.auth('user_synth_owner_a', { method: 'POST' }),
      )
    try {
      // Trocar o e-mail: o convite antigo é anulado e sai um para o novo.
      expect((await link('pro_a', 'errado@example.test')).status).toBe(200)
      expect(status('errado@example.test')).toEqual(['pending'])
      expect(await (await link('pro_a', 'certo@example.test')).json()).toMatchObject({
        invitationSent: true,
      })
      expect(status('errado@example.test')).toEqual(['cancelled'])
      expect(status('certo@example.test')).toEqual(['pending'])
      // Salvar de novo com o mesmo e-mail não anula nada.
      expect((await link('pro_a', 'certo@example.test')).status).toBe(200)
      expect(status('certo@example.test')).toEqual(['pending'])
      // Desativar ou excluir a ficha anula o convite dela.
      expect((await release('pro_a')).status).toBe(200)
      expect(status('certo@example.test')).toEqual(['cancelled'])

      // Convite da Equipe para o mesmo e-mail: a ficha usa-o e nunca o anula.
      await invite(ctx, 'equipe@example.test')
      expect(await (await link('pro_b', 'equipe@example.test')).json()).toMatchObject({
        invitationSent: false,
      })
      expect((await link('pro_b', 'outro@example.test')).status).toBe(200)
      expect(status('equipe@example.test')).toEqual(['pending'])
      expect((await release('pro_b')).status).toBe(200)
      expect(status('equipe@example.test')).toEqual(['pending'])
      expect(status('outro@example.test')).toEqual(['cancelled'])

      const cancels = ctx.boot.db.all<{ action: string }>(
        `SELECT action FROM central_audit_events WHERE tenant_id = 'clinic-demo-a' AND action = 'invitation.cancel'`,
      )
      expect(cancels).toHaveLength(3)
    } finally {
      ctx.close()
    }
  })

  it('DEC-103: convidar owner, promover e despromover com last_owner_protected', async () => {
    const ctx = testTeamApp()
    try {
      const created = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/invitations',
        ctx.auth('user_synth_owner_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'novo.owner@example.test', role: 'owner' }),
        }),
      )
      expect(created.status).toBe(201)
      const createdBody = (await created.json()) as {
        invitation: { role: string; email: string }
      }
      expect(createdBody.invitation.role).toBe('owner')
      expect(createdBody.invitation.email).toBe('novo.owner@example.test')

      const token = lastToken(ctx.transport)
      const accept = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'novo.owner@example.test',
          },
          body: JSON.stringify({ token, role: 'attendant' }),
        }),
      )
      expect(accept.status).toBe(200)
      const accepted = (await accept.json()) as {
        membership: { role: string; tenantId: string }
      }
      expect(accepted.membership).toMatchObject({
        tenantId: 'clinic-demo-a',
        role: 'owner',
      })
      expect(
        getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_invitee')?.role,
      ).toBe('owner')

      const promote = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/members/user_synth_attendant_a/promote',
        ctx.auth('user_synth_owner_a', { method: 'POST' }),
      )
      expect(promote.status).toBe(200)
      expect(
        getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_attendant_a')?.role,
      ).toBe('owner')

      const demote = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/members/user_synth_attendant_a/demote',
        ctx.auth('user_synth_owner_a', { method: 'POST' }),
      )
      expect(demote.status).toBe(200)
      expect(
        getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_attendant_a')?.role,
      ).toBe('attendant')

      // Reduzir a um só owner (seed: a, a2, multi + invitee) e tentar demote do último.
      for (const id of [
        'user_synth_owner_a2',
        'user_synth_invitee',
        'user_synth_multi',
      ]) {
        const drop = await ctx.app.request(
          `http://localhost/api/tenants/clinic-demo-a/members/${id}/demote`,
          ctx.auth('user_synth_owner_a', { method: 'POST' }),
        )
        expect(drop.status).toBe(200)
      }

      const last = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/members/user_synth_owner_a/demote',
        ctx.auth('user_synth_owner_a', { method: 'POST' }),
      )
      expect(last.status).toBe(403)
      expect(await last.json()).toEqual({ error: 'last_owner_protected' })
      expect(
        getMembership(ctx.boot.db, 'clinic-demo-a', 'user_synth_owner_a')?.role,
      ).toBe('owner')

      const badRole = await ctx.app.request(
        'http://localhost/api/tenants/clinic-demo-a/invitations',
        ctx.auth('user_synth_owner_a', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'x@example.test', role: 'admin' }),
        }),
      )
      expect(badRole.status).toBe(400)
      expect(await badRole.json()).toEqual({ error: 'invalid_invitation_role' })
    } finally {
      ctx.close()
    }
  })
})
