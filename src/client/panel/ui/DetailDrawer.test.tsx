// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DetailDrawer, useDetailDismiss } from './DetailDrawer'

afterEach(cleanup)

function AutoFocusField() {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return <input ref={ref} aria-label="Nome" />
}

function List({ autoFocus = false }: { autoFocus?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Linha
      </button>
      {open ? (
        <DetailDrawer label="Serviço" onClose={() => setOpen(false)}>
          {autoFocus ? <AutoFocusField /> : <p>Detalhe</p>}
        </DetailDrawer>
      ) : null}
    </>
  )
}

describe('detalhe do desktop (DEC-372 (3))', () => {
  it('gaveta: o foco entra, Esc fecha e o foco volta à linha', () => {
    render(<List />)
    const row = screen.getByRole('button', { name: 'Linha' })
    row.focus()
    fireEvent.click(row)
    const drawer = screen.getByRole('dialog', { name: 'Serviço' })
    expect(document.activeElement).toBe(drawer)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(row)
  })

  it('um campo com foco automático fica com ele, e o foco ainda volta à linha', () => {
    render(<List autoFocus />)
    const row = screen.getByRole('button', { name: 'Linha' })
    row.focus()
    fireEvent.click(row)
    expect(document.activeElement).toBe(screen.getByLabelText('Nome'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.activeElement).toBe(row)
  })

  it('com uma gaveta por cima de uma coluna, Esc fecha só a de cima', () => {
    const closeColumn = vi.fn()
    const closeDrawer = vi.fn()
    function Column({ drawer }: { drawer: boolean }) {
      const ref = useRef<HTMLElement>(null)
      useDetailDismiss(ref, { isOpen: true, onClose: closeColumn })
      return (
        <section ref={ref} tabIndex={-1} aria-label="Ficha">
          {drawer ? <DetailDrawer label="Gaveta" onClose={closeDrawer}>x</DetailDrawer> : null}
        </section>
      )
    }
    const { rerender } = render(<Column drawer />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(closeDrawer).toHaveBeenCalledTimes(1)
    expect(closeColumn).not.toHaveBeenCalled()
    act(() => rerender(<Column drawer={false} />))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(closeColumn).toHaveBeenCalledTimes(1)
  })

  it('um Esc já tratado (folha modal por cima) não fecha o detalhe', () => {
    const onClose = vi.fn()
    render(
      <DetailDrawer label="Serviço" onClose={onClose}>
        x
      </DetailDrawer>,
    )
    const e = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    e.preventDefault()
    window.dispatchEvent(e)
    expect(onClose).not.toHaveBeenCalled()
  })
})
