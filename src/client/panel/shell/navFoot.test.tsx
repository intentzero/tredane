// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { publishHomeQueueCount, resetHomeQueueCounts } from '../screens/inicio/homeQueueCount'
import type { PanelArea } from '../routes'
import { BottomNav } from './BottomNav'

/*
 * DEC-370: no desktop a Clínica e a conta ficam no mesmo lugar em todas as áreas.
 * Classe: a moldura comum decidida por regras de uma só área, ou pelo que aparece por baixo.
 * O jsdom não mede posições, por isso a prova tem duas partes:
 *  - nenhuma regra por área toca no menu lateral, nem o esconde em parte;
 *  - o fundo do menu tem sempre a mesma ordem (aviso, Clínica, conta), e só o primeiro empurra.
 */

vi.mock('../auth/AuthContext', () => ({ useAuthSession: () => ({ api: null }) }))
vi.mock('../agendaNovelties', () => ({ useAgendaNovelties: () => [] }))
vi.mock('../ui/useMediaQuery', () => ({
  useMediaQuery: (q: string) => q.includes('min-width: 1280px'),
}))
vi.mock('./ShellActions', () => ({
  ShellActions: ({ className }: { className?: string }) => <div className={className} />,
}))

afterEach(() => {
  cleanup()
  resetHomeQueueCounts()
})

const css = readFileSync(join(__dirname, '../../ui/panel.css'), 'utf8')

/** Seletores das regras do CSS do painel (sem os blocos @media à volta). */
function selectors(): string[] {
  const out: string[] = []
  const re = /([^{}]+)\{[^{}]*\}/g
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(re)) out.push(m[1]!.trim())
  return out
}

describe('menu lateral igual em todas as áreas (DEC-370)', () => {
  it('nenhuma regra por área mexe no menu lateral', () => {
    const offending = selectors().filter(
      (s) => /\[data-area=/.test(s) && /\.panel-nav(?![-\w])|\.panel-nav-(actions|attention|role|head)/.test(s),
    )
    expect(offending).toEqual([])
  })

  /** Ordem dos filhos do fundo do menu: aviso, Clínica, conta. */
  type Foot = 'aviso' | 'clinica' | 'conta'

  function footOrder(active: PanelArea, queue: number, showClinica: boolean): Foot[] {
    const { container } = render(<BottomNav tenantId="t" active={active} showClinica={showClinica} />)
    act(() => publishHomeQueueCount('t', queue, queue))
    const kids = [...container.querySelector('nav')!.children]
    return kids
      .map((el): Foot | null =>
        el.classList.contains('panel-nav-attention')
          ? 'aviso'
          : el.classList.contains('panel-nav-rail-only')
            ? 'clinica'
            : el.classList.contains('panel-nav-actions')
              ? 'conta'
              : null,
      )
      .filter((x): x is Foot => x !== null)
  }

  const areas: PanelArea[] = ['inicio', 'conversas', 'acompanhamento', 'agenda', 'clientes', 'clinica']
  for (const area of areas) {
    it(`em ${area}: aviso, Clínica e conta, por esta ordem, no fim do menu`, () => {
      expect(footOrder(area, 3, true)).toEqual(['aviso', 'clinica', 'conta'])
      cleanup()
      resetHomeQueueCounts()
      expect(footOrder(area, 0, true)).toEqual(['clinica', 'conta'])
    })
  }

  it('sem a Clínica (atendente) o aviso fica por cima da conta', () => {
    expect(footOrder('conversas', 2, false)).toEqual(['aviso', 'conta'])
  })

  it('DEC-375 (6): uma linha abre o grupo do fundo, e a conta mostra nome e papel', () => {
    const { container } = render(<BottomNav tenantId="t" active="conversas" showClinica roleLabel="Responsável" />)
    act(() => publishHomeQueueCount('t', 2, 2))
    const kids = [...container.querySelector('nav')!.children]
    const rule = kids.findIndex((el) => el.classList.contains('panel-nav-foot-rule'))
    const aviso = kids.findIndex((el) => el.classList.contains('panel-nav-attention'))
    const clinica = kids.findIndex((el) => el.classList.contains('panel-nav-rail-only'))
    expect(rule).toBeGreaterThan(-1)
    expect(rule).toBeLessThan(aviso)
    expect(aviso).toBeLessThan(clinica)
    // ShellActions é simulado aqui; o papel chega-lhe por prop.
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(plain).toMatch(/\.panel-nav-foot-rule\s*\{[^}]*margin: auto /)
    expect(plain).toMatch(/\.panel-nav-foot-rule ~ :is\(a\.panel-nav-rail-only, \.panel-nav-actions, \.panel-nav-attention\)\s*\{\s*margin-top: 0;/)
  })

  it('só o primeiro do grupo empurra para o fundo', () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(plain).toMatch(/\.panel-nav-attention \+ a\.panel-nav-rail-only\s*\{\s*margin-top: var\(--space-2\);/)
    expect(plain).toMatch(
      /\.panel-nav :is\(\.panel-nav-rail-only, \.panel-nav-attention\) ~ \.panel-nav-actions\s*\{\s*margin-top: 0;/,
    )
    // A regra antiga punha o aviso por baixo da Clínica e fazia-a subir quando ele aparecia.
    expect(plain).not.toMatch(/\.panel-nav-rail-only ~ \.panel-nav-attention/)
  })
})
