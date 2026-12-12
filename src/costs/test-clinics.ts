/**
 * Clínica de teste (DEC-269; Paulo, 12/12/2026: «Marca no cadastro», «Custo da plataforma»).
 *
 * A marca vive no cadastro da clínica (`tenants.is_test`) e o superadmin liga e desliga na aba
 * Custos. Na área Custos a clínica de teste aparece à parte, fora das mensalidades, do custo e da
 * sobra; a parte dela na fatura da Cloudflare calcula-se pelas mensagens como as outras e soma-se
 * ao custo fixo da plataforma, por isso as clínicas reais pagam só a sua parte.
 *
 * **Proposto:** a marca é a de hoje e vale para todos os meses (não tem histórico por mês).
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { centralAuditInsert } from '../db/admin/central-audit'

/** Ids das clínicas marcadas como de teste. */
export async function testTenantIds(db: AsyncAdminDb): Promise<string[]> {
  const rows = await db.all<{ id: string }>('SELECT id FROM tenants WHERE is_test = 1 ORDER BY id')
  return rows.map((r) => r.id)
}

/** `null` quando a clínica não existe. */
export async function isTestTenant(db: AsyncAdminDb, tenantId: string): Promise<boolean | null> {
  const row = await db.get<{ is_test: number }>('SELECT is_test FROM tenants WHERE id = ?', tenantId)
  return row ? Number(row.is_test) === 1 : null
}

export class TestClinicInputError extends Error {}

export function validateTestClinicInput(body: unknown): boolean {
  const v = (body ?? {}) as { isTest?: unknown }
  if (typeof v.isTest !== 'boolean') throw new TestClinicInputError('isTest tem de ser verdadeiro ou falso.')
  return v.isTest
}

/** Liga ou desliga a marca; só grava e audita quando muda. Devolve `null` se a clínica não existe. */
export async function setTestClinic(
  db: AsyncAdminDb,
  input: { tenantId: string; isTest: boolean; actorClerkUserId: string; nowMs: number; newId: () => string },
): Promise<{ isTest: boolean; changed: boolean } | null> {
  const before = await isTestTenant(db, input.tenantId)
  if (before == null) return null
  if (before === input.isTest) return { isTest: before, changed: false }
  await db.run('UPDATE tenants SET is_test = ?, updated_at = ? WHERE id = ?', input.isTest ? 1 : 0, input.nowMs, input.tenantId)
  const audit = centralAuditInsert({
    id: input.newId(),
    occurredAt: input.nowMs,
    actorClerkUserId: input.actorClerkUserId,
    tenantId: input.tenantId,
    action: 'tenant.test_clinic.set',
    objectType: 'tenant',
    objectId: input.tenantId,
    outcome: 'success',
    metadataJson: JSON.stringify({ before, after: input.isTest }),
  })
  await db.run(audit.sql, ...audit.params)
  return { isTest: input.isTest, changed: true }
}
