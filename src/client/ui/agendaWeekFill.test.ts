import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * DEC-329: no celular a Semana enche a altura até à barra de baixo. A grade ajusta a hora ao
 * fundo da área que rola (`.agenda-body--mweek`); se essa área não esticar até ao fundo do
 * <main>, tem a altura da própria grade e a grade mede-se a si mesma (em produção a 15/12/2026
 * ficava 59 px acima da barra). O jsdom não faz layout: este teste prende as regras que dão a
 * altura à área, como no Dia (`.agenda-body--pager`).
 */
const css = readFileSync(join(__dirname, 'panel.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function rule(selector: RegExp): string {
  const m = css.match(new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`))
  return m?.[1] ?? ''
}

describe('DEC-329 — a Semana do celular ocupa a altura do <main>', () => {
  it('o dia com a Semana tem a altura toda, como com o deslize do Dia', () => {
    const body = rule(/\.panel-shell-main \.agenda-day:has\(> :is\(\.agenda-body--pager, \.agenda-body--mweek\)\)/)
    expect(body).toMatch(/height:\s*100%/)
    expect(body).toMatch(/min-height:\s*0/)
  })

  it('a área da Semana estica até ao fundo do dia', () => {
    const body = rule(/\.panel-shell-main \.agenda-body--mweek/)
    expect(body).toMatch(/flex:\s*1/)
    expect(body).toMatch(/min-height:\s*0/)
  })
})

describe('Semana do tablet e do desktop em janela baixa', () => {
  const short = css.match(/@media \(min-width: 768px\) and \(max-height: 900px\) \{([\s\S]*?)\n\}\n/)?.[1] ?? ''

  it('a faixa dos dias sai da Semana, e só da Semana', () => {
    expect(short).toMatch(/\.agenda-day:has\(\.agenda-wgrid-strip\) > \.agenda-weekstrip\s*\{\s*display:\s*none/)
  })

  it('o resumo e a régua apertam-se', () => {
    expect(short).toMatch(/\.agenda-wsum\s*\{[^}]*min-height:\s*28px/)
    expect(short).toMatch(/\.agenda-ruler-row\s*\{[^}]*margin-bottom:\s*var\(--space-2\)/)
  })
})
