// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgendaAppointmentItem, AgendaProfessionalAvailability } from '../../api'
import { AgendaEmptyDay } from './EmptyDay'

const TZ = 'America/Sao_Paulo'
const DAY = '2026-12-19'
const at = (date: number, h: number, m = 0) => Date.UTC(2026, 11, date, h + 3, m)

const availability: AgendaProfessionalAvailability[] = [
  {
    professionalId: 'p_ana',
    professionalName: 'Ana',
    days: [
      {
        date: DAY,
        openMinutes: 540,
        busyMinutes: 0,
        windows: [{ startsAt: at(19, 9), endsAt: at(19, 18) }],
        free: [{ startsAt: at(19, 9), endsAt: at(19, 18) }],
        blocks: [],
      },
    ],
  },
]

const next = {
  id: 'a1',
  serviceId: 's1',
  serviceName: 'Limpeza de pele',
  professionalId: 'p_ana',
  professionalName: 'Ana',
  roomResourceId: null,
  roomResourceName: null,
  startsAt: at(22, 9, 30),
  endsAt: at(22, 10, 30),
  occupiesUntil: at(22, 10, 30),
  status: 'confirmed',
  contactLabel: 'Marina Alves',
  contactId: null,
  conversationId: null,
  opportunityId: null,
  version: 1,
  changeReason: null,
} satisfies AgendaAppointmentItem

afterEach(cleanup)

describe('AgendaEmptyDay (DEC-387)', () => {
  it('«Próximo horário» diz quando, com quem e leva ao dia dele', () => {
    const onOpenDay = vi.fn()
    render(
      <AgendaEmptyDay day={DAY} today={DAY} now={at(19, 13)} timezone={TZ} availability={availability} next={next} onOpenDay={onOpenDay} />,
    )
    const card = screen.getByRole('button', { name: /Próximo horário/ })
    expect(card.textContent).toContain('ter, 22 dez · 9h30')
    expect(card.textContent).toContain('Marina Alves · Limpeza de pele · com Ana')
    fireEvent.click(card)
    expect(onOpenDay).toHaveBeenCalledWith('2026-12-22')
  })

  it('sem próximo horário, sem cartão; o resto continua', () => {
    render(<AgendaEmptyDay day={DAY} today={DAY} now={at(19, 13)} timezone={TZ} availability={availability} next={null} onOpenDay={() => {}} />)
    expect(screen.queryByRole('button', { name: /Próximo horário/ })).toBeNull()
    expect(screen.getByText('5 h livres até às 18h.')).toBeTruthy()
    expect(screen.getByText('9h às 18h · 5 h livres')).toBeTruthy()
  })

  it('dia fechado e dia passado não falam de livres nem de quem atende', () => {
    const { rerender } = render(
      <AgendaEmptyDay day="2026-12-20" today={DAY} now={at(19, 13)} timezone={TZ} availability={[{ ...availability[0]!, days: [{ ...availability[0]!.days[0]!, date: '2026-12-20', openMinutes: 0, windows: [], free: [] }] }]} />,
    )
    expect(screen.getByText('Sem expediente neste dia.')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Quem atende' })).toBeNull()
    rerender(<AgendaEmptyDay day={DAY} today="2026-12-20" now={at(20, 10)} timezone={TZ} availability={availability} />)
    expect(screen.getByText('Nenhum horário neste dia.')).toBeTruthy()
    expect(screen.queryByText(/livres/)).toBeNull()
  })
})
