import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLINIC_ACCENTS } from '../../clinic-brand/accents'

/*
 * DEC-340 — quatro acentos da clínica, só na página da cliente. Cada acento muda só a família
 * primary e o foco do campo, e tem de passar nos dois temas todos os pares de contraste que tocam
 * essas chaves (contrastPairs) e os accentPairs. Um acento a quem falte uma chave ou um par não
 * entra: `accentProblems` devolve-o e o teste falha. Espelho de check_contrast.py.
 */

type Pair = { fg: string; bg: string; min: number; use: string }
type Theme = Record<string, Record<string, string>>
type Accent = { label: string; color: Theme; colorDark: Theme }
type Tokens = {
  color: Theme
  colorDark: Theme
  contrastPairs: Pair[]
  accentPairs: Pair[]
  accents: Record<string, Accent | string>
}

const tokens = JSON.parse(readFileSync(join(__dirname, '../../../docs/design/tokens.json'), 'utf8')) as Tokens
const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8')

const ACCENT_KEYS: Record<string, string[]> = {
  primary: ['base', 'ink', 'tint', 'border', 'fill', 'onFill'],
  field: ['focusBorder', 'focusHalo'],
}

function lum(hex: string): number {
  const h = hex.replace('#', '')
  const ch = (i: number): number => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4)
}

function ratio(a: string, b: string): number {
  const hi = Math.max(lum(a), lum(b))
  const lo = Math.min(lum(a), lum(b))
  return (hi + 0.05) / (lo + 0.05)
}

const touchesAccent = (p: Pair) => /primary\.|field\.focus/.test(p.fg + p.bg)

/** Problemas de um acento: chaves em falta ou pares abaixo do mínimo, nos dois temas. */
function accentProblems(t: Tokens, accent: Accent): string[] {
  const problems: string[] = []
  const pairs = [...t.contrastPairs.filter(touchesAccent), ...t.accentPairs]
  for (const theme of ['color', 'colorDark'] as const) {
    const missing = Object.entries(ACCENT_KEYS).flatMap(([g, keys]) =>
      keys.filter((k) => !accent[theme]?.[g]?.[k]).map((k) => `${g}.${k}`),
    )
    if (missing.length) {
      problems.push(`${theme}: sem ${missing.join(', ')}`)
      continue
    }
    const resolve = (path: string) => {
      const [g, k] = path.split('.') as [string, string]
      return ACCENT_KEYS[g]?.includes(k) ? accent[theme][g]![k]! : t[theme][g]![k]!
    }
    for (const p of pairs) {
      const r = ratio(resolve(p.fg), resolve(p.bg))
      if (r < p.min) problems.push(`${theme}: ${p.fg} sobre ${p.bg} ${r.toFixed(2)} < ${p.min}`)
    }
  }
  return problems
}

const accents = Object.entries(tokens.accents).filter(([k]) => !k.startsWith('$')) as [string, Accent][]

describe('DEC-340 — acentos da clínica nos tokens', () => {
  it('são os mesmos quatro do código, pela mesma ordem', () => {
    expect(accents.map(([k]) => k)).toEqual([...CLINIC_ACCENTS])
  })

  it.each(accents)('%s passa todos os pares, claro e escuro', (_name, accent) => {
    expect(accentProblems(tokens, accent)).toEqual([])
  })

  it('o Violeta é igual aos tokens de sempre (o painel não muda)', () => {
    const violeta = tokens.accents.violeta as Accent
    for (const theme of ['color', 'colorDark'] as const) {
      expect(violeta[theme].primary).toEqual(tokens[theme].primary)
      expect(violeta[theme].field).toEqual({
        focusBorder: tokens[theme].field!.focusBorder,
        focusHalo: tokens[theme].field!.focusHalo,
      })
    }
  })

  it('recusa um acento sem uma chave ou que falhe um par', () => {
    const base = tokens.accents.indigo as Accent
    const semFill: Accent = {
      ...base,
      color: { ...base.color, primary: { ...base.color.primary, fill: '' } },
    }
    expect(accentProblems(tokens, semFill)).toContain('color: sem primary.fill')
    // Um rosé claro como `base` falha a ação sobre o cartão.
    const rose: Accent = {
      ...base,
      color: { ...base.color, primary: { ...base.color.primary, base: '#E08BCB' } },
    }
    expect(accentProblems(tokens, rose).some((p) => p.includes('primary.base sobre surface.card'))).toBe(true)
  })

  it('o CSS gerado tem cada acento em claro e escuro, e só troca primary e o foco do campo', () => {
    for (const [name] of accents) {
      const blocks = css.split('\n}').filter((b) => b.includes(`[data-accent="${name}"]`))
      expect(blocks.length).toBeGreaterThanOrEqual(3)
      for (const b of blocks) {
        const vars = [...b.matchAll(/--([a-z-]+):/g)].map((m) => m[1])
        expect(vars.every((v) => /^color-(primary|field-focus)-/.test(v!))).toBe(true)
      }
    }
  })
})
