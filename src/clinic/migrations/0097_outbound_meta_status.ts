/**
 * DEC-332 (vii) e (ix) — o que a Meta diz de cada envio, guardado na intenção de envio.
 *
 * - `meta_error_code`: código da Meta quando a mensagem falha, venha da resposta ao envio ou do
 *   estado `failed` do webhook (por exemplo 131042, problema de pagamento). Antes o webhook
 *   descartava `errors` e a mensagem ficava «Não enviada» sem motivo.
 * - `pricing_category` e `pricing_type`: o `pricing` que a Meta manda nos estados (categoria e
 *   tipo: `regular`, `free_customer_service`, `free_entry_point`). Guardado desde o deploy; o
 *   cartão do mês continua a contar pelo Tredane (DEC-332 (ix)).
 */
export const MIGRATION_ID = 97
export const MIGRATION_NAME = '0097_outbound_meta_status'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE outbound_messages ADD COLUMN meta_error_code INTEGER`,
  `ALTER TABLE outbound_messages ADD COLUMN pricing_category TEXT`,
  `ALTER TABLE outbound_messages ADD COLUMN pricing_type TEXT`,
]
