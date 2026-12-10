/**
 * Início (TEL-14 / DEC-240; mocks M-96 a M-100 e desktop/Inicio).
 *
 * Tela inicial da responsável e da atendente. Cada bloco carrega e falha
 * sozinho (M-99): o resumo do servidor (`/home`), a caixa de entrada, a agenda
 * de hoje, as etapas do Acompanhamento e a configuração da clínica. Qualquer
 * evento em tempo real refaz o carregamento sem piscar (§6.2).
 */
import { useUser } from '@clerk/react'
import { Check, ChevronRight, RotateCw, SlidersHorizontal } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from 'react-aria-components'
import type {
  AgendaAppointmentItem,
  AgendaViewResponse,
  ClinicConfigSnapshot,
  HomeSummary,
  InboxListResponse,
  PanelApi,
  PipelineListResponse,
} from '../../api'
import { useAuthSession } from '../../auth/AuthContext'
import { staffFirstNameFromDisplay, synthStaffFirstName } from '../../auth/staffDisplayName'
import { useClinicTimezone } from '../../clinicTimezone'
import {
  InboxRealtimeProvider,
  isAcompanhamentoEvent,
  isClinicConfigEvent,
  isInboxEvent,
  isScheduleEvent,
  useInboxRealtime,
} from '../../realtime/InboxRealtime'
import type { RealtimeServerEvent } from '../../realtime/connection'
import { freeSlotsOfDay } from '../agenda/freeSlots'
import { shortName } from '../agenda/dayList'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { ShellSlot } from '../../shell/ShellSlot'
import { useTenant } from '../../tenant/TenantContext'
import { clinicSetupSteps } from '../clinic/setupSteps'
import {
  agendaHeadline,
  appointmentTag,
  civilToday,
  dayAndTime,
  dueLabel,
  formatBrl,
  formatClock,
  formatToday,
  greeting,
  joinNames,
  nextFreeSlot,
  waitLabel,
} from './inicioModel'

type Block<T> =
  | { phase: 'loading' }
  | { phase: 'ready'; data: T }
  | { phase: 'error' }

type Loader<T> = () => Promise<T>

/** Um bloco do Início: carrega, guarda o último valor bom e refaz sem piscar. */
function useBlock<T>(load: Loader<T> | null, deps: unknown[]) {
  const [state, setState] = useState<Block<T>>({ phase: 'loading' })
  const loadRef = useRef(load)
  loadRef.current = load
  const seq = useRef(0)

  const run = useCallback(async (keep: boolean) => {
    const fn = loadRef.current
    if (!fn) return
    const id = ++seq.current
    if (!keep) setState({ phase: 'loading' })
    try {
      const data = await fn()
      if (id === seq.current) setState({ phase: 'ready', data })
    } catch {
      // Ao refazer em segundo plano, mantém o último valor bom (§6.2).
      if (id === seq.current) {
        setState((prev) => (keep && prev.phase === 'ready' ? prev : { phase: 'error' }))
      }
    }
  }, [])

  // Ao voltar ao Início (área escondida em `KeptAreas`), o efeito corre de novo com as
  // mesmas dependências: refaz por cima do que está na tela. Dependências novas apagam.
  const loadedDeps = useRef<unknown[] | null>(null)
  useEffect(() => {
    const same =
      loadedDeps.current !== null &&
      loadedDeps.current.length === deps.length &&
      loadedDeps.current.every((d, i) => Object.is(d, deps[i]))
    loadedDeps.current = deps
    void run(same)
  }, deps)

  return { state, reload: (keep = false) => void run(keep) }
}

function go(route: PanelRoute) {
  return (e: { preventDefault(): void }) => {
    e.preventDefault()
    navigatePanel(route)
  }
}

/** O Início ouve conversas, agenda, Acompanhar e a configuração da clínica (§6.2, DEC-240). */
function isHomeEvent(event: RealtimeServerEvent): boolean {
  return (
    isInboxEvent(event)
    || isScheduleEvent(event)
    || isAcompanhamentoEvent(event)
    || isClinicConfigEvent(event)
  )
}

/** Só montar dentro de ClerkProvider (AUTH_MODE=clerk). */
function ClerkFirstName({ children }: { children: (name: string | null) => ReactNode }) {
  const { user } = useUser()
  return <>{children(staffFirstNameFromDisplay(user?.firstName, user?.fullName))}</>
}

export function InicioScreen({ tenantId }: { tenantId: string }) {
  const { api, authMode, clerkUserId } = useAuthSession()
  const { generation, active } = useTenant()
  if (!api) return null
  const role = active.phase === 'ready' ? active.context.role : null
  const content = (name: string | null) => (
    <InicioContent
      api={api}
      tenantId={tenantId}
      generation={generation}
      isOwner={role === 'owner'}
      firstName={name}
    />
  )
  return (
    <InboxRealtimeProvider
      tenantId={tenantId}
      api={api}
      generation={generation}
      acceptEvent={isHomeEvent}
    >
      {authMode === 'clerk' ? (
        <ClerkFirstName>{(name) => content(name ?? synthStaffFirstName(clerkUserId))}</ClerkFirstName>
      ) : (
        content(synthStaffFirstName(clerkUserId))
      )}
    </InboxRealtimeProvider>
  )
}

export function InicioContent({
  api,
  tenantId,
  generation,
  isOwner,
  firstName = null,
  now: nowProp,
}: {
  api: PanelApi
  tenantId: string
  generation: number
  isOwner: boolean
  /** Primeiro nome de quem está logada; sem nome, a saudação fica só «Boa tarde». */
  firstName?: string | null
  /** Testes: relógio fixo. */
  now?: number
}) {
  const opts = { generation, expectGeneration: () => generation }
  const timezone = useClinicTimezone(api, tenantId, generation)
  const [now, setNow] = useState(() => nowProp ?? Date.now())
  const today = civilToday(timezone, now)

  const summary = useBlock<HomeSummary>(() => api.getHomeSummary(tenantId, opts), [tenantId, generation])
  const inbox = useBlock<InboxListResponse>(
    () => api.listInboxConversations(tenantId, { filter: 'unassigned', limit: 3 }, opts),
    [tenantId, generation],
  )
  const agenda = useBlock<AgendaViewResponse>(
    () => api.queryAgenda(tenantId, { date: today, view: 'day' }, opts),
    [tenantId, generation, today],
  )
  const pipeline = useBlock<PipelineListResponse>(
    () => api.listPipelineOpportunities(tenantId, { limit: 1 }, opts),
    [tenantId, generation],
  )
  const config = useBlock<ClinicConfigSnapshot>(
    () => api.getClinicConfig(tenantId, opts),
    [tenantId, generation],
  )

  const realtime = useInboxRealtime((signals) => {
    if (signals.length === 0) return
    if (nowProp === undefined) setNow(Date.now())
    summary.reload(true)
    inbox.reload(true)
    agenda.reload(true)
    pipeline.reload(true)
    config.reload(true)
  }, 400)

  // O relógio do cabeçalho e o «em N min» andam sozinhos.
  useEffect(() => {
    if (nowProp !== undefined) return
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [nowProp])

  const allLoading =
    summary.state.phase === 'loading' &&
    inbox.state.phase === 'loading' &&
    agenda.state.phase === 'loading'

  if (allLoading) {
    return (
      <div className="inicio" aria-busy="true">
        <ClinicHeaderLink tenantId={tenantId} isOwner={isOwner} />
        <p className="visually-hidden" role="status">
          Carregando o Início…
        </p>
        <div className="inicio-hello">
          <span className="inicio-skel inicio-skel--title" />
          <span className="inicio-skel inicio-skel--line" />
        </div>
        <div className="inicio-skel inicio-skel--card" />
        <div className="inicio-skel inicio-skel--card inicio-skel--tall" />
        <div className="inicio-skel inicio-skel--card" />
      </div>
    )
  }

  const setupSteps =
    isOwner && config.state.phase === 'ready' ? clinicSetupSteps(config.state.data.readiness) : null
  const setupIncomplete = setupSteps !== null && setupSteps.some((s) => !s.ok)
  const whatsappConnected =
    summary.state.phase === 'ready' ? summary.state.data.clinic.whatsapp === 'connected' : true

  return (
    <div className="inicio">
      <ClinicHeaderLink tenantId={tenantId} isOwner={isOwner} />
      {realtime === 'reconnecting' ? (
        <p className="inicio-reconnecting" role="status">
          <RotateCw aria-hidden="true" size={16} />
          Reconectando… as informações podem estar desatualizadas.
        </p>
      ) : null}

      <div className="inicio-hello">
        <p className="inicio-greeting">
          {firstName ? `${greeting(timezone, now)}, ${firstName}` : greeting(timezone, now)}
        </p>
        <p className="inicio-date">{formatToday(timezone, now)}</p>
      </div>

      <div className="inicio-grid">
        <div className="inicio-col inicio-col--main">
          {setupIncomplete && setupSteps ? (
            <SetupCard tenantId={tenantId} steps={setupSteps} />
          ) : (
            <NeedsYouCard
              tenantId={tenantId}
              summary={summary.state}
              inbox={inbox.state}
              timezone={timezone}
              now={now}
              onRetry={() => {
                summary.reload()
                inbox.reload()
              }}
            />
          )}
          <AgendaCard
            tenantId={tenantId}
            today={today}
            timezone={timezone}
            now={now}
            state={agenda.state}
            whatsappConnected={whatsappConnected}
            onRetry={() => agenda.reload()}
          />
        </div>

        <div className="inicio-col inicio-col--side">
          {whatsappConnected ? (
            <>
              <AssistantCard
                summary={summary.state}
                aiOn={
                  config.state.phase === 'ready'
                    ? config.state.data.settings.aiAssistEnabled === true
                    : null
                }
                onRetry={() => summary.reload()}
              />
              <WeekCard
                tenantId={tenantId}
                summary={summary.state}
                pipeline={pipeline.state}
                onRetry={() => {
                  summary.reload()
                  pipeline.reload()
                }}
              />
            </>
          ) : null}
          {isOwner && summary.state.phase === 'ready' ? (
            <ClinicStatusCard tenantId={tenantId} clinic={summary.state.data.clinic} />
          ) : null}
        </div>
      </div>
    </div>
  )
}

/** DEC-240: no celular a Clínica fica como ícone no cabeçalho do Início, só para a responsável. */
function ClinicHeaderLink({ tenantId, isOwner }: { tenantId: string; isOwner: boolean }) {
  if (!isOwner) return null
  const route: PanelRoute = { kind: 'area', area: 'clinica', tenantId, section: 'hub' }
  return (
    <ShellSlot>
      <a
        className="inicio-clinic-link"
        href={panelHref(route)}
        aria-label="Configurar a clínica"
        onClick={go(route)}
      >
        <SlidersHorizontal aria-hidden="true" size={20} />
      </a>
    </ShellSlot>
  )
}

function BlockError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <>
      <div className="inicio-block-error" role="alert">
        <p className="inicio-block-error-title">Não foi possível carregar {what}.</p>
        <p className="inicio-block-error-hint">O resto do Início continua atualizado.</p>
      </div>
      <Button className="panel-btn-secondary inicio-retry" onPress={onRetry}>
        Tentar de novo
      </Button>
    </>
  )
}

function CardSkeleton() {
  return <div className="inicio-skel inicio-skel--inner" aria-hidden="true" />
}

function NeedsYouCard({
  tenantId,
  summary,
  inbox,
  timezone,
  now,
  onRetry,
}: {
  tenantId: string
  summary: Block<HomeSummary>
  inbox: Block<InboxListResponse>
  timezone: string
  now: number
  onRetry: () => void
}) {
  if (summary.phase === 'error' || inbox.phase === 'error') {
    return (
      <section className="inicio-card" aria-labelledby="inicio-precisa">
        <h2 id="inicio-precisa" className="inicio-card-title">
          Precisa de você
        </h2>
        <BlockError what="o que precisa de você" onRetry={onRetry} />
      </section>
    )
  }
  if (summary.phase === 'loading' || inbox.phase === 'loading') {
    return (
      <section className="inicio-card" aria-busy="true" aria-labelledby="inicio-precisa">
        <h2 id="inicio-precisa" className="inicio-card-title">
          Precisa de você
        </h2>
        <CardSkeleton />
      </section>
    )
  }

  const counts = inbox.data.counts
  const s = summary.data.needsYou
  const conversas: PanelRoute = { kind: 'area', area: 'conversas', tenantId, section: 'lista' }
  const agendaRoute: PanelRoute = { kind: 'area', area: 'agenda', tenantId, section: 'dia' }
  const unassignedNames = inbox.data.conversations
    .map((c) => c.contact.displayName)
    .filter((n): n is string => Boolean(n))
  const oldest = inbox.data.conversations
    .map((c) => c.lastMessageAt)
    .filter((t): t is number => t != null)
    .reduce<number | null>((min, t) => (min === null || t < min ? t : min), null)

  const rows: Array<{ key: string; title: string; detail?: string; trail?: string; route: PanelRoute }> = []
  if (counts.unassigned > 0) {
    rows.push({
      key: 'unassigned',
      title:
        counts.unassigned === 1
          ? '1 conversa sem responsável'
          : `${counts.unassigned} conversas sem responsável`,
      detail: joinNames(unassignedNames, counts.unassigned),
      trail: oldest !== null ? waitLabel(now - oldest) : undefined,
      route: conversas,
    })
  }
  if (counts.mine > 0) {
    rows.push({
      key: 'mine',
      title: counts.mine === 1 ? '1 espera a sua resposta' : `${counts.mine} esperam a sua resposta`,
      route: conversas,
    })
  }
  if (s.pendingPix > 0) {
    const p = s.nextPix
    rows.push({
      key: 'pix',
      title: s.pendingPix === 1 ? '1 sinal aguarda o Pix' : `${s.pendingPix} sinais aguardam o Pix`,
      detail: p
        ? [
            p.contactLabel,
            formatBrl(p.amountCents),
            p.startsAt !== null ? dayAndTime(p.startsAt, timezone, now) : null,
          ]
            .filter(Boolean)
            .join(' · ')
        : undefined,
      trail: p?.expiresAt != null ? dueLabel('vence', p.expiresAt, timezone, now) : undefined,
      route: agendaRoute,
    })
  }
  if (s.presenceAwaiting > 0) {
    const p = s.nextPresence
    rows.push({
      key: 'presence',
      title:
        s.presenceAwaiting === 1
          ? '1 presença sem resposta'
          : `${s.presenceAwaiting} presenças sem resposta`,
      detail: p ? `${p.contactLabel} · ${dayAndTime(p.startsAt, timezone, now)}` : undefined,
      trail: p?.deadlineAt != null ? dueLabel('prazo', p.deadlineAt, timezone, now) : undefined,
      route: agendaRoute,
    })
  }

  if (rows.length === 0) {
    return (
      <section className="inicio-card inicio-card--done" aria-labelledby="inicio-emdia">
        <span className="inicio-done-mark" aria-hidden="true">
          <Check size={22} strokeWidth={2.5} />
        </span>
        <div>
          <h2 id="inicio-emdia" className="inicio-card-title">
            Tudo em dia
          </h2>
          <p className="inicio-card-sub">
            Nenhuma conversa espera por você.
            {summary.data.assistantToday.handlingNow
              ? ` A assistente atende ${summary.data.assistantToday.handlingNow} agora.`
              : ''}
          </p>
        </div>
      </section>
    )
  }

  const total = counts.unassigned + counts.mine + s.pendingPix + s.presenceAwaiting
  return (
    <section className="inicio-card inicio-card--needs" aria-labelledby="inicio-precisa">
      <div className="inicio-needs-head">
        <span className="inicio-needs-count">{total}</span>
        <h2 id="inicio-precisa" className="inicio-card-title">
          {total === 1 ? 'coisa precisa de você' : 'coisas precisam de você'}
        </h2>
      </div>
      {oldest !== null && counts.unassigned > 0 ? (
        <p className="inicio-card-sub">A mais antiga espera há {waitLabel(now - oldest)}.</p>
      ) : null}
      <ul className="inicio-needs-list">
        {rows.map((r) => (
          <li key={r.key}>
            <a className="inicio-needs-row" href={panelHref(r.route)} onClick={go(r.route)}>
              <span className="inicio-needs-text">
                <strong>{r.title}</strong>
                {r.detail ? <span>{r.detail}</span> : null}
              </span>
              {r.trail ? <span className="inicio-needs-trail">{r.trail}</span> : null}
              <ChevronRight aria-hidden="true" size={18} />
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

function SetupCard({
  tenantId,
  steps,
}: {
  tenantId: string
  steps: ReturnType<typeof clinicSetupSteps>
}) {
  const done = steps.filter((s) => s.ok).length
  const next = steps.find((s) => !s.ok)!
  const nextRoute: PanelRoute = {
    kind: 'area',
    area: 'clinica',
    tenantId,
    section: next.section,
    entityId: next.entityId,
  }
  const hub: PanelRoute = { kind: 'area', area: 'clinica', tenantId, section: 'hub' }
  const left = steps.length - done
  const text =
    next.key === 'whatsapp' && left === 1
      ? 'Falta conectar o WhatsApp. Sem ele, nenhuma conversa chega e «Precisa de você» fica vazio.'
      : left === 1
        ? `Falta: ${next.label}. ${next.why}.`
        : `Próximo passo: ${next.label}. ${next.why}.`
  return (
    <section className="inicio-card inicio-card--setup" aria-labelledby="inicio-pronta">
      <div className="inicio-setup-head">
        <h2 id="inicio-pronta" className="inicio-card-title">
          {left === 1 ? 'Quase pronta para atender' : 'Prepare a clínica para atender'}
        </h2>
        <span className="inicio-setup-count">
          {done} de {steps.length}
        </span>
      </div>
      <div
        className="inicio-setup-bar"
        role="progressbar"
        aria-valuenow={done}
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-label="Configuração da clínica"
      >
        {steps.map((s) => (
          <span key={s.key} className={s.ok ? 'is-done' : undefined} />
        ))}
      </div>
      <p className="inicio-card-sub">{text}</p>
      <a className="panel-btn-primary inicio-setup-cta" href={panelHref(nextRoute)} onClick={go(nextRoute)}>
        {next.cta}
      </a>
      <a className="inicio-link" href={panelHref(hub)} onClick={go(hub)}>
        Ver o que já está pronto
      </a>
    </section>
  )
}

function AgendaCard({
  tenantId,
  today,
  timezone,
  now,
  state,
  whatsappConnected,
  onRetry,
}: {
  tenantId: string
  today: string
  timezone: string
  now: number
  state: Block<AgendaViewResponse>
  /** Sem WhatsApp, a agenda vazia lembra que a equipe já pode marcar (M-100, DEC-240). */
  whatsappConnected: boolean
  onRetry: () => void
}) {
  const agendaRoute: PanelRoute = { kind: 'area', area: 'agenda', tenantId, section: 'dia' }
  const marcar: PanelRoute = { kind: 'area', area: 'agenda', tenantId, section: 'agendar', date: today }
  let body: ReactNode
  if (state.phase === 'error') {
    body = <BlockError what="a agenda de hoje" onRetry={onRetry} />
  } else if (state.phase === 'loading') {
    body = <CardSkeleton />
  } else {
    const appts = state.data.appointments.filter((a) => a.status === 'confirmed')
    const upcoming = appts.filter((a) => a.endsAt > now).slice(0, 3)
    const free = nextFreeSlot(freeSlotsOfDay(state.data.availability, today), now)
    const freeRoute: PanelRoute | null = free
      ? {
          kind: 'area',
          area: 'agenda',
          tenantId,
          section: 'agendar',
          date: today,
          time: formatClock(free.startsAt, timezone).padStart(5, '0'),
          professionalId: free.professionalId,
        }
      : null
    const freeRow =
      free && freeRoute ? (
        <li className="inicio-free-row">
          <span className="inicio-agenda-time">{formatClock(free.startsAt, timezone)}</span>
          <span className="inicio-free-text">
            Livre até {formatClock(free.endsAt, timezone)} · {shortName(free.professionalName)}
          </span>
          <a
            className="panel-btn-secondary inicio-marcar"
            href={panelHref(freeRoute)}
            onClick={go(freeRoute)}
            aria-label={`Marcar às ${formatClock(free.startsAt, timezone)} com ${shortName(free.professionalName)}`}
          >
            + Marcar
          </a>
        </li>
      ) : null
    // O livre entra na lista pela ordem da hora, entre as marcações.
    const rows: ReactNode[] = []
    let freePlaced = false
    for (const a of upcoming) {
      if (freeRow && !freePlaced && free && free.startsAt < a.startsAt) {
        rows.push(<Fragment key="free">{freeRow}</Fragment>)
        freePlaced = true
      }
      rows.push(
        <AgendaRow key={a.id} tenantId={tenantId} today={today} timezone={timezone} now={now} a={a} />,
      )
    }
    if (freeRow && !freePlaced) rows.push(<Fragment key="free">{freeRow}</Fragment>)
    body = (
      <>
        <p className="inicio-card-sub">
          {appts.length === 0
            ? whatsappConnected
              ? 'Nenhuma marcação hoje.'
              : 'Nenhuma marcação hoje. A agenda já aceita marcações feitas pela equipe.'
            : agendaHeadline(appts, now, timezone)}
        </p>
        {rows.length > 0 ? <ul className="inicio-agenda-list">{rows}</ul> : null}
        {free ? null : (
          <a className="panel-btn-secondary inicio-marcar" href={panelHref(marcar)} onClick={go(marcar)}>
            + Marcar
          </a>
        )}
      </>
    )
  }
  return (
    <section className="inicio-card" aria-labelledby="inicio-agenda" aria-busy={state.phase === 'loading' || undefined}>
      <div className="inicio-card-head">
        <h2 id="inicio-agenda" className="inicio-card-title">
          Hoje na agenda
        </h2>
        <a className="inicio-link" href={panelHref(agendaRoute)} onClick={go(agendaRoute)}>
          Ver agenda
        </a>
      </div>
      {body}
    </section>
  )
}

function AgendaRow({
  tenantId,
  today,
  timezone,
  now,
  a,
}: {
  tenantId: string
  today: string
  timezone: string
  now: number
  a: AgendaAppointmentItem
}) {
  const route: PanelRoute = {
    kind: 'area',
    area: 'agenda',
    tenantId,
    section: 'compromisso',
    appointmentId: a.id,
    date: today,
  }
  const tag = appointmentTag(a, now)
  const detail = [a.serviceName, a.professionalName, a.roomResourceName].filter(Boolean).join(' · ')
  return (
    <li>
      <a className="inicio-agenda-row" href={panelHref(route)} onClick={go(route)}>
        <span className="inicio-agenda-time">{formatClock(a.startsAt, timezone)}</span>
        <span className="inicio-agenda-text">
          <strong>{a.contactLabel ?? 'Cliente'}</strong>
          <span>{detail}</span>
        </span>
        {tag ? <span className={`inicio-tag inicio-tag--${tag.tone}`}>{tag.label}</span> : null}
      </a>
    </li>
  )
}

function AssistantCard({
  summary,
  aiOn,
  onRetry,
}: {
  summary: Block<HomeSummary>
  aiOn: boolean | null
  onRetry: () => void
}) {
  let body: ReactNode
  if (summary.phase === 'error') {
    body = <BlockError what="o resumo da assistente" onRetry={onRetry} />
  } else if (summary.phase === 'loading') {
    body = <CardSkeleton />
  } else {
    const s = summary.data.assistantToday
    body = (
      <dl className="inicio-stats">
        <div>
          <dt>{s.conversationsAnswered === 1 ? 'conversa respondida' : 'conversas respondidas'}</dt>
          <dd>{s.conversationsAnswered}</dd>
        </div>
        <div>
          <dt>{s.webBookings === 1 ? 'marcação pela página' : 'marcações pela página'}</dt>
          <dd>{s.webBookings}</dd>
        </div>
      </dl>
    )
  }
  return (
    <section className="inicio-card inicio-card--ai" aria-labelledby="inicio-ia">
      <div className="inicio-card-head">
        <h2 id="inicio-ia" className="inicio-card-title">
          <span className="inicio-ai-dot" aria-hidden="true" />
          Assistente hoje
        </h2>
        {aiOn !== null ? (
          <span className="inicio-ai-state">{aiOn ? 'Ligada' : 'Desligada'}</span>
        ) : null}
      </div>
      {body}
    </section>
  )
}

const OPEN_STAGES = [
  { stage: 'novo_contato', label: 'Novo', cls: 'novo' },
  { stage: 'em_atendimento', label: 'Em atendimento', cls: 'atendimento' },
  { stage: 'horario_proposto', label: 'Proposto', cls: 'proposto' },
  { stage: 'agendado', label: 'Agendado', cls: 'agendado' },
] as const

function WeekCard({
  tenantId,
  summary,
  pipeline,
  onRetry,
}: {
  tenantId: string
  summary: Block<HomeSummary>
  pipeline: Block<PipelineListResponse>
  onRetry: () => void
}) {
  const route: PanelRoute = { kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' }
  let body: ReactNode
  if (summary.phase === 'error' || pipeline.phase === 'error') {
    body = <BlockError what="o resumo da semana" onRetry={onRetry} />
  } else if (summary.phase === 'loading' || pipeline.phase === 'loading') {
    body = <CardSkeleton />
  } else {
    const stages = OPEN_STAGES.map((st) => ({
      ...st,
      count: pipeline.data.counts.find((c) => c.stage === st.stage)?.count ?? 0,
    }))
    const open = stages.reduce((t, s) => t + s.count, 0)
    const w = summary.data.week
    body = (
      <>
        <p className="inicio-card-sub">
          {open === 1 ? '1 cliente em andamento' : `${open} clientes em andamento`} ·{' '}
          {formatBrl(w.signalsPaidCents)} em sinais recebidos
          {w.noShows > 0 ? ` · ${w.noShows === 1 ? '1 falta' : `${w.noShows} faltas`}` : ''}
        </p>
        {open > 0 ? (
          <div
            className="inicio-stage-bar"
            role="img"
            aria-label={stages.map((s) => `${s.label} ${s.count}`).join(', ')}
          >
            {stages
              .filter((s) => s.count > 0)
              .map((s) => (
                <span
                  key={s.stage}
                  className={`inicio-stage inicio-stage--${s.cls}`}
                  style={{ flexGrow: s.count }}
                >
                  {s.count}
                </span>
              ))}
          </div>
        ) : null}
        <ul className="inicio-stage-legend" aria-hidden="true">
          {stages.map((s) => (
            <li key={s.stage}>
              <span className={`inicio-stage-dot inicio-stage--${s.cls}`} />
              {s.label}
            </li>
          ))}
        </ul>
      </>
    )
  }
  return (
    <section className="inicio-card" aria-labelledby="inicio-semana">
      <div className="inicio-card-head">
        <h2 id="inicio-semana" className="inicio-card-title">
          Esta semana
        </h2>
        <a className="inicio-link" href={panelHref(route)} onClick={go(route)}>
          Acompanhar
        </a>
      </div>
      {body}
    </section>
  )
}

/** Só no desktop e só para a responsável (DEC-240). */
function ClinicStatusCard({ tenantId, clinic }: { tenantId: string; clinic: HomeSummary['clinic'] }) {
  const rows: Array<{ label: string; value: string; ok: boolean; route?: PanelRoute }> = [
    {
      label: 'WhatsApp',
      value:
        clinic.whatsapp === 'connected'
          ? 'Conectado'
          : clinic.whatsapp === 'interrupted'
            ? 'Interrompido'
            : 'Não conectado',
      ok: clinic.whatsapp === 'connected',
      route: { kind: 'area', area: 'clinica', tenantId, section: 'whatsapp' },
    },
    {
      label: 'Sinal por Pix',
      value: clinic.pix === 'connected' ? 'Conta ativa' : clinic.pix === 'revoked' ? 'Acesso revogado' : 'Sem conta',
      ok: clinic.pix === 'connected',
      route: { kind: 'area', area: 'clinica', tenantId, section: 'recebimento' },
    },
    {
      label: 'Confirmação de presença',
      value: clinic.presenceAskEnabled ? 'Ligada' : 'Desligada',
      ok: clinic.presenceAskEnabled,
    },
  ]
  return (
    <section className="inicio-card inicio-card--clinic" aria-labelledby="inicio-clinica">
      <h2 id="inicio-clinica" className="inicio-card-title">
        A clínica
      </h2>
      <ul className="inicio-clinic-list">
        {rows.map((r) => (
          <li key={r.label}>
            <span>{r.label}</span>
            {r.route ? (
              <a
                className={`inicio-clinic-value${r.ok ? ' is-ok' : ''}`}
                href={panelHref(r.route)}
                onClick={go(r.route)}
              >
                {r.value}
              </a>
            ) : (
              <span className={`inicio-clinic-value${r.ok ? ' is-ok' : ''}`}>{r.value}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
