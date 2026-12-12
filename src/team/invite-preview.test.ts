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
import { INVITATION_TTL_MS } from '../db/admin'
import { createControllableClock } from '../db/clock'
import { createSimulatedEmailTransport, tokenFromInviteUrl } from '../email'
import { createTeamRoutes } from './routes'
import { maskInviteEmail } from './invite-preview'

function setup() {
  const boot = bootAdminDb()
  const clock = createControllableClock(3_100_000_000_000)
  const transport = createSimulatedEmailTransport({ clock })
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({ authorizedParties: ['http://localhost:5173'] }),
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
    eventPublisherFactory: () => ({
      async publishTenantEvent() {
        return { ok: true, seq: 1, delivered: [], revoked: [] }
      },
    }),
  })
  const auth = (userId: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('Authorization', synthAuthHeader(userId))
    return { ...init, headers }
  }
  async function invite(email: string): Promise<{ id: string; token: string }> {
    const res = await app.request(
      'http://localhost/api/tenants/clinic-demo-a/invitations',
      auth('user_synth_owner_a', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      }),
    )
    expect(res.status).toBe(201)
    const body = (await res.json()) as { invitation: { id: string } }
    const msg = transport.mailbox.at(-1)
    if (!msg || msg.template !== 'tenant_invitation') throw new Error('mailbox_empty')
    const token = tokenFromInviteUrl(msg.inviteUrl)!
    return { id: body.invitation.id, token }
  }
  async function preview(token: unknown) {
    const res = await app.request('http://localhost/api/invitations/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
    return { status: res.status, cache: res.headers.get('Cache-Control'), body: await res.text() }
  }
  return { app, boot, clock, auth, invite, preview }
}

describe('maskInviteEmail (DEC-283)', () => {
  it('mostra as pontas do nome e o domínio, com casas fixas', () => {
    expect(maskInviteEmail('paulo+convite-1212@lucimark.com')).toBe('pa•••2@lucimark.com')
    expect(maskInviteEmail('paulo@lucimark.com')).toBe('pa•••o@lucimark.com')
    expect(maskInviteEmail('ana@x.com')).toBe('a•••@x.com')
    expect(maskInviteEmail('a@x.com')).toBe('a•••@x.com')
    expect(maskInviteEmail('sem-arroba')).toBeNull()
  })

  it('o comprimento do nome não transparece', () => {
    const a = maskInviteEmail('abcd@x.com')!
    const b = maskInviteEmail('ab-muito-comprido-d@x.com')!
    expect(a).toBe(b)
  })
})

describe('POST /api/invitations/preview (DEC-283)', () => {
  it('sem sessão, devolve só o e-mail mascarado do convite pendente', async () => {
    const ctx = setup()
    try {
      const { token } = await ctx.invite('Paulo+Convite-1212@Lucimark.com')
      const res = await ctx.preview(token)
      expect(res.status).toBe(200)
      expect(res.cache).toBe('no-store')
      expect(JSON.parse(res.body)).toEqual({ email: 'pa•••2@lucimark.com' })
      // Nada sobre a clínica, o papel, o prazo ou o estado.
      expect(res.body).not.toMatch(/clinic|tenant|role|expires|status|attendant|token/i)
    } finally {
      ctx.boot.close()
    }
  })

  it('a mesma resposta para token inválido, vazio, longo, expirado, cancelado e já usado', async () => {
    const ctx = setup()
    try {
      const empty = JSON.stringify({ email: null })
      expect((await ctx.preview('nao-existe')).body).toBe(empty)
      expect((await ctx.preview('')).body).toBe(empty)
      expect((await ctx.preview(42)).body).toBe(empty)
      expect((await ctx.preview('x'.repeat(5000))).body).toBe(empty)

      const used = await ctx.invite('usado@example.test')
      const accepted = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'usado@example.test',
          },
          body: JSON.stringify({ token: used.token }),
        }),
      )
      expect(accepted.status).toBe(200)
      expect((await ctx.preview(used.token)).body).toBe(empty)

      const cancelled = await ctx.invite('cancelado@example.test')
      const cancel = await ctx.app.request(
        `http://localhost/api/tenants/clinic-demo-a/invitations/${cancelled.id}/cancel`,
        ctx.auth('user_synth_owner_a', { method: 'POST' }),
      )
      expect(cancel.status).toBe(200)
      expect((await ctx.preview(cancelled.token)).body).toBe(empty)

      const expired = await ctx.invite('expira@example.test')
      expect(JSON.parse((await ctx.preview(expired.token)).body).email).toBe('ex•••a@example.test')
      ctx.clock.advance(INVITATION_TTL_MS)
      expect((await ctx.preview(expired.token)).body).toBe(empty)
    } finally {
      ctx.boot.close()
    }
  })

  it('a leitura não consome o convite', async () => {
    const ctx = setup()
    try {
      const { token } = await ctx.invite('le@example.test')
      await ctx.preview(token)
      await ctx.preview(token)
      const accepted = await ctx.app.request(
        'http://localhost/api/invitations/accept',
        ctx.auth('user_synth_invitee', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Synth-Verified-Email': 'le@example.test',
          },
          body: JSON.stringify({ token }),
        }),
      )
      expect(accepted.status).toBe(200)
    } finally {
      ctx.boot.close()
    }
  })

  it('respeita o limite de pedidos por IP antes de ler o token', async () => {
    const boot = bootAdminDb()
    const seen: string[] = []
    let count = 0
    const routes = createTeamRoutes({
      syncAdminDbFactory: () => boot.db,
      previewRateLimiter: async (_env, ip) => {
        seen.push(ip)
        count += 1
        return { allowed: count <= 2, retryAfterSec: 120 }
      },
    })
    try {
      const call = () =>
        routes.request('http://localhost/api/invitations/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.9' },
          body: JSON.stringify({ token: 'qualquer' }),
        })
      expect((await call()).status).toBe(200)
      expect((await call()).status).toBe(200)
      const blocked = await call()
      expect(blocked.status).toBe(429)
      expect(blocked.headers.get('Retry-After')).toBe('120')
      expect(await blocked.json()).toEqual({ error: 'rate_limited' })
      expect(seen).toEqual(['203.0.113.9', '203.0.113.9', '203.0.113.9'])
    } finally {
      boot.close()
    }
  })
})
