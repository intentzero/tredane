import { useEffect, useRef } from 'react'
import { navigatePanel, type PanelArea, type PanelRoute } from '../routes'
import { agendaTabRoute } from '../screens/agenda/agendaView'
import type { ShellAreaRoute } from './KeptAreas'

/**
 * DEC-338 (3): tocar de novo na aba ativa.
 *
 * Um contrato só, para todas as áreas: (1) com uma folha ou um detalhe aberto, volta à raiz
 * da área, que fecha a folha; (2) na raiz, a área volta ao começo, se tiver um começo
 * (Agenda: hoje; Acompanhar: a primeira etapa com contatos); (3) no começo, sobe ao topo.
 * Nunca acrescenta entrada ao histórico. A raiz passa por `navigatePanel`, por isso a
 * guarda de rascunho por gravar (`leaveGuard`) vale também aqui.
 *
 * Cada área regista o seu começo com `useTabReset` enquanto está à vista; a área escondida
 * pelo KeptAreas tem os efeitos parados e por isso não responde.
 */

/** Devolve `true` se mudou alguma coisa (não estava no começo). */
type ResetFn = () => boolean

const resets = new Map<PanelArea, ResetFn>()

export function useTabReset(area: PanelArea, reset: ResetFn): void {
  const ref = useRef(reset)
  useEffect(() => {
    ref.current = reset
  })
  useEffect(() => {
    const fn: ResetFn = () => ref.current()
    resets.set(area, fn)
    return () => {
      if (resets.get(area) === fn) resets.delete(area)
    }
  }, [area])
}

/** A rota está na raiz da área (sem folha, detalhe ou fluxo aberto por cima). */
export function isAreaRoot(route: ShellAreaRoute): boolean {
  switch (route.area) {
    case 'inicio':
    case 'avisos':
      return true
    case 'conversas':
      return route.section === 'lista'
    case 'acompanhamento':
      return route.section === 'quadro'
    case 'agenda':
      return route.section === 'dia' || route.section === 'semana'
    case 'clientes':
      return route.section === 'lista'
    case 'clinica':
      return route.section === 'hub'
  }
}

/** A raiz da área da rota, sem filtros de link (a Agenda na vista em que se estava). */
export function areaRootRoute(route: ShellAreaRoute): PanelRoute {
  const { tenantId } = route
  switch (route.area) {
    case 'inicio':
    case 'avisos':
      return { kind: 'area', area: route.area, tenantId }
    case 'conversas':
      return { kind: 'area', area: 'conversas', tenantId, section: 'lista' }
    case 'acompanhamento':
      return { kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' }
    case 'agenda':
      return route.fromWeek
        ? { kind: 'area', area: 'agenda', tenantId, section: 'semana' }
        : agendaTabRoute(tenantId)
    case 'clientes':
      return { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
    case 'clinica':
      return { kind: 'area', area: 'clinica', tenantId, section: 'hub' }
  }
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Sobe ao topo o que estiver rolado na área à vista: o `<main>` do painel e as listas que
 * rolam por dentro (marcadas pelo próprio CSS com `overflow-y`). Devolve `true` se subiu.
 */
export function scrollAreaToTop(doc: Document = document): boolean {
  const main = doc.getElementById('panel-main')
  const area = doc.querySelector<HTMLElement>('.panel-area[data-active]')
  const candidates: HTMLElement[] = []
  if (main) candidates.push(main)
  if (area) candidates.push(...Array.from(area.querySelectorAll<HTMLElement>('*')))
  const scrolled = candidates.filter((el) => el.scrollTop > 0)
  const behavior: ScrollBehavior = reducedMotion() ? 'auto' : 'smooth'
  for (const el of scrolled) {
    if (typeof el.scrollTo === 'function') el.scrollTo({ top: 0, behavior })
    else el.scrollTop = 0
  }
  return scrolled.length > 0
}

export type ReselectStep = 'root' | 'reset' | 'top' | 'none'

/** O passo que o toque na aba ativa deu. */
export function reselectTab(route: ShellAreaRoute): ReselectStep {
  if (!isAreaRoot(route)) {
    navigatePanel(areaRootRoute(route), true)
    return 'root'
  }
  if (resets.get(route.area)?.() === true) return 'reset'
  return scrollAreaToTop() ? 'top' : 'none'
}

/** Só para testes. */
export function clearTabResets(): void {
  resets.clear()
}
