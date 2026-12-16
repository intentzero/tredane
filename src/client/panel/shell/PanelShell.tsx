import type { ShellAreaRoute } from './KeptAreas'
import { useEffect, useState, type ReactNode } from 'react'
import { useAuthSession } from '../auth/AuthContext'
import type { PanelArea } from '../routes'
import { areaTitle, navigatePanel, panelHref, type PanelRoute } from '../routes'
import {
  AccessEndedState,
  ErrorState,
  ForbiddenState,
} from '../states/StatusScreens'
import { useTenant } from '../tenant/TenantContext'
import { NeedsPersonAlerts } from '../screens/inbox/NeedsPersonAlerts'
import { WhatsappInterruptBanner } from '../screens/clinic/whatsapp/WhatsappScreen'
import { useWhatsapp } from '../screens/clinic/whatsapp/useWhatsapp'
import { BottomNav } from './BottomNav'
import { CalendarPlus } from 'lucide-react'
import { ShellActions } from './ShellActions'
import { PeopleSearchButton, SearchShortcut } from './PeopleSearch'
import { ShellIdentity } from './ShellIdentity'
import { ShellSlotProvider } from './ShellSlot'
import { useCompactHeader } from './useCompactHeader'
import { OfflineStrip } from '../states/OfflineStrip'
import { BrandMark } from '../ui/Brand'
import { AppLoading } from '../ui/AuthAtmosphere'
import { useKeyboardViewport } from '../ui/useKeyboardViewport'
import { useMediaQuery } from '../ui/useMediaQuery'
import { TeamDirectoryProvider } from '../team/TeamDirectory'
import type { PanelApi } from '../api'
import { useAreaPrefetch } from './prefetchAreas'

type Props = {
  area: PanelArea
  tenantId: string
  children: ReactNode
  /** M-14 avisos — sem barra inferior. */
  hideNav?: boolean
  /** Conversa aberta: no celular fica em tela cheia, sem barra inferior (ux-ui.md). */
  immersiveOnPhone?: boolean
  /** DEC-338 (3) e (6): a rota à vista, para a barra. */
  route?: ShellAreaRoute
}

export function PanelShell({
  area,
  tenantId,
  children,
  hideNav,
  immersiveOnPhone,
  route,
}: Props) {
  const { active, selectTenant, listState, generation } = useTenant()
  const { api } = useAuthSession()
  const { conn: waConn } = useWhatsapp(api, tenantId, generation)
  const [offline, setOffline] = useState(!navigator.onLine)
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null)
  useKeyboardViewport()
  // DEC-284: a partir de 1280 px a clínica vai para o topo do menu e o cabeçalho ganha busca e «Agendar».
  const desktop = useMediaQuery('(min-width: 1280px)')
  // DEC-308: no celular o título grande recolhe ao rolar a tela.
  const phone = useMediaQuery('(max-width: 767.98px)')
  const [mainEl, setMainEl] = useState<HTMLElement | null>(null)
  // DEC-309: o <main> (tabindex -1) só mostra o anel quando o foco veio do «Saltar para o conteúdo».
  const [skipTarget, setSkipTarget] = useState(false)
  const compact = useCompactHeader(mainEl, phone, area)

  useEffect(() => {
    const on = () => setOffline(false)
    const off = () => setOffline(true)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])

  const readyContext = active.phase === 'ready' ? active.context : null
  const tenantMismatch = Boolean(readyContext && readyContext.tenantId !== tenantId)

  useEffect(() => {
    if (tenantMismatch) void selectTenant(tenantId)
  }, [tenantMismatch, tenantId, selectTenant])

  if (active.phase === 'none' || active.phase === 'switching' || tenantMismatch) {
    const hint = active.phase === 'switching' ? active.nameHint : undefined
    return (
      <AppLoading
        label={
          tenantMismatch
            ? 'Atualizando a clínica…'
            : hint
              ? `Abrindo ${hint}…`
              : 'Abrindo clínica…'
        }
      />
    )
  }

  if (active.phase === 'forbidden') {
    return (
      <ForbiddenState
        title="Você não tem acesso a esta área"
        description="Esta clínica não está disponível na sua conta, ou o acesso foi revogado."
        actionLabel="Escolher clínica"
        onAction={() => navigatePanel({ kind: 'clinicas' }, true)}
      />
    )
  }

  if (active.phase === 'ended') {
    return (
      <AccessEndedState
        title="Acesso encerrado"
        description="Esta clínica foi suspensa ou o seu acesso terminou. Os dados deixaram de ser apresentados."
        actionLabel="Escolher clínica"
        onAction={() => navigatePanel({ kind: 'clinicas' }, true)}
      />
    )
  }

  if (active.phase === 'error') {
    return (
      <ErrorState
        title="Falha ao abrir a clínica"
        description={active.message}
        actionLabel="Tentar de novo"
        onAction={() => void selectTenant(tenantId)}
      />
    )
  }

  const ctx = active.context
  const isOwner = ctx.role === 'owner'
  const isProfessional = ctx.role === 'professional'

  // DEC-240: a profissional não tem Início; o endereço leva-a à Agenda, sem erro.
  if (isProfessional && area === 'inicio') {
    return <RedirectToAgenda tenantId={ctx.tenantId} />
  }

  if (isProfessional && area !== 'agenda') {
    return (
      <div className="panel-app" lang="pt-BR">
        <ForbiddenState
          title="A sua área é a agenda"
          description="O dia inteiro da clínica fica na Agenda. Conversas e configuração são da equipe."
          actionLabel="Ir para a Agenda"
          onAction={() =>
            navigatePanel(
              { kind: 'area', area: 'agenda', tenantId: ctx.tenantId, section: 'dia' },
              true,
            )
          }
        />
      </div>
    )
  }

  if (area === 'clinica' && !isOwner) {
    return (
      <div className="panel-app" lang="pt-BR">
        <ForbiddenState
          title="Você não tem acesso a esta área"
          description="A configuração da clínica é só para o responsável. Nenhum dado foi carregado."
          actionLabel="Ir para o Início"
          onAction={() =>
            navigatePanel({ kind: 'area', area: 'inicio', tenantId: ctx.tenantId }, true)
          }
        />
      </div>
    )
  }

  const avisosOnly = hideNav || area === 'avisos'
  const identity = (
    <ShellIdentity
      tenantId={ctx.tenantId}
      name={ctx.name}
      area={area}
      tenants={listState.phase === 'ready' ? listState.tenants : []}
      offline={offline}
    />
  )
  const agendarRoute: PanelRoute = { kind: 'area', area: 'agenda', tenantId: ctx.tenantId, section: 'agendar' }
  const roleLabel = isOwner ? 'Responsável' : isProfessional ? 'Profissional' : 'Atendente'
  // Menu lateral do desktop: a clínica numa cápsula com o papel, «Ao vivo» na linha do símbolo.
  const navIdentity = (
    <ShellIdentity
      tenantId={ctx.tenantId}
      name={ctx.name}
      area={area}
      tenants={listState.phase === 'ready' ? listState.tenants : []}
      offline={offline}
      variant="nav"
      roleLabel={roleLabel}
    />
  )

  return (
    // Quem atende aparece pelo nome do cadastro ou e-mail em todo o painel (TeamDirectory).
    <TeamDirectoryProvider tenantId={ctx.tenantId} api={isProfessional ? null : api} generation={generation}>
    <div
      className={`panel-app${immersiveOnPhone ? ' panel-app--immersive' : ''}`}
      data-area={area}
      lang="pt-BR"
    >
      {/* Pré-busca do arranque: a primeira visita a cada área abre sem esqueleto. */}
      <AreaPrefetch api={api} tenantId={ctx.tenantId} generation={generation} role={ctx.role} area={area} />
      <a className="panel-skip-link" href="#panel-main" onClick={() => setSkipTarget(true)}>
        Saltar para o conteúdo
      </a>
      {!avisosOnly ? (
        <header className="panel-shell-header" data-compact={compact ? '' : undefined}>
          <div className="panel-shell-lead">
            <BrandMark size={32} />
            <div className="panel-shell-titles">
              {/* DEC-334: no celular o Acompanhar é a vista «Em andamento» de Clientes. */}
              <h1 className="panel-title-lg">
                {areaTitle(phone && area === 'acompanhamento' ? 'clientes' : area)}
              </h1>
              {desktop ? null : identity}
            </div>
          </div>
          <div ref={setSlotEl} className="panel-shell-slot" />
          {desktop && !isProfessional ? (
            <div className="panel-shell-desk">
              <PeopleSearchButton tenantId={ctx.tenantId} isOwner={isOwner} variant="field" />
              <a
                className="panel-btn panel-btn-accent panel-shell-agendar"
                href={panelHref(agendarRoute)}
                onClick={(e) => {
                  e.preventDefault()
                  navigatePanel(agendarRoute)
                }}
              >
                <CalendarPlus aria-hidden="true" size={18} strokeWidth={2} />
                Agendar
              </a>
            </div>
          ) : null}
          <ShellActions
            className="panel-shell-actions"
            tenantId={ctx.tenantId}
            accountPlacement="bottom end"
            showSearch={!isProfessional}
            isOwner={isOwner}
          />
        </header>
      ) : null}

      {offline ? (
        <OfflineStrip />
      ) : null}

      {!avisosOnly ? (
        <WhatsappInterruptBanner
          tenantId={ctx.tenantId}
          conn={waConn}
          isOwner={isOwner}
        />
      ) : null}

      {!avisosOnly && api ? (
        <NeedsPersonAlerts
          tenantId={ctx.tenantId}
          api={api}
          generation={generation}
        />
      ) : null}

      <main
        ref={setMainEl}
        id="panel-main"
        data-skip-target={skipTarget ? '' : undefined}
        onBlur={() => setSkipTarget(false)}
        tabIndex={-1}
        className={`panel-shell-main${avisosOnly ? ' panel-shell-main--flush' : ''}`}
      >
        <ShellSlotProvider value={slotEl}>{children}</ShellSlotProvider>
      </main>

      {/* DEC-271(f): ⌘K / Ctrl+K abre a busca única de qualquer área (não a profissional). */}
      {!isProfessional ? <SearchShortcut tenantId={ctx.tenantId} isOwner={isOwner} /> : null}

      {!avisosOnly ? (
        <BottomNav
          tenantId={ctx.tenantId}
          active={area}
          showClinica={isOwner}
          agendaOnly={isProfessional}
          identity={desktop ? navIdentity : undefined}
          roleLabel={roleLabel}
          route={route}
        />
      ) : null}
    </div>
    </TeamDirectoryProvider>
  )
}

function AreaPrefetch(props: {
  api: PanelApi | null
  tenantId: string
  generation: number
  role: string
  area: PanelArea
}) {
  useAreaPrefetch(props)
  return null
}

function RedirectToAgenda({ tenantId }: { tenantId: string }) {
  useEffect(() => {
    navigatePanel({ kind: 'area', area: 'agenda', tenantId, section: 'dia' }, true)
  }, [tenantId])
  return <AppLoading label="Abrindo a Agenda…" />
}
