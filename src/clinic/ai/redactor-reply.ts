/**
 * Saída do redator de exceção: decisão e envio (DEC-104, DEC-107, DEC-239).
 *
 * O redator só escreve. O que acontece com o que ele escreveu é decidido aqui, a partir de duas
 * coisas que o código controla: o validador (a mensagem serve ou não serve) e o campo fechado
 * `tipo`. Nenhum efeito depende de ler a prosa do modelo:
 * - `resposta`: a mensagem sai com «Abrir agenda»;
 * - `nao_sei`: a mensagem sai e abre-se o alerta à equipe, sem pausar a IA (TR-487);
 * - `localizacao`: com link cadastrado, sai o corpo fixo do mapa e o botão; sem link, vale `nao_sei`.
 * - `despedida`: a prosa do modelo não sai; o fecho é o da classe despedida (`closeWithFarewell`,
 *   DEC-277), salvo veto por pergunta no turno, que o trata como `resposta`.
 *
 * ADR-0020 §3.4: a saída vem por ferramenta forçada, com as chaves dos fatos usados. Desde as
 * §5.14 a §5.16, quando o redator cita factos da clínica (ou diz `nao_sei`), quem escreve é o
 * código, a partir do cadastro (`writeOpenTurnReply`, `redactorVerdictOnFacts`). `resposta` sem
 * facto continua a sair em prosa: tratá-la como `nao_sei` abriu alertas falsos em respostas só de
 * cortesia («De nada!», laboratório de 11/12/2026, ADR-0020 §5.1).
 *
 * A leitura de prosa que resta é só recusa: uma mensagem que promete a equipe sem `nao_sei`, ou
 * que traz um link, é rejeitada e sai a frase DEC-107 com o alerta.
 */
import {
  applyDraftContinuity,
  buildExceptionFacts,
  exceptionFactKeys,
  guardRedactorOutput,
  REPLY_OUTPUT_MAX_MESSAGE_CHARS,
  type AiAgendaFacts,
  type AiContextPayload,
  type ReplyKind,
  replyKindDefersToTeam,
} from '../../ai'
import { AI_ACTOR_ID, AI_ACTOR_NAME } from '../ai-actor'
import type { Clock } from '../../db/clock'
import { ensureClinicSettings } from '../config/settings'
import type { ClinicCaller } from '../envelopes'
import { sendOutboundMessageOp } from '../inbox/operations'
import type { OutboxRow } from '../outbox'
import type { ClinicDb } from '../store'
import { humanTeamOfferButtons } from './human-handoff'
import { clinicFactsPlan, isWritableClinicFact } from './fact-reply'
import { FAQ_MISSING_DETAIL_BODY, FAQ_PARTIAL_DETAIL_SUFFIX } from './faq-clarification'
import { locationMapOfferBody, locationMapOfferChoices } from './location-map-offer'
import { intentWithChoices, toActions } from '../channel/intent'
import { validateClientOutbound } from './outbound-validate'
import { textPromisesOwnFollowUp } from './promise-own-follow-up'
import { promiseTeamFollowUp, textPromisesTeamFollowUp } from './promise-team-follow-up'
import { agendaHomeCta, closeWithFarewell, farewellVetoedByQuestion } from './turn-handlers'
import type { AiAssistDeps } from './types'

export type RedactorDecision =
  | {
      ok: true
      text: string
      notes: string
      /** O efeito que o código executa: o `tipo` declarado. */
      kind: ReplyKind
      factsUsed: string[]
    }
  | { ok: false; rejection: string }

/** Motivo de recusa: promessa de equipe numa mensagem que não se declarou `nao_sei`. */
export const TEAM_PROMISE_WITHOUT_KIND = 'team_promise_without_kind'

/** Motivo de recusa: a IA promete uma mensagem sua depois, e nada a enviará (ADR-0020 §5.10). */
export const OWN_FOLLOW_UP_PROMISE = 'own_follow_up_promise'

/**
 * Valida a saída crua do modelo. Uma só função para o redator no DO e para o da fila, para as
 * duas vias recusarem o mesmo.
 */
/**
 * ADR-0020 §5.14 e §5.15: no turno reaberto por uma etiqueta de informação, do redator só conta a
 * decisão; quem escreve é o código. A prosa não é lida nem enviada, por isso não se valida aqui.
 * - Com a descrição de um serviço (`calculado`): `responde` só com `resposta` apoiada nela. A
 *   entrada publicada da FAQ (`computedFactsWhole`, DEC-294) aceita também `parcial`. A
 *   descrição é um bloco e não se dá a meias (§5.18): `parcial` com ela conta como `falta`, porque
 *   o envelope não diz a que parte da pergunta ela responde e o código enviaria a descrição inteira.
 * - Só com os factos da clínica: `responde` com os factos que o código sabe escrever e que o
 *   redator diz usar (`localizacao` também pelo `tipo`); sem nenhum, `falta`.
 * - `parcial` (DEC-273), só com os factos da clínica: o mesmo, com a frase fixa de que a equipe
 *   confirma o resto e o alerta.
 * - `nao_sei` é sempre `falta`. `despedida` e envelope inválido → `null` (caminho normal).
 */
const foldText = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** O que a cliente escreveu desde a última mensagem da clínica (o turno a que o redator responde). */
function currentQuestion(context: AiContextPayload): string {
  const msgs = context.messages ?? []
  let start = msgs.length
  while (start > 0 && msgs[start - 1]!.direction !== 'outbound') start -= 1
  return foldText(
    msgs
      .slice(start)
      .filter((m) => m.direction === 'inbound')
      .map((m) => m.body)
      .join(' '),
  )
}

/**
 * DEC-297: `parcial` com factos da clínica só escreve os factos que o modelo liga a uma parte da
 * pergunta, e só se o `trecho` existir na pergunta da cliente. Um facto citado sem parte que o
 * responda (o «extra» relacionado) não sai. Sem `partes`, ou sem nenhuma parte que valha, não há
 * o que escrever: vale `falta`.
 */
export function factsForPartial<T extends string>(
  parts: readonly { trecho: string; fato: string | null }[] | undefined,
  context: AiContextPayload,
  facts: readonly T[],
  question?: string,
): T[] {
  if (!parts) return []
  // O trecho tem de estar na pergunta do turno: o texto que o pedido leva, ou o que a cliente
  // escreveu desde a última mensagem da clínica.
  const asked = [foldText(question ?? ''), currentQuestion(context)]
  const linked = new Set<string>()
  for (const part of parts) {
    const trecho = foldText(part.trecho)
    if (!part.fato || !trecho || !asked.some((q) => q.includes(trecho))) continue
    if ((facts as readonly string[]).includes(part.fato)) linked.add(part.fato)
  }
  return facts.filter((fact) => linked.has(fact))
}

export function redactorVerdictOnFacts(
  raw: string,
  opts: { context: AiContextPayload; computedFacts?: string; computedFactsWhole?: boolean; question?: string },
): { verdict: 'responde' | 'parcial'; facts: string[] } | { verdict: 'falta' } | null {
  // A prosa não sai deste caminho (§5.14–5.15): só o envelope se confere.
  const guarded = guardRedactorOutput(raw, exceptionFactKeys(opts.context, opts.computedFacts), { prose: false })
  if (!guarded.ok || guarded.kind === 'despedida') return null
  if (guarded.kind === 'nao_sei') return { verdict: 'falta' }
  const verdict = guarded.kind === 'parcial' ? 'parcial' : 'responde'
  if (opts.computedFacts) {
    if (!guarded.factsUsed.includes('calculado')) return { verdict: 'falta' }
    if (guarded.kind === 'resposta') return { verdict: 'responde', facts: ['calculado'] }
    // DEC-294: a entrada publicada da FAQ responde inteira a uma das perguntas; o resto fica com a
    // equipe (DEC-273). A descrição de um serviço continua sem meias (§5.18).
    if (guarded.kind === 'parcial' && opts.computedFactsWhole) return { verdict: 'parcial', facts: ['calculado'] }
    return { verdict: 'falta' }
  }
  let facts = guarded.factsUsed.filter(isWritableClinicFact)
  if (guarded.kind === 'parcial') facts = factsForPartial(guarded.parts, opts.context, facts, opts.question)
  if (guarded.kind === 'localizacao' && !facts.includes('localizacao')) facts.push('localizacao')
  return facts.length > 0 ? { verdict, facts } : { verdict: 'falta' }
}

/**
 * ADR-0020 §5.16: o mesmo no turno aberto, sem etiqueta (classificador `informacao`/`outro`, ou
 * produção sem classificador até D5). Quando o redator diz que a resposta são factos da clínica,
 * ou que não sabe, quem escreve é o código; a prosa do modelo só sai em `resposta` sem facto
 * citado (cortesia, conversa: DEC-104 como está).
 * - `resposta`/`parcial` com factos que o código sabe escrever → o texto do cadastro (`parcial`
 *   com a frase fixa do resto); facto citado mas vazio no cadastro → frase de falta.
 * - `nao_sei`, ou `parcial` sem facto → frase de falta (DEC-241); o `tipo` abre o alerta no envio.
 * - `localizacao`, `despedida`, envelope inválido, ou turno com a descrição de um serviço
 *   (`computedFacts`) → `null`: segue o caminho de antes.
 * Decide pelo envelope antes do validador da prosa: a prosa não sai, por isso não se valida.
 */
export function writeOpenTurnReply(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  input: { conversationId: string; raw: string; context: AiContextPayload; computedFacts?: string; question?: string },
): { text: string; kind: ReplyKind; factsUsed: string[]; map: boolean } | null {
  if (input.computedFacts) return null
  // Toda saída não nula daqui é texto do código: só o envelope se confere. Com `null` segue o
  // caminho de antes (`decideRedactorOutput`), que valida a prosa por inteiro.
  const guarded = guardRedactorOutput(input.raw, exceptionFactKeys(input.context), { prose: false })
  if (!guarded.ok) return null
  const missing = { text: FAQ_MISSING_DETAIL_BODY, kind: 'nao_sei' as const, factsUsed: [], map: false }
  if (guarded.kind === 'nao_sei') return missing
  if (guarded.kind !== 'resposta' && guarded.kind !== 'parcial') return null
  let facts = guarded.factsUsed.filter(isWritableClinicFact)
  // DEC-297: com `parcial`, só os factos que o modelo liga a uma parte da pergunta.
  if (guarded.kind === 'parcial') facts = factsForPartial(guarded.parts, input.context, facts, input.question)
  if (facts.length === 0) return guarded.kind === 'parcial' ? missing : null
  const plan = clinicFactsPlan(db, tenantId, clock, input.conversationId, input.context, facts)
  if (!plan) return missing
  return guarded.kind === 'parcial'
    ? { text: `${plan.text}\n\n${FAQ_PARTIAL_DETAIL_SUFFIX}`, kind: 'parcial', factsUsed: facts, map: plan.kind === 'mapa' }
    : { text: plan.text, kind: 'resposta', factsUsed: facts, map: plan.kind === 'mapa' }
}

export function decideRedactorOutput(
  raw: string,
  opts: { context: AiContextPayload; agendaFacts?: AiAgendaFacts | null; computedFacts?: string },
): RedactorDecision {
  const guarded = guardRedactorOutput(raw, exceptionFactKeys(opts.context, opts.computedFacts))
  if (!guarded.ok) return { ok: false, rejection: guarded.reason }
  const out = validateClientOutbound(guarded.message, {
    source: 'llm',
    context: opts.context,
    agendaFacts: opts.agendaFacts,
    // ADR-0020 §5.12: os mesmos factos que o redator recebeu, construídos pela mesma função.
    factLines: buildExceptionFacts(opts.context, opts.computedFacts).map((fact) => fact.line),
    requireSingleQuestion: false,
    maxChars: REPLY_OUTPUT_MAX_MESSAGE_CHARS,
  })
  if (!out.ok) return { ok: false, rejection: out.detail ?? out.reason }
  if (!replyKindDefersToTeam(guarded.kind) && textPromisesTeamFollowUp(guarded.message)) {
    return { ok: false, rejection: TEAM_PROMISE_WITHOUT_KIND }
  }
  // Com qualquer tipo: quem volta é a equipe (alerta), nunca outra mensagem da IA.
  if (textPromisesOwnFollowUp(guarded.message)) {
    return { ok: false, rejection: OWN_FOLLOW_UP_PROMISE }
  }
  return {
    ok: true,
    text: applyDraftContinuity(guarded.message, opts.context.messages ?? []),
    notes: guarded.notes,
    kind: guarded.kind,
    // Só registo por agora: decidir pelo efeito com estes fatos espera medição (ADR-0020 §5.1).
    factsUsed: guarded.factsUsed,
  }
}

/**
 * Registo de cada saída do redator: o tipo declarado, as chaves dos fatos que diz ter usado e,
 * quando recusada, o motivo. Só códigos e chaves fechadas; nem a pergunta nem a mensagem entram.
 */
export function logRedactorOutput(entry: {
  tenantId: string
  conversationId: string
  jobId: string
  kind: ReplyKind | null
  factsUsed: string[]
  factsSent: string[]
  rejection: string | null
}): void {
  console.log(
    JSON.stringify({
      level: 'info',
      event: 'ai.redactor_output',
      tenantId: entry.tenantId,
      conversationId: entry.conversationId,
      jobId: entry.jobId,
      kind: entry.kind,
      factsUsed: entry.factsUsed.join(','),
      factsUsedCount: entry.factsUsed.length,
      factsSent: entry.factsSent.join(','),
      rejection: entry.rejection,
    }),
  )
}

/** Envia a mensagem aceite do redator e executa o efeito que o `tipo` pede. */
export async function sendRedactorReply(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  input: {
    conversationId: string
    messageId: string
    suggestionId: string
    text: string
    kind: ReplyKind
    /** Texto do turno da cliente, para o veto da despedida por pergunta (DEC-277). */
    turnText: string
    /**
     * ADR-0020 §5.16: o texto foi escrito pelo código (`writeOpenTurnReply`); `map` junta o botão
     * do mapa sem trocar o texto.
     */
    written?: { map: boolean }
  },
): Promise<{ outbox: OutboxRow[]; body: string }> {
  const tenantId = caller.tenantId
  if (input.kind === 'despedida' && !farewellVetoedByQuestion(input.turnText)) {
    const outbox = closeWithFarewell(db, caller, clock, {
      conversationId: input.conversationId,
      messageId: input.messageId,
      timezone: ensureClinicSettings(db, tenantId, clock).timezone || 'America/Sao_Paulo',
      aiSuggestionId: input.suggestionId,
    })
    const body =
      db.get<{ body: string }>(
        `SELECT body FROM messages WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'
         ORDER BY created_at DESC LIMIT 1`,
        tenantId,
        input.conversationId,
      )?.body ?? ''
    return { outbox, body }
  }
  const mapsUrl =
    input.kind === 'localizacao' || input.written?.map
      ? ensureClinicSettings(db, tenantId, clock).googleBusinessUrl.trim()
      : ''
  const body = mapsUrl && !input.written ? locationMapOfferBody(input.conversationId, mapsUrl) : input.text
  const mapChoices = mapsUrl ? locationMapOfferChoices(mapsUrl, db, tenantId, clock) : null
  // Preferência 21/11 (DEC-220): redator → cta_url Abrir agenda (home) quando possível; senão só
  // Equipe (nunca reply Abrir agenda + Equipe). O mapa tem cta próprio.
  const agendaCta = mapChoices
    ? null
    : await agendaHomeCta({ deps, tenantId, conversationId: input.conversationId })
  const buttons = mapChoices || agendaCta ? [] : humanTeamOfferButtons(db, tenantId, clock)
  const sent = sendOutboundMessageOp(
    db,
    caller,
    {
      conversationId: input.conversationId,
      intent: intentWithChoices(
        'resposta',
        body,
        mapChoices ?? (agendaCta ? { link: agendaCta } : { actions: toActions(buttons) }),
      ),
      omitHumanTeamAugment: Boolean(agendaCta || mapChoices?.link),
      clientRequestId: agendaCta
        ? `ai-web-home:${input.messageId}`
        : `ai-reply:${input.suggestionId}`,
      authorClerkUserId: AI_ACTOR_ID,
      authorDisplayName: AI_ACTOR_NAME,
      aiSuggestionId: input.suggestionId,
    },
    clock,
  )
  const defersToTeam = replyKindDefersToTeam(input.kind) || (input.kind === 'localizacao' && !mapsUrl)
  if (defersToTeam) {
    promiseTeamFollowUp(
      db,
      tenantId,
      {
        conversationId: input.conversationId,
        detailText:
          input.kind === 'parcial'
            ? 'A IA respondeu a uma parte e disse que a equipe confirma o resto. A conversa continua aberta à IA.'
            : 'A IA não tinha a resposta e disse que a equipe confirma. A conversa continua aberta à IA.',
        messageId: input.messageId,
      },
      clock,
    )
  }
  return { outbox: sent.outbox, body }
}
