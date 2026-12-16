import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Boneco com disco é um selo claro nos dois temas (DEC-290). A ilha clara repõe as cores do
 * tema claro dentro do SVG, mas não protege contra o que está por cima: um invólucro com
 * opacidade ou filtro deixa passar o fundo da página, e no tema escuro o disco fica cinzento
 * (o «Cancelar marcação?» da página do cliente tinha `opacity: 0.8`).
 *
 * Este teste lê cada `<Boneco` do cliente, junta as classes do elemento que o envolve e as do
 * próprio boneco (mais `.bn`), e recusa qualquer regra CSS cujo alvo seja uma dessas classes
 * e que mude opacidade, filtro ou mistura. As peças internas do desenho (`.bn .bn-s`, os
 * confetes) não contam: o alvo delas é outra classe.
 *
 * Limite: só olha o invólucro mais próximo. Um antepassado mais acima com opacidade escaparia.
 */

const clientDir = join(__dirname, '..')

function walk(dir: string, ext: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p, ext))
    else if (name.endsWith(ext) && !name.includes('.test.')) out.push(p)
  }
  return out
}

type Use = { file: string; classes: string[] }

/** className da tag JSX aberta mais próxima que ainda não fechou antes do boneco (o invólucro). */
function enclosingClassName(before: string): string {
  const stack: string[] = []
  // Tags em minúsculas (elementos HTML): `=>` e comparações dentro de `{}` não casam com isto.
  for (const m of before.matchAll(/<(\/?)([a-z][\w-]*)\b((?:"[^"]*"|'[^']*'|\{[^{}]*\}|[^<>"'{}])*)>/g)) {
    const [, closing, , attrs] = m
    if (closing) stack.pop()
    else if (!attrs!.trimEnd().endsWith('/')) stack.push(/className="([^"]+)"/.exec(attrs!)?.[1] ?? '')
  }
  return stack.pop() ?? ''
}

function bonecoUses(): Use[] {
  const uses: Use[] = []
  for (const file of walk(clientDir, '.tsx')) {
    const src = readFileSync(file, 'utf8')
    let i = src.indexOf('<Boneco')
    while (i !== -1) {
      const wrapper = enclosingClassName(src.slice(0, i))
      const own = /^<Boneco\b[^>]*?className="([^"]+)"/.exec(src.slice(i, i + 300))?.[1] ?? ''
      const classes = `${wrapper} ${own} bn`.split(/\s+/).filter(Boolean)
      uses.push({ file: relative(clientDir, file), classes })
      i = src.indexOf('<Boneco', i + 1)
    }
  }
  return uses
}

type Rule = { file: string; selector: string; body: string }

function cssRules(): Rule[] {
  const rules: Rule[] = []
  for (const file of walk(clientDir, '.css')) {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      rules.push({ file: relative(clientDir, file), selector: m[1]!.trim(), body: m[2]! })
    }
  }
  return rules
}

/** Classes do último composto de cada seletor da lista: o elemento a que a regra se aplica. */
function targetClasses(selector: string): string[] {
  return selector.split(',').flatMap((part) => {
    const last = part.trim().split(/\s+|>|\+|~/).filter(Boolean).pop() ?? ''
    return [...last.matchAll(/\.([\w-]+)/g)].map((m) => m[1]!)
  })
}

function seeThrough(body: string): string | null {
  const opacity = /(?:^|;)\s*opacity\s*:\s*([\d.]+%?)/.exec(body)
  if (opacity) {
    const v = opacity[1]!
    const n = v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v)
    if (n < 1) return `opacity: ${v}`
  }
  const filter = /(?:^|;)\s*filter\s*:\s*([^;]+)/.exec(body)
  if (filter && filter[1]!.trim() !== 'none') return `filter: ${filter[1]!.trim()}`
  const blend = /(?:^|;)\s*mix-blend-mode\s*:\s*([^;]+)/.exec(body)
  if (blend && blend[1]!.trim() !== 'normal') return `mix-blend-mode: ${blend[1]!.trim()}`
  return null
}

describe('boneco: o selo não fica transparente (DEC-290)', () => {
  const uses = bonecoUses()
  const rules = cssRules()

  it('encontra os usos do boneco', () => {
    expect(uses.length).toBeGreaterThan(5)
    // O leitor acha o invólucro e não um irmão: no Início o boneco da saudação está no próprio
    // bloco da saudação (DEC-318; o cartão da frase do desktop saiu pela DEC-353).
    const inicio = uses.filter((u) => u.file.endsWith('InicioScreen.tsx')).map((u) => u.classes[0])
    expect(inicio).toEqual(expect.arrayContaining(['inicio-hello']))
  })

  it('nenhum invólucro do boneco nem o próprio boneco tem opacidade, filtro ou mistura', () => {
    const problems: string[] = []
    for (const use of uses) {
      for (const rule of rules) {
        const hit = targetClasses(rule.selector).find((c) => use.classes.includes(c))
        if (!hit) continue
        const why = seeThrough(rule.body)
        if (why) problems.push(`${use.file}: .${hit} em ${rule.file} («${rule.selector}») tem ${why}`)
      }
    }
    expect([...new Set(problems)]).toEqual([])
  })
})
