/**
 * Pergunta pendente do catálogo (DEC-222): o que o backend perguntou à cliente para responder a
 * um pedido de preço ou duração («Qual serviço?», «Feminina ou masculina?», «Qual tipo?») e o que
 * espera de volta. Antes era deduzido por regex sobre o texto enviado, em dois sítios, e cada
 * redação nova de um ato partia a dedução (staging 05/12/2026).
 */
export const MIGRATION_ID = 84
export const MIGRATION_NAME = '0084_catalog_pending_ask'

export const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS catalog_pending_asks (
     tenant_id TEXT NOT NULL,
     conversation_id TEXT NOT NULL,
     ask TEXT NOT NULL CHECK (ask IN ('price', 'duration', 'price_duration')),
     expects TEXT NOT NULL CHECK (expects IN ('service', 'line', 'variant')),
     service_id TEXT,
     question TEXT NOT NULL,
     asked_at INTEGER NOT NULL,
     PRIMARY KEY (tenant_id, conversation_id),
     FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
   )`,
]
