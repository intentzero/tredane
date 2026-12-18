/**
 * DEC-332 — estado e frases do cartão «Mensagens em <mês>» (M-126 a M-128).
 *
 * O aviso entra a 80 % das mensagens sem custo (DEC-332 (iii)). O estado «sem cartão» (M-129)
 * entra quando a Meta recusou por pagamento (131042) e nada foi entregue depois (DEC-332 (viii));
 * vale mais do que os outros três.
 */
import type { WhatsappMonthUsage } from '../../../api'
import { formatCount as formatCountBase } from '../../../format/money'

/** A partir desta fração das mensagens sem custo, o cartão avisa. */
export const MONTH_USAGE_WARN_RATIO = 0.8

const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const

export type MonthUsageState = 'calm' | 'near' | 'over' | 'blocked'

export type MonthUsageView = {
  state: MonthUsageState
  /** «dezembro» */
  monthName: string
  /** «1 de janeiro» */
  resetsOn: string
  replies: number
  templates: number
  free: number
  /** Respostas sem custo que ainda faltam (0 quando passou). */
  remaining: number
  /** Respostas acima das sem custo (0 quando não passou). */
  above: number
  /** Parte da barra até às sem custo, 0 a 100. */
  freePct: number
  /** Respostas recusadas pela Meta por pagamento (só no estado `blocked`). */
  undelivered: number
}

export function monthUsageView(u: WhatsappMonthUsage): MonthUsageView {
  const monthIndex = Number(u.month.slice(5, 7)) - 1
  const free = u.freeServiceMessages
  const replies = Math.max(0, u.replies)
  const above = Math.max(0, replies - free)
  const remaining = Math.max(0, free - replies)
  const state: MonthUsageState = u.paymentBlocked
    ? 'blocked'
    : replies > free
      ? 'over'
      : replies >= Math.ceil(free * MONTH_USAGE_WARN_RATIO)
        ? 'near'
        : 'calm'
  const freePct = replies > free ? Math.round((free / replies) * 100) : Math.round((replies / free) * 100)
  return {
    state,
    monthName: MONTHS[monthIndex] ?? '',
    resetsOn: `1 de ${MONTHS[(monthIndex + 1) % 12]}`,
    replies,
    templates: Math.max(0, u.templates),
    free,
    remaining,
    above,
    freePct,
    undelivered: u.paymentBlocked ? Math.max(0, u.undeliveredReplies) : 0,
  }
}

/** Número com ponto de milhar, como no resto do painel (pt-BR). */
export function formatCount(n: number): string {
  return formatCountBase(n)
}

/** «1 aviso automático» / «45 avisos automáticos» */
export function templatesLabel(n: number): string {
  return n === 1 ? '1 aviso automático' : `${formatCount(n)} avisos automáticos`
}

/** «1 resposta sem custo» / «130 respostas sem custo» */
export function repliesWord(n: number): string {
  return n === 1 ? 'resposta' : 'respostas'
}
