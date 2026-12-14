import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgendaNoveltyItem } from '../../api'
import { AgendaNewIdsContext, AgendaNoveltiesStrip, NewPill } from './Novelties'

const TZ = 'America/Sao_Paulo'
// Quinta 12/12/2024 14:00 em São Paulo (UTC−3).
const AT = Date.UTC(2024, 11, 12, 17, 0)

function item(over: Partial<AgendaNoveltyItem>): AgendaNoveltyItem {
  return {
    appointmentId: 'a1',
    kind: 'booked',
    occurredAt: AT - 1000,
    startsAt: AT,
    previousStartsAt: null,
    contactLabel: 'Ana',
    serviceName: 'Limpeza de pele',
    ...over,
  }
}

describe('Novidades da agenda (DEC-248(2))', () => {
  afterEach(cleanup)

  it('diz quem fez o quê e quando, nas três mudanças', () => {
    render(
      <AgendaNoveltiesStrip
        timezone={TZ}
        onOpen={() => {}}
        onSeenAll={() => {}}
        items={[
          item({ appointmentId: 'a1' }),
          item({ appointmentId: 'a2', kind: 'rescheduled', contactLabel: 'Bia', previousStartsAt: AT - 86_400_000 }),
          item({ appointmentId: 'a3', kind: 'cancelled', contactLabel: null }),
        ]}
      />,
    )
    expect(screen.getByRole('heading', { name: '3 novidades' })).toBeTruthy()
    expect(screen.getByText('Ana marcou Limpeza de pele')).toBeTruthy()
    expect(screen.getByText('Bia remarcou Limpeza de pele')).toBeTruthy()
    expect(screen.getByText('Uma cliente cancelou Limpeza de pele')).toBeTruthy()
    expect(screen.getByText(/→ quinta 12\/12 às 14:00/)).toBeTruthy()
    expect(screen.getByText('era quinta 12/12 às 14:00')).toBeTruthy()
  })

  it('tocar abre o item; «Marcar como vistas» chama uma vez', () => {
    const onOpen = vi.fn()
    const onSeenAll = vi.fn()
    render(<AgendaNoveltiesStrip timezone={TZ} onOpen={onOpen} onSeenAll={onSeenAll} items={[item({})]} />)
    fireEvent.click(screen.getByText('Ana marcou Limpeza de pele'))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ appointmentId: 'a1' }))
    fireEvent.click(screen.getByText('Marcar como vistas'))
    expect(onSeenAll).toHaveBeenCalledTimes(1)
  })

  it('DEC-315: no celular começa fechada numa etiqueta e abre ao tocar', () => {
    const onSeenAll = vi.fn()
    render(
      <AgendaNoveltiesStrip timezone={TZ} onOpen={() => {}} onSeenAll={onSeenAll} items={[item({})]} collapsible />,
    )
    const toggle = screen.getByRole('button', { name: '1 novidade' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Ana marcou Limpeza de pele')).toBeNull()
    expect(screen.queryByText('Marcar como vistas')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Ana marcou Limpeza de pele')).toBeTruthy()
    fireEvent.click(screen.getByText('Marcar como vistas'))
    expect(onSeenAll).toHaveBeenCalledTimes(1)
  })

  it('sem novidades não ocupa espaço', () => {
    const { container } = render(
      <AgendaNoveltiesStrip timezone={TZ} onOpen={() => {}} onSeenAll={() => {}} items={[]} />,
    )
    expect(container.innerHTML).toBe('')
  })

  it('«Novo» só no cartão cujo id é novo', () => {
    render(
      <AgendaNewIdsContext.Provider value={new Set(['a1'])}>
        <span data-testid="c1"><NewPill id="a1" /></span>
        <span data-testid="c2"><NewPill id="a2" /></span>
      </AgendaNewIdsContext.Provider>,
    )
    expect(screen.getByTestId('c1').textContent).toBe('Novo')
    expect(screen.getByTestId('c2').textContent).toBe('')
  })
})
