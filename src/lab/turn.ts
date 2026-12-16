/**
 * Turno e estado do laboratório (DEC-186). Corre dentro do DO da clínica demo; as
 * ações com efeitos (ingerir, correr a IA, tocar, marcar envio) entram por `LabHooks`,
 * para o módulo ser testável sem o Durable Object.
 *
 * Nada aqui chama a Meta: o consumer da fila ignora o tenant demo e o resultado do
 * envio é marcado como entregue de forma sintética, só para a proposta avançar.
 */
import { findContactByAddress } from '../clinic/contacts'
import { WHATSAPP_CHANNEL_ID } from '../clinic/whatsapp/channel-id'
import type { ClinicDb } from '../clinic/store'
import { CHANNEL_SEND_TYPES } from '../clinic/inbox/dispatch'
import { labChannelAdapter, type LabSettledSend } from './channel'

export type LabTap = { buttonId: string; title: string; kind: 'button' | 'list' }

export type LabTurnInput = {
  waId: string
  displayName?: string
  text?: string
  tap?: LabTap
}

export type LabOutboundOptions = {
  buttons: unknown
  list: unknown
}

export type LabMessage = {
  id: string
  direction: string
  body: string
  deliveryState: string
  createdAt: number
  /** Só nas mensagens enviadas pelo sistema com botões ou lista: o que a cliente podia tocar. */
  options?: LabOutboundOptions
  /** Só nas mensagens com botão de URL («Abrir agenda», ADR-0018): texto e URL do botão. */
  ctaUrl?: LabCtaUrl
}

/**
 * Botão de URL de um envio do turno (p. ex. `https://…/c/<token>`). O URL só existe no
 * outbox até o envio ser liquidado (ADR-0018 §7a apaga-o); o laboratório lê-o antes disso
 * e devolve-o só na resposta da ferramenta — não fica guardado nem vai para logs.
 */
export type LabCtaUrl = { displayText: string; url: string }

export type LabTurnResult = {
  conversationId: string | null
  /** Mensagens novas deste turno, em ordem. */
  messages: LabMessage[]
  /** O que a cliente pode tocar agora (último envio com botões ou lista), se houver. */
  tappable: LabOutboundOptions | null
  /** Último botão de URL deste turno (página web da cliente), se houver. Abrir como cliente; uso único, 30 min. */
  ctaUrl: LabCtaUrl | null
  aiOutcomes: Array<{ status: string; conversationId: string; reason?: string }>
  click?: unknown
  turnsUsedToday: number
  turnsCapToday: number
  /** Início do turno (ms) — Lab usa para recolher mensagens após wait LLM (DEC-188). */
  startedAt: number
  /**
   * Onde começa o turno nas tabelas (rowid): o que veio antes, incluindo o que a entrega dos
   * envios pendentes disparou, não é do turno, mesmo no mesmo milissegundo. O Lab passa-o à
   * recolha depois do wait LLM.
   */
  cursor?: LabTurnCursor
}

/** Últimos rowid de `messages` e `outbox_events` antes da mensagem do turno. */
export type LabTurnCursor = { messageRowid: number; outboxRowid: number }

function labTurnCursor(db: ClinicDb): LabTurnCursor {
  const m = db.get<{ r: number }>('SELECT COALESCE(MAX(rowid), 0) AS r FROM messages')?.r ?? 0
  const o = db.get<{ r: number }>('SELECT COALESCE(MAX(rowid), 0) AS r FROM outbox_events')?.r ?? 0
  return { messageRowid: m, outboxRowid: o }
}

export type LabHooks = {
  nowMs: () => number
  ingest: (input: {
    providerEventKey: string
    waId: string
    displayName?: string
    body: string
    quiet: boolean
  }) => Promise<{ conversationId: string | null; contactId: string | null }>
  click: (input: {
    conversationId: string
    contactId: string
    buttonId: string
    buttonTitle: string
    providerEventKey: string
  }) => Promise<unknown>
  /**
   * Só a conversa deste turno (DEC-188 / Lab): não drenar a fila global de
   * `ai_autodraft_jobs` vencidos — isso reentrou em espiral de CPU no DO demo
   * após Bloco D (vários jobs `queued` de waIds paralelos).
   */
  runAutoDrafts: (opts: {
    conversationId: string
    limit?: number
  }) => Promise<Array<{ status: string; conversationId: string; reason?: string }>>
  /** Grava no DO um envio que o adaptador do laboratório já executou. */
  settleOutbound: (row: LabSettledSend) => Promise<void>
  newId: () => string
}

export class LabBudgetError extends Error {
  readonly code = 'lab_budget_exhausted'
}

type OutboxSql = { rid: number; id: string; idempotency_key: string; payload_json: string; occurred_at: number }
type MsgSql = {
  id: string
  direction: string
  body: string
  delivery_state: string
  created_at: number
}

function parse(json: string): Record<string, unknown> {
  try {
    const v = JSON.parse(json) as unknown
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function labDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

function readCtaUrl(raw: unknown): LabCtaUrl | null {
  if (!raw || typeof raw !== 'object') return null
  const cta = raw as Record<string, unknown>
  const displayText = typeof cta.displayText === 'string' ? cta.displayText.trim() : ''
  const url = typeof cta.url === 'string' ? cta.url.trim() : ''
  // Já liquidado: o URL foi trocado pelo marcador `[removido]` (ADR-0018 §7a).
  if (!displayText || !/^https?:\/\//i.test(url)) return null
  return { displayText, url }
}

type LabSends = {
  optionsByMessage: Map<string, LabOutboundOptions>
  ctaByMessage: Map<string, LabCtaUrl>
  tappable: LabOutboundOptions | null
  ctaUrl: LabCtaUrl | null
}

/**
 * Envios que o laboratório não originou (painel: aviso de troca de mãos, envio manual,
 * «Abrir agenda» da equipe) ficam em `pending` na demo: o consumer da fila ignora o tenant
 * demo e não há alarme. O turno marca-os também, para o painel mostrar o mesmo estado que
 * a cliente veria. Um envio com botão de URL só é marcado depois desta folga: o settle apaga
 * o URL e um turno paralelo (outro waId) ainda pode estar à espera da IA para o ler.
 */
export const LAB_SETTLE_FOREIGN_CTA_AFTER_MS = 60_000

/**
 * Envios do turno = desta conversa e desde `sinceMs`: lê botões, lista e botão de URL do payload
 * e **depois** marca cada envio como entregue (sintético) — o settle apaga o URL do outbox.
 *
 * Os outros envios por resolver da clínica demo (anteriores ao turno ou de outra conversa: painel,
 * follow-up que um settle acabou de disparar, turno paralelo de outro waId) são só marcados (ver
 * `LAB_SETTLE_FOREIGN_CTA_AFTER_MS`) e nunca entram nas opções nem no botão de URL do turno.
 */
async function settleLabSends(
  db: ClinicDb,
  tenantId: string,
  conversationId: string | null,
  sinceMs: number,
  settleOutbound: LabHooks['settleOutbound'],
  opts: { cursor?: LabTurnCursor; alreadySettled?: Set<string>; settled?: Set<string> } = {},
): Promise<LabSends> {
  const sends = db.all<OutboxSql>(
    `SELECT rowid AS rid, id, idempotency_key, payload_json, occurred_at FROM outbox_events
     WHERE tenant_id = ? AND type IN (?, ?)
       AND (occurred_at >= ? OR processing_state IN ('pending', 'publishing', 'published'))
     ORDER BY occurred_at, id`,
    tenantId,
    ...CHANNEL_SEND_TYPES,
    sinceMs,
  )
  const out: LabSends = {
    optionsByMessage: new Map(),
    ctaByMessage: new Map(),
    tappable: null,
    ctaUrl: null,
  }
  for (const row of sends) {
    const payload = parse(row.payload_json)
    const outboundId = typeof payload.outboundId === 'string' ? payload.outboundId : ''
    const messageId = typeof payload.messageId === 'string' ? payload.messageId : ''
    const ofThisTurn =
      (opts.cursor ? row.rid > opts.cursor.outboxRowid : row.occurred_at >= sinceMs) &&
      conversationId != null &&
      payload.conversationId === conversationId
    if (!ofThisTurn) {
      // Não é deste turno: só marca; não entra nas opções nem no botão de URL do turno.
      if (opts.alreadySettled?.has(row.id)) continue
      const hasCta = readCtaUrl(payload.interactiveCtaUrl) != null
      if (hasCta && row.occurred_at > sinceMs - LAB_SETTLE_FOREIGN_CTA_AFTER_MS) continue
      if (outboundId) await settleQuietly(settleOutbound, tenantId, row, payload, outboundId)
      opts.settled?.add(row.id)
      continue
    }
    const buttons = payload.interactiveButtons ?? null
    const list = payload.interactiveList ?? null
    if (buttons || list) {
      const opts = { buttons, list }
      if (messageId) out.optionsByMessage.set(messageId, opts)
      out.tappable = opts
    }
    const cta = readCtaUrl(payload.interactiveCtaUrl)
    if (cta) {
      if (messageId) out.ctaByMessage.set(messageId, cta)
      out.ctaUrl = cta
    }
    if (outboundId) await settleQuietly(settleOutbound, tenantId, row, payload, outboundId)
  }
  return out
}

async function settleQuietly(
  settleOutbound: LabHooks['settleOutbound'],
  tenantId: string,
  row: OutboxSql,
  payload: Record<string, unknown>,
  outboundId: string,
): Promise<void> {
  try {
    const result = await labChannelAdapter.send({ tenantId, eventId: row.id, payload })
    await settleOutbound({ outboxEventId: row.id, idempotencyKey: row.idempotency_key, outboundId, result })
  } catch {
    /* já resolvido ou sem estado a avançar: o laboratório só observa */
  }
}

function turnMessages(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  sinceMs: number,
  sends: LabSends,
  cursor?: LabTurnCursor,
): LabMessage[] {
  return db
    .all<MsgSql>(
      `SELECT id, direction, body, delivery_state, created_at FROM messages
       WHERE tenant_id = ? AND conversation_id = ? AND created_at >= ? AND rowid > ?
       ORDER BY created_at, rowid`,
      tenantId,
      conversationId,
      sinceMs,
      cursor?.messageRowid ?? 0,
    )
    .map((m) => ({
      id: m.id,
      direction: m.direction,
      body: m.body,
      deliveryState: m.delivery_state,
      createdAt: m.created_at,
      ...(sends.optionsByMessage.has(m.id) ? { options: sends.optionsByMessage.get(m.id)! } : {}),
      ...(sends.ctaByMessage.has(m.id) ? { ctaUrl: sends.ctaByMessage.get(m.id)! } : {}),
    }))
}

export async function runLabTurn(
  db: ClinicDb,
  tenantId: string,
  input: LabTurnInput,
  hooks: LabHooks,
  budget: { used: number; cap: number; commit: (used: number) => Promise<void> },
): Promise<LabTurnResult> {
  if (budget.used >= budget.cap) {
    throw new LabBudgetError(`Teto diário do laboratório atingido (${budget.cap} turnos).`)
  }
  const hasText = typeof input.text === 'string' && input.text.trim().length > 0
  if (hasText === Boolean(input.tap)) {
    throw new Error('Indicar exatamente um de: text, tap.')
  }
  await budget.commit(budget.used + 1)

  // Envios de fora do laboratório ainda por resolver (o «Agendado» de uma marcação na página, o
  // painel) entregam-se antes da mensagem da cliente, como em produção, onde a Meta os confirma
  // em segundos. O que essa entrega dispara (o «Posso ajudar em algo mais?» da DEC-086) fica antes
  // do turno e não entra nele (13/12/2026).
  const preSettled = new Set<string>()
  await settleLabSends(db, tenantId, null, hooks.nowMs(), hooks.settleOutbound, { settled: preSettled })
  const cursor = labTurnCursor(db)
  const startMs = hooks.nowMs()
  const key = `lab:${hooks.newId()}`
  let conversationId: string | null = null
  let click: unknown
  let aiOutcomes: Array<{ status: string; conversationId: string; reason?: string }> = []

  if (hasText) {
    const ingested = await hooks.ingest({
      providerEventKey: key,
      waId: input.waId,
      displayName: input.displayName,
      body: input.text!.trim(),
      quiet: false,
    })
    conversationId = ingested.conversationId
    if (conversationId) {
      // Sem esperar o debounce: a IA responde já a este turno.
      db.run(
        `UPDATE ai_autodraft_jobs SET due_at = ? WHERE tenant_id = ? AND conversation_id = ? AND state = 'queued'`,
        startMs,
        tenantId,
        conversationId,
      )
      aiOutcomes = await hooks.runAutoDrafts({ conversationId, limit: 1 })
    }
  } else {
    const tap = input.tap!
    const ingested = await hooks.ingest({
      providerEventKey: key,
      waId: input.waId,
      displayName: input.displayName,
      body: `${tap.kind === 'list' ? '[Lista]' : '[Botão]'} ${tap.title}`,
      quiet: true,
    })
    conversationId = ingested.conversationId
    if (conversationId) {
      click = await hooks.click({
        conversationId,
        contactId: ingested.contactId ?? '',
        buttonId: tap.buttonId,
        buttonTitle: tap.title,
        providerEventKey: key,
      })
    }
  }

  // Recolhe as opções tocáveis e o botão de URL e marca os envios como entregues (sintético).
  const sends = await settleLabSends(db, tenantId, conversationId, startMs, hooks.settleOutbound, {
    cursor,
    alreadySettled: preSettled,
  })
  const messages: LabMessage[] = conversationId
    ? turnMessages(db, tenantId, conversationId, startMs, sends, cursor)
    : []

  return {
    conversationId,
    messages,
    tappable: sends.tappable,
    ctaUrl: sends.ctaUrl,
    aiOutcomes,
    ...(click !== undefined ? { click } : {}),
    turnsUsedToday: budget.used + 1,
    turnsCapToday: budget.cap,
    startedAt: startMs,
    cursor,
  }
}

/**
 * Depois do wait LLM no Worker: marca envios como entregues e devolve mensagens do turno.
 */
export async function collectLabTurnAfterLlm(
  db: ClinicDb,
  tenantId: string,
  input: { conversationId: string; sinceMs: number; cursor?: LabTurnCursor },
  hooks: Pick<LabHooks, 'settleOutbound' | 'nowMs'>,
  budget: { used: number; cap: number },
): Promise<LabTurnResult> {
  const sends = await settleLabSends(
    db,
    tenantId,
    input.conversationId,
    input.sinceMs,
    hooks.settleOutbound,
    { cursor: input.cursor },
  )
  const messages = turnMessages(db, tenantId, input.conversationId, input.sinceMs, sends, input.cursor)
  return {
    conversationId: input.conversationId,
    messages,
    tappable: sends.tappable,
    ctaUrl: sends.ctaUrl,
    aiOutcomes: [],
    turnsUsedToday: budget.used,
    turnsCapToday: budget.cap,
    startedAt: input.sinceMs,
  }
}

export type LabStateResult = {
  tenantId: string
  contact: Record<string, unknown> | null
  conversations: Array<Record<string, unknown>>
  messages: LabMessage[]
  proposals: Array<Record<string, unknown>>
  autodraftJobs: Array<Record<string, unknown>>
  /** Jobs do modelo da conversa (staging, clínica demo): etiqueta e saída bruta do redator. */
  llmJobs: Array<Record<string, unknown>>
  appointments: Array<Record<string, unknown>>
  turnsUsedToday: number
  turnsCapToday: number
}

/**
 * O que o modelo disse nos últimos jobs da conversa: a etiqueta do classificador e a saída
 * bruta do redator (`{mensagem, notas, tipo, …}` com as chaves dos factos que cita). Só o
 * laboratório a lê (staging, tenant demo); sem isto o facto citado não se via (DEC-297).
 */
function readLabLlmJobs(db: ClinicDb, tenantId: string, conversationId: string): Array<Record<string, unknown>> {
  const rows = db.all<{
    id: string
    purpose: string
    state: string
    error_code: string | null
    result_json: string | null
    created_at: number
  }>(
    `SELECT id, purpose, state, error_code, result_json, created_at FROM llm_jobs
     WHERE tenant_id = ? AND conversation_id = ? ORDER BY created_at DESC LIMIT 5`,
    tenantId,
    conversationId,
  )
  return rows.map((r) => {
    let result: { text?: unknown; model?: unknown; intent?: { label?: unknown; confidence?: unknown } | null } = {}
    try {
      result = r.result_json ? JSON.parse(r.result_json) : {}
    } catch {
      result = {}
    }
    return {
      id: r.id,
      purpose: r.purpose,
      state: r.state,
      errorCode: r.error_code,
      createdAt: r.created_at,
      model: result.model ?? null,
      intentLabel: result.intent?.label ?? null,
      intentConfidence: result.intent?.confidence ?? null,
      redactorRaw: typeof result.text === 'string' ? result.text : null,
    }
  })
}

export function readLabState(
  db: ClinicDb,
  tenantId: string,
  input: { waId: string; messageLimit?: number },
  budget: { used: number; cap: number },
): LabStateResult {
  const limit = Math.min(Math.max(input.messageLimit ?? 40, 1), 100)
  const found = findContactByAddress(db, tenantId, { channel: WHATSAPP_CHANNEL_ID, address: input.waId })
  const row = found
    ? db.get<Record<string, unknown>>(`SELECT * FROM contacts WHERE tenant_id = ? AND id = ?`, tenantId, found.id)
    : undefined
  // `wa_id` na resposta do laboratório é o endereço (a coluna é só espelho desde a migração 0098).
  const contact: Record<string, unknown> | null =
    row && found ? { ...row, wa_id: found.address, channel: found.channel, address: found.address } : null
  const contactId = found?.id ?? null
  const conversations = contactId
    ? db.all<Record<string, unknown>>(
        `SELECT * FROM conversations WHERE tenant_id = ? AND contact_id = ? ORDER BY updated_at DESC LIMIT 5`,
        tenantId,
        contactId,
      )
    : []
  const convId = conversations[0] ? String(conversations[0].id) : null
  const messages = convId
    ? db
        .all<MsgSql>(
          `SELECT id, direction, body, delivery_state, created_at FROM messages
           WHERE tenant_id = ? AND conversation_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
          tenantId,
          convId,
          limit,
        )
        .reverse()
        .map((m) => ({
          id: m.id,
          direction: m.direction,
          body: m.body,
          deliveryState: m.delivery_state,
          createdAt: m.created_at,
        }))
    : []
  const proposals = convId
    ? db.all<Record<string, unknown>>(
        `SELECT * FROM appointment_proposals WHERE tenant_id = ? AND conversation_id = ? ORDER BY created_at DESC LIMIT 5`,
        tenantId,
        convId,
      )
    : []
  const autodraftJobs = db.all<Record<string, unknown>>(
    `SELECT * FROM ai_autodraft_jobs WHERE tenant_id = ?`,
    tenantId,
  )
  const llmJobs = convId ? readLabLlmJobs(db, tenantId, convId) : []
  const appointments = db.all<Record<string, unknown>>(
    `SELECT * FROM appointments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 20`,
    tenantId,
  )
  return {
    tenantId,
    contact,
    conversations,
    messages,
    proposals,
    autodraftJobs,
    llmJobs,
    appointments,
    turnsUsedToday: budget.used,
    turnsCapToday: budget.cap,
  }
}
