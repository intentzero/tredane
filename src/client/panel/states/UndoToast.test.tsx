import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InlineLoading } from './InlineLoading'
import { TOAST_MS, UndoToast, type ToastState } from './UndoToast'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const toast = (over: Partial<ToastState> = {}): ToastState => ({ id: 1, message: 'Maria foi para Em atendimento.', ...over })

describe('UndoToast (DEC-272)', () => {
  it('anuncia sem roubar o foco e some sozinho', () => {
    const onDismiss = vi.fn()
    render(<UndoToast toast={toast()} onDismiss={onDismiss} />)
    expect(screen.getByRole('status').textContent).toContain('Maria foi para Em atendimento.')
    expect(document.activeElement).toBe(document.body)
    act(() => vi.advanceTimersByTime(TOAST_MS))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('só mostra Desfazer quando a ação se desfaz por inteiro', () => {
    render(<UndoToast toast={toast()} onDismiss={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Desfazer' })).toBeNull()
  })

  it('Desfazer fecha o aviso e desfaz', () => {
    const onUndo = vi.fn()
    const onDismiss = vi.fn()
    render(<UndoToast toast={toast({ onUndo })} onDismiss={onDismiss} />)
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(onDismiss).toHaveBeenCalled()
    expect(onUndo).toHaveBeenCalledTimes(1)
  })

  it('para de contar com o ponteiro ou o foco nele (WCAG 2.2.1)', () => {
    const onDismiss = vi.fn()
    render(<UndoToast toast={toast({ onUndo: () => {} })} onDismiss={onDismiss} />)
    fireEvent.pointerEnter(screen.getByRole('status'))
    act(() => vi.advanceTimersByTime(TOAST_MS * 2))
    expect(onDismiss).not.toHaveBeenCalled()
    fireEvent.pointerLeave(screen.getByRole('status'))
    act(() => vi.advanceTimersByTime(TOAST_MS))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})

describe('InlineLoading', () => {
  it('anuncia o rótulo e esconde o ícone', () => {
    const { container } = render(<InlineLoading label="Carregando horários…" />)
    expect(screen.getByRole('status').textContent).toBe('Carregando horários…')
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })
})
