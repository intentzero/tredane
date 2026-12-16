/**
 * DEC-338 (4) — um ponto por abertura de área ou vista, para medir o uso das abas.
 *
 * Quem navega diz de onde veio (`noteNavOrigin`) antes de mudar a rota; o efeito em
 * `useNavMetrics` envia um ponto quando a área ou a vista mudam, com essa origem ou `link`.
 * O toque repetido que não muda a rota (volta a hoje, sobe ao topo) envia logo (`sendRetapPoint`).
 * O ponto leva só área, vista, origem e largura: o papel junta-o o servidor, e nada identifica
 * a pessoa nem o contato. Medir nunca parte a navegação: erros são ignorados.
 */
import { useEffect, useRef } from 'react'
import { NAV_VIEWS, type NavOrigin, type NavPoint, type NavView, type NavWidth } from '../../nav-metrics/vocab'
import type { PanelRoute } from './routes'

type AreaRoute = Extract<PanelRoute, { kind: 'area' }>
type Sender = (tenantId: string, point: NavPoint) => Promise<void>

let pendingOrigin: NavOrigin | null = null
let current: { tenantId: string; route: AreaRoute; send: Sender } | null = null

/** Diz a origem da próxima mudança de rota (aba, «Agendar» do centro, toque repetido). */
export function noteNavOrigin(origin: NavOrigin): void {
  pendingOrigin = origin
}

export function navWidthNow(): NavWidth {
  const w = window.innerWidth
  return w < 768 ? 'celular' : w < 1280 ? 'tablet' : 'desktop'
}

export function navViewOf(route: AreaRoute): NavView {
  const section = 'section' in route ? route.section : undefined
  return typeof section === 'string' && (NAV_VIEWS as readonly string[]).includes(section)
    ? (section as NavView)
    : '-'
}

function pointOf(route: AreaRoute, origin: NavOrigin): NavPoint {
  return { area: route.area, view: navViewOf(route), origin, width: navWidthNow() }
}

/** Toque repetido que fica na mesma rota: um ponto já, com a área e a vista à vista. */
export function sendRetapPoint(): void {
  if (!current) return
  void current.send(current.tenantId, pointOf(current.route, 'toque_repetido')).catch(() => {})
}

/**
 * Envia um ponto quando a área ou a vista mudam. `send` é `null` enquanto a membership desta
 * clínica não está pronta (o servidor recusaria) ou fora de uma área.
 */
export function useNavMetrics(route: PanelRoute | null, tenantReady: boolean, send: Sender | null): void {
  const area = route?.kind === 'area' ? route : null
  const key = area && tenantReady && send ? `${area.tenantId}|${area.area}|${navViewOf(area)}` : null
  const last = useRef<string | null>(null)

  useEffect(() => {
    current = area && tenantReady && send ? { tenantId: area.tenantId, route: area, send } : null
  })

  useEffect(() => {
    if (!key || !area || !send) return
    if (last.current === key) return
    last.current = key
    const origin = pendingOrigin ?? 'link'
    pendingOrigin = null
    void send(area.tenantId, pointOf(area, origin)).catch(() => {})
    // A chave resume área e vista; o resto da rota (id do contato, data) não conta.
  }, [key])
}

/** Só para testes. */
export function resetNavMetricsForTest(): void {
  pendingOrigin = null
  current = null
}
