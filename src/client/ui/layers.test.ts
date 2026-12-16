import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Quatro camadas (DEC-313) no tema claro: afundado < chão < cartão, cada uma a um
 * degrau visível da vizinha. Na v0.16.0 o afundado (#EEE8FB) media 1,05:1 contra o
 * chão (#F3EEFA): a busca e o trilho Dia · Semana pousados no chão sumiam. O degrau
 * mínimo é o do cartão sobre o chão (~1,14:1), arredondado para baixo.
 * O tema escuro mantém a paleta da DEC-164 (DEC-284 (vi)) e fica fora deste teste.
 */

const tokens = JSON.parse(
  readFileSync(join(__dirname, '../../../docs/design/tokens.json'), 'utf8'),
) as { color: { surface: { app: string; sheet: string; card: string; sunken: string } } }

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

const STEP = 1.1

describe('camadas do tema claro (DEC-313)', () => {
  const { app, card, sunken } = tokens.color.surface

  it('o afundado fica abaixo do chão, com um degrau visível', () => {
    expect(lum(sunken)).toBeLessThan(lum(app))
    expect(ratio(sunken, app)).toBeGreaterThanOrEqual(STEP)
  })

  it('o cartão fica acima do chão, com um degrau visível', () => {
    expect(lum(card)).toBeGreaterThan(lum(app))
    expect(ratio(card, app)).toBeGreaterThanOrEqual(STEP)
  })

  /* DEC-351 (Paulo, 16/12/2026): a folha de trabalho fica entre o chão e o cartão, mais perto do
   * cartão. A cor é a do canvas aprovado (#FBF9FE, 1,09:1 contra o chão), um pouco abaixo do
   * degrau das outras camadas: a borda da folha leva também um anel e a e1. O cartão sobre a folha
   * separa-se pela e1, não pela cor. */
  it('a folha fica entre o chão e o cartão, um degrau acima do chão', () => {
    const { sheet } = tokens.color.surface
    expect(lum(sheet)).toBeGreaterThan(lum(app))
    expect(lum(sheet)).toBeLessThanOrEqual(lum(card))
    expect(ratio(sheet, app)).toBeGreaterThanOrEqual(1.08)
  })
})

/*
 * Campos de escrever (DEC-319, Paulo, 14/12/2026, caminho B): branco com contorno em qualquer
 * lugar. A classe de defeito era «campo pintado com o afundado ou com o chão»: lilás sobre lilás
 * cansava a leitura e, no chão, o campo sumia. Este teste lê o CSS do painel e recusa um campo
 * de escrever com fundo surface-sunken, surface-app ou primary-tint, ou contorno line-border
 * (1,1:1, não marca o limite).
 */
describe('campos de escrever (DEC-319)', () => {
  const css = readFileSync(join(__dirname, 'panel.css'), 'utf8')
  const FIELD = /(-input|\binput|textarea)\b/
  const SKIP = /skeleton|::|checkbox|radio|otp|:has\(/

  it('nenhum campo de escrever usa o afundado, o chão ou o lilás claro como fundo', () => {
    const bad: string[] = []
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = (m[1] ?? '').trim().split('\n').pop() ?? ''
      const body = m[2] ?? ''
      if (!FIELD.test(sel) || SKIP.test(sel)) continue
      const bg = /background(?:-color)?:\s*([^;]+)/.exec(body)?.[1] ?? ''
      const bd = /border(?:-color)?:\s*([^;]+)/.exec(body)?.[1] ?? ''
      if (/surface-(sunken|app)|primary-tint/.test(bg) || /line-border/.test(bd)) bad.push(sel)
    }
    expect(bad).toEqual([])
  })
})
