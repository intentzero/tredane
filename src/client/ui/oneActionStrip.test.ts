/**
 * Duas guardas do celular depois da DEC-377:
 *
 * (1) Uma faixa de ações de cada vez. A barra fixa de salvar (`DraftSaveBar`, classe
 *     `hours-savebar`, DEC-377 (3)) é sticky no fim da rolagem. Um ecrã com rodapé docado por
 *     baixo da rolagem (`kn-dock` > `kn-footer` em Respostas) mostrava as duas faixas empilhadas
 *     no celular. Todo rodapé docado que convive com a barra esconde-se enquanto ela está à vista.
 *
 * (2) A linha vazia compacta (`EmptyState compact as="li"`, DEC-377 (4)) leva os 16 px de padding
 *     das linhas vizinhas. Antes uma regra tirava-lhe o padding lateral para passar a auditoria do
 *     gutter (DEC-307), porque a lista `.clinic-rows` não ia de borda a borda como as irmãs; o
 *     texto ficava encostado à borda do cartão. Agora a lista vai de borda a borda (a regra das
 *     superfícies de largura inteira) e a linha vazia mantém o padding.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, 'panel.css'), 'utf8')

/** Rodapés docados por baixo de uma rolagem onde a barra de salvar pode aparecer. */
const DOCKED_FOOTERS: ReadonlyArray<{ dock: string; footer: string }> = [{ dock: 'kn-dock', footer: 'kn-footer' }]

describe('uma faixa de ações de cada vez (DEC-377 (3))', () => {
  it.each(DOCKED_FOOTERS)('$footer sai enquanto a barra de salvar está dentro de $dock', ({ dock, footer }) => {
    const re = new RegExp(`\\.${dock}:has\\(\\.hours-savebar\\)\\s*>\\s*\\.${footer}\\s*\\{[^}]*display:\\s*none`)
    expect(css).toMatch(re)
  })

  it('não há rodapé docado novo sem entrar na lista acima', () => {
    const docks = new Set([...css.matchAll(/\.([a-z]+-dock)\s*>\s*\.([a-z]+-footer)\b/g)].map((m) => m[1]))
    for (const d of docks) expect(DOCKED_FOOTERS.map((x) => x.dock)).toContain(d)
  })
})

describe('linha vazia compacta com o padding das linhas (DEC-377 (4))', () => {
  it('nenhuma regra tira o padding lateral à linha vazia compacta', () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    const offenders = rules
      .map(([, sel = '', body = '']) => ({ sel: sel.trim(), body }))
      .filter(({ sel, body }) => /panel-empty-compact/.test(sel) && /padding-inline:\s*0\b|padding:\s*\S+\s+0\b/.test(body))
    expect(offenders.map(({ sel }) => sel)).toEqual([])
  })
})
