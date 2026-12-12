import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Campos de texto da página da cliente. O Safari do iPhone amplia a página quando o campo focado tem
 * letra abaixo de 16 px e não a reduz ao sair: a busca de serviço deixava as telas seguintes cortadas.
 * A classe («um campo de texto com letra pequena») fecha-se com uma regra por elemento em clientweb.css;
 * estes testes garantem que a regra existe, que chega aos 16 px e que nenhuma classe de campo a contraria.
 */
const dir = __dirname
const css = readFileSync(join(dir, 'clientweb.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = readFileSync(join(dir, '..', 'ui', 'tokens.css'), 'utf8')

function rules(): Array<{ selector: string; body: string }> {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: (m[1] ?? '').trim(), body: m[2] ?? '' }))
}

/** Classes postas em <input> de texto, <textarea> e <select> nos componentes da página. */
function textControlClasses(): string[] {
  const out = new Set<string>()
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.tsx') || name.endsWith('.test.tsx')) continue
    const src = readFileSync(join(dir, name), 'utf8')
    for (const m of src.matchAll(/<(input|textarea|select)\b([^>]*)>/g)) {
      const attrs = m[2] ?? ''
      if (m[1] === 'input' && /type=(\{[^}]*(checkbox|radio)[^}]*\}|"(checkbox|radio)")/.test(attrs)) continue
      const cls = /className="([^"]+)"/.exec(attrs)
      for (const c of cls?.[1]?.split(/\s+/) ?? []) out.add(c)
    }
  }
  return [...out]
}

describe('campos de texto da página da cliente', () => {
  it('há uma regra por elemento que cobre input, textarea e select com pelo menos 16 px', () => {
    const base = rules().find((r) => /\.cw-root\s+:is\(input[^)]*\)[^)]*textarea[^)]*select\)/.test(r.selector.replace(/\s+/g, ' ')))
    expect(base, 'regra .cw-root :is(input…, textarea, select)').toBeTruthy()
    expect(base!.body).toMatch(/font-size:\s*max\(16px,/)
  })

  it('os campos existentes são encontrados (o teste não passa por não ver nada)', () => {
    expect(textControlClasses()).toEqual(expect.arrayContaining(['cw-search-input', 'cw-feedback-text']))
  })

  it('nenhuma classe de campo de texto declara um tamanho de letra próprio', () => {
    const offenders: string[] = []
    for (const cls of textControlClasses()) {
      for (const r of rules()) {
        if (!new RegExp(`\\.${cls}(?![\\w-])`).test(r.selector)) continue
        if (/(^|[;\s])font-size\s*:/.test(r.body)) offenders.push(`${r.selector} { font-size }`)
        const shorthand = /(^|[;\s])font\s*:\s*([^;]+)/.exec(r.body)
        const value = shorthand?.[2]?.trim()
        if (value && value !== 'inherit') offenders.push(`${r.selector} { font: ${value} }`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('o tamanho de corpo continua abaixo de 16 px, por isso a regra é necessária', () => {
    const body = /--font-size-body:\s*(\d+)px/.exec(tokens)
    expect(Number(body?.[1])).toBeLessThan(16)
  })
})
