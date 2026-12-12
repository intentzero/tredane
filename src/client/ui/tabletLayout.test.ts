import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Tablet (768–1279 px), conferido em staging a 12/12/2026. Classe: um filho da grade do painel
 * sem lugar marcado cai na primeira célula livre — a faixa «Precisa de alguém» ia parar à coluna
 * do menu (200 px), uma palavra por linha. E a barra da Agenda, na linha do título, passava por
 * baixo das ações e escondia a data.
 */

const css = readFileSync(join(__dirname, 'panel.css'), 'utf8')

/** Blocos `@media <query>` do CSS do painel, por ordem. */
function mediaBlocks(query: string): string[] {
  const out: string[] = []
  let start = css.indexOf(`@media ${query} {`)
  while (start >= 0) {
    let depth = 0
    for (let i = css.indexOf('{', start); i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}' && --depth === 0) {
        out.push(css.slice(start, i + 1))
        break
      }
    }
    start = css.indexOf(`@media ${query} {`, start + 1)
  }
  return out
}

/** O bloco `@media <query>` que contém `needle`. */
function mediaBlock(query: string, needle: RegExp): string {
  const block = mediaBlocks(query).find((b) => needle.test(b))
  expect(block, `nenhum @media ${query} com ${needle}`).toBeTruthy()
  return block!
}

describe('grade do painel no tablet', () => {
  const tablet = mediaBlock('(min-width: 768px)', /\.panel-app\s*\{[^}]*display:\s*grid/)
  const panelApp = tablet.match(/\.panel-app\s*\{([^}]*)\}/)?.[1] ?? ''

  it('cada filho da grade tem coluna marcada (faixas inclusive)', () => {
    for (const sel of ['\\.panel-shell-header', '\\.panel-shell-main', '\\.panel-nav', '\\.panel-strip', '\\.whatsapp-global-banner']) {
      expect(tablet, sel).toMatch(new RegExp(`${sel}[^{]*\\{[^}]*grid-column:`))
    }
  })

  it('o menu e o conteúdo ficam na última linha; as faixas têm linhas por cima', () => {
    const rows = panelApp.match(/grid-template-rows:\s*([^;]+);/)?.[1]?.trim().split(/\s+(?![^(]*\))/) ?? []
    const last = rows.length
    expect(last).toBeGreaterThanOrEqual(3)
    expect(tablet).toMatch(new RegExp(`\\.panel-shell-main\\s*\\{[^}]*grid-row:\\s*${last};`))
    expect(tablet).toMatch(new RegExp(`\\.panel-nav\\s*\\{[^}]*grid-row:\\s*${last};`))
  })
})

describe('barra da Agenda no cabeçalho do tablet', () => {
  it('desce para a sua linha até ao fim do tablet (1279,98 px) e quebra dentro de si', () => {
    const block = mediaBlock('(min-width: 768px) and (max-width: 1279.98px)', /agenda-bar/)
    expect(block).toMatch(/\.panel-shell-slot:not\(:empty\)\s*\{[^}]*flex-basis:\s*100%/)
    expect(block).toMatch(/\.panel-shell-slot \.agenda-bar\s*\{[^}]*flex-wrap:\s*wrap/)
  })

  it('a data curta não encolhe até desaparecer', () => {
    expect(mediaBlock('(max-width: 1439.98px)', /agenda-bar-title/)).toMatch(/\.agenda-bar-title\s*\{[^}]*flex:\s*none/)
  })
})
