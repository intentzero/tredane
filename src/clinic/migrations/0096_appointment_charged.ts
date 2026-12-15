/**
 * DEC-326 (6)(vi) — valor cobrado num atendimento com «Chegou». Opcional; só a responsável o
 * regista e o lê. Quando existe, o faturamento estimado usa-o no lugar do preço do cadastro.
 * Sai quando a presença deixa de ser «Chegou».
 */
export const MIGRATION_ID = 96
export const MIGRATION_NAME = '0096_appointment_charged'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE appointments ADD COLUMN charged_cents INTEGER`,
  `ALTER TABLE appointments ADD COLUMN charged_at INTEGER`,
]
