import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Faixas que rolam para os lados (16/12/2026). Um elemento com overflow-x auto|scroll perde a
 * altura mínima automática do flex; numa coluna com pouco espaço o navegador espreme-o e os
 * chips aparecem cortados ao meio (Clientes vazio no celular). Cada overflow-x do painel tem de
 * dizer o que é: uma faixa de uma linha (não encolhe, bloco «FAIXAS QUE ROLAM PARA OS LADOS»
 * de panel.css) ou uma área de conteúdo que pode encolher e rolar (lista abaixo).
 */

const css = readFileSync(join(__dirname, 'panel.css'), 'utf8')

/** Áreas de conteúdo: encolhem com a tela e rolam por dentro. */
const CONTENT_SCROLLERS = new Set([
  '.agenda-pros-list',
  '.acomp-wide-board',
  '.agenda-wgrid-scroll',
  '.agenda-dteam',
  '.inicio-kpi-detail-plot',
  '.agenda-pager',
  '.acomp-stage-track',
])

function rules(): { selectors: string[]; body: string }[] {
  const out: { selectors: string[]; body: string }[] = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  for (const m of css.matchAll(re)) {
    const selectors = (m[1] ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    out.push({ selectors, body: m[2] ?? '' })
  }
  return out
}

describe('faixas que rolam para os lados', () => {
  const all = rules()
  const shrinkZero = new Set(
    all.filter((r) => /flex-shrink:\s*0\b/.test(r.body)).flatMap((r) => r.selectors),
  )
  const sideways = new Set(
    all.filter((r) => /overflow-x:\s*(auto|scroll)\b/.test(r.body)).flatMap((r) => r.selectors),
  )

  it('cada overflow-x é faixa que não encolhe ou área de conteúdo declarada', () => {
    const undecided = [...sideways].filter(
      (sel) => !CONTENT_SCROLLERS.has(sel) && !shrinkZero.has(sel),
    )
    expect(undecided).toEqual([])
  })

  it('os filtros de Clientes e Conversas e as abas não encolhem', () => {
    for (const sel of ['.inbox-filters', '.panel-tabs', '.clinic-tabs-scroll']) {
      expect(shrinkZero.has(sel)).toBe(true)
    }
  })
})
