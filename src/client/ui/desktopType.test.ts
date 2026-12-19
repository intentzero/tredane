// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Letra do desktop (DEC-380). Classe: a escala compacta da DEC-081 deixava dois terços do texto
 * do painel em 12 e 13 px no desktop. A correção é na camada dos tokens, não tela a tela.
 */
const root = join(__dirname, '..', '..', '..')
const tokens = JSON.parse(readFileSync(join(root, 'docs/design/tokens.json'), 'utf8')) as {
  font: { size: Record<string, number> }
  desktop: { minWidth: number; fontSize: Record<string, number>; size: Record<string, number> }
}
const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8')
const panelCss = readFileSync(join(__dirname, 'panel.css'), 'utf8')

describe('letra do desktop (DEC-380)', () => {
  it('no desktop nenhum papel de texto fica abaixo de 14 px', () => {
    const onDesktop = { ...tokens.font.size, ...tokens.desktop.fontSize }
    const small = Object.entries(onDesktop).filter(([, px]) => px < 14)
    expect(small).toEqual([])
  })

  it('no desktop nenhum papel fica menor do que no celular', () => {
    for (const [role, px] of Object.entries(tokens.desktop.fontSize)) {
      expect(px, role).toBeGreaterThanOrEqual(tokens.font.size[role]!)
    }
  })

  it('o bloco gerado vale a partir de 1024 px com ponteiro fino e poupa a raiz compacta', () => {
    expect(tokens.desktop.minWidth).toBe(1024)
    expect(css).toMatch(
      /@media \(min-width: 1024px\) and \(pointer: fine\) \{\s*:root:not\(\[data-density='compact'\]\) \{/,
    )
    for (const [role, px] of Object.entries(tokens.desktop.fontSize)) {
      expect(css).toContain(`--font-size-${role}: ${px}px;`)
    }
  })

  // Um tamanho solto não cresce com o bloco do desktop: abaixo de 14 px tem de ser um papel.
  it('o painel não tem letra solta abaixo de 14 px', () => {
    const loose = [...panelCss.matchAll(/font-size:\s*([0-9.]+)(px|rem)\b/g)]
      .map((m) => ({ text: m[0], px: Number(m[1]) * (m[2] === 'rem' ? 16 : 1) }))
      .filter((d) => d.px < 14)
      .map((d) => d.text)
    expect(loose, 'use var(--font-size-<papel>)').toEqual([])
  })

  it('o Platform Admin marca a raiz como compacta antes de pintar', () => {
    const main = readFileSync(join(__dirname, '..', 'main.tsx'), 'utf8')
    expect(main).toMatch(/isAdminPath\(pathname\)\) document\.documentElement\.dataset\.density = 'compact'/)
  })
})
