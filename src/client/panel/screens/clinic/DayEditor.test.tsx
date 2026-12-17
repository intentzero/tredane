import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DayEditor } from './DayEditor'
import { onDay } from './format'

// #1473: a legenda do interruptor diz o estado atual e a preposição concorda com o dia.
// Pela DEC-360 o texto passou a «Clientes podem agendar …» / «Ninguém agenda …».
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

  it('a legenda muda quando o interruptor muda', () => {
    render(<DayEditor day={6} value={[]} followers={[]} saving={false} onSave={vi.fn()} />)
    expect(screen.getByText('Ninguém agenda no sábado.')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: 'Sábado: fechada' }))
    expect(screen.getByText('Clientes podem agendar no sábado.')).toBeTruthy()
    expect(screen.queryByText(/Ninguém agenda/)).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Sábado: aberta' }))
    expect(screen.getByText('Ninguém agenda no sábado.')).toBeTruthy()
  })
})
