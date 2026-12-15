import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { stepEntry, tokenMs, useDetailEntry, useStepEntry, type StepRank } from './stepMotion'

/*
 * DEC-324: movimento de passo e de coluna de detalhe. A direção vem da profundidade da vista,
 * nunca de cada tela decidir o seu lado; o CSS só lê `data-step-entry`.
 */

const RANK: StepRank = { ficha: 0, cliente: 1, servico: 2, zonas: 3, quando: 4, revisar: 5 }

describe('stepEntry', () => {
  it('avança pela direita e volta pela esquerda, em qualquer par de vistas do mapa', () => {
    const views = Object.keys(RANK)
    for (const from of views) {
      for (const to of views) {
        const got = stepEntry(RANK, from, to)
        if (from === to) expect(got).toBeNull()
        else expect(got).toBe(RANK[to]! > RANK[from]! ? 'forward' : 'back')
      }
    }
  })

  it('não anima na primeira vista, fora do mapa nem entre vistas da mesma profundidade', () => {
    expect(stepEntry(RANK, null, 'cliente')).toBeNull()
    expect(stepEntry(RANK, 'loading', 'cliente')).toBeNull()
    expect(stepEntry(RANK, 'cliente', 'erro')).toBeNull()
    expect(stepEntry({ details: 1, booking: 1 }, 'details', 'booking')).toBeNull()
  })
})

describe('useStepEntry', () => {
  it('fica estável enquanto a vista não muda e muda só quando ela muda', () => {
    const { result, rerender } = renderHook(({ view }) => useStepEntry(view, RANK), {
      initialProps: { view: 'ficha' },
    })
    expect(result.current).toBeNull()
    rerender({ view: 'servico' })
    expect(result.current).toBe('forward')
    rerender({ view: 'servico' })
    expect(result.current).toBe('forward')
    rerender({ view: 'cliente' })
    expect(result.current).toBe('back')
  })
})

describe('tokenMs', () => {
  it('lê ms e s e cai no valor de reserva sem token', () => {
    expect(tokenMs(' 220ms', 0)).toBe(220)
    expect(tokenMs('0.12s', 0)).toBe(120)
    expect(tokenMs('', 220)).toBe(220)
    expect(tokenMs('rápido', 220)).toBe(220)
  })
})

describe('useDetailEntry', () => {
  function setup(fromEmpty?: boolean) {
    const animate = vi.fn()
    const el = { animate } as unknown as HTMLElement
    const ref = { current: el }
    const view = renderHook(({ id }) => useDetailEntry(ref, id, fromEmpty === undefined ? {} : { fromEmpty }), {
      initialProps: { id: null as string | null },
    })
    return { animate, ...view }
  }

  it('anima ao trocar de item, não na montagem nem ao esvaziar', () => {
    const { animate, rerender } = setup()
    expect(animate).not.toHaveBeenCalled()
    rerender({ id: 'a' })
    expect(animate).toHaveBeenCalledTimes(1)
    rerender({ id: 'a' })
    expect(animate).toHaveBeenCalledTimes(1)
    rerender({ id: 'b' })
    expect(animate).toHaveBeenCalledTimes(2)
    rerender({ id: null })
    expect(animate).toHaveBeenCalledTimes(2)
  })

  it('com fromEmpty: false, o painel que abre não anima duas vezes', () => {
    const { animate, rerender } = setup(false)
    rerender({ id: 'a' })
    expect(animate).not.toHaveBeenCalled()
    rerender({ id: 'b' })
    expect(animate).toHaveBeenCalledTimes(1)
  })
})

describe('CSS do movimento (DEC-324)', () => {
  const panel = readFileSync(join(__dirname, 'panel.css'), 'utf8')
  const clientweb = readFileSync(join(__dirname, '..', 'clientweb', 'clientweb.css'), 'utf8')

  it('o passo usa só fill backwards: depois da entrada nada fica com transform preso', () => {
    for (const css of [panel, clientweb]) {
      const rules = css.match(/\[data-step-entry='(forward|back)'\]\s*\{[^}]*\}/g) ?? []
      expect(rules.length).toBe(2)
      for (const r of rules) expect(r).toMatch(/backwards;/)
    }
  })

  it('«reduzir movimento» desliga passos, folhas e fundos', () => {
    const reduced = [...panel.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n')
    for (const sel of ['[data-step-entry]', '.panel-sheet', '.people-search-overlay', '[data-exiting]']) {
      expect(reduced).toContain(sel)
    }
    expect(clientweb).toMatch(/prefers-reduced-motion: reduce\) \{[^}]*\[data-step-entry\][^}]*animation: none/)
  })
})
