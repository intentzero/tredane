/**
 * Snapshots mínimos para jobs LLM (DEC-188).
 * Só o que DEC-011/118/120/185 autorizam; cópia imutável no job.
 */
import type { IntentLabel } from '../../ai/intent-classifier'
import type { Clock } from '../../db/clock'
import type { ClinicCaller } from '../envelopes'
import type { ClinicDb } from '../store'
import { buildAiContextPayload } from './context'
import { getBookingFrame } from './schedule-session'
import type { AiAssistDeps } from './types'
import type { TurnContext } from './turn-context'
import type { PauseCandidate } from './human-handoff'
import { servicesCitedInText, type RouteServiceHint } from '../../clientweb/route-intent'
import type { FaqFramingJob, FaqFramingOutput } from './faq-framing'

/** DEC-246: serviço oferecido ao classificador; o id fica no job, ao modelo só vai o nome. */
export type ServiceChoice = { id: string; name: string }

/**
 * Serviços ativos a oferecer ao classificador: só quando o léxico não reconheceu nenhum serviço
 * nem variante no texto (o léxico ganha sempre; DEC-246(2)).
 */
export function serviceChoicesFor(
  services: readonly RouteServiceHint[],
  question: string,
): ServiceChoice[] {
  const active = services.filter((service) => service.active)
  if (active.length === 0) return []
  if (servicesCitedInText(active, question).length > 0) return []
  return active.map((service) => ({ id: service.id, name: service.name }))
}

export type RedactSnapshot = {
  purpose: 'redact'
  conversationId: string
  messageId: string
  question: string
  frameVersion: number
  /** Contexto DEC-120 já montado no DO (Worker não lê SQLite). */
  context: unknown
  computedFacts?: string
  /** DEC-294: `computedFacts` é uma entrada publicada da FAQ (resposta inteira a uma pergunta). */
  computedFactsWhole?: boolean
  /** DEC-221: o Worker classifica a intenção (etiqueta) antes de redigir. */
  classify?: boolean
  /**
   * Só sombra: classificar e logar, sem desviar o redator para o handler fechado.
   * `classify` continua true; o consumer ignora o early-return de intent fechado.
   */
  /** ADR-0020 §5.2: o job voltou ao redator porque esta etiqueta de informação não achou facto. */
  openAfterLabel?: string
  /**
   * ADR-0020 §5.14: o serviço que o classificador escolheu (DEC-246(3)) no turno reaberto, para o
   * handler montar a mesma descrição depois do redator.
   */
  classifierServiceId?: string | null
  classifyShadow?: boolean
  /**
   * ADR-0019 §3.2: pausa que as palavras sugeriram e só a etiqueta `humano` confirma. Sem este
   * campo o classificador nunca pausa; com ele, a falha do classificador pausa (falha segura).
   */
  pauseCandidate?: PauseCandidate
  /**
   * DEC-300: «como termino?» que a pista `sensivel.como_terminar` cedeu ao classificador. Só a
   * etiqueta `impropria` a vence; qualquer outra, a falta de etiqueta ou a falha do caminho mandam a
   * resposta das palavras (`handleHowToEnd`), como antes.
   */
  howToEnd?: boolean
  /**
   * DEC-246(2): serviços ativos oferecidos ao classificador, na ordem enviada. O resultado traz a
   * posição; o DO traduz para o id e volta a validar que o serviço está ativo.
   */
  serviceChoices?: ServiceChoice[]
  /**
   * DEC-295: o turno é a FAQ da clínica e o modelo só escolhe as unidades da entrada e a abertura.
   * Sem classificador nem redator; o DO escreve a resposta e, em qualquer falha, envia a entrada.
   */
  faqFraming?: FaqFramingJob
  /**
   * A cliente tem marcação futura (o mesmo `turn.upcoming` dos handlers). Só o sim/não vai ao
   * classificador: desistir de um serviço é cancelar com marcação e despedida sem ela.
   */
  hasUpcomingVisit?: boolean
}

/**
 * Etiqueta de intenção do classificador LLM; nunca escolhe hora, nunca redige. O serviço só como
 * posição numa lista fechada (DEC-246), validada no DO.
 */
export type IntentModelResult = {
  label: IntentLabel
  raw: string
  confidence: number
  /** DEC-246: posição em `RedactSnapshot.serviceChoices`, ou null. */
  serviceIndex?: number | null
  /** ADR-0020 §5.5: `o_que_e` só com `faq_catalog`; ausente ou null = outro. */
  aspect?: 'o_que_e' | 'outro' | null
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
}

export type RedactModelResult = {
  ok: boolean
  text: string
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  latencyMs: number | null
  code?: string
  /** Estado HTTP do provedor quando a chamada falhou com resposta (só diagnóstico). */
  httpStatus?: number
  /** Só presente quando `snapshot.classify`; registada no resultado do job (origem = LLM). */
  intent?: IntentModelResult | null
  /**
   * Chamadas ao modelo feitas neste job (classificador e redator contam uma cada). O teto diário
   * conta chamadas (#491); sem este campo o job contava sempre uma.
   */
  modelCalls?: number
  /** DEC-295: saída da ferramenta de enquadramento (índices 0); null = falhou ou não validou. */
  faqFraming?: FaqFramingOutput | null
}

/** Chamadas a registar no teto: o que o consumer contou, entre 1 e 2; sem o campo, 1. */
export function modelCallsOf(result: Pick<RedactModelResult, 'modelCalls'>): number {
  const n = result.modelCalls
  if (typeof n !== 'number' || !Number.isInteger(n)) return 1
  return Math.min(2, Math.max(1, n))
}

export function frameVersionOf(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
): number {
  const frame = getBookingFrame(db, tenantId, conversationId)
  return frame?.updatedAt ?? 0
}

export async function buildRedactSnapshot(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  deps: AiAssistDeps,
  input: {
    conversationId: string
    messageId: string
    question: string
    turn?: TurnContext
    computedFacts?: string
    classify?: boolean
    classifyShadow?: boolean
    pauseCandidate?: PauseCandidate
    howToEnd?: boolean
  },
): Promise<RedactSnapshot> {
  const serviceChoices =
    input.classify && input.turn
      ? serviceChoicesFor(input.turn.catalog.services as readonly RouteServiceHint[], input.question)
      : []
  const contextInspection = await buildAiContextPayload(db, caller.tenantId, input.conversationId, {
    clock,
    clinicName: deps.clinicName ?? null,
    skipDebugExcluded: true,
    // Sem freeSlots/queryAvailability — isso estourava CPU do DO no Lab (ca03).
    agendaMode: 'hours',
    ...(input.turn ? { turn: input.turn } : {}),
  })
  return {
    purpose: 'redact',
    conversationId: input.conversationId,
    messageId: input.messageId,
    question: input.question,
    frameVersion: frameVersionOf(db, caller.tenantId, input.conversationId),
    context: contextInspection.payload,
    ...(input.computedFacts ? { computedFacts: input.computedFacts } : {}),
    ...(input.classify ? { classify: true } : {}),
    ...(input.classifyShadow ? { classifyShadow: true } : {}),
    ...(input.pauseCandidate ? { pauseCandidate: input.pauseCandidate } : {}),
    ...(input.howToEnd ? { howToEnd: true } : {}),
    ...(serviceChoices.length > 0 ? { serviceChoices } : {}),
    ...(input.classify && input.turn ? { hasUpcomingVisit: Boolean(input.turn.upcoming) } : {}),
  }
}
