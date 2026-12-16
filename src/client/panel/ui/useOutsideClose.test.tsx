// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useOutsideClose } from './useOutsideClose'

afterEach(cleanup)

function Harness({ onClose, enabled = true }: { onClose: () => void; enabled?: boolean }) {
  const ref = useRef<HTMLElement | null>(null)
  useOutsideClose(ref, onClose, enabled)
  return (
    <>
      <div data-testid="vazio">área vazia</div>
      <button type="button">Outro item</button>
      <div role="row">Linha</div>
      <div role="listbox">Opções</div>
      <aside ref={ref}>
        <button type="button">Dentro</button>
      </aside>
    </>
  )
}

describe('useOutsideClose', () => {
  it('fecha com clique em área vazia fora do painel', () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    fireEvent.pointerDown(screen.getByTestId('vazio'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('não fecha ao clicar dentro do painel', () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Dentro' }))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('não fecha ao clicar em outro item, botão ou lista flutuante (o item abre o seu detalhe)', () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outro item' }))
    fireEvent.pointerDown(screen.getByRole('row'))
    fireEvent.pointerDown(screen.getByRole('listbox'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('desativado, não escuta', () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} enabled={false} />)
    fireEvent.pointerDown(screen.getByTestId('vazio'))
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('painéis laterais (CSS)', () => {
  const css = readFileSync(join(__dirname, '../../ui/panel.css'), 'utf8')

  it.each([
    '\\.conversas-3col > \\.conversas-3col-contact',
    '\\.acomp-panel,\\s*\\.agenda-panel,\\s*\\.clinic-panel',
  ])('%s é fixo, do topo ao fundo da janela', (sel) => {
    const body = css.match(new RegExp(`${sel}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
    expect(body).toMatch(/position:\s*fixed/)
    expect(body).toMatch(/top:\s*0/)
    expect(body).toMatch(/bottom:\s*0/)
  })

  it('o conteúdo ao lado não é empurrado quando o painel abre', () => {
    expect(css).not.toMatch(/data-contact='open'\]\s*\.conversas-3col-thread/)
    expect(css).not.toMatch(/data-panel='open'\]\s*\.acomp-wide-(board|bar)/)
  })

  it('DEC-344: o Agendar das Conversas é coluna ao lado da conversa (empurra, não tapa o Enviar)', () => {
    const body = css.match(/\.conversas-3col > \.conversas-3col-agendar\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(body).not.toMatch(/position:\s*fixed/)
    expect(body).toMatch(/grid-column:\s*2/)
    expect(css).toMatch(
      /\.conversas-3col:not\(\.conversas-3col--drawer\)\[data-agendar='open'\]\s*\{\s*grid-template-columns:\s*minmax\(var\(--conversas-thread-min\),\s*1fr\)\s+420px/,
    )
    expect(css).toMatch(/\[data-agendar='open'\] > \.conversas-3col-list\s*\{\s*display:\s*none/)
  })

  it('a ficha do contato só abre aberta onde é coluna (por cima tapava o Enviar)', async () => {
    const { CONTACT_INLINE_QUERY } = await import('../screens/inbox/ConversasArea')
    const opensAt = Number(CONTACT_INLINE_QUERY.match(/min-width:\s*(\d+)px/)?.[1])
    const columnAt = [...css.matchAll(/@media \(min-width: (\d+)px\) \{([\s\S]*?)\n\}/g)].find(([, , body]) =>
      /\.conversas-3col-contact\s*\{[^}]*grid-column:\s*3/.test(body ?? ''),
    )?.[1]
    expect(Number(columnAt)).toBe(opensAt)
  })

  it('Conversas desktop ≥1280 px: lista larga estilo WhatsApp Web, 30vw entre 440 e 520 px', () => {
    expect(css).toMatch(/--conversas-list-width:\s*clamp\(440px,\s*30vw,\s*520px\)/)
    expect(css).toMatch(
      /grid-template-columns:\s*var\(--conversas-list-width\)\s+minmax\(var\(--conversas-thread-min\),\s*1fr\)/,
    )
    expect(css).toMatch(/\.conversas-3col-list\s+\.inbox-search-input\s*\{[^}]*background:\s*var\(--color-field-bg\)/s)
  })

  it('Conversas mobile M-54: lista full-bleed, busca em campo branco com contorno, sem cartão (Opção A Confirmada)', () => {
    expect(css).toMatch(/Lista Conversas \(M-54 Confirmado/)
    // Primeiro `.inbox-root {` do ficheiro = base mobile (antes dos overrides desktop).
    const root = css.match(/\.inbox-root\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(root).toMatch(/background:\s*var\(--color-surface-card\)/)
    expect(root).toMatch(/padding:\s*var\(--space-3\)\s+0\s+0/)

    const searchIdx = css.search(/(?<![-\w.])\.inbox-search-input\s*\{/)
    const search = css.slice(searchIdx).match(/\.inbox-search-input\s*\{([^}]*)\}/)?.[1] ?? ''
    // DEC-319: campo branco com contorno, nunca o afundado.
    expect(search).toMatch(/background:\s*var\(--color-field-bg\)/)
    expect(search).toMatch(/border:\s*var\(--size-border-width\)\s+solid\s+var\(--color-field-border\)/)
    expect(search).toMatch(/border-radius:\s*var\(--radius-md\)/)
    expect(search).toMatch(/min-height:\s*var\(--size-control-default\)/)

    const listIdx = css.indexOf('Conversas: lista contínua')
    const list = css.slice(listIdx).match(/\.inbox-list\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(list).toMatch(/border:\s*0/)
    expect(list).toMatch(/border-radius:\s*0/)
    expect(list).not.toMatch(/border-radius:\s*var\(--radius-lg\)/)

    expect(css).toMatch(/\.inbox-row-name\s*\{[^}]*font-size:\s*var\(--font-size-title\)/s)
    expect(css).toMatch(/\.inbox-row-preview\s*\{[^}]*font-size:\s*var\(--font-size-body\)/s)
  })

  it('Conversas mobile TR-311: shell flush quando filho directo é .inbox-root (<768)', () => {
    expect(css).toMatch(
      /@media\s*\(max-width:\s*767\.98px\)\s*\{[^}]*\.panel-shell-main:has\(\s*>\s*:where\(\.panel-area\[data-active\]\)\s*>\s*\.inbox-root\s*\)/s,
    )
  })

  it('Clientes mobile TEL-12: shell flush quando filho directo é .clientes-mobile (<768)', () => {
    expect(css).toMatch(
      /@media\s*\(max-width:\s*767\.98px\)\s*\{[^}]*\.panel-shell-main:has\(\s*>\s*:where\(\.panel-area\[data-active\]\)\s*>\s*\.clientes-mobile\s*\)/s,
    )
  })

  it('Conversas mobile: shell flex para .inbox-root preencher até à barra (<768)', () => {
    const block = css.match(
      /@media\s*\(max-width:\s*767\.98px\)\s*\{[\s\S]*?\.panel-shell-main:has\(\s*>\s*:where\(\.panel-area\[data-active\]\)\s*>\s*\.inbox-root\s*\)[\s\S]*?\{([^}]*)\}/,
    )?.[1]
    expect(block).toMatch(/display:\s*flex/)
    expect(block).toMatch(/flex-direction:\s*column/)
    expect(block).toMatch(/min-height:\s*0/)
    expect(block).toMatch(/padding:\s*0/)
  })

  it('Clientes mobile: shell flex e padding 0 para .clientes-mobile (<768)', () => {
    const block = css.match(
      /@media\s*\(max-width:\s*767\.98px\)\s*\{[\s\S]*?\.panel-shell-main:has\(\s*>\s*:where\(\.panel-area\[data-active\]\)\s*>\s*\.clientes-mobile\s*\)[\s\S]*?\{([^}]*)\}/,
    )?.[1]
    expect(block).toMatch(/display:\s*flex/)
    expect(block).toMatch(/flex-direction:\s*column/)
    expect(block).toMatch(/min-height:\s*0/)
    expect(block).toMatch(/padding:\s*0/)
  })

  it('Acompanhar TR-310: acomp-tabs com padding-end generoso e fade esquerdo em is-scrolled', () => {
    expect(css).toMatch(
      /\.acomp-tabs\.panel-tabs\s*\{[^}]*padding-inline-end:\s*calc\(100%\s*-\s*48px\)/s,
    )
    expect(css).toMatch(/\.acomp-tabs\.panel-tabs\.is-scrolled\s*\{/)
  })

  it('Botões TR-315: --radius-button = bolha 7.5px; chips ficam pill', () => {
    expect(css).toMatch(/--radius-bubble:\s*7\.5px/)
    expect(css).toMatch(/--radius-button:\s*var\(--radius-bubble\)/)
    const btn = css.match(
      /\.panel-btn,\s*\.panel-btn-primary,\s*\.panel-btn-secondary,\s*\.panel-btn-ghost,\s*\.panel-btn-danger\s*\{([^}]*)\}/,
    )?.[1]
    expect(btn).toMatch(/border-radius:\s*var\(--radius-button\)/)
    const chip = css.match(/\.panel-chip\s*\{([^}]*)\}/)?.[1]
    expect(chip).toMatch(/border-radius:\s*var\(--radius-pill\)/)
    const move = css.match(/\.panel-move\s*\{([^}]*)\}/)?.[1]
    expect(move).toMatch(/border-radius:\s*var\(--radius-button\)/)
  })
})
