/**
 * DEC-340 — identidade da clínica no D1 central (`tenants.accent`, `tenants.logo_id`), ao lado do nome.
 * Nenhum dado de contato envolvido.
 */
import type { AsyncAdminDb } from '../db/admin/async-store'
import { clinicAccentOf, logoPublicPath, type ClinicAccent } from './accents'

export type ClinicBrand = {
  accent: ClinicAccent
  logoId: string | null
  /** Caminho público (`/marca/<id>.png`) ou `null`. */
  logoUrl: string | null
}

export async function readClinicBrand(db: AsyncAdminDb, tenantId: string): Promise<ClinicBrand | null> {
  const row = await db.get<{ accent: string | null; logo_id: string | null }>(
    `SELECT accent, logo_id FROM tenants WHERE id = ?`,
    tenantId,
  )
  if (!row) return null
  return { accent: clinicAccentOf(row.accent), logoId: row.logo_id ?? null, logoUrl: logoPublicPath(row.logo_id) }
}

export async function writeClinicAccent(db: AsyncAdminDb, tenantId: string, accent: ClinicAccent, now: number) {
  await db.run(`UPDATE tenants SET accent = ?, updated_at = ? WHERE id = ?`, accent, now, tenantId)
}

/** Troca o logotipo; devolve o identificador anterior (para apagar o objecto antigo do R2). */
export async function writeClinicLogo(
  db: AsyncAdminDb,
  tenantId: string,
  logoId: string | null,
  now: number,
): Promise<string | null> {
  const before = await db.get<{ logo_id: string | null }>(`SELECT logo_id FROM tenants WHERE id = ?`, tenantId)
  await db.run(
    `UPDATE tenants SET logo_id = ?, logo_updated_at = ?, updated_at = ? WHERE id = ?`,
    logoId,
    logoId ? now : null,
    now,
    tenantId,
  )
  return before?.logo_id ?? null
}

/**
 * A rota pública só serve o logotipo vigente de uma clínica ativa: um identificador trocado, de uma
 * clínica suspensa, em exclusão ou purgada devolve `null` (404).
 */
export async function findActiveLogoTenant(db: AsyncAdminDb, logoId: string): Promise<string | null> {
  const row = await db.get<{ id: string }>(
    `SELECT id FROM tenants WHERE logo_id = ? AND status = 'active'`,
    logoId,
  )
  return row?.id ?? null
}
