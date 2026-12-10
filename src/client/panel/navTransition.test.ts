import { afterEach, describe, expect, it, vi } from 'vitest'
import { navKind, runNavTransition } from './navTransition'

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
    expect(navKind('/c/t1/conversas/abc/contato', '/c/t1/conversas/abc')).toBe('back')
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

  it('em tela larga, só a troca de área anima', () => {
    const start = vi.fn((cb: () => void) => {
      cb()
      return { finished: Promise.resolve() }
    })
    ;(document as { startViewTransition?: unknown }).startViewTransition = start
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width') }))
    runNavTransition('/c/t1/conversas', '/c/t1/conversas/abc', vi.fn())
    expect(start).not.toHaveBeenCalled()
    runNavTransition('/c/t1/conversas', '/c/t1/agenda', vi.fn())
    expect(start).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.nav).toBe('next')
  })
})
