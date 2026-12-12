import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { OtpField, sanitizeOtp } from './OtpField'

function Harness({ isInvalid = false }: { isInvalid?: boolean }) {
  const [code, setCode] = useState('')
  return <OtpField value={code} onChange={setCode} isInvalid={isInvalid} />
}

describe('OtpField (M-09)', () => {
  afterEach(() => cleanup())

  it('um só campo com rótulo, teclado numérico e preenchimento do código', () => {
    render(<Harness />)
    const input = screen.getByLabelText('Código de 6 dígitos')
    expect(input.getAttribute('autocomplete')).toBe('one-time-code')
    expect(input.getAttribute('inputmode')).toBe('numeric')
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
  })

  it('colar «123 456» preenche as seis casas; letras e excesso são descartados', () => {
    const { container } = render(<Harness />)
    const input = screen.getByLabelText('Código de 6 dígitos') as HTMLInputElement
    fireEvent.change(input, { target: { value: '123 456' } })
    expect(input.value).toBe('123456')
    const cells = [...container.querySelectorAll('.panel-otp-cell')].map((c) => c.textContent)
    expect(cells).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(sanitizeOtp('ab12-34 5678')).toBe('123456')
  })

  it('a casa ativa acompanha o próximo dígito só com foco', () => {
    const { container } = render(<Harness />)
    const input = screen.getByLabelText('Código de 6 dígitos')
    expect(container.querySelector('[data-active]')).toBeNull()
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '48' } })
    const cells = [...container.querySelectorAll('.panel-otp-cell')]
    expect(cells.findIndex((c) => c.hasAttribute('data-active'))).toBe(2)
    fireEvent.blur(input)
    expect(container.querySelector('[data-active]')).toBeNull()
  })

  it('tom das casas: a conferir e confirmado (DEC-281)', () => {
    const { container, rerender } = render(<OtpField value="482915" onChange={() => {}} />)
    expect(container.querySelector('.panel-otp-field')?.hasAttribute('data-tone')).toBe(false)
    fireEvent.focus(screen.getByLabelText('Código de 6 dígitos'))
    expect(container.querySelector('[data-active]')).toBeTruthy()
    rerender(<OtpField value="482915" onChange={() => {}} tone="checking" />)
    expect(container.querySelector('.panel-otp-field[data-tone="checking"]')).toBeTruthy()
    // A conferir, nenhuma casa fica marcada como a próxima.
    expect(container.querySelector('[data-active]')).toBeNull()
    rerender(<OtpField value="482915" onChange={() => {}} tone="ok" isDisabled />)
    expect(container.querySelector('.panel-otp-field[data-tone="ok"]')).toBeTruthy()
  })

  it('erro marca o campo como inválido', () => {
    const { container } = render(<Harness isInvalid />)
    expect(screen.getByLabelText('Código de 6 dígitos').getAttribute('aria-invalid')).toBe('true')
    expect(container.querySelector('.panel-otp-field[data-invalid]')).toBeTruthy()
  })
})
