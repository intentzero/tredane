import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Acabamento do painel (DEC-272). Uma regra por assunto, igual em todas as
 * áreas: o CSS do painel tinha 52 sombras fora das três elevações, z-index de
 * 10 a 201 sem escala e transições com tempos soltos. A classe de defeito
 * («cada tela inventa a sua sombra, camada ou tempo») fecha-se aqui: estes
 * testes leem todo o CSS do painel e recusam o valor solto.
 *
 * - box-shadow: só var(--elevation-e1|e2|e3), none, anel (0 0 0 Npx cor) ou
 *   marca inset. Anel e marca não são elevação.
 * - z-index: 0 a 9 (empilhamento local de um componente), auto, ou uma das
 *   cinco camadas: var(--layer-x) ou calc(var(--layer-x) + n), n de 1 a 9.
 * - transition e animação de uma vez: só os tempos e a curva de movimento.
 *   Animação em ciclo (infinite ou um número de repetições) tem tempo próprio.
 */

const clientDir = join(__dirname, '..')

function cssFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...cssFiles(p))
    else if (name.endsWith('.css') && name !== 'tokens.css') out.push(p)
  }
  return out
}

/** O painel: o CSS comum e o das telas. A Platform Admin e a página da cliente têm o seu. */
const files = [
  join(clientDir, 'styles.css'),
  ...cssFiles(join(clientDir, 'ui')),
  ...cssFiles(join(clientDir, 'panel')),
]

interface Decl {
  file: string
  line: number
  prop: string
  value: string
  block: string
}

/** Declarações de todos os blocos de regra mais internos, com a linha de cada uma. */
function declarations(file: string): Decl[] {
  const raw = readFileSync(file, 'utf8')
  // Troca comentários por espaços do mesmo tamanho para manter as linhas.
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const out: Decl[] = []
  for (const m of css.matchAll(/\{([^{}]*)\}/g)) {
    const body = m[1] ?? ''
    const start = m.index! + 1
    let depth = 0
    let from = 0
    const parts: Array<[number, string]> = []
    for (let i = 0; i <= body.length; i++) {
      const ch = body[i]
      if (ch === '(') depth++
      if (ch === ')') depth--
      if ((ch === ';' && depth === 0) || i === body.length) {
        parts.push([from, body.slice(from, i)])
        from = i + 1
      }
    }
    for (const [offset, text] of parts) {
      const colon = text.indexOf(':')
      if (colon < 0) continue
      const prop = text.slice(0, colon).trim()
      if (!/^[a-z-]+$/.test(prop)) continue
      const lead = text.length - text.trimStart().length
      const line = css.slice(0, start + offset + lead).split('\n').length
      out.push({
        file: relative(clientDir, file),
        line,
        prop,
        value: text.slice(colon + 1).replace(/!important/g, '').replace(/\s+/g, ' ').trim(),
        block: body,
      })
    }
  }
  return out
}

const all = files.flatMap(declarations)

/** Separa por vírgulas fora de parênteses. */
function layers(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of value) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  out.push(cur.trim())
  return out
}

const where = (d: Decl) => `${d.file}:${d.line}  ${d.prop}: ${d.value}`

const ELEVATION = /^var\(--elevation-e[123]\)$/
const RING = /^0(px)? 0(px)? 0(px)? /
function shadowLayerOk(layer: string): boolean {
  return layer === 'none' || ELEVATION.test(layer) || layer.startsWith('inset ') || RING.test(layer)
}

const LAYER = /^(var\(--layer-(base|fixed|overlay|dialog|toast)\)|calc\(var\(--layer-(base|fixed|overlay|dialog|toast)\) \+ [1-9]\))$/
function zIndexOk(value: string): boolean {
  return value === 'auto' || /^-?[0-9]$/.test(value) || LAYER.test(value)
}

/** Tempo diferente de zero: «0s» (sem demora) não é um tempo de movimento. */
const LITERAL_TIME = /(^|[\s,(])-?(?!0+(\.0+)?m?s\b)\d*\.?\d+m?s\b/
const LITERAL_EASING = /(^|[\s,])(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)\b|cubic-bezier\(/
function transitionOk(value: string): boolean {
  return !LITERAL_TIME.test(value) && !LITERAL_EASING.test(value)
}

/** Animação em ciclo: infinite ou um número de repetições na mesma declaração ou no mesmo bloco. */
function isLoop(d: Decl): boolean {
  return /\binfinite\b/.test(d.block) || /animation-iteration-count/.test(d.block) || / \d+( |$)/.test(d.value.replace(/\d*\.?\d+m?s\b/g, ''))
}
function animationOk(d: Decl): boolean {
  if (d.value === 'none') return true
  if (isLoop(d)) return true
  return transitionOk(d.value)
}

describe('acabamento do painel (DEC-272)', () => {
  it('lê o CSS do painel', () => {
    expect(all.filter((d) => d.prop === 'box-shadow').length).toBeGreaterThan(50)
  })

  it('sombra só das três elevações; anel e marca inset não são elevação', () => {
    const bad = all
      .filter((d) => d.prop === 'box-shadow')
      .filter((d) => !layers(d.value).every(shadowLayerOk))
      .map(where)
    expect(bad).toEqual([])
  })

  it('z-index só local (0 a 9) ou numa das cinco camadas', () => {
    const bad = all
      .filter((d) => d.prop === 'z-index')
      .filter((d) => !zIndexOk(d.value))
      .map(where)
    expect(bad).toEqual([])
  })

  it('transições com os tempos e a curva de movimento', () => {
    const bad = all
      .filter((d) => d.prop === 'transition' || d.prop === 'transition-duration' || d.prop === 'transition-timing-function')
      .filter((d) => !transitionOk(d.value))
      .map(where)
    expect(bad).toEqual([])
  })

  it('animação de uma vez com os tempos e a curva de movimento', () => {
    const bad = all
      .filter((d) => d.prop === 'animation' || d.prop === 'animation-duration' || d.prop === 'animation-timing-function')
      .filter((d) => !animationOk(d))
      .map(where)
    expect(bad).toEqual([])
  })
})

function tsxFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p))
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

describe('acabamento no estilo em linha dos componentes (DEC-272)', () => {
  it('nenhum zIndex de camada nem sombra solta em style={{…}}', () => {
    const bad: string[] = []
    for (const file of tsxFiles(join(clientDir, 'panel'))) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((text, i) => {
          const z = /zIndex:\s*(-?\d+)/.exec(text)
          if (z && Math.abs(Number(z[1])) >= 10) bad.push(`${relative(clientDir, file)}:${i + 1}  ${text.trim()}`)
          if (/boxShadow:/.test(text) && !/var\(--elevation-e[123]\)/.test(text))
            bad.push(`${relative(clientDir, file)}:${i + 1}  ${text.trim()}`)
        })
    }
    expect(bad).toEqual([])
  })
})

describe('regras do acabamento recusam o valor solto', () => {
  it('sombra', () => {
    expect(shadowLayerOk('0 8px 24px rgba(33, 19, 57, 0.14)')).toBe(false)
    expect(shadowLayerOk('var(--elevation-e2)')).toBe(true)
    expect(shadowLayerOk('inset 3px 0 0 var(--color-warning-ink)')).toBe(true)
    expect(shadowLayerOk('0 0 0 2px var(--color-surface-card)')).toBe(true)
  })
  it('camada', () => {
    expect(zIndexOk('45')).toBe(false)
    expect(zIndexOk('10')).toBe(false)
    expect(zIndexOk('2')).toBe(true)
    expect(zIndexOk('calc(var(--layer-overlay) + 1)')).toBe(true)
    expect(zIndexOk('calc(var(--layer-overlay) + 12)')).toBe(false)
  })
  it('tempo', () => {
    expect(transitionOk('transform 0.15s ease')).toBe(false)
    expect(transitionOk('left 120ms')).toBe(false)
    expect(transitionOk('transform var(--motion-duration-fast) var(--motion-easing-standard)')).toBe(true)
    expect(transitionOk('none')).toBe(true)
    expect(transitionOk('visibility 0s var(--motion-duration-base)')).toBe(true)
  })
})
