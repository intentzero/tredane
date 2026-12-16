import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BirthdayPicker, birthdayDaysIn, formatBirthday } from './BirthdayPicker'

describe('BirthdayPicker (DEC-349)', () => {
  it('fevereiro tem 29 dias sem ano e 28 num ano comum', () => {
    expect(birthdayDaysIn(2, null)).toBe(29)
    expect(birthdayDaysIn(2, 2023)).toBe(28)
    expect(birthdayDaysIn(2, 2024)).toBe(29)
    expect(formatBirthday({ day: 7, month: 3, year: null })).toContain('7')
  })

  it('mês e depois dia; sem ano por defeito', () => {
    const onSave = vi.fn()
    render(<BirthdayPicker value={null} currentYear={2026} onSave={onSave} onCancel={() => {}} />)
    const save = screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'março' }))
    fireEvent.click(screen.getByRole('button', { name: '14 de março' }))
    fireEvent.click(save)
    expect(onSave).toHaveBeenCalledWith({ day: 14, month: 3, year: null })
  })

  it('o ano é opcional e recusa fora de 1900 até ao ano corrente', () => {
    const onSave = vi.fn()
    render(<BirthdayPicker value={{ day: 29, month: 2, year: null }} currentYear={2026} onSave={onSave} />)
    fireEvent.click(screen.getByRole('switch', { name: 'Incluir o ano' }))
    const year = screen.getByLabelText('Ano')
    fireEvent.change(year, { target: { value: '2030' } })
    expect(screen.getByRole('alert').textContent).toContain('1900 a 2026')
    // 29 de fevereiro num ano comum some: não se grava uma data que não existe.
    fireEvent.change(year, { target: { value: '2023' } })
    expect((screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(year, { target: { value: '2024' } })
    fireEvent.click(screen.getByRole('button', { name: '29 de fevereiro' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(onSave).toHaveBeenCalledWith({ day: 29, month: 2, year: 2024 })
  })

  it('com data gravada, «Limpar» apaga', () => {
    const onSave = vi.fn()
    render(<BirthdayPicker value={{ day: 1, month: 1, year: null }} currentYear={2026} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }))
    expect(onSave).toHaveBeenCalledWith(null)
  })
})
