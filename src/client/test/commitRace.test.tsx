// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { mountAtCommit } from './commitRace'

const flag = () => (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT

describe('mountAtCommit', () => {
  it('devolve o elemento e desmonta de forma idempotente', async () => {
    const before = flag()
    const { el, unmount } = await mountAtCommit(<div className="cr-alvo" />, '.cr-alvo')
    expect(el.isConnected).toBe(true)
    expect(flag()).toBe(before)
    unmount()
    unmount()
    expect(el.isConnected).toBe(false)
  })

  it('com um seletor que nunca aparece, falha depressa e repõe o ambiente do act', async () => {
    const before = flag()
    await expect(mountAtCommit(<div />, '.cr-inexistente')).rejects.toThrow(/não apareceu/)
    expect(flag()).toBe(before)
  })

  // Os dois testes seguintes andam juntos: o primeiro deixa a árvore montada, como numa asserção
  // falhada antes do `unmount()`; o segundo confirma que o `afterEach` do módulo a retirou.
  it('uma árvore que o teste não desmontou (asserção falhada) fica montada até ao fim do teste', async () => {
    const { el } = await mountAtCommit(<div className="cr-sobra" />, '.cr-sobra')
    expect(el.isConnected).toBe(true)
  })

  it('o teste seguinte encontra o documento sem a árvore que ficou montada', () => {
    expect(document.querySelectorAll('.cr-sobra')).toHaveLength(0)
  })
})
