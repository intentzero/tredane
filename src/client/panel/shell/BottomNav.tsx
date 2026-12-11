import { Calendar, House, Kanban, MessageCircle, SlidersHorizontal, Users } from 'lucide-react'
import { useAgendaNovelties } from '../agendaNovelties'
import { useAuthSession } from '../auth/AuthContext'
import type { PanelArea } from '../routes'
import { BrandMark } from '../ui/Brand'
import { areaNavLabel, areaRoute, navigatePanel, panelHref } from '../routes'
import { ShellActions } from './ShellActions'
import { useHomeQueueCount } from '../screens/inicio/homeQueueCount'

/**
 * Início · Conversas · Acompanhar · Agenda · Clientes (+ Clínica owner). Opção C Confirmada;
 * DEC-240 põe o Início em primeiro. No celular (< 768 px) a Clínica sai da barra e vira o
 * ícone no cabeçalho do Início; o menu lateral mantém a Clínica.
 */
const BASE_AREAS: PanelArea[] = ['inicio', 'conversas', 'acompanhamento', 'agenda', 'clientes']

type Props = {
  tenantId: string
  active: PanelArea
  showClinica: boolean
  /** DEC-204: profissional vê só a agenda. */
  agendaOnly?: boolean
}

function areaIcon(area: PanelArea) {
  switch (area) {
    case 'inicio':
      return House
    case 'conversas':
      return MessageCircle
    case 'acompanhamento':
      return Kanban
    case 'agenda':
      return Calendar
    case 'clientes':
      return Users
    default:
      return SlidersHorizontal
  }
}

export function BottomNav({ tenantId, active, showClinica, agendaOnly }: Props) {
  const areas: PanelArea[] = agendaOnly
    ? ['agenda']
    : showClinica
      ? [...BASE_AREAS, 'clinica']
      : BASE_AREAS

  const { api } = useAuthSession()
  // DEC-248(2): contador de novidades na Agenda (a profissional não opera a agenda).
  const novelties = useAgendaNovelties(api, tenantId, !agendaOnly).length
  // DEC-269(a): o total da fila do Início vira o selo da aba.
  const homeQueue = useHomeQueueCount(tenantId)

  // A Clínica não conta para as colunas do celular: lá ela fica escondida (DEC-240).
  const phoneColumns = areas.filter((a) => a !== 'clinica').length

  return (
    <nav
      className={`panel-nav panel-nav-${phoneColumns}`}
      aria-label="Áreas"
    >
      <span className="panel-nav-brand" aria-hidden="true">
        <BrandMark size={40} label="" />
      </span>
      {areas.map((area) => {
        const Icon = areaIcon(area)
        const current = area === active
        const route = areaRoute(tenantId, area)
        return (
          <a
            key={area}
            href={panelHref(route)}
            className={area === 'clinica' ? 'panel-nav-rail-only' : undefined}
            aria-current={current ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault()
              navigatePanel(route)
            }}
          >
            <span className="panel-nav-icon">
              <Icon aria-hidden="true" size={24} strokeWidth={2} />
              {area === 'inicio' && homeQueue > 0 && !agendaOnly ? (
                <span className="panel-nav-badge" aria-hidden="true">
                  {homeQueue > 9 ? '9+' : homeQueue}
                </span>
              ) : null}
              {area === 'agenda' && novelties > 0 ? (
                <span className="panel-nav-badge" aria-hidden="true">
                  {novelties > 9 ? '9+' : novelties}
                </span>
              ) : null}
            </span>
            {areaNavLabel(area)}
            {area === 'inicio' && homeQueue > 0 && !agendaOnly ? (
              <span className="panel-sr-only">
                {homeQueue === 1 ? ', 1 precisa de você' : `, ${homeQueue} precisam de você`}
              </span>
            ) : null}
            {area === 'agenda' && novelties > 0 ? (
              <span className="panel-sr-only">
                {novelties === 1 ? ', 1 novidade' : `, ${novelties} novidades`}
              </span>
            ) : null}
          </a>
        )
      })}
      {/* Desktop ≥ 1280: sino + conta no fundo do rail (mock ConversasDesktopProposta). */}
      <ShellActions
        className="panel-nav-actions"
        tenantId={tenantId}
        accountPlacement="top"
        showSearch={!agendaOnly}
        isOwner={showClinica}
      />
    </nav>
  )
}
