import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Fluidez no celular (14/12/2026). Duas causas da mesma classe («o toque não tem resposta
 * no mesmo frame»):
 * 1. Só os `.panel-btn-*` e algumas linhas tinham estado premido; linhas, abas, cartões e
 *    links tocados não mudavam nada até a tela seguinte chegar.
 * 2. A troca de aba corria numa View Transition, que fotografa a página e engole os toques
 *    enquanto anima.
 * Este teste guarda a base do estado premido; `navTransition.test.ts` guarda a troca de aba.
 */

const css = readFileSync(join(__dirname, '../../ui/panel.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

const INTERACTIVE = ['button', 'a[href]', "[role='button']", "[role='tab']", "[role='option']", "[role='link']"]

describe('resposta ao toque no painel', () => {
  it('todo elemento clicável tem estado premido de base, sem ganhar das regras dos componentes', () => {
    const rule = css.match(/:where\(\.panel-root\)\s*:where\(([^)]*(?:\([^)]*\))?[^)]*)\):where\(:active, \[data-pressed\]\)[^{]*\{([^}]*)\}/)
    expect(rule, 'regra de base do estado premido').not.toBeNull()
    for (const sel of INTERACTIVE) expect(rule![1]).toContain(sel)
    expect(rule![2]).toMatch(/opacity:/)
  })

  it('tudo o que tem estado premido responde ao ponteiro, sem ganhar das regras dos componentes (DEC-372 (3))', () => {
    const pressed = css.match(/:where\(\.panel-root\)\s*:where\(([^{]*?)\):where\(:active, \[data-pressed\]\)/)
    const hover = css.match(
      /@media \(hover: hover\)\s*\{\s*:where\(\.panel-root\)\s*:where\(([^{]*?)\):where\(:hover, \[data-hovered\]\)[^{]*\{([^}]*)\}/,
    )
    expect(pressed, 'regra de base do estado premido').not.toBeNull()
    expect(hover, 'regra de base do hover, só onde há ponteiro').not.toBeNull()
    for (const sel of INTERACTIVE) {
      expect(pressed![1]).toContain(sel)
      expect(hover![1], `${sel} premido sem hover`).toContain(sel)
    }
    // Véu por dentro: nunca uma elevação (DEC-272) nem uma cor solta.
    expect(hover![2]).toMatch(/box-shadow: inset 0 0 0 \S+ color-mix\(in srgb, var\(--color-text-primary\) \d+%, transparent\)/)
  })

  it('o toque não espera pelo duplo toque do navegador', () => {
    expect(css).toMatch(/:where\(\.panel-root\)\s*:where\([^{]*\{[^}]*touch-action: manipulation/)
  })

  it('a troca de aba não usa View Transition; entrar e voltar não engolem o toque', () => {
    expect(css).not.toMatch(/data-nav='(?:next|prev|tab)'\]::view-transition/)
    expect(css).toMatch(/::view-transition\s*\{\s*pointer-events: none;/)
  })
})

describe('entrada das telas', () => {
  it('os cartões de uma área não refazem entrada em cascata ao voltar à aba', () => {
    // Só os pontos «a escrever» (animação em ciclo) têm atraso; uma entrada em cascata não.
    const withDelay = [...css.matchAll(/([^{}]+)\{[^{}]*animation-delay[^{}]*\}/g)].map((m) => m[1]!.trim())
    expect(withDelay.filter((sel) => !/dots/.test(sel))).toEqual([])
    expect(css).not.toMatch(/pl-rise/)
  })
})
