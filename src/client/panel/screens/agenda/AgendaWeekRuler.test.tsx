// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgendaWeekRuler, rulerDays } from './AgendaWeekRuler'

const TODAY = '2026-12-15'
const TZ = 'America/Sao_Paulo'

afterEach(cleanup)

describe('DEC-329 — régua dos dias da Semana', () => {
  it('começa no bloco de sete dias (alinhado a hoje) do primeiro dia à vista', () => {
    expect(rulerDays(TODAY, TODAY, 14, 7)[0]).toBe(TODAY)
    expect(rulerDays('2026-12-20', TODAY, 14, 7)[0]).toBe(TODAY)
    expect(rulerDays('2026-12-23', TODAY, 14, 7)[0]).toBe('2026-12-22')
    // Para trás de hoje também alinha aos blocos de sete.
    expect(rulerDays('2026-12-10', TODAY, 14, 7)[0]).toBe('2026-12-08')
  })

  it('anda com a janela quando os dias à vista passariam do fim da régua', () => {
    // Celular: 7 casas e 3 à vista; o 20 é o 6.º dia do bloco, a régua anda para caber 20–22.
    const days = rulerDays('2026-12-20', TODAY, 7, 3)
    expect(days[0]).toBe('2026-12-16')
    expect(days[6]).toBe('2026-12-22')
  })

  it('marca os dias à vista e leva ao dia tocado', () => {
    const onPick = vi.fn()
    render(<AgendaWeekRuler first="2026-12-17" visible={3} length={7} today={TODAY} timezone={TZ} onPick={onPick} compact />)
    const ruler = screen.getByRole('group', { name: 'Ir para o dia' })
    const on = [...ruler.querySelectorAll('.agenda-ruler-day--on')].map((b) => b.textContent)
    expect(on).toEqual(['17', '18', '19'])
    expect(within(ruler).getByRole('button', { name: /15 de dezembro, hoje/ }).getAttribute('aria-current')).toBe('date')
    fireEvent.click(within(ruler).getByRole('button', { name: /^Segunda, 21 de dezembro$/ }))
    expect(onPick).toHaveBeenCalledWith('2026-12-21')
  })
})
