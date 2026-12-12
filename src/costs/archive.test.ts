/**
 * Q-PA-06 (Paulo, 12/12/2026: «Totais sem a clínica»): a purga guarda os totais por mês sem tenant_id.
 */
import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { zonedCivilToUtc } from '../clinic/scheduling/timezone'
import { deleteAllPushSubscriptionsForTenant } from '../retention/d1-purge'
import { collectArchiveRows } from './archive'

const SP = 'America/Sao_Paulo'
const at = (y: number, m: number, d: number, h = 12) => zonedCivilToUtc(SP, y, m, d, h, 0, 0)
const NOW = at(2026, 12, 12)

type Boot = ReturnType<typeof bootAdminDb>

function seed(boot: Boot, tenant: string, prefix: string) {
  const db = boot.db
  const ai = (id: string, ms: number, model: string, input: number, output: number) =>
    db.run(
      `INSERT INTO tenant_ai_usage (call_id, tenant_id, occurred_at, source, model, purpose, ok, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens)
       VALUES (?, ?, ?, 'clinic_do', ?, 'redactor', 1, ?, ?, 0, 5)`,
      `${prefix}-${id}`, tenant, ms, model, input, output,
    )
  // 31/10 às 23h em São Paulo já é novembro em UTC: conta em outubro.
  ai('a', at(2026, 10, 31, 23), 'claude-haiku-5-5', 100, 10)
  ai('b', at(2026, 11, 3), 'claude-haiku-5-5', 200, 20)
  ai('c', at(2026, 11, 4), 'claude-haiku-5-5', 300, 30)
  ai('d', at(2026, 11, 5), 'claude-sonnet-5-5', 50, 5)
  const time = (id: string, day: string, kind: string, minutes: number, deleted: number | null) =>
    db.run(
      `INSERT INTO tenant_time_entries (id, tenant_id, day, kind, minutes, note, created_at, actor_clerk_user_id, deleted_at)
       VALUES (?, ?, ?, ?, ?, 'nota fictícia', 0, 'user_synth_superadmin', ?)`,
      `${prefix}-${id}`, tenant, day, kind, minutes, deleted,
    )
  time('t1', '2026-11-10', 'onboarding', 90, null)
  time('t2', '2026-11-11', 'support_chat', 15, null)
  time('t3', '2026-11-12', 'support_chat', 40, 1) // apagada: não conta
  db.run(
    `INSERT INTO tenant_usage_monthly (tenant_id, month, metric, quantity, read_at) VALUES
       (?, '2026-11', 'messages', 300, 0), (?, '2026-11', 'conversations', 30, 0), (?, '2026-11', 'bookings', 12, 0)`,
    tenant, tenant, tenant,
  )
  db.run(
    `INSERT INTO tenant_plans (id, tenant_id, plan, cycle, valid_from, created_at, actor_clerk_user_id) VALUES
       (?, ?, 'estudio', 'mensal', '2026-10-01', 0, 'user_synth_superadmin'),
       (?, ?, 'clinica', 'anual', '2026-11-20', 1, 'user_synth_superadmin')`,
    `${prefix}-p1`, tenant, `${prefix}-p2`, tenant,
  )
}

describe('arquivo de custo na purga (Q-PA-06)', () => {
  it('soma por mês, modelo e métrica, sem as linhas apagadas', async () => {
    const boot = bootAdminDb()
    try {
      seed(boot, 'clinic-demo-a', 'a')
      const rows = await collectArchiveRows(asyncFromSync(boot.db), 'clinic-demo-a', NOW)
      const q = (month: string, metric: string, model = '') =>
        rows.find((r) => r.month === month && r.metric === metric && r.model === model)?.quantity
      expect(q('2026-10', 'ai_calls', 'claude-haiku-5-5')).toBe(1)
      expect(q('2026-11', 'ai_calls', 'claude-haiku-5-5')).toBe(2)
      expect(q('2026-11', 'ai_input', 'claude-haiku-5-5')).toBe(500)
      expect(q('2026-11', 'ai_output', 'claude-sonnet-5-5')).toBe(5)
      expect(q('2026-11', 'ai_cache_read', 'claude-haiku-5-5')).toBe(10)
      expect(q('2026-11', 'ai_cache_write', 'claude-haiku-5-5')).toBeUndefined()
      expect(q('2026-11', 'onboarding_minutes')).toBe(90)
      expect(q('2026-11', 'support_chat_minutes')).toBe(15)
      expect(q('2026-11', 'messages')).toBe(300)
      expect(q('2026-11', 'conversations')).toBe(30)
      expect(q('2026-11', 'bookings')).toBe(12)
    } finally {
      boot.close()
    }
  })

  it('a purga grava o arquivo sem tenant_id, com o plano do último dia do mês, e apaga só a clínica purgada', async () => {
    const boot = bootAdminDb()
    try {
      seed(boot, 'clinic-demo-a', 'a')
      seed(boot, 'clinic-demo-b', 'b')
      boot.db.run(`UPDATE tenants SET is_test = 1 WHERE id = 'clinic-demo-a'`)
      await deleteAllPushSubscriptionsForTenant(boot.db, 'clinic-demo-a', { nowMs: NOW, newId: () => 'arq-1' })

      const cols = (boot.raw.prepare(`PRAGMA table_info(cost_archive)`).all() as Array<{ name: string }>).map((c) => c.name)
      expect(cols).not.toContain('tenant_id')

      const archived = boot.raw
        .prepare(`SELECT DISTINCT archive_id, month, plan, cycle, is_test FROM cost_archive ORDER BY month`)
        .all()
      expect(archived).toEqual([
        { archive_id: 'arq-1', month: '2026-10', plan: 'estudio', cycle: 'mensal', is_test: 1 },
        { archive_id: 'arq-1', month: '2026-11', plan: 'clinica', cycle: 'anual', is_test: 1 },
      ])
      const sum = boot.raw
        .prepare(`SELECT quantity FROM cost_archive WHERE month = '2026-11' AND metric = 'messages'`)
        .get() as { quantity: number }
      expect(sum.quantity).toBe(300)

      const left = (table: string, tenant: string) =>
        (boot.raw.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`).get(tenant) as { n: number }).n
      for (const table of ['tenant_ai_usage', 'tenant_time_entries', 'tenant_plans', 'tenant_usage_monthly']) {
        expect(left(table, 'clinic-demo-a')).toBe(0)
        expect(left(table, 'clinic-demo-b')).toBeGreaterThan(0)
      }

      // Repetir o passo não grava um segundo arquivo: a razão de uso já não existe.
      await deleteAllPushSubscriptionsForTenant(boot.db, 'clinic-demo-a', { nowMs: NOW, newId: () => 'arq-2' })
      const ids = boot.raw.prepare(`SELECT DISTINCT archive_id FROM cost_archive`).all()
      expect(ids).toEqual([{ archive_id: 'arq-1' }])
    } finally {
      boot.close()
    }
  })

  it('sem razão de uso, a purga não grava nada', async () => {
    const boot = bootAdminDb()
    try {
      await deleteAllPushSubscriptionsForTenant(boot.db, 'clinic-demo-a', { nowMs: NOW, newId: () => 'arq-x' })
      expect((boot.raw.prepare(`SELECT COUNT(*) AS n FROM cost_archive`).get() as { n: number }).n).toBe(0)
    } finally {
      boot.close()
    }
  })
})
