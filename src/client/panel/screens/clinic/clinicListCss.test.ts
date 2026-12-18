import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '../../../ui/panel.css'), 'utf8')

/** Declarações de um seletor exato (todas as ocorrências, por ordem). */
function decls(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return [...css.matchAll(new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('\n')
}

/**
 * Revisão do desktop (17/12/2026): no cabeçalho da Clínica (≥ 1280 px) «9 serviços ativos»
 * encolhia (`min-width: 0`) e a busca passava por cima. Só a busca pode encolher; a contagem,
 * a chave e a ação ficam com o tamanho do conteúdo e o cabeçalho estreito arruma-as por CSS.
 */
describe('cabeçalho das listas da Clínica sem sobreposição', () => {
  it('contagem e chave não encolhem; a busca sim', () => {
    expect(decls('.panel-shell-slot .clinic-list-meta')).toMatch(/flex:\s*none/)
    expect(decls('.panel-shell-slot .clinic-list-header .clinic-list-add')).toMatch(/flex:\s*none/)
    expect(decls('.panel-shell-slot .clinic-list-search')).toMatch(/min-width:\s*0/)
  })

  it('o cabeçalho ocupa o lugar livre e é um contentor que se mede', () => {
    const header = decls('.panel-shell-slot .clinic-list-header')
    expect(header).toMatch(/container:\s*clinic-list-header\s*\/\s*inline-size/)
    expect(header).toMatch(/flex:\s*1 1 0/)
    expect(css).toMatch(/@container clinic-list-header \(max-width: 560px\)[\s\S]*?\.clinic-list-meta\s*\{[^}]*flex-direction:\s*column/)
    expect(css).toMatch(/@container clinic-list-header \(max-width: 360px\)[\s\S]*?\.clinic-list-add-label\s*\{[^}]*clip:/)
  })
})
