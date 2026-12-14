/**
 * DEC-311 — porque um modelo de WhatsApp não está aprovado, para o Platform Admin.
 * `rejected_reason`: o motivo que a Meta deu à rejeição ou pausa (código da Meta, como
 * `INVALID_FORMAT`), lido da conta ou do webhook. `create_error`: o código do último pedido de
 * criação recusado pela Meta (DEC-311(1)); apaga-se quando o modelo aparece na conta.
 * `meta_present`: 1 quando a última leitura (ou webhook) encontrou o modelo na conta; separa
 * «em análise na Meta» de «ainda não está na conta», que têm o mesmo estado pendente.
 * Só códigos da Meta: nenhum texto de mensagem nem dado de cliente.
 */
export const MIGRATION_ID = 92
export const MIGRATION_NAME = '0092_whatsapp_template_meta_reason'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE whatsapp_templates ADD COLUMN rejected_reason TEXT`,
  `ALTER TABLE whatsapp_templates ADD COLUMN create_error TEXT`,
  `ALTER TABLE whatsapp_templates ADD COLUMN meta_present INTEGER NOT NULL DEFAULT 0`,
]
