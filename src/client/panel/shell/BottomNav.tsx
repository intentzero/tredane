import { Bell, Calendar, CalendarPlus, House, Kanban, MessageCircle, SlidersHorizontal, Users } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { useAgendaNovelties } from '../agendaNovelties'
import { useAuthSession } from '../auth/AuthContext'
import type { PanelArea, PanelRoute } from '../routes'
import { BrandMark } from '../ui/Brand'
import { areaNavLabel, areaRoute, navigatePanel, panelHref } from '../routes'
import { ShellActions } from './ShellActions'
import { useHomeBadgeCount, useHomeQueueCount } from '../screens/inicio/homeQueueCount'
import { useNeedsPersonCount } from '../screens/inbox/needsPersonCount'
import { useMediaQuery } from '../ui/useMediaQuery'
import { clientesTabRoute } from '../screens/clientes/clientesView'
import { useAgendarContext } from '../screens/agenda/agendarContext'
import { agendaTabRoute } from '../screens/agenda/agendaView'
import type { ShellAreaRoute } from './KeptAreas'
import { reselectTab } from './tabReselect'

/**
 * Início · Conversas · Acompanhar · Agenda · Clientes (+ Clínica owner). Opção C Confirmada;
 * DEC-240 põe o Início em primeiro. No celular (< 768 px) a Clínica sai da barra e vira o
 * ícone no cabeçalho do Início; o menu lateral mantém a Clínica.
 * DEC-334: no celular o Acompanhar é a vista «Em andamento» de Clientes e o lugar dele é do
 * «Agendar», no centro: Início · Conversas · Agendar · Agenda · Clientes.
 * DEC-341: é o único «Agendar» do celular; a Agenda não tem outro no Dia nem na Semana.
 */
const BASE_AREAS: PanelArea[] = ['inicio', 'conversas', 'acompanhamento', 'agenda', 'clientes']
const PHONE_AREAS: PanelArea[] = ['inicio', 'conversas', 'agenda', 'clientes']

type Props = {
  tenantId: string
  active: PanelArea
  showClinica: boolean
  /** DEC-204: profissional vê só a agenda. */
  agendaOnly?: boolean
  /** DEC-284: no desktop a clínica e o «Ao vivo» ficam no topo do menu, ao lado do símbolo. */
  identity?: ReactNode
  /** DEC-284: papel de quem está logada, ao lado da conta no fundo do menu (só desktop). */
  roleLabel?: string
  /** DEC-338 (3) e (6): a rota à vista, para o toque repetido e para marcar o «Agendar». */
  route?: ShellAreaRoute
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

export function BottomNav({ tenantId, active, showClinica, agendaOnly, identity, roleLabel, route: shown }: Props) {
  const desktop = useMediaQuery('(min-width: 1280px)')
  const phone = useMediaQuery('(max-width: 767.98px)')
  const base = phone ? PHONE_AREAS : BASE_AREAS
  const areas: PanelArea[] = agendaOnly
    ? ['agenda']
    : showClinica
      ? [...base, 'clinica']
      : base
  // DEC-334: o «Agendar» do centro, só no celular e só para quem opera a agenda.
  const showAgendar = phone && !agendaOnly
  // DEC-341: na Agenda do celular o «Agendar» leva o dia à vista e a profissional escolhida.
  const agendarCtx = useAgendarContext(tenantId)
  const agendarRoute: PanelRoute = {
    kind: 'area',
    area: 'agenda',
    tenantId,
    section: 'agendar',
    ...(agendarCtx
      ? {
          date: agendarCtx.date,
          ...(agendarCtx.professionalId ? { professionalId: agendarCtx.professionalId } : {}),
          ...(agendarCtx.fromWeek ? { fromWeek: true } : {}),
        }
      : {}),
  }
  // DEC-338 (6): no celular, com o Agendar aberto, fica marcado o «Agendar» do centro e não a
  // Agenda. DEC-372 (2), quadro 6: no desktop vale o mesmo para o «Agendar» lima do menu lateral.
  // No tablet o menu não tem «Agendar» e continua a marcar a Agenda.
  const showDeskAgendar = desktop && !agendaOnly
  const agendarOpen =
    (showAgendar || showDeskAgendar) && shown?.area === 'agenda' && shown.section === 'agendar'
  /** A rota de cada aba: Clientes e Agenda voltam à vista em que se estava (DEC-334, DEC-338). */
  const tabRoute = (area: PanelArea): PanelRoute =>
    phone && area === 'clientes'
      ? clientesTabRoute(tenantId)
      : area === 'agenda'
        ? agendaTabRoute(tenantId)
        : areaRoute(tenantId, area)

  const { api } = useAuthSession()
  // DEC-248(2): contador de novidades na Agenda (a profissional não opera a agenda).
  // DEC-316: no celular a Agenda não tem a faixa de novidades; o selo apontaria para nada.
  // O «Novo» continua no cartão do horário; no tablet e no desktop a faixa e o selo ficam.
  const allNovelties = useAgendaNovelties(api, tenantId, !agendaOnly).length
  const novelties = phone ? 0 : allNovelties
  // DEC-271(a): o total da fila do Início; é a linha «N precisam de você» do menu lateral.
  const homeQueue = useHomeQueueCount(tenantId)
  // DEC-306: o selo do Início conta só Pix e presença; as conversas «Precisa de alguém»
  // têm o selo da aba Conversas (teto 99+), para o mesmo número não aparecer duas vezes.
  const homeBadge = useHomeBadgeCount(tenantId)
  const needsPerson = useNeedsPersonCount(tenantId)

  // A Clínica não conta para as colunas do celular: lá ela fica escondida (DEC-240).
  const phoneColumns = areas.filter((a) => a !== 'clinica').length + (showAgendar ? 1 : 0)

  // DEC-284: quem espera por uma pessoa, numa linha (só desktop). Abre o grupo do fundo do menu,
  // por cima da Clínica e da conta: assim o aviso, quando aparece, não desloca nenhum dos dois.
  const attention =
    desktop && homeQueue > 0 && !agendaOnly ? (
      <a
        className="panel-nav-attention"
        href={panelHref(areaRoute(tenantId, 'inicio'))}
        aria-hidden="true"
        tabIndex={-1}
        onClick={(e) => {
          e.preventDefault()
          navigatePanel(areaRoute(tenantId, 'inicio'))
        }}
      >
        <Bell aria-hidden="true" size={18} strokeWidth={2} />
        {homeQueue === 1 ? '1 precisa de você' : `${homeQueue} precisam de você`}
      </a>
    ) : null

  // DEC-375 (6): no desktop uma linha fina abre o grupo do fundo do menu (aviso, Clínica, conta).
  // É ela que empurra o grupo para o fundo; os outros ficam colados por baixo dela.
  const footRule = desktop ? <span className="panel-nav-foot-rule" aria-hidden="true" /> : null

  return (
    <nav
      className={`panel-nav panel-nav-${phoneColumns}`}
      aria-label="Áreas"
    >
      {identity ? (
        <div className="panel-nav-head">
          <span className="panel-nav-brand" aria-hidden="true">
            <BrandMark size={28} label="" />
          </span>
          {identity}
        </div>
      ) : (
        <span className="panel-nav-brand" aria-hidden="true">
          <BrandMark size={40} label="" />
        </span>
      )}
      {/* DEC-353: no desktop o «Agendar» lima é o primeiro do menu lateral, por cima das áreas. */}
      {showDeskAgendar ? (
        <a
          className="panel-nav-desk-agendar"
          href={panelHref(agendarRoute)}
          aria-current={agendarOpen ? 'page' : undefined}
          onClick={(e) => {
            e.preventDefault()
            // DEC-338 (3): o toque repetido não acrescenta histórico nem recomeça o fluxo.
            if (agendarOpen) return
            navigatePanel(agendarRoute)
          }}
        >
          <CalendarPlus aria-hidden="true" size={20} strokeWidth={2} />
          <span className="panel-nav-label">Agendar</span>
        </a>
      ) : null}
      {areas.map((area) => {
        const Icon = areaIcon(area)
        // DEC-334: no celular a vista «Em andamento» (rota do Acompanhar) é da aba Clientes.
        const current =
          (area === active && !(area === 'agenda' && agendarOpen))
          || (phone && area === 'clientes' && active === 'acompanhamento')
        const route = tabRoute(area)
        return (
          <Fragment key={area}>
            {area === 'clinica' ? footRule : null}
            {area === 'clinica' ? attention : null}
            {showAgendar && area === 'agenda' ? (
              <a
                className="panel-nav-agendar"
                href={panelHref(agendarRoute)}
                aria-current={agendarOpen ? 'page' : undefined}
                onClick={(e) => {
                  e.preventDefault()
                  // DEC-338 (3): o toque repetido não acrescenta histórico nem recomeça o fluxo.
                  if (agendarOpen) return
                  navigatePanel(agendarRoute)
                }}
              >
                <span className="panel-nav-agendar-pill">
                  <CalendarPlus aria-hidden="true" size={22} strokeWidth={2} />
                </span>
                <span className="panel-nav-label">Agendar</span>
              </a>
            ) : null}
            <a
              href={panelHref(route)}
              className={area === 'clinica' ? 'panel-nav-rail-only' : undefined}
              aria-current={current ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault()
                // DEC-338 (3): na aba ativa fecha a folha, volta ao começo ou sobe ao topo.
                if (current && shown) {
                  reselectTab(shown)
                  return
                }
                // A vista lembrada pode ter mudado depois deste render (o efeito do seletor).
                navigatePanel(tabRoute(area))
              }}
            >
              <span className="panel-nav-icon">
                <Icon aria-hidden="true" size={24} strokeWidth={2} />
                {area === 'inicio' && homeBadge > 0 && !agendaOnly ? (
                  <span className="panel-nav-badge" aria-hidden="true">
                    {homeBadge > 9 ? '9+' : homeBadge}
                  </span>
                ) : null}
                {area === 'conversas' && needsPerson > 0 ? (
                  <span className="panel-nav-badge panel-nav-badge--attention" aria-hidden="true">
                    {needsPerson > 99 ? '99+' : needsPerson}
                  </span>
                ) : null}
                {area === 'agenda' && novelties > 0 ? (
                  <span className="panel-nav-badge" aria-hidden="true">
                    {novelties > 9 ? '9+' : novelties}
                  </span>
                ) : null}
              </span>
              <span className="panel-nav-label">{areaNavLabel(area)}</span>
              {area === 'inicio' && homeBadge > 0 && !agendaOnly ? (
                <span className="panel-sr-only">
                  {homeBadge === 1 ? ', 1 precisa de você' : `, ${homeBadge} precisam de você`}
                </span>
              ) : null}
              {area === 'conversas' && needsPerson > 0 ? (
                <span className="panel-sr-only">
                  {needsPerson === 1
                    ? ', 1 precisa de alguém'
                    : `, ${needsPerson} precisam de alguém`}
                </span>
              ) : null}
              {area === 'agenda' && novelties > 0 ? (
                <span className="panel-sr-only">
                  {novelties === 1 ? ', 1 novidade' : `, ${novelties} novidades`}
                </span>
              ) : null}
            </a>
          </Fragment>
        )
      })}
      {areas.includes('clinica') ? null : footRule}
      {areas.includes('clinica') ? null : attention}
      {/* Desktop ≥ 1280: a conta fecha o grupo do fundo do menu, em todas as áreas; a busca passa
          para o cabeçalho (DEC-284). */}
      <ShellActions
        className="panel-nav-actions"
        tenantId={tenantId}
        accountPlacement="top"
        showSearch={!agendaOnly && !desktop}
        isOwner={showClinica}
        roleLabel={desktop ? roleLabel : undefined}
      />
    </nav>
  )
}
