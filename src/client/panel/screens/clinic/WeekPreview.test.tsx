import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { weekFromShape } from './clinicHours'
import { previewRange, WeekPreview } from './WeekPreview'

afterEach(cleanup)

const shape = { open: true, start: 9 * 60, end: 18 * 60, pause: { start: 12 * 60, end: 13 * 60 } }

describe('a semana desenhada no passo «Horário» (DEC-381)', () => {
  it('a janela vai da primeira abertura ao último fecho, em horas cheias', () => {
    expect(previewRange({ 1: [{ startMinute: 510, endMinute: 1050 }] })).toEqual({ from: 480, to: 1080 })
    expect(previewRange({})).toEqual({ from: 480, to: 1080 })
  })

  it('uma barra por faixa: a pausa parte o dia em duas; dia fechado não tem barra', () => {
    const week = weekFromShape([1, 2, 3], shape)
    const { container } = render(<WeekPreview week={week} />)
    const days = [...container.querySelectorAll('.week-preview-day')]
    expect(days).toHaveLength(7)
    expect(days.map((d) => d.querySelectorAll('.week-preview-bar').length)).toEqual([2, 2, 2, 0, 0, 0, 0])
    expect(days.map((d) => d.getAttribute('data-open'))).toEqual(['true', 'true', 'true', null, null, null, null])
  })

  // Propriedade: nenhuma barra sai do trilho, para qualquer abertura e fecho em meias horas.
  it('nenhuma barra sai do trilho', () => {
    for (let start = 6 * 60; start <= 12 * 60; start += 90) {
      for (let end = start + 120; end <= 22 * 60; end += 150) {
        const { container, unmount } = render(
          <WeekPreview week={{ 1: [{ startMinute: start, endMinute: end }] }} />,
        )
        const bar = container.querySelector<HTMLElement>('.week-preview-bar')!
        const top = parseFloat(bar.style.top)
        const height = parseFloat(bar.style.height)
        expect(top).toBeGreaterThanOrEqual(0)
        expect(top + height).toBeLessThanOrEqual(100.0001)
        unmount()
      }
    }
  })

  it('para o leitor de tela é uma imagem com a frase do resumo', () => {
    render(<WeekPreview week={weekFromShape([1, 2, 3, 4, 5], shape)} />)
    expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(/^Seg–sex /)
    cleanup()
    render(<WeekPreview week={{}} />)
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('Nenhum dia aberto')
  })
})
