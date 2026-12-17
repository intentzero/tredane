import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Chevron dos seletores. A classe de defeito: cada <select> nativo mostrava a seta
 * do navegador colada à borda direita, e uma área (Unidade do sinal) desenhava a
 * sua própria a 9 px. Fecha-se com uma só regra em panel.css («CHEVRON DOS
 * SELETORES») que vale para todo <select> dentro de .panel-root (painel e Platform
 * Admin). Estes testes recusam um <select> fora dessas árvores e uma regra de área
 * que volte a desenhar ou a tirar o chevron.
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

const panelCss = readFileSync(join(clientDir, 'ui', 'panel.css'), 'utf8')

describe('chevron dos seletores', () => {
  it('a regra comum existe e põe o chevron a 16 px da borda', () => {
    const start = panelCss.indexOf('CHEVRON DOS SELETORES: INÍCIO')
    const end = panelCss.indexOf('CHEVRON DOS SELETORES: FIM')
    expect(start).toBeGreaterThan(-1)
    const block = panelCss.slice(start, end)
    expect(block).toMatch(/\.panel-root select:not\(\[multiple\]\)\s*\{[^}]*appearance:\s*none/)
    expect(block).toMatch(/background-position:\s*right var\(--space-4\) center/)
    expect(block).toMatch(/\.panel-select-trigger\s*\{[^}]*padding-inline-end:\s*var\(--space-4\)/)
  })

  it('todo <select> nativo vive no painel ou na Platform Admin (dentro de .panel-root)', () => {
    const outside = walk(clientDir, '.tsx')
      .filter((f) => /<select[\s>]/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(clientDir, f))
      .filter((f) => !f.startsWith('panel/') && !f.startsWith('admin/'))
    expect(outside).toEqual([])
  })

  it('nenhuma regra de área desenha ou tira o chevron de um <select>', () => {
    const cssDirs = ['ui', 'panel', 'admin'].map((d) => join(clientDir, d))
    const offenders: string[] = []
    for (const file of cssDirs.flatMap((d) => walk(d, '.css'))) {
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      const block = /([^{}]+)\{([^}]*)\}/g
      let m: RegExpExecArray | null
      while ((m = block.exec(text))) {
        const selector = (m[1] ?? '').trim()
        const body = m[2] ?? ''
        if (!/(^|[\s,>+~])select(?![-\w])/.test(selector)) continue
        if (selector.startsWith('.panel-root select:not([multiple])')) continue
        if (/(^|;|\s)(-webkit-)?appearance\s*:|background-image\s*:|background-position\s*:/.test(body)) {
          offenders.push(`${relative(clientDir, file)}: ${selector}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
