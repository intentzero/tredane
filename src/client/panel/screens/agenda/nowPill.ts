/**
 * Régua das horas com a pílula de «agora» (Dia em linhas e Semana em grade).
 *
 * A pílula diz a hora exata e fica na própria régua; o rótulo de hora cheia que ela
 * taparia não se escreve, em vez de os dois se desenharem um por cima do outro.
 * Vale para qualquer hora e qualquer largura da hora: a conta é feita em píxeis.
 */
export interface RulerGeometry {
  /** Píxeis por minuto na régua (largura ou altura da hora ÷ 60). */
  pxPerMin: number
  /** Onde o rótulo começa e acaba, em píxeis a contar da posição da hora cheia. */
  label: { from: number; to: number }
  /** Meia extensão da pílula, centrada em «agora», em píxeis. */
  pillHalf: number
  /** Folga mínima entre a pílula e um rótulo. */
  gap?: number
}

/** Horas cheias cujo rótulo a pílula de «agora» taparia; sem «agora» à vista, nenhuma. */
export function hoursUnderNowPill(hours: readonly number[], nowMin: number | null, geo: RulerGeometry): Set<number> {
  const hidden = new Set<number>()
  if (nowMin == null) return hidden
  const gap = geo.gap ?? 4
  for (const h of hours) {
    // Posição do rótulo relativa a «agora».
    const at = (h * 60 - nowMin) * geo.pxPerMin
    if (at + geo.label.from < geo.pillHalf + gap && at + geo.label.to > -geo.pillHalf - gap) hidden.add(h)
  }
  return hidden
}

/** Régua horizontal do Dia em linhas: «08:00» com 4 px à esquerda, pílula de ~46 px. */
export const DAY_TEAM_RULER = { label: { from: 0, to: 40 }, pillHalf: 24 } as const

/** Régua vertical da Semana em grade: rótulo de 16 px a 4 px da linha, pílula de ~18 px. */
export const WEEK_GRID_RULER = { label: { from: 4, to: 20 }, pillHalf: 10 } as const
