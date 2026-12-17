import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DayEditor, onDay, openCaption } from './DayEditor'

describe('DayEditor — legenda do interruptor', () => {
  it('a preposição concorda com cada dia da semana', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(onDay)).toEqual([
      'na segunda',
      'na terça',
      'na quarta',
      'na quinta',
      'na sexta',
      'no sábado',
      'no domingo',
    ])
  })

  it('diz o estado atual nos dois sentidos, em todos os dias', () => {
    for (let day = 1; day <= 7; day++) {
      expect(openCaption(day, false)).toBe(`Desligado, ninguém agenda ${onDay(day)}.`)
      expect(openCaption(day, true)).toBe(`Ligado, a clínica atende ${onDay(day)} nas faixas abaixo.`)
    }
  })

  it('a legenda muda quando o interruptor muda', () => {
    render(<DayEditor day={6} value={[]} followers={[]} onCancel={vi.fn()} onApply={vi.fn()} />)
    expect(screen.getByText('Desligado, ninguém agenda no sábado.')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: 'Sábado: fechado' }))
    expect(screen.getByText('Ligado, a clínica atende no sábado nas faixas abaixo.')).toBeTruthy()
    expect(screen.queryByText(/Desligado/)).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Sábado: aberto' }))
    expect(screen.getByText('Desligado, ninguém agenda no sábado.')).toBeTruthy()
  })
})
