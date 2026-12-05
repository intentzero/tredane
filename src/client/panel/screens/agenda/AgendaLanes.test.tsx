// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgendaLanes } from './AgendaLanes'

const pros = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Pro ${i + 1}` }))

function renderLanes(n: number, selectedId: string | null = null) {
  const onPick = vi.fn()
  const view = render(
    <AgendaLanes
      professionals={pros(n)}
      lanes={new Map()}
      selectedId={selectedId}
      onPick={onPick}
      collapsed={false}
      onToggleCollapsed={() => {}}
      countOf={() => 0}
      startHour={8}
      endHour={19}
    />,
  )
  return { ...view, onPick }
}

const laneNames = () => screen.getAllByRole('button', { name: /^Pro \d+, 0 horários/ }).map((b) => b.getAttribute('aria-label'))

afterEach(cleanup)

describe('AgendaLanes — mais de 5 profissionais (DEC-235)', () => {
  it('com 5 mostra todas e não há «Mais»', () => {
    renderLanes(5)
    expect(laneNames()).toHaveLength(5)
    expect(screen.queryByRole('button', { name: /^Mais / })).toBeNull()
  })

  it('com 7 mostra as 4 primeiras; «Mais 3 profissionais» abre e «Mostrar menos» volta', () => {
    renderLanes(7)
    expect(laneNames()).toEqual(['Pro 1, 0 horários', 'Pro 2, 0 horários', 'Pro 3, 0 horários', 'Pro 4, 0 horários'])
    const more = screen.getByRole('button', { name: 'Mais 3 profissionais' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(laneNames()).toHaveLength(7)
    const less = screen.getByRole('button', { name: 'Mostrar menos' })
    expect(less.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(less)
    expect(laneNames()).toHaveLength(4)
  })

  it('com 6 oferece «Mais 2 profissionais»', () => {
    renderLanes(6)
    expect(screen.getByRole('button', { name: 'Mais 2 profissionais' })).toBeTruthy()
  })

  it('profissional escolhida entre as escondidas: abre sozinha e não oferece «Mostrar menos»', () => {
    renderLanes(7, 'p6')
    expect(laneNames()).toHaveLength(7)
    expect(screen.getByRole('button', { name: 'Pro 6, 0 horários' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByRole('button', { name: 'Mostrar menos' })).toBeNull()
  })
})
