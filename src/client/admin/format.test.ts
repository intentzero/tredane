import { describe, expect, it } from 'vitest'
import type { ClinicHealth, SupportItem } from './api'
import { buildActionQueue, environmentLabel, formatAgo, lastActivity, navCounts, ownerSummary } from './format'

const health = (over: Partial<ClinicHealth>): ClinicHealth => ({
  tenantId: 't',
  name: 'Clínica',
  tenantStatus: 'active',
  whatsapp: { status: 'connected' },
  situation: 'normal',
  stale: false,
  alerts: [],
  readAt: 1,
  lastOkAt: 1,
  counts: null,
  ...over,
} as ClinicHealth)

const support = (over: Partial<SupportItem>): SupportItem => ({
  requestId: 'r',
  tenantId: 't',
  tenantName: 'Clínica',
  actor: null,
  subject: null,
  decider: null,
  revokedBy: null,
  reason: 'x',
  scope: 'read',
  state: 'awaiting_owner',
  createdAt: 1,
  decidedAt: null,
  expiresAt: 2,
  sessionId: null,
  activatedAt: null,
  endedAt: null,
  durationMs: null,
  remainingMs: null,
  ...over,
})

describe('buildActionQueue (PA-01)', () => {
  it('ordena por gravidade e deixa de fora o que não pede ação', () => {
    const queue = buildActionQueue(
      [
        health({ tenantId: 'a', name: 'Atenção', situation: 'attention' }),
        health({ tenantId: 'c', name: 'Crítica', situation: 'critical', whatsapp: { status: 'error' } }),
        health({ tenantId: 'n', name: 'Normal' }),
        health({ tenantId: 's', name: 'Suspensa', tenantStatus: 'suspended', situation: 'critical' }),
      ],
      [
        support({ requestId: 'w', tenantName: 'Espera', state: 'awaiting_owner' }),
        support({ requestId: 'v', tenantName: 'Aprovado', state: 'approved' }),
        support({ requestId: 'x', tenantName: 'Ativa', state: 'active' }),
        support({ requestId: 'e', tenantName: 'Encerrada', state: 'ended' }),
      ],
      [
        { id: 'o', name: 'Sem owner', status: 'active', ownerCount: 0 },
        { id: 'p', name: 'Suspensa sem owner', status: 'suspended', ownerCount: 0 },
      ],
    )
    expect(queue.map((i) => i.tenantName)).toEqual(['Crítica', 'Aprovado', 'Ativa', 'Espera', 'Sem owner', 'Atenção'])
    expect(queue.map((i) => i.tone)).toEqual(['bad', 'ok', 'info', 'warn', 'warn', 'warn'])
    expect(queue[0]!.title).toBe('WhatsApp interrompido pela Meta')
    expect(queue[1]!.support?.requestId).toBe('v')
    // Os contadores do menu saem da mesma fila (DEC-247): nunca divergem da visão geral.
    expect(navCounts(queue)).toEqual({ 'visao-geral': 6, suporte: 3, saude: 2 })
  })

  it('clínica ativa com owner e WhatsApp por ligar entra depois do prazo (DEC-258)', () => {
    const now = Date.UTC(2026, 11, 10)
    const day = 24 * 60 * 60 * 1000
    const t = (id: string, over: Record<string, unknown>) => ({
      id,
      name: id,
      status: 'active' as const,
      ownerCount: 1,
      whatsapp: { status: 'not_connected' as const },
      createdAt: now - 21 * day,
      ...over,
    })
    const queue = buildActionQueue(
      [health({ tenantId: 'atencao', name: 'Atenção', situation: 'attention' })],
      [],
      [
        t('Studio', {}),
        t('Recente', { createdAt: now - 2 * day }),
        t('Ligada', { whatsapp: { status: 'connected' } }),
        t('Com erro', { whatsapp: { status: 'error' } }),
        t('Sem owner', { ownerCount: 0 }),
        t('Suspensa', { status: 'suspended' }),
      ],
      now,
    )
    expect(queue.map((i) => `${i.tenantName}:${i.kind}`)).toEqual(['Sem owner:setup', 'Atenção:health', 'Studio:setup'])
    expect(queue[2]!.title).toBe('WhatsApp por ligar há 21 dias')
    expect(queue[2]!.key).toBe('whatsapp:Studio')
    // exatamente no prazo entra; um dia antes não
    expect(buildActionQueue([], [], [t('x', { createdAt: now - 3 * day })], now)).toHaveLength(1)
    expect(buildActionQueue([], [], [t('x', { createdAt: now - 3 * day + 1 })], now)).toHaveLength(0)
  })

  it('fila vazia quando nada pede ação', () => {
    expect(buildActionQueue([health({})], [], [{ id: 't', name: 'x', status: 'active', ownerCount: 1 }])).toEqual([])
  })
})

describe('environmentLabel', () => {
  it('marca staging e local; produção não tem selo', () => {
    expect(environmentLabel('staging.app.tredane.com')).toBe('Staging')
    expect(environmentLabel('localhost')).toBe('Local')
    expect(environmentLabel('app.tredane.com')).toBeNull()
  })
})

describe('lastActivity (DEC-247)', () => {
  it('o mais recente entre mensagem recebida e auditoria; nada se não há nenhum', () => {
    expect(lastActivity({ lastInboundAt: 10, lastAuditAt: 5 })).toEqual({ at: 10, source: 'inbound' })
    expect(lastActivity({ lastInboundAt: 5, lastAuditAt: 10 })).toEqual({ at: 10, source: 'audit' })
    expect(lastActivity({ lastInboundAt: null, lastAuditAt: 7 })).toEqual({ at: 7, source: 'audit' })
    expect(lastActivity({ lastInboundAt: 7, lastAuditAt: null })).toEqual({ at: 7, source: 'inbound' })
    expect(lastActivity({ lastInboundAt: null, lastAuditAt: null })).toBeNull()
    expect(lastActivity({})).toBeNull()
  })

  it('formatAgo', () => {
    const now = 100 * 86_400_000
    expect(formatAgo(now - 20_000, now)).toBe('agora')
    expect(formatAgo(now - 12 * 60_000, now)).toBe('há 12 min')
    expect(formatAgo(now - 3 * 3_600_000, now)).toBe('há 3 h')
    expect(formatAgo(now - 86_400_000, now)).toBe('há 1 dia')
    expect(formatAgo(now - 4 * 86_400_000, now)).toBe('há 4 dias')
  })
})

describe('ownerSummary (DEC-247)', () => {
  it('nome, senão e-mail, senão id; +N; nada sem owner', () => {
    const p = (clerkUserId: string, displayName: string | null = null, email: string | null = null) => ({ clerkUserId, displayName, email })
    expect(ownerSummary([p('u1', 'Ana'), p('u2', 'Bia')])).toBe('Ana +1')
    expect(ownerSummary([p('u1', null, 'ana@exemplo.test')])).toBe('ana@exemplo.test')
    expect(ownerSummary([p('u1')])).toBe('u1')
    expect(ownerSummary([])).toBeNull()
    expect(ownerSummary(undefined)).toBeNull()
  })
})
