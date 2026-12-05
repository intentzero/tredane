/**
 * DEC-223 — sujeito activo de catálogo com serviços em alternativa.
 * «Vocês fazem depilação a laser?» cita dois serviços («— axilas», «— pernas inteiras»); o
 * «e quanto custa?» seguinte precisa dos dois. `service_id` continua o primeiro; esta coluna
 * guarda os restantes (JSON de ids). NULL = um só serviço, como antes.
 */
export const MIGRATION_ID = 83
export const MIGRATION_NAME = '0083_active_catalog_subject_alternatives'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE active_catalog_subjects ADD COLUMN alternative_service_ids TEXT`,
]
