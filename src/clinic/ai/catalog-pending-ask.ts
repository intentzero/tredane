/**
 * Pergunta pendente do catálogo (DEC-222, migração 0084).
 *
 * Quando o backend responde a um pedido de preço/duração com uma pergunta («Qual serviço?»,
 * «Feminina ou masculina?», «Qual tipo?»), grava aqui o pedido, o que espera de volta e a frase
 * exacta que enviou. O turno seguinte lê este estado em vez de adivinhar por regex sobre o texto
 * enviado — antes havia dois cálculos (`pendingPriceEarly` e `pendingPrice`) e cada redação nova
 * do ato `perguntar_servico` partia a dedução (staging 05/12/2026).
 *
 * Validade: só enquanto a última mensagem enviada à cliente for essa pergunta (outra resposta
 * entretanto fecha-a) e no máximo `CATALOG_PENDING_ASK_TTL_MS`.
 */
import type { Clock } from '../../db/clock'
import type { ClinicDb } from '../store'

export const CATALOG_PENDING_ASK_TTL_MS = 2 * 60 * 60 * 1000

/** O que a cliente pediu: preço, duração, ou os dois na mesma frase. */
export type CatalogAsk = 'price' | 'duration' | 'price_duration'

/** O que falta para responder: o serviço, a linha F/M ou a opção (zona/tipo). */
export type CatalogPendingExpects = 'service' | 'line' | 'variant'

export type CatalogPendingAsk = {
  ask: CatalogAsk
  expects: CatalogPendingExpects
  serviceId: string | null
  question: string
  askedAt: number
}

type Row = {
  ask: string
  expects: string
  service_id: string | null
  question: string
  asked_at: number
}

function asAsk(raw: string): CatalogAsk | null {
  return raw === 'price' || raw === 'duration' || raw === 'price_duration' ? raw : null
}

function asExpects(raw: string): CatalogPendingExpects | null {
  return raw === 'service' || raw === 'line' || raw === 'variant' ? raw : null
}

/**
 * A pergunta pendente, se ainda for a última coisa dita à cliente. `lastOutboundBody` é o corpo
 * da última mensagem enviada (a pergunta pode vir seguida de um texto anexo, como o convite à
 * agenda, por isso basta conter a frase gravada).
 */
export function getCatalogPendingAsk(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  opts: { nowMs: number; lastOutboundBody: string | null },
): CatalogPendingAsk | null {
  const row = db.get<Row>(
    `SELECT ask, expects, service_id, question, asked_at
     FROM catalog_pending_asks
     WHERE tenant_id = ? AND conversation_id = ?`,
    tenantId,
    conversationId,
  )
  if (!row) return null
  const ask = asAsk(row.ask)
  const expects = asExpects(row.expects)
  const stale =
    !ask ||
    !expects ||
    opts.nowMs - row.asked_at > CATALOG_PENDING_ASK_TTL_MS ||
    !opts.lastOutboundBody ||
    !opts.lastOutboundBody.includes(row.question)
  if (stale) {
    clearCatalogPendingAsk(db, tenantId, conversationId)
    return null
  }
  return { ask, expects, serviceId: row.service_id, question: row.question, askedAt: row.asked_at }
}

export function setCatalogPendingAsk(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  pending: { ask: CatalogAsk; expects: CatalogPendingExpects; serviceId: string | null; question: string },
  clock: Clock,
): void {
  const question = pending.question.trim()
  if (!question) return
  db.run(
    `INSERT INTO catalog_pending_asks (tenant_id, conversation_id, ask, expects, service_id, question, asked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, conversation_id) DO UPDATE SET
       ask = excluded.ask,
       expects = excluded.expects,
       service_id = excluded.service_id,
       question = excluded.question,
       asked_at = excluded.asked_at`,
    tenantId,
    conversationId,
    pending.ask,
    pending.expects,
    pending.serviceId,
    question,
    clock.nowMs(),
  )
}

export function clearCatalogPendingAsk(db: ClinicDb, tenantId: string, conversationId: string): void {
  db.run(
    `DELETE FROM catalog_pending_asks WHERE tenant_id = ? AND conversation_id = ?`,
    tenantId,
    conversationId,
  )
}

/** Junta dois pedidos («quanto custa?» e depois «e quanto tempo?» na mesma frase). */
export function catalogAskOf(info: { price: boolean; duration: boolean }): CatalogAsk | null {
  if (info.price && info.duration) return 'price_duration'
  if (info.price) return 'price'
  if (info.duration) return 'duration'
  return null
}

export function askIncludesPrice(ask: CatalogAsk | null): boolean {
  return ask === 'price' || ask === 'price_duration'
}

export function askIncludesDuration(ask: CatalogAsk | null): boolean {
  return ask === 'duration' || ask === 'price_duration'
}
