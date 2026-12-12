import { describe, expect, it } from 'vitest'
import { createApp } from '../worker/app'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import {
  createSyntheticAuthorityReader,
  createSyntheticSessionAuthenticator,
  synthAuthHeader,
  type AuthServices,
} from '.'

/**
 * Classe: falha ao *verificar* o acesso (exceção que não é AuthError) respondida como
 * *recusa* (403). Em staging, 12/12/2026: a migração 0044 subiu `admin_schema_state`
 * às 18:42:04 e o Worker antigo respondeu até ~18:42:45 com `SchemaNotReadyError` →
 * 403 `authority_verification_failed`; o painel leu «Só o responsável pela clínica pode
 * fazer isso.» numa owner ativa e a releitura da Equipe falhou sem aviso.
 *
 * A matriz cobre leituras, escritas e o ticket do tempo real (que desiste de religar com 403),
 * com a mesma owner: com o esquema desalinhado tudo é 503 `authority_unavailable` e nada
 * é concedido; com o esquema certo, a mesma owner passa e a atendente continua recusada (403).
 */

const TENANT = 'clinic-demo-a'
const OWNER = 'user_synth_owner_a'
const ATTENDANT = 'user_synth_attendant_a'

type Probe = { name: string; method: 'GET' | 'POST'; path: string; body?: unknown }

const PROBES: Probe[] = [
  { name: 'Equipe (GET /team)', method: 'GET', path: `/api/tenants/${TENANT}/team` },
  { name: 'contexto da clínica', method: 'GET', path: `/api/tenants/${TENANT}/context` },
  {
    name: 'convidar',
    method: 'POST',
    path: `/api/tenants/${TENANT}/invitations`,
    body: { email: 'nova@exemplo.example' },
  },
  {
    name: 'remover acesso',
    method: 'POST',
    path: `/api/tenants/${TENANT}/members/${ATTENDANT}/revoke`,
  },
  { name: 'ticket do tempo real', method: 'POST', path: `/api/tenants/${TENANT}/realtime/ticket` },
]

function testApp() {
  const boot = bootAdminDb()
  const services: AuthServices = {
    sessions: createSyntheticSessionAuthenticator({
      authorizedParties: ['http://localhost:5173'],
    }),
    authority: createSyntheticAuthorityReader(),
    adminDb: asyncFromSync(boot.db),
  }
  const app = createApp({
    authServicesFactory: () => services,
    syncAdminDbFactory: () => boot.db,
    invalidatorFactory: () => ({
      async applyUserFence() {
        return { ok: true, closedConnections: [] }
      },
      async applyTenantSuspended() {
        return { ok: true, closedConnections: [] }
      },
      async applyTenantReactivated() {
        return { ok: true, closedConnections: [] }
      },
    }),
    wsTicketIssuerFactory: () => ({
      async issue() {
        return { ticket: `wst_${'x'.repeat(43)}`, expiresAt: 42 }
      },
    }),
  })
  const call = (userId: string, probe: Probe) => {
    const headers = new Headers({ Authorization: synthAuthHeader(userId) })
    if (probe.body !== undefined) headers.set('Content-Type', 'application/json')
    return app.request(`http://localhost${probe.path}`, {
      method: probe.method,
      headers,
      body: probe.body === undefined ? undefined : JSON.stringify(probe.body),
    })
  }
  return { boot, call, close: boot.close }
}

describe('falha ao verificar o acesso não é recusa', () => {
  it.each(PROBES)(
    'esquema administrativo desalinhado (deploy a meio): $name → 503 authority_unavailable, não 403',
    async (probe) => {
      const { boot, call, close } = testApp()
      try {
        boot.db.run('UPDATE admin_schema_state SET version = version + 1 WHERE id = 1')
        const res = await call(OWNER, probe)
        expect(res.status).toBe(503)
        expect(await res.json()).toEqual({ error: 'authority_unavailable' })
      } finally {
        close()
      }
    },
  )

  it('com o esquema certo, a mesma owner remove a atendente; a atendente continua recusada com 403', async () => {
    const { call, close } = testApp()
    try {
      const denied = await call(ATTENDANT, {
        name: 'atendente convida',
        method: 'POST',
        path: `/api/tenants/${TENANT}/invitations`,
        body: { email: 'outra@exemplo.example' },
      })
      expect(denied.status).toBe(403)
      expect(await denied.json()).toEqual({ error: 'permission_denied' })

      const revoke = PROBES.find((p) => p.name === 'remover acesso')!
      const ok = await call(OWNER, revoke)
      expect(ok.status).toBe(200)
    } finally {
      close()
    }
  })

  it('a exceção nunca concede: com o esquema desalinhado nada é gravado', async () => {
    const { boot, call, close } = testApp()
    try {
      boot.db.run('UPDATE admin_schema_state SET version = version + 1 WHERE id = 1')
      const revoke = PROBES.find((p) => p.name === 'remover acesso')!
      await call(OWNER, revoke)
      const row = boot.db.get<{ status: string }>(
        'SELECT status FROM tenant_memberships WHERE tenant_id = ? AND clerk_user_id = ?',
        TENANT,
        ATTENDANT,
      )
      expect(row?.status).toBe('active')
    } finally {
      close()
    }
  })
})
