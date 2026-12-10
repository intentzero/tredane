/**
 * Adeus após Terminar (pós-agendamento DEC-086, idle DEC-087, preço T3).
 * **Confirmado** (Paulo, 13/11/2026, America/Sao_Paulo): três frases mais
 * calorosas; uma escolhida ao acaso por resposta.
 *
 * Distinto do acto `acolher_adiamento` (soft-decline mid-funil / DEC-147),
 * que mantém as suas redações próprias.
 */
import { DEFAULT_CLINIC_TIMEZONE } from '../constants'
import { clinicMinuteOfDay } from '../scheduling/timezone'

/** RNG injectável — devolve [0, 1). Por defeito `Math.random`. */
export type TerminarFarewellRng = () => number

/** Índice forçado em testes (null = RNG). */
let forcedFarewellIndexForTests: number | null = null

/**
 * Força a n-ésima frase (módulo 3). `null` restaura o RNG.
 * Só para vitest.
 */
export function setTerminarFarewellIndexForTests(n: number | null): void {
  forcedFarewellIndexForTests = n
}

export type DayPartGreeting = 'Bom dia' | 'Boa tarde' | 'Boa noite'

/**
 * Saudação pelo fuso da clínica (padrão America/Sao_Paulo).
 * 05–11 → Bom dia; 12–17 → Boa tarde; 18–04 → Boa noite.
 */
export function dayPartGreeting(
  timezone: string,
  nowMs: number,
): DayPartGreeting {
  const tz = timezone.trim() || DEFAULT_CLINIC_TIMEZONE
  const hour = Math.floor(clinicMinuteOfDay(tz, nowMs) / 60)
  if (hour >= 5 && hour < 12) return 'Bom dia'
  if (hour >= 12 && hour < 18) return 'Boa tarde'
  return 'Boa noite'
}

export const TERMINAR_FAREWELL_STATIC = [
  'Perfeito. Qualquer coisa, estamos por aqui.',
  'Até lá — se precisar, é só escrever.',
] as const

export function terminarFarewellWithGreeting(greeting: DayPartGreeting): string {
  return `Combinado. ${greeting} e até a sua visita.`
}

/**
 * DEC-254 (Proposto, Paulo 09/12/2026 pediu a correção): sem marcação confirmada futura, o
 * adeus não pode supor uma visita («até a sua visita», «Até lá»). Mesmo tom, sem a visita.
 */
export const TERMINAR_FAREWELL_NO_VISIT_STATIC = [
  'Perfeito. Qualquer coisa, estamos por aqui.',
  'Certo — se precisar, é só escrever.',
] as const

export function terminarFarewellNoVisitWithGreeting(greeting: DayPartGreeting): string {
  return `Combinado. ${greeting} e até breve.`
}

/**
 * Frases possíveis num instante, conforme haja visita marcada. Sem `hasUpcomingVisit`
 * devolve a união (útil em asserts que só sabem que é um adeus).
 */
export function terminarFarewellCandidates(
  timezone: string,
  nowMs: number,
  hasUpcomingVisit?: boolean,
): readonly string[] {
  const greeting = dayPartGreeting(timezone, nowMs)
  const withVisit = [
    TERMINAR_FAREWELL_STATIC[0],
    TERMINAR_FAREWELL_STATIC[1],
    terminarFarewellWithGreeting(greeting),
  ]
  const noVisit = [
    TERMINAR_FAREWELL_NO_VISIT_STATIC[0],
    TERMINAR_FAREWELL_NO_VISIT_STATIC[1],
    terminarFarewellNoVisitWithGreeting(greeting),
  ]
  if (hasUpcomingVisit === true) return withVisit
  if (hasUpcomingVisit === false) return noVisit
  return [...new Set([...withVisit, ...noVisit])]
}

/** Qualquer adeus de Terminar (com ou sem visita) — para asserts de casos L1. */
export const TERMINAR_FAREWELL_ANY_RE =
  /Perfeito\. Qualquer coisa|Até lá|Certo — se precisar|Combinado\. (?:Bom dia|Boa tarde|Boa noite)/

export function isTerminarFarewellBody(
  body: string,
  timezone: string,
  nowMs: number,
): boolean {
  return terminarFarewellCandidates(timezone, nowMs).includes(body)
}

/**
 * Escolhe uma das três frases do conjunto certo (com ou sem visita). `random` injectável (testes); senão Math.random
 * ou o índice forçado por `setTerminarFarewellIndexForTests`.
 */
export function pickTerminarFarewell(input: {
  timezone?: string | null
  nowMs: number
  random?: TerminarFarewellRng
  /**
   * DEC-254: há marcação confirmada futura do contacto? Obrigatório — nenhum adeus escolhe a
   * frase sem saber se pode falar da visita (`conversationHasUpcomingVisit`).
   */
  hasUpcomingVisit: boolean
  /** DEC-254: a frase enviada por último; nunca repetida (INV-08), p. ex. adeus a um «Gratidão!». */
  avoid?: string | null
}): string {
  const timezone = input.timezone?.trim() || DEFAULT_CLINIC_TIMEZONE
  const all = terminarFarewellCandidates(timezone, input.nowMs, input.hasUpcomingVisit)
  const avoid = input.avoid?.trim()
  const candidates = avoid ? all.filter((c) => c !== avoid) : all
  const n = candidates.length
  let idx: number
  if (forcedFarewellIndexForTests != null) {
    idx = ((forcedFarewellIndexForTests % n) + n) % n
  } else {
    const random = input.random ?? Math.random
    const r = random()
    idx = Math.min(n - 1, Math.max(0, Math.floor(r * n)))
  }
  return candidates[idx]!
}
