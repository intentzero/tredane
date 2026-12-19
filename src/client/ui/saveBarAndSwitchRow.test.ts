/**
 * Duas guardas vistas no simulador a 18/12/2026, depois da DEC-377:
 *
 * (1) Barra de salvar numa linha. O primário tem `width: 100%` de base (`.panel-btn-primary`), e
 *     dentro da barra fixa (`DraftSaveBar`, `hours-savebar`) descia para uma linha própria: a
 *     barra chegava a 160 px no celular e tapava o campo que se estava a escrever. Classe: a
 *     largura de base do primário dentro de uma fila de botões que não diz a sua. A barra diz:
 *     a fila não quebra, o Descartar fica do seu tamanho e o Salvar ocupa o resto.
 *
 * (2) Linha de interruptor. A `panel-switch-row` traz borda em cima para se separar do que tem
 *     por cima; como primeiro filho do cartão repetia a borda do cartão. E com a pista no fim, ela
 *     encosta à direita mesmo com texto curto (as caixas de seleção que passaram a `Switch`).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Sem comentários: um `;` ou `{` dentro de um comentário baralhava a leitura dos seletores.
const css = readFileSync(join(__dirname, 'panel.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** Corpo da primeira regra cujo seletor é exatamente `selector`, fora de qualquer @media. */
function topLevelRule(selector: string): string | null {
  let depth = 0
  let start = 0
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '{') {
      if (depth === 0) {
        const sel = css.slice(start, i).trim()
        const end = css.indexOf('}', i)
        if (sel === selector) return css.slice(i + 1, end)
      }
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) start = i + 1
    } else if (ch === ';' && depth === 0) {
      start = i + 1
    }
  }
  return null
}

describe('barra de salvar numa linha (DEC-377 (3))', () => {
  it('a fila de botões da barra não quebra', () => {
    expect(topLevelRule('.hours-savebar .clinic-footer-actions')).toMatch(/flex-wrap:\s*nowrap/)
  })

  it('o Salvar não herda a largura inteira e ocupa o resto da linha', () => {
    const rule = topLevelRule('.hours-savebar .panel-btn-primary') ?? ''
    expect(rule).toMatch(/width:\s*auto/)
    expect(rule).toMatch(/flex:\s*1 1 0/)
    expect(rule).toMatch(/min-width:\s*0/)
  })

  it('o Descartar fica do seu tamanho', () => {
    expect(topLevelRule('.hours-savebar .panel-btn-ghost')).toMatch(/flex:\s*none/)
  })
})

describe('linha de interruptor', () => {
  it('a pista no fim encosta à direita, mesmo com texto curto', () => {
    expect(topLevelRule('.panel-switch-row > .panel-switch-track:last-child')).toMatch(/margin-inline-start:\s*auto/)
  })

  it('como primeiro filho, não repete a borda do cartão', () => {
    expect(topLevelRule('.panel-switch-row:first-child')).toMatch(/border-top:\s*0/)
  })
})
