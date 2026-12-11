/**
 * DEC-264 — preferências da pessoa nesta clínica (D1 central, `member_preferences`).
 *
 * Chaves fechadas, cada uma com os seus valores; qualquer outra é recusada. Escopo
 * tenant + utilizador: nunca se lê nem se grava a preferência de outra pessoa ou de
 * outra clínica. Sem dados de clientes.
 */
import type { Clock } from '../db/clock'
import { ADMIN_SCHEMA_VERSION } from '../db/admin/constants'
import { SchemaNotReadyError } from '../db/admin/errors'
import type { AsyncAdminDb } from '../db/admin/async-store'

/**
 * DEC-269: «Ver por» da agenda (uma chave para o Dia e a Semana). As chaves da DEC-264
 * (`agenda.layout.day` / `.week`) saíram: as linhas que ficaram no D1 deixam de chegar
 * ao painel (ver `listMemberPreferences`) e saem com a pessoa ou na purga.
 */
export const MEMBER_PREFERENCE_VALUES = {
  'agenda.groupBy': ['professional', 'room'],
} as const

export type MemberPreferenceKey = keyof typeof MEMBER_PREFERENCE_VALUES
export type MemberPreferences = Partial<Record<MemberPreferenceKey, string>>

export function isMemberPreference(key: unknown, value: unknown): key is MemberPreferenceKey {
  if (typeof key !== 'string' || typeof value !== 'string') return false
  const allowed = (MEMBER_PREFERENCE_VALUES as Record<string, readonly string[]>)[key]
  return allowed != null && allowed.includes(value)
}

async function assertReady(db: AsyncAdminDb): Promise<void> {
  const row = await db.get<{ version: number }>('SELECT version FROM admin_schema_state WHERE id = 1')
  if (!row) throw new SchemaNotReadyError('versão administrativa ausente')
  if (row.version !== ADMIN_SCHEMA_VERSION) {
    throw new SchemaNotReadyError(`esperada ${ADMIN_SCHEMA_VERSION}, encontrada ${row.version}`)
  }
}

export async function listMemberPreferences(
  db: AsyncAdminDb,
  input: { tenantId: string; clerkUserId: string },
): Promise<MemberPreferences> {
  await assertReady(db)
  const rows = await db.all<{ key: string; value: string }>(
    'SELECT key, value FROM member_preferences WHERE tenant_id = ? AND clerk_user_id = ?',
    input.tenantId,
    input.clerkUserId,
  )
  const out: MemberPreferences = {}
  // Valores antigos ou de chaves retiradas não chegam ao painel.
  for (const r of rows) if (isMemberPreference(r.key, r.value)) out[r.key] = r.value
  return out
}

export async function setMemberPreference(
  db: AsyncAdminDb,
  clock: Clock,
  input: { tenantId: string; clerkUserId: string; key: string; value: string },
): Promise<void> {
  if (!isMemberPreference(input.key, input.value)) throw new Error('invalid_member_preference')
  await assertReady(db)
  await db.run(
    `INSERT INTO member_preferences (tenant_id, clerk_user_id, key, value, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (tenant_id, clerk_user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    input.tenantId,
    input.clerkUserId,
    input.key,
    input.value,
    clock.nowMs(),
  )
}
