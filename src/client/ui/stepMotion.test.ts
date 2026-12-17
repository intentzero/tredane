import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { stepEntry, tokenMs, useContentEntry, useDetailEntry, useStepEntry, type StepRank } from './stepMotion'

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

describe('useContentEntry (DEC-356)', () => {
  it('anima só quando o conteúdo chega depois do carregando', () => {
    const { result, rerender } = renderHook(({ ready }) => useContentEntry(ready), {
      initialProps: { ready: false },
    })
    expect(result.current).toBe(false)
    rerender({ ready: true })
    expect(result.current).toBe(true)
    rerender({ ready: true })
    expect(result.current).toBe(true)
  })

  it('não anima quando o conteúdo já estava lá ao montar', () => {
    const { result, rerender } = renderHook(({ ready }) => useContentEntry(ready), {
      initialProps: { ready: true },
    })
    expect(result.current).toBe(false)
    rerender({ ready: true })
    expect(result.current).toBe(false)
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

describe('Folhas e telas que sobem (DEC-356)', () => {
  const panel = readFileSync(join(__dirname, 'panel.css'), 'utf8')
  const ANIMATED = ['panel-sheet', 'conversas-agendar-sheet', 'block-contact-dialog', 'people-search']
  /** Não sobem de baixo: o visor da foto abre por cima da tela inteira. */
  const NOT_A_SHEET = ['ic-photo-viewer']

  function tsxFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) return tsxFiles(p)
      return p.endsWith('.tsx') && !p.endsWith('.test.tsx') ? [p] : []
    })
  }

  it('toda folha modal do painel leva uma classe que sobe e desce', () => {
    const missing: string[] = []
    let seen = 0
    for (const file of tsxFiles(join(__dirname, '..', 'panel'))) {
      const src = readFileSync(file, 'utf8')
      if (!src.includes('<ModalOverlay')) continue
      for (const m of src.matchAll(/<Dialog\b[^>]*?className="([^"]*)"/gs)) {
        // Um Dialog dentro de um Popover (menu do desktop) não é folha.
        const before = src.slice(0, m.index)
        if (before.lastIndexOf('<Popover') > before.lastIndexOf('</Popover>')) continue
        seen++
        const classes = m[1]!.split(/\s+/)
        if (classes.some((c) => ANIMATED.includes(c) || NOT_A_SHEET.includes(c))) continue
        missing.push(`${file.split('/panel/')[1]}: ${m[1]}`)
      }
    }
    expect(seen).toBeGreaterThan(20)
    expect(missing).toEqual([])
  })

  it('a folha entra com o tempo e a curva da folha e sai no tempo slow', () => {
    expect(panel).toMatch(/\.people-search \{\s*animation: panel-sheet-in var\(--panel-sheet-duration, var\(--motion-duration-sheet\)\) var\(--motion-easing-sheet\)/)
    expect(panel).toMatch(/\[data-exiting\] :is\(\.panel-sheet[^)]*\) \{\s*animation: panel-sheet-out var\(--motion-duration-slow\) var\(--motion-easing-sheet\)/)
    // O fundo e a folha saem no mesmo tempo: o React Aria desmonta no fim da animação do fundo.
    expect(panel).toMatch(/\.people-search-overlay\)\[data-exiting\] \{[^}]*panel-overlay-out var\(--motion-duration-slow\)/)
  })

  it('a ficha e o Agendar sobem e descem com View Transition', () => {
    expect(panel).toMatch(/\[data-nav='sheet-up'\]::view-transition-new\(root\) \{\s*animation: panel-sheet-in var\(--motion-duration-sheet\)/)
    expect(panel).toMatch(/\[data-nav='sheet-down'\]::view-transition-old\(root\) \{[^}]*panel-sheet-out var\(--motion-duration-slow\)/)
  })

  it('o conteúdo que chega usa só fill backwards e desliga com «reduzir movimento»', () => {
    expect(panel).toMatch(/\[data-content-entry\] \{\s*animation: [^;]*backwards;/)
    const reduced = [...panel.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n')
    expect(reduced).toContain('[data-content-entry]')
  })
})
