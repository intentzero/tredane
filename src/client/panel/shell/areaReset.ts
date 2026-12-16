import { useEffect, useRef } from 'react'
import { navigatePanel, type PanelArea, type PanelRoute } from '../routes'
import { noteNavOrigin, sendRetapPoint } from '../navMetrics'

/**
 * DEC-338 (3): tocar de novo na aba da área à vista leva-a ao começo, um passo por toque.
 *
 * 1. Num ecrã interior da área (ficha, compromisso, detalhe, secção da Clínica): volta à raiz da
 *    área, na mesma vista. As folhas são modais (React Aria): no celular tapam a barra e fecham
 *    pelo X ou pelo deslize (DEC-324); a partir do tablet um toque fora fecha-as. Nenhuma precisa
 *    de código aqui.
 * 2. Na raiz: a área volta ao seu começo, se não estiver lá (Agenda: hoje; Acompanhar: a etapa
 *    com que abre). Cada área diz o seu com `useAreaStart`; nenhuma tela é tratada à parte aqui.
 * 3. Já no começo: tudo o que rola na área sobe ao topo.
 *
 * O toque nunca acrescenta uma entrada ao histórico só por repetir o endereço (`commitPanelHref`).
 */

type AreaRoute = Extract<PanelRoute, { kind: 'area' }>

/** Devolve true quando mudou alguma coisa (a área não estava no começo). */
type StartFn = () => boolean

const starts = new Map<PanelArea, Set<{ current: StartFn }>>()

/**
 * A área regista o seu «voltar ao começo». Só vale enquanto a área está à vista: escondida em
 * `<Activity>` (KeptAreas) os efeitos param e o registo sai.
 */
export function useAreaStart(area: PanelArea, fn: StartFn): void {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    let set = starts.get(area)
    if (!set) {
      set = new Set()
      starts.set(area, set)
    }
    set.add(ref)
    return () => {
      set.delete(ref)
    }
  }, [area])
}

/** A raiz da área, na mesma vista; `null` quando a rota já é a raiz. */
export function areaRootOf(route: AreaRoute): PanelRoute | null {
  const { tenantId } = route
  switch (route.area) {
    case 'inicio':
    case 'avisos':
      return null
    case 'conversas':
      return route.section === 'lista' ? null : { kind: 'area', area: 'conversas', tenantId, section: 'lista' }
    case 'acompanhamento':
      return route.section === 'quadro' ? null : { kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' }
    case 'clientes':
      return route.section === 'lista' ? null : { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
    case 'clinica':
      return route.section === 'hub' ? null : { kind: 'area', area: 'clinica', tenantId, section: 'hub' }
    case 'agenda':
      if (route.section === 'dia' || route.section === 'semana') return null
      return route.fromWeek
        ? { kind: 'area', area: 'agenda', tenantId, section: 'semana' }
        : { kind: 'area', area: 'agenda', tenantId, section: 'dia' }
  }
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Sobe ao topo tudo o que rola na vertical na área à vista e o `<main>` do painel. Lê o DOM em
 * vez de pedir a cada tela o seu contentor: uma lista nova que role também sobe.
 */
export function scrollAreaToTop(area: PanelArea): boolean {
  const scrolled: HTMLElement[] = []
  const main = document.getElementById('panel-main')
  if (main && main.scrollTop > 0) scrolled.push(main)
  const root = document.querySelector<HTMLElement>(`.panel-area[data-area="${area}"][data-active]`)
  root?.querySelectorAll<HTMLElement>('*').forEach((el) => {
    if (el.scrollTop > 0) scrolled.push(el)
  })
  const behavior: ScrollBehavior = reducedMotion() ? 'auto' : 'smooth'
  for (const el of scrolled) {
    if (typeof el.scrollTo === 'function') el.scrollTo({ top: 0, behavior })
    else el.scrollTop = 0
  }
  return scrolled.length > 0
}

/** O toque na aba da área à vista: um passo de cada vez (ver o topo do ficheiro). */
export function retapArea(route: AreaRoute): void {
  const root = areaRootOf(route)
  if (root) {
    // DEC-338 (4): a mudança de rota leva o ponto, com esta origem.
    noteNavOrigin('toque_repetido')
    navigatePanel(root)
    return
  }
  sendRetapPoint()
  for (const ref of starts.get(route.area) ?? []) {
    if (ref.current()) return
  }
  scrollAreaToTop(route.area)
}
