// @vitest-environment jsdom
/**
 * DEC-333 — na Semana a pílula de «agora» cabe na coluna das horas e a linha atravessa os dias.
 * Antes a linha só existia na coluna de hoje (sumia com hoje fora de vista) e, no celular,
 * a pílula (~44 px) não cabia na coluna de 40 px.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AgendaWeekGrid, NOW_PILL_GUTTER } from './AgendaWeekGrid'

const TZ = 'America/Sao_Paulo'
const TODAY = '2026-12-15'
const DAYS = ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']
/** 15/12/2026 às 16:01 em São Paulo. */
const NOW = Date.UTC(2026, 11, 15, 19, 1, 0)

afterEach(cleanup)

function grid(compact: boolean, now = NOW) {
  return (
    <AgendaWeekGrid
      weekDays={DAYS}
      today={TODAY}
      timezone={TZ}
      now={now}
      byDay={new Map()}
      availability={undefined}
      professionals={[]}
      selected={[]}
      range={{ startHour: 8, endHour: 19 }}
      onOpen={() => {}}
      onOpenDay={() => {}}
      compact={compact}
    />
  )
}

describe('DEC-333 — «agora» na Semana', () => {
  it('a coluna das horas nunca é mais estreita que a pílula, no celular e no tablet', () => {
    for (const compact of [true, false]) {
      const { container } = render(grid(compact))
      const style = (container.querySelector('.agenda-wgrid') as HTMLElement).style
      expect(parseFloat(style.getPropertyValue('--agenda-gutter'))).toBeGreaterThanOrEqual(NOW_PILL_GUTTER)
      cleanup()
    }
  })

  it('a largura mínima cobre «00:00» a «23:59» na legenda do token, com folga dentro e fora da pílula', () => {
    const tokens = readFileSync(resolve(__dirname, '../../../ui/tokens.css'), 'utf8')
    const caption = Number(/--font-size-caption:\s*(\d+(?:\.\d+)?)px/.exec(tokens)?.[1])
    expect(caption).toBeGreaterThan(0)
    // Quatro algarismos tabulares (~0,56 em) e dois-pontos (~0,25 em), arredondado para cima: 2,6 em.
    expect(NOW_PILL_GUTTER).toBeGreaterThanOrEqual(Math.ceil(caption * 2.6 + 2 * 4 + 2 * 2))
  })

  it('a linha de «agora» está em todos os dias à vista: sólida em hoje, tracejada nos outros', () => {
    const { container } = render(grid(false))
    const cols = [...container.querySelectorAll('.agenda-wgrid-col')]
    expect(cols).toHaveLength(DAYS.length)
    for (const col of cols) {
      const line = col.querySelector('.agenda-wgrid-now')
      expect(line).not.toBeNull()
      expect(line!.classList.contains('agenda-wgrid-now--today')).toBe(col.classList.contains('agenda-wgrid-col--today'))
    }
    expect(container.querySelector('.agenda-wgrid-now-pill')?.textContent).toBe('16:01')
  })

  it('fora do expediente à vista não há linha nem pílula', () => {
    const { container } = render(grid(false, Date.UTC(2026, 11, 15, 10, 0, 0)))
    expect(container.querySelector('.agenda-wgrid-now')).toBeNull()
    expect(container.querySelector('.agenda-wgrid-now-pill')).toBeNull()
  })

  it('dias sem horário a partir de hoje levam o boneco da data, escondido dos leitores', () => {
    const { container } = render(grid(true))
    const motifs = [...container.querySelectorAll('.agenda-wgrid-motif')]
    expect(motifs).toHaveLength(DAYS.length)
    for (const m of motifs) expect(m.getAttribute('aria-hidden')).toBe('true')
  })
})
