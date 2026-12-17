import { afterEach, describe, expect, it, vi } from 'vitest'
import { navKind, runNavTransition, sheetScreen } from './navTransition'

describe('navKind (DEC-238)', () => {
  it('aba mais à direita na barra avança para o lado', () => {
    expect(navKind('/c/t1/conversas', '/c/t1/agenda')).toBe('next')
    expect(navKind('/c/t1/inicio', '/c/t1/clinica/servicos')).toBe('next')
  })
  it('aba mais à esquerda na barra recua para o lado', () => {
    expect(navKind('/c/t1/agenda/semana', '/c/t1/conversas')).toBe('prev')
    expect(navKind('/c/t1/conversas/abc', '/c/t1/inicio')).toBe('prev')
  })
  it('área fora da barra ou outra clínica esmaece', () => {
    expect(navKind('/c/t1/conversas', '/c/t1/avisos')).toBe('tab')
    expect(navKind('/c/t1/conversas', '/c/t2/agenda')).toBe('tab')
  })
  it('entrar numa tela mais funda avança', () => {
    expect(navKind('/c/t1/conversas', '/c/t1/conversas/abc')).toBe('forward')
  })
  it('subir um nível volta', () => {
    expect(navKind('/c/t1/clinica/servicos/s1', '/c/t1/clinica/servicos')).toBe('back')
  })
  it('mesma profundidade na mesma área esmaece', () => {
    expect(navKind('/c/t1/conversas/abc', '/c/t1/conversas/def')).toBe('tab')
  })
  it('o mesmo caminho não anima', () => {
    expect(navKind('/c/t1/agenda', '/c/t1/agenda')).toBeNull()
  })
  it('fora de uma clínica esmaece', () => {
    expect(navKind('/clinicas', '/c/t1/conversas')).toBe('tab')
  })
})

describe('telas que sobem como folha (DEC-356)', () => {
  const split = (p: string) => p.split('/').filter(Boolean)
  const FICHAS = ['/c/t1/clientes/k1', '/c/t1/conversas/contato/k1', '/c/t1/conversas/abc/contato']
  const AGENDAR = ['/c/t1/agenda/agendar', '/c/t1/agenda/agendar?date=2026-12-18']
  const ORIGENS = [
    '/c/t1/inicio',
    '/c/t1/conversas',
    '/c/t1/conversas/abc',
    '/c/t1/acompanhamento',
    '/c/t1/acompanhamento/op1',
    '/c/t1/agenda',
    '/c/t1/agenda/semana',
    '/c/t1/agenda/compromisso/a1',
    '/c/t1/clientes',
    '/c/t1/clinica',
    '/c/t1/avisos',
  ]
  const path = (href: string) => href.split('?')[0]!

  it('reconhece a ficha e o Agendar, e mais nada', () => {
    for (const p of FICHAS) expect(sheetScreen(split(p))).toBe('ficha')
    for (const p of AGENDAR) expect(sheetScreen(split(path(p)))).toBe('agendar')
    for (const p of ORIGENS) expect(sheetScreen(split(p))).toBeNull()
    expect(sheetScreen(split('/clinicas'))).toBeNull()
  })

  it('de qualquer tela que não é folha, a ficha e o Agendar sobem; ao voltar, descem', () => {
    for (const from of ORIGENS) {
      for (const to of [...FICHAS, ...AGENDAR.map(path)]) {
        expect(navKind(from, to)).toBe('sheet-up')
        expect(navKind(to, from)).toBe('sheet-down')
      }
    }
  })

  it('o Agendar sobe por cima da ficha e desce de volta a ela', () => {
    for (const ficha of FICHAS) {
      expect(navKind(ficha, '/c/t1/agenda/agendar')).toBe('sheet-up')
      expect(navKind('/c/t1/agenda/agendar', ficha)).toBe('sheet-down')
    }
  })

  it('de uma ficha para outra, ou para outra clínica, não é folha', () => {
    expect(navKind('/c/t1/clientes/k1', '/c/t1/clientes/k2')).toBe('tab')
    expect(navKind('/c/t1/clientes', '/c/t2/clientes/k1')).toBe('tab')
  })

  it('a partir de 768 px a ficha e o Agendar seguem o movimento de antes', () => {
    expect(navKind('/c/t1/clientes', '/c/t1/clientes/k1', { sheets: false })).toBe('forward')
    expect(navKind('/c/t1/conversas/abc/contato', '/c/t1/conversas/abc', { sheets: false })).toBe('back')
    expect(navKind('/c/t1/conversas', '/c/t1/agenda/agendar', { sheets: false })).toBe('next')
  })
})

describe('runNavTransition', () => {
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition
    delete document.documentElement.dataset.nav
    vi.unstubAllGlobals()
  })

  it('sem suporte do navegador, atualiza na hora', () => {
    const update = vi.fn()
    runNavTransition('/c/t1/conversas', '/c/t1/conversas/abc', update)
    expect(update).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.nav).toBeUndefined()
  })

  it('com suporte, marca o tipo e limpa no fim', async () => {
    let finish: () => void = () => {}
    const finished = new Promise<void>((resolve) => {
      finish = resolve
    })
    const start = vi.fn((cb: () => void) => {
      cb()
      return { finished }
    })
    ;(document as { startViewTransition?: unknown }).startViewTransition = start
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const update = vi.fn()
    runNavTransition('/c/t1/conversas', '/c/t1/conversas/abc', update)
    expect(start).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.nav).toBe('forward')
    finish()
    await finished
    await Promise.resolve()
    expect(document.documentElement.dataset.nav).toBeUndefined()
  })

  it('com «reduzir movimento», não abre transição', () => {
    const start = vi.fn()
    ;(document as { startViewTransition?: unknown }).startViewTransition = start
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduced-motion') }))
    const update = vi.fn()
    runNavTransition('/c/t1/conversas', '/c/t1/agenda', update)
    expect(start).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('em tela larga, entrar numa tela não abre transição', () => {
    const start = vi.fn()
    ;(document as { startViewTransition?: unknown }).startViewTransition = start
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width') }))
    const update = vi.fn()
    runNavTransition('/c/t1/conversas', '/c/t1/conversas/abc', update)
    expect(start).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('trocar de aba atualiza na hora, sem View Transition, e a área entra por CSS', () => {
    vi.useFakeTimers()
    const start = vi.fn()
    ;(document as { startViewTransition?: unknown }).startViewTransition = start
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    for (const [from, to, kind] of [
      ['/c/t1/conversas', '/c/t1/agenda', 'next'],
      ['/c/t1/agenda', '/c/t1/inicio', 'prev'],
      ['/c/t1/conversas', '/c/t1/avisos', 'tab'],
    ] as const) {
      const update = vi.fn(() => {
        // A tela nova monta já com o tipo marcado, para a animação de entrada pegar.
        expect(document.documentElement.dataset.nav).toBe(kind)
      })
      runNavTransition(from, to, update)
      expect(update).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(250)
      expect(document.documentElement.dataset.nav).toBeUndefined()
    }
    expect(start).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('no celular, abrir a ficha sobe com View Transition; em tela larga, não', () => {
    const start = vi.fn((cb: () => void) => {
      cb()
      return { finished: new Promise<void>(() => {}) }
    })
    ;(document as { startViewTransition?: unknown }).startViewTransition = start
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    runNavTransition('/c/t1/clientes', '/c/t1/clientes/k1', vi.fn())
    expect(start).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.nav).toBe('sheet-up')

    delete document.documentElement.dataset.nav
    start.mockClear()
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width') }))
    const update = vi.fn()
    runNavTransition('/c/t1/clientes', '/c/t1/clientes/k1', update)
    expect(start).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.nav).toBeUndefined()
  })

  it('dois toques seguidos: o primeiro não apaga a marca do segundo', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    runNavTransition('/c/t1/inicio', '/c/t1/agenda', vi.fn())
    vi.advanceTimersByTime(150)
    runNavTransition('/c/t1/agenda', '/c/t1/clientes', vi.fn())
    vi.advanceTimersByTime(100)
    expect(document.documentElement.dataset.nav).toBe('next')
    vi.advanceTimersByTime(150)
    expect(document.documentElement.dataset.nav).toBeUndefined()
    vi.useRealTimers()
  })
})
