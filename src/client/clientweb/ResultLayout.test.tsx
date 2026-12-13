import { cleanup, render, screen } from '@testing-library/react'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FeedbackCard } from './FeedbackCard'
import { ResultLayout } from './ResultLayout'

/*
 * Telas de resultado. A pergunta «Foi fácil?» só existe depois de o servidor responder; antes entrava
 * por cima do botão «Ver minhas marcações» numa tela centrada na altura e empurrava-o no momento do toque
 * (o toque caía numa resposta, que é enviada logo). A classe é «conteúdo que chega depois desloca uma
 * ação»: fecha-se com um só desenho de tela de resultado, em que o que chega depois fica abaixo do botão
 * e a tela é ancorada em cima.
 */
const dir = __dirname

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function precedes(a: Element, b: Element) {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
}

describe('ResultLayout', () => {
  it('o que chega depois fica abaixo do botão, e o conteúdo conhecido acima', () => {
    render(
      <ResultLayout tone="ok" title="Horário marcado" onExit={() => {}} after={<p>pergunta</p>}>
        <p>recibo</p>
      </ResultLayout>,
    )
    const button = screen.getByRole('button', { name: 'Ver minhas marcações' })
    expect(precedes(screen.getByText('recibo'), button)).toBe(true)
    expect(precedes(button, screen.getByText('pergunta'))).toBe(true)
  })

  it('a pergunta «Foi fácil?» aparece depois do botão quando o servidor responde', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ask: true, feedbackId: 'cfb-1', purpose: 'book' }), { status: 200 })),
    )
    render(<ResultLayout tone="ok" title="Horário marcado" onExit={() => {}} after={<FeedbackCard purpose="book" />} />)
    const button = screen.getByRole('button', { name: 'Ver minhas marcações' })
    const question = await screen.findByRole('heading', { name: 'Foi fácil marcar?' })
    expect(precedes(button, question)).toBe(true)
  })

  it('a tela de resultado não é centrada na altura', () => {
    const css = readFileSync(join(dir, 'clientweb.css'), 'utf8')
    const rule = /\.cw-result\s*\{([^}]*)\}/.exec(css)
    expect(rule?.[1]).toMatch(/justify-content:\s*flex-start/)
    const { container } = render(<ResultLayout tone="ok" title="x" onExit={() => {}} />)
    expect(container.querySelector('main')?.className).toBe('cw-main cw-result')
  })
})

describe('telas de resultado da página da cliente', () => {
  const sources = readdirSync(dir)
    .filter((n) => n.endsWith('.tsx') && !n.endsWith('.test.tsx'))
    .map((n) => ({ name: n, src: readFileSync(join(dir, n), 'utf8') }))

  it('nenhuma tela com role="status" é montada fora do ResultLayout', () => {
    const own = sources.filter((f) => /<main[^>]*role="status"/.test(f.src)).map((f) => f.name)
    expect(own).toEqual(['ResultLayout.tsx'])
  })

  it('a pergunta «Foi fácil?» só é usada dentro de `after` ou como filha de ResultScreen', () => {
    const uses: string[] = []
    for (const f of sources) {
      if (f.name === 'FeedbackCard.tsx') continue
      for (const m of f.src.matchAll(/<FeedbackCard\b/g)) {
        const before = f.src.slice(0, m.index)
        const inAfter = before.lastIndexOf('after={') > before.lastIndexOf('\n    >')
        const inResultScreen = before.lastIndexOf('<ResultScreen') > before.lastIndexOf('</ResultScreen>')
        if (!inAfter && !inResultScreen) uses.push(f.name)
      }
    }
    expect(uses).toEqual([])
  })
})
