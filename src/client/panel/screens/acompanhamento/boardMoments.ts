import type { OpportunityStage, PipelineOpportunity } from '../../api'

/**
 * DEC-305 (Paulo, 13/12/2026): sinais visuais do quadro largo.
 *
 * - Atividade: o cartão de Novo contato ou Em atendimento cuja conversa teve mensagem há pouco
 *   «respira». O painel não sabe se alguém está a escrever (a API oficial do WhatsApp não o
 *   avisa); só sabe a hora da última interação, e é essa que conta.
 * - Momento: quando um cartão entra em Agendado (celebra) ou em Perdido (assenta em cinza).
 *   Só uma vez por entrada na coluna, nesta aba, venha do arrastar, do menu, do Agendar ou de
 *   outra pessoa em tempo real.
 */

/** Mensagem há menos disto conta como conversa ativa. */
export const ACTIVE_WINDOW_MS = 2 * 60 * 1000
/** Entrada na coluna há menos disto ainda merece o momento (ex.: ao voltar do Agendar). */
export const MOMENT_WINDOW_MS = 90 * 1000
/** Quanto tempo o cartão fica marcado com o momento (o CSS anima dentro disto). */
export const MOMENT_HOLD_MS = 1800

export type BoardMoment = 'won' | 'lost'

export function momentFor(stage: string): BoardMoment | null {
  if (stage === 'agendado') return 'won'
  if (stage === 'perdido') return 'lost'
  return null
}

export function isActiveNow(card: PipelineOpportunity, now: number): boolean {
  if (card.stage !== 'novo_contato' && card.stage !== 'em_atendimento') return false
  if (card.cardKind === 'open_attendance') return false
  const at = card.lastInteractionAt
  return at != null && at <= now + 5_000 && now - at <= ACTIVE_WINDOW_MS
}

/**
 * Entradas já celebradas nesta aba: `chave:etapa` → hora. Vive no módulo para sobreviver à
 * troca de tela (ir ao Agendar e voltar não repete nem perde o momento).
 */
const seen = new Map<string, number>()

function seenKey(key: string, stage: string) {
  return `${key}:${stage}`
}

/** Marca a entrada como vista; devolve false se já tinha sido vista há pouco. */
export function claimMoment(key: string, stage: string, now: number): boolean {
  for (const [k, at] of seen) if (now - at > MOMENT_WINDOW_MS * 2) seen.delete(k)
  const k = seenKey(key, stage)
  if (seen.has(k)) return false
  seen.set(k, now)
  return true
}

/** Cartões que entraram há pouco em Agendado ou Perdido e ainda não tiveram o momento. */
export function recentEntries(
  byStage: Partial<Record<OpportunityStage, PipelineOpportunity[]>>,
  now: number,
): Array<{ key: string; moment: BoardMoment }> {
  const out: Array<{ key: string; moment: BoardMoment }> = []
  for (const stage of ['agendado', 'perdido'] as const) {
    const moment = momentFor(stage)!
    for (const card of byStage[stage] ?? []) {
      if (card.cardKind === 'open_attendance') continue
      const entered = card.stageEnteredAt
      if (entered == null || now - entered > MOMENT_WINDOW_MS || entered > now + 5_000) continue
      const key = card.boardKey ?? card.id
      if (claimMoment(key, stage, now)) out.push({ key, moment })
    }
  }
  return out
}

/** Só para testes. */
export function resetMomentsForTest() {
  seen.clear()
}

/** Confete: posições fixas (nada aleatório, o desenho é igual em cada vez e nos testes). */
export const CONFETTI: ReadonlyArray<{ dx: number; dy: number; r: number }> = Array.from({ length: 22 }, (_, i) => {
  const a = (Math.PI * 2 * i) / 22
  const dist = 70 + ((i * 37) % 50)
  return { dx: Math.round(Math.cos(a) * dist), dy: Math.round(Math.sin(a) * dist * 0.75 + 18), r: (i * 47) % 360 }
})

export const DUST: ReadonlyArray<{ x: number; dx: number }> = [
  { x: 12, dx: -14 },
  { x: 30, dx: -10 },
  { x: 46, dx: -4 },
  { x: 58, dx: 6 },
  { x: 72, dx: 10 },
  { x: 88, dx: 14 },
]
