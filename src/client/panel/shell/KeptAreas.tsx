import { Activity, useState, type ReactNode } from 'react'
import type { PanelArea, PanelRoute } from '../routes'
import { ShellSlotGate } from './ShellSlot'

export type ShellAreaRoute = Extract<PanelRoute, { kind: 'area' }>

/** Áreas com barra de navegação; Avisos tem shell próprio e fica de fora. */
const KEPT_ORDER: PanelArea[] = ['inicio', 'conversas', 'acompanhamento', 'agenda', 'clientes', 'clinica']

type Kept = {
  scope: string
  routes: Partial<Record<PanelArea, ShellAreaRoute>>
}

type Props = {
  route: ShellAreaRoute
  /**
   * Clínica + geração do contexto (DEC-017). Mudou a clínica, a geração ou o papel:
   * as áreas guardadas caem todas e nada de outro contexto é mostrado.
   */
  scope: string
  /** Áreas que o papel pode ver; uma área fora desta lista nunca fica guardada. */
  allowed: (area: PanelArea) => boolean
  render: (route: ShellAreaRoute) => ReactNode
}

/**
 * Trocar de área não desmonta a anterior: cada área visitada fica escondida
 * em `<Activity>`, com o seu estado (lista, filtros, rolagem). Escondida, os
 * efeitos dela param (tempo real, relógios); ao voltar, correm de novo e os dados
 * atualizam por cima do que já está na tela, sem esqueleto nem «Carregando…».
 */
export function KeptAreas({ route, scope, allowed, render }: Props) {
  const [kept, setKept] = useState<Kept>(() => ({ scope, routes: { [route.area]: route } }))

  let current = kept
  if (kept.scope !== scope) {
    current = { scope, routes: { [route.area]: route } }
  } else if (kept.routes[route.area] !== route) {
    current = { scope, routes: { ...kept.routes, [route.area]: route } }
  }
  if (current !== kept) setKept(current)

  return (
    <>
      {KEPT_ORDER.map((area) => {
        const areaRoute = current.routes[area]
        if (!areaRoute || !allowed(area)) return null
        const visible = area === route.area
        // `.panel-area` (display: contents) marca no DOM qual área está à vista. A área
        // escondida continua no DOM, por isso as regras do shell que leem o conteúdo
        // (`.panel-app:has(…)`, `.panel-shell-main:has(> …)`) têm de passar por
        // `.panel-area[data-active]`; senão, depois de visitar Conversas, o cabeçalho
        // das outras áreas sumia (teste em `shellCss.test.ts`).
        return (
          <div
            key={area}
            className="panel-area"
            data-area={area}
            data-active={visible ? '' : undefined}
          >
            <Activity mode={visible ? 'visible' : 'hidden'} name={`area-${area}`}>
              <ShellSlotGate open={visible}>{render(areaRoute)}</ShellSlotGate>
            </Activity>
          </div>
        )
      })}
    </>
  )
}
