/**
 * TR-487 — promessa de follow-up da equipe sem pausar a IA.
 * Paulo Confirmado 10/11/2026: alerta sem pausa (espelha Tempo / DEC-107).
 * Não chama `notifyHumanHandoff`. Copy DEC-125/129 permanece nos call-sites.
 */
import type { Clock } from '../../db/clock'
import type { OutboxRow } from '../outbox'
import { flagConversationForTeamHandoff } from '../inbox/review-flag'
import { openPendingCommunication } from '../proposals/pending-communication'
import type { ClinicDb } from '../store'
import { readAiReplyPause } from './human-handoff'

/** Comentário da revisão que a lista mostra: o resto do detalhe fica só no pedido pendente. */
export const TEAM_ALERT_COMMENT_MAX = 200

/**
 * Quem, na frase, fala pela clínica: a equipe, a recepção, as atendentes, «alguém da equipe».
 * A profissional fica de fora: «a profissional avalia na sessão» descreve o atendimento.
 */
const TEAM_SUBJECT = String.raw`(?:(?:a|nossa|uma pessoa da|alguem da|o pessoal da)\s+equipe|(?:a|nossa)\s+recepcao|(?:a|as|nossa|nossas)\s+atendentes?)`

/** Verbos de responder à cliente: confirmar, responder, retornar, orientar, explicar, informar… */
const ANSWER_VERB = String.raw`(?:confirm|respond|retorn|orient|explic|inform|esclarec|verific|consult|chec|ajud|entr\w*\s+em\s+contato|tir\w*\s+(?:sua|suas|essa|essas|a|as)\s+duvidas?|pass\w*\s+(?:os\s+detalhes|as\s+informacoes|mais\s+detalhes)|te\s+(?:chama|escreve|manda|envia|diz|fala|conta|responde|retorna|orienta|explica|confirma|ajuda|passa|informa))`

/**
 * Promessa: a equipe é sujeito de um verbo de responder, no presente, no futuro ou com
 * «pode», «vai», «consegue» («a equipe pode te orientar», «nossa recepção te passa os detalhes»).
 * Até 6 palavras entre o sujeito e o verbo («a equipe da clínica já te confirma»).
 */
const TEAM_ANSWERS_RE = new RegExp(String.raw`\b${TEAM_SUBJECT}\b(?:\s+\S+){0,6}?\s+${ANSWER_VERB}`)

/**
 * Oferta que espera a resposta da cliente: «se preferir, chamo a equipe», «quer falar com a
 * equipe?». Quem age é o código quando ela responde (classificador ou botão); não é promessa.
 */
const CLIENT_DECIDES_RE = /\b(se\s+(preferir|quiser)|quer\s+(que|falar)|prefere|posso\s+(chamar|pedir)|chamo\s+a\s+equipe|fale\s+com|pergunte|converse\s+com)\b/

/** Lacuna de cadastro DEC-090: diz quem confirma um dado, não promete retorno. */
const DEC_090_RE = /\ba equipe confirma (o valor|quem atende)\b|\bhorario de funcionamento:\s*a equipe confirma\b/g

/** O que se diz da equipe acontece no atendimento presencial, não na conversa. */
const IN_PERSON_RE = /\b(na|no|durante a|durante o)\s+(avaliacao|sessao|consulta|atendimento|dia|procedimento)\b|\bpessoalmente\b/

/** Promessa de retorno sem sujeito («deixei seu pedido», «já te retornamos», «em breve»). */
const IMPLIED_FOLLOW_UP_RE = /\b(ja\s+te\s+retorna\w*|vai\s+te\s+responder|te\s+respondemos|em\s+seguida|em\s+breve|vai\s+verificar|envia\s+outra\s+opcao|deixei\s+seu\s+pedido|passei\s+(seu\s+pedido|para\s+a\s+equipe))\b/

/**
 * A IA promete levar o pedido à equipe, na primeira pessoa («vou pedir para confirmarem»,
 * «vou passar para a equipe», «já encaminhei»). Laboratório 11/12/2026.
 */
const AI_RELAYS_RE = /\b(vou|irei|ja\s+vou)\s+(pedir|passar|encaminhar|repassar|verificar|confirmar|checar|consultar|perguntar|levar)\b|\b(pedi|passei|encaminhei|repassei|avisei)\s+(para|a|pra|à|o\s+seu|seu|sua)\b/

/**
 * Texto à cliente que afirma acção ou retorno da equipe nesta conversa. Lê a frase só para
 * recusar (DEC-239): o redator que a escreve com `tipo` «resposta» é recusado, e as métricas
 * contam-na. Classe (ADR-0020 §5.8): a equipe como sujeito de um verbo de responder, não só a
 * lista de frases de TR-487. Corpus em `promise-team-follow-up.corpus.test.ts`, 100%.
 */
export function textPromisesTeamFollowUp(text: string): boolean {
  const folded = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
  if (!folded) return false
  // Uma frase de cada vez: a oferta condicional de uma frase não desculpa a promessa de outra.
  for (const raw of folded.split(/(?<=[.!?;\n])\s*|,\s*(?=mas\b|e\s+a\s+equipe\b)/)) {
    // A lacuna DEC-090 sai da frase; o resto dela («… e já te retorna») ainda conta.
    const clause = raw.replace(DEC_090_RE, ' ').trim()
    if (!clause) continue
    if (/\b(equipe|recepcao|atendentes?)\b/.test(clause) || /\bretorn|respond/.test(clause)) {
      if (IMPLIED_FOLLOW_UP_RE.test(clause) && !CLIENT_DECIDES_RE.test(clause)) return true
    }
    if (AI_RELAYS_RE.test(clause) && !CLIENT_DECIDES_RE.test(clause)) return true
    if (!TEAM_ANSWERS_RE.test(clause)) continue
    if (CLIENT_DECIDES_RE.test(clause)) continue
    if (IN_PERSON_RE.test(clause)) continue
    return true
  }
  return false
}

/**
 * Abre ou reutiliza `alter_awaiting_team` em `alerted`. Não pausa a IA.
 * Idempotente por conversa enquanto o alerta seguir aberto.
 */
export function promiseTeamFollowUp(
  db: ClinicDb,
  tenantId: string,
  input: {
    conversationId: string
    detailText: string
    messageId?: string | null
  },
  clock: Clock,
): { opened: boolean; already: boolean; paused: boolean; outbox: OutboxRow[] } {
  const paused = readAiReplyPause(db, tenantId, input.conversationId) != null
  const conv = db.get<{ contact_id: string }>(
    `SELECT contact_id FROM conversations WHERE tenant_id = ? AND id = ?`,
    tenantId,
    input.conversationId,
  )
  if (!conv) return { opened: false, already: false, paused, outbox: [] }

  const open = db.get<{ id: string }>(
    `SELECT id FROM pending_communications
     WHERE tenant_id = ? AND conversation_id = ? AND kind = 'alter_awaiting_team' AND status != 'resolved'
     LIMIT 1`,
    tenantId,
    input.conversationId,
  )
  const now = clock.nowMs()
  const detail = input.detailText.trim() || 'A IA prometeu retorno da equipe. A conversa continua aberta à IA.'

  if (!open) {
    const row = openPendingCommunication(
      db,
      {
        tenantId,
        conversationId: input.conversationId,
        contactId: conv.contact_id,
        proposalId: null,
        kind: 'alter_awaiting_team',
        detailText: detail,
        messageId: input.messageId ?? null,
      },
      clock,
    )
    db.run(
      `UPDATE pending_communications
       SET status = 'alerted', alerted_at = COALESCE(alerted_at, ?), updated_at = ?
       WHERE tenant_id = ? AND id = ?`,
      now,
      now,
      tenantId,
      row.id,
    )
    const flagged = flagConversationForTeamHandoff(
      db,
      tenantId,
      input.conversationId,
      clock,
      detail.slice(0, TEAM_ALERT_COMMENT_MAX),
    )
    return { opened: true, already: false, paused, outbox: flagged.outbox }
  }

  db.run(
    `UPDATE pending_communications
     SET status = 'alerted', alerted_at = COALESCE(alerted_at, ?), updated_at = ?,
         detail_text = CASE WHEN length(?) > 0 THEN ? ELSE detail_text END,
         message_id = COALESCE(message_id, ?)
     WHERE tenant_id = ? AND id = ?`,
    now,
    now,
    detail,
    detail,
    input.messageId ?? null,
    tenantId,
    open.id,
  )
  const flagged = flagConversationForTeamHandoff(
    db,
    tenantId,
    input.conversationId,
    clock,
    detail.slice(0, TEAM_ALERT_COMMENT_MAX),
  )
  return { opened: false, already: true, paused, outbox: flagged.outbox }
}
