import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * `.panel-btn-primary`, `.panel-btn-secondary` e `.panel-btn-danger` têm `width: 100%`.
 * Numa linha flex, um destes botões com `flex: none` fica com a largura inteira da linha e
 * espreme o texto ao lado até uma palavra por linha (faixa «Falta conectar o WhatsApp» da
 * Clínica, 17/12/2026). Este teste lê todas as classes que acompanham esses botões no TSX do
 * painel e recusa a que fixa `flex: none` sem dizer a largura.
 */

const clientDir = join(__dirname, '..')
const FULL_WIDTH = /\bpanel-btn-(?:primary|secondary|danger)\b/

function walk(dir: string, ext: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p, ext))
    else if (name.endsWith(ext) && !name.includes('.test.')) out.push(p)
  }
  return out
}

/** Declarações de cada classe em regras de seletor simples (`.x { … }`, também em listas e @media). */
function classDecls(css: string): Map<string, string> {
  const out = new Map<string, string>()
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const sel of m[1]!.split(',')) {
      const simple = /^\.([\w-]+)$/.exec(sel.trim())
      if (simple) out.set(simple[1]!, (out.get(simple[1]!) ?? '') + m[2])
    }
  }
  return out
}

/** Botões de largura inteira que não esticam (`flex: none`) e não repõem a largura. */
export function pinnedFullWidthButtons(tsx: Map<string, string>, css: string): string[] {
  const decls = classDecls(css)
  const found: string[] = []
  for (const [file, src] of tsx) {
    for (const m of src.matchAll(/className="([^"]+)"/g)) {
      const classes = m[1]!.split(/\s+/)
      if (!classes.some((c) => FULL_WIDTH.test(c))) continue
      const all = classes.map((c) => decls.get(c) ?? '').join(';')
      if (/(^|[;\s])width:\s*auto/.test(all)) continue
      for (const c of classes) {
        if (c.startsWith('panel-btn')) continue
        const body = decls.get(c) ?? ''
        if (/flex:\s*none/.test(body) && !/(^|[;\s])width:/.test(body)) found.push(`${file} .${c}`)
      }
    }
  }
  return found
}

describe('botão de largura inteira numa linha', () => {
  it('nenhum botão primário, secundário ou de perigo fica preso com flex: none e largura 100 %', () => {
    const css = [join(clientDir, 'ui'), join(clientDir, 'panel')]
      .flatMap((d) => walk(d, '.css'))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n')
    const tsx = new Map(
      walk(join(clientDir, 'panel'), '.tsx').map((f) => [relative(clientDir, f), readFileSync(f, 'utf8')]),
    )
    expect(pinnedFullWidthButtons(tsx, css)).toEqual([])
  })

  it('apanha o caso da faixa antes da correção', () => {
    const css = '.panel-btn-primary { width: 100%; } .strip-cta { flex: none; }'
    const tsx = new Map([['x.tsx', '<Button className="panel-btn-primary strip-cta" />']])
    expect(pinnedFullWidthButtons(tsx, css)).toEqual(['x.tsx .strip-cta'])
  })
})
