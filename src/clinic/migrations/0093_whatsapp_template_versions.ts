/**
 * DEC-311 — versões do texto de um modelo na Meta (`nome`, `nome_v2`, …).
 * `meta_versions_json`: estado de cada versão na conta Meta (nome na Meta → estado e motivo).
 * `send_version`: a versão que sai quando não é a mais nova (a mais nova ainda espera ou foi
 * recusada e a anterior continua aprovada); null = a versão atual do catálogo.
 * `latest_status`: estado da versão atual do catálogo, que pode diferir de `status` (o estado
 * que conta para enviar) enquanto sai uma versão anterior.
 */
export const MIGRATION_ID = 93
export const MIGRATION_NAME = '0093_whatsapp_template_versions'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE whatsapp_templates ADD COLUMN meta_versions_json TEXT`,
  `ALTER TABLE whatsapp_templates ADD COLUMN send_version INTEGER`,
  `ALTER TABLE whatsapp_templates ADD COLUMN latest_status TEXT`,
]
