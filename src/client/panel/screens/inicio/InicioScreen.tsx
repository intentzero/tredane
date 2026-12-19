/**
 * Início (TEL-14 / DEC-240; mocks M-96 a M-100 e desktop/Inicio).
 *
 * Tela inicial da responsável e da atendente. Cada bloco carrega e falha
 * sozinho (M-99): o resumo do servidor (`/home`), a caixa de entrada, a agenda
 * de hoje, as etapas do Acompanhamento e a configuração da clínica. Qualquer
 * evento em tempo real refaz o carregamento sem piscar (§6.2).
 */
import { HomeIndicators, Sparkline } from './HomeIndicators'
import { deltaLine, seriesOf, sparkGeometry } from './indicatorsModel'
import { useUser } from '@clerk/react'
import { Check, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from 'react-aria-components'
import type {
  AgendaAppointmentItem,
  AgendaViewResponse,
  ClinicConfigSnapshot,
  HomeIndicators as HomeIndicatorsData,
  HomeSummary,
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
import { ReconnectingNotice } from '../../realtime/connectionStatus'
import { freeSlotsOfDay } from '../agenda/freeSlots'
import { shortName } from '../agenda/dayList'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { ShellSlot } from '../../shell/ShellSlot'
import { Boneco } from '../../../ui/Boneco'
import { useTenant } from '../../tenant/TenantContext'
import { clinicSetupSteps } from '../clinic/setupSteps'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { MEDIA } from '../../ui/breakpoints'
import { publishHomeQueueCount } from './homeQueueCount'
import { nextStepLine } from './nextStepLine'
import {
  CountUp,
  HomeIntroContext,
  useDailyIntro,
  useJustCleared,
} from './homeMotion'
import { NeedsYouQueue, PHONE_QUEUE_ROWS } from './NeedsYouQueue'
import { DayStrip } from './DayStrip'
import { SetupGains } from './SetupGains'
import { NoShowList } from './NoShowList'
import { dayProgress, freeLine } from './dayProgress'
import {
  agendaHeadline,
  appointmentTag,
  civilToday,
  formatBrl,
  formatClock,
  formatToday,
  formatTodayShort,
  greeting,
  nextFreeSlot,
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

/** DEC-382: a frase do cabeçalho leva à fila, que está nesta tela: rola até ela e põe o foco no título. */
function goToQueue(e: React.MouseEvent) {
  const title = document.getElementById('inicio-precisa')
  if (!title) return
  e.preventDefault()
  title.setAttribute('tabindex', '-1')
  title.scrollIntoView({ block: 'start' })
  title.focus({ preventScroll: true })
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
      viewerId={clerkUserId ?? null}
      clinicName={active.phase === 'ready' ? active.context.name : null}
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
  viewerId = null,
  clinicName = null,
  now: nowProp,
}: {
  api: PanelApi
  tenantId: string
  generation: number
  isOwner: boolean
  /** Quem está logada: decide «Enviar» ou «Assumir e enviar» na pré-visualização. */
  viewerId?: string | null
  /** Primeiro nome de quem está logada; sem nome, a saudação fica só «Boa tarde». */
  firstName?: string | null
  /** DEC-331: no celular a data leva o nome da clínica («Ter., 15 dez · Clínica Aurora»). */
  clinicName?: string | null
  /** Testes: relógio fixo. */
  now?: number
}) {
  const opts = { generation, expectGeneration: () => generation }
  const timezone = useClinicTimezone(api, tenantId, generation)
  const [now, setNow] = useState(() => nowProp ?? Date.now())
  const today = civilToday(timezone, now)

  const summary = useBlock<HomeSummary>(() => api.getHomeSummary(tenantId, opts), [tenantId, generation])
  const summaryTotal =
    summary.state.phase === 'ready'
      ? (summary.state.data.needsYou.total ?? summary.state.data.needsYou.queue?.length ?? 0)
      : null
  // DEC-306: o selo do Início não conta conversas (elas têm o selo da aba Conversas).
  const summaryBadge =
    summary.state.phase === 'ready'
      ? (summary.state.data.needsYou.nonConversationTotal ??
          (summary.state.data.needsYou.queue ?? []).filter(
            (i) => i.kind === 'pix' || i.kind === 'presence' || i.kind === 'attendance',
          ).length)
      : null
  useEffect(() => {
    if (summaryTotal !== null && summaryBadge !== null) {
      publishHomeQueueCount(tenantId, summaryTotal, summaryBadge)
    }
  }, [tenantId, summaryTotal, summaryBadge])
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

  useInboxRealtime((signals) => {
    if (signals.length === 0) return
    if (nowProp === undefined) setNow(Date.now())
    summary.reload(true)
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

  // Duas colunas só a partir de 1280 px (.inicio-grid); abaixo, as linhas de resumo.
  const wide = useMediaQuery(MEDIA.desktop)
  // DEC-326 (4): no celular a fila mostra as 3 mais urgentes; do tablet para cima, todas.
  const phone = useMediaQuery(MEDIA.phone)
  // DEC-326 (1): a entrada animada só na primeira abertura do dia.
  const intro = useDailyIntro(tenantId, viewerId, today)

  // DEC-284/DEC-286: a ocupação dos sete dias a contar de hoje (a mesma conta da Semana, DEC-260).
  const week = useBlock<AgendaViewResponse | null>(
    () => api.queryAgenda(tenantId, { date: today, view: 'week', weekStart: 'date' }, opts),
    [tenantId, generation, today],
  )

  const indicators = summary.state.phase === 'ready' ? (summary.state.data.indicators ?? null) : null
  // DEC-326 (6)(v): «Quem faltou» por baixo do detalhe das Faltas.
  const noShowsList = (startsOn: string) => (
    <NoShowList
      api={api}
      tenantId={tenantId}
      generation={generation}
      startsOn={startsOn}
      timezone={timezone}
      now={now}
    />
  )
  // DEC-326 (2): o dia à vista, lido da agenda de hoje que o Início já carrega.
  const day =
    agenda.state.phase === 'ready'
      ? dayProgress(agenda.state.data.appointments, agenda.state.data.availability, today, now)
      : null
  // DEC-318: quando a fila esvazia nesta sessão, o boneco festeja uma vez.
  const celebrate = useJustCleared(summaryTotal)

  const allLoading =
    summary.state.phase === 'loading' && agenda.state.phase === 'loading'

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
    isOwner && config.state.phase === 'ready' ? clinicSetupSteps(config.state.data) : null
  const setupIncomplete = setupSteps !== null && setupSteps.some((s) => !s.ok)
  // DEC-367: sem agenda que marque, o dia vazio só distrai; volta quando a agenda está pronta.
  const agendaPending =
    setupIncomplete && config.state.phase === 'ready' && !config.state.data.readiness.agendaConfigured
  const whatsappConnected =
    summary.state.phase === 'ready' ? summary.state.data.clinic.whatsapp === 'connected' : true
  const aiOn =
    config.state.phase === 'ready' ? config.state.data.settings.aiAssistEnabled === true : null

  // DEC-382: uma frase diz o que fazer agora; os cartões dão o detalhe.
  const nextStep = nextStepLine({
    setupIncomplete: setupSteps === null ? null : setupIncomplete,
    queueTotal: summaryTotal,
    appointments:
      agenda.state.phase === 'ready'
        ? agenda.state.data.appointments.filter((a) => a.status === 'confirmed')
        : null,
    now,
    timeZone: timezone,
  })

  const agendaToday: PanelRoute = { kind: 'area', area: 'agenda', tenantId, section: 'dia' }

  const hello = (
    <div className="inicio-hello">
      {/* DEC-318 e DEC-331: o boneco acena ao lado da saudação (também no celular); só ilustra. */}
      {/* DEC-353: no desktop maior e com olhos, para não se confundir com o símbolo da marca. */}
      <Boneco gesto="acenar" size={wide ? 64 : 50} eyes={wide || undefined} className="inicio-hello-boneco" />
      <div className="inicio-hello-text">
        <p className="inicio-greeting">
          {firstName ? `${greeting(timezone, now)}, ${firstName}` : greeting(timezone, now)}
        </p>
        <p className="inicio-date">
          <span className="inicio-date-long">{formatToday(timezone, now)}</span>
          <span className="inicio-date-short">
            {formatTodayShort(timezone, now)}
            {clinicName ? ` · ${clinicName}` : ''}
          </span>
        </p>
        {nextStep ? (
          <p className="inicio-next-step">
            {nextStep.target === 'fila' ? (
              <a href="#inicio-precisa" onClick={goToQueue}>
                {nextStep.text}
              </a>
            ) : nextStep.target === 'agenda' ? (
              <a href={panelHref(agendaToday)} onClick={go(agendaToday)}>
                {nextStep.text}
              </a>
            ) : (
              nextStep.text
            )}
          </p>
        ) : null}
      </div>
    </div>
  )

  return (
    <HomeIntroContext.Provider value={intro}>
    <div className="inicio" data-intro={intro ? 'true' : undefined}>
      <ClinicHeaderLink tenantId={tenantId} isOwner={isOwner} />
      {/* O mesmo estado do «Ao vivo» do menu: os dois nunca se contradizem. */}
      <ReconnectingNotice className="inicio-reconnecting" />

      {/* DEC-284 no desktop, DEC-315 no celular e no tablet: a saudação é o título da tela, no cabeçalho. */}
      <ShellSlot>{hello}</ShellSlot>

      <div className="inicio-grid">
        <div className="inicio-col inicio-col--main">
          {/* DEC-353: o desktop segue o celular; «Seu dia» no topo, com os próximos horários. */}
          {(phone || wide) && !agendaPending ? (
            <DayCard
              tenantId={tenantId}
              today={today}
              timezone={timezone}
              now={now}
              state={agenda.state}
              day={day}
              onRetry={() => agenda.reload()}
              upcoming={
                wide ? (
                  <AgendaCard
                    tenantId={tenantId}
                    today={today}
                    timezone={timezone}
                    now={now}
                    state={agenda.state}
                    whatsappConnected={whatsappConnected}
                    onRetry={() => agenda.reload()}
                    inline
                  />
                ) : null
              }
            />
          ) : null}
          {setupIncomplete && setupSteps ? (
            // DEC-386: no desktop a nota «a agenda do dia aparece aqui» vive nos ganhos, à direita.
            <SetupCard tenantId={tenantId} steps={setupSteps} agendaPending={agendaPending && !wide} />
          ) : (
            <NeedsYouBlock
              api={api}
              tenantId={tenantId}
              generation={generation}
              summary={summary.state}
              timezone={timezone}
              now={now}
              onRetry={() => summary.reload()}
              onChanged={() => summary.reload(true)}
              authorName={firstName}
              celebrate={celebrate}
              limit={phone || wide ? PHONE_QUEUE_ROWS : undefined}
              layout={phone ? 'phone' : 'wide'}
            />
          )}
          {!wide && whatsappConnected && !setupIncomplete && summary.state.phase === 'ready' ? (
            <GoodToday summary={summary.state.data} />
          ) : null}
          {phone || wide || agendaPending ? null : (
          <AgendaCard
            tenantId={tenantId}
            today={today}
            timezone={timezone}
            now={now}
            state={agenda.state}
            whatsappConnected={whatsappConnected}
            onRetry={() => agenda.reload()}
          />
          )}
          {phone && !setupIncomplete && summary.state.phase === 'ready' && indicators ? (
            // DEC-331: no celular «Como vai a clínica» é uma linha; tocar abre os cartões ali mesmo.
            <WeekGlance indicators={indicators}>
              <HomeIndicators
                indicators={indicators}
                lead={<OccupancyFigure state={week.state} trend={occupancyTrend(indicators.windows)} />}
                noShowsList={noShowsList}
              />
            </WeekGlance>
          ) : null}
          {!wide && !phone && !setupIncomplete && summary.state.phase === 'ready' ? (
            // DEC-286 e DEC-315: no tablet os indicadores vêm depois da fila e de «Hoje».
            <HomeIndicators
              indicators={indicators}
              lead={<OccupancyFigure state={week.state} trend={occupancyTrend(indicators?.windows ?? null)} />}
              noShowsList={noShowsList}
            />
          ) : null}
        </div>

        <div className="inicio-col inicio-col--side">
          {/* DEC-353: no desktop a coluna da direita é «O que correu bem hoje», «Como vai a clínica»
              e as linhas da assistente e da semana (as mesmas do tablet). */}
          {wide && setupIncomplete && setupSteps ? <SetupGains steps={setupSteps} /> : null}
          {wide && whatsappConnected && !setupIncomplete && summary.state.phase === 'ready' ? (
            <GoodToday summary={summary.state.data} />
          ) : null}
          {wide && !setupIncomplete && summary.state.phase === 'ready' ? (
            <HomeIndicators
              indicators={indicators}
              lead={<OccupancyFigure state={week.state} trend={occupancyTrend(indicators?.windows ?? null)} />}
              noShowsList={noShowsList}
            />
          ) : null}
          {whatsappConnected && !phone ? (
            <SummaryLines
              tenantId={tenantId}
              isOwner={isOwner}
              summary={summary.state}
              pipeline={pipeline.state}
              aiOn={aiOn}
              onRetry={() => {
                summary.reload()
                pipeline.reload()
              }}
            />
          ) : null}
        </div>
      </div>
    </div>
    </HomeIntroContext.Provider>
  )
}

export function occupancyTrend(windows: Array<{ occupancyPct?: number | null }> | null): number[] {
  if (!windows) return []
  const first = windows.findIndex((w) => w.occupancyPct != null)
  if (first < 0) return []
  const out: number[] = []
  for (const w of windows.slice(first)) out.push(w.occupancyPct ?? out.at(-1) ?? 0)
  return out
}

function OccupancyFigure({
  state,
  trend = [],
}: {
  state: Block<AgendaViewResponse | null>
  trend?: number[]
}) {
  let open = 0
  let busy = 0
  if (state.phase === 'ready' && state.data) {
    for (const p of state.data.availability ?? []) {
      for (const d of p.days) {
        // DEC-260: só o expediente que ainda não passou, como no resumo da Semana.
        const o = d.openMinutesAhead ?? d.openMinutes
        open += o
        busy += Math.min(d.busyMinutesAhead ?? d.busyMinutes, o)
      }
    }
  }
  const ready = state.phase === 'ready' && state.data !== null
  const pct = open > 0 ? Math.round((busy / open) * 100) : 0
  const hours = (m: number) => Math.round(m / 60)
  const R = 26
  const C = 2 * Math.PI * R
  // DEC-331: como no canvas, o anel à esquerda e «N h livres» por baixo do número.
  return (
    <section
      className="inicio-figure inicio-figure--occupancy"
      aria-labelledby="inicio-fig-oc"
      aria-busy={!ready || undefined}
    >
      <svg className="inicio-ring" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
        <circle className="inicio-ring-track" cx="32" cy="32" r={R} />
        <circle
          className="inicio-ring-value"
          cx="32"
          cy="32"
          r={R}
          strokeDasharray={`${(C * pct) / 100} ${C}`}
          transform="rotate(-90 32 32)"
        />
      </svg>
      <div className="inicio-figure-col">
        <h2 id="inicio-fig-oc" className="inicio-figure-title">
          Ocupação
        </h2>
        <p className="panel-figure">
          {ready ? <CountUp value={open > 0 ? pct : 0} format={(n) => `${n}%`} /> : '…'}
        </p>
        <p className="inicio-figure-sub">
          {ready
            ? open > 0
              ? `${hours(open - busy)} h livres`
              : 'Sem expediente em 7 dias'
            : 'Calculando…'}
        </p>
        {trend.length >= 2 ? (
          <Sparkline values={trend} label={`Ocupação das últimas ${trend.length} semanas`} />
        ) : null}
      </div>
    </section>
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

/** «Precisa de você»: carrega e falha sozinho (M-99); o conteúdo é a fila única. */
function NeedsYouBlock({
  api,
  tenantId,
  generation,
  summary,
  timezone,
  now,
  onRetry,
  onChanged,
  authorName,
  celebrate,
  limit,
  layout,
}: {
  api: PanelApi
  tenantId: string
  generation: number
  summary: Block<HomeSummary>
  timezone: string
  now: number
  onRetry: () => void
  onChanged: () => void
  authorName: string | null
  celebrate: boolean
  limit?: number
  layout: 'phone' | 'wide'
}) {
  if (summary.phase === 'error') {
    return (
      <section className="inicio-card" aria-labelledby="inicio-precisa">
        <h2 id="inicio-precisa" className="inicio-card-title">
          Precisa de você
        </h2>
        <BlockError what="o que precisa de você" onRetry={onRetry} />
      </section>
    )
  }
  if (summary.phase === 'loading') {
    return (
      <section className="inicio-card" aria-busy="true" aria-labelledby="inicio-precisa">
        <h2 id="inicio-precisa" className="inicio-card-title">
          Precisa de você
        </h2>
        <CardSkeleton />
      </section>
    )
  }
  return (
    <NeedsYouQueue
      api={api}
      tenantId={tenantId}
      generation={generation}
      summary={summary.data}
      timezone={timezone}
      now={now}
      onChanged={onChanged}
      authorName={authorName}
      celebrate={celebrate}
      limit={limit}
      layout={layout}
    />
  )
}

function SetupCard({
  tenantId,
  steps,
  agendaPending,
}: {
  tenantId: string
  steps: ReturnType<typeof clinicSetupSteps>
  /** A agenda ainda não marca: o dia fica escondido e a nota diz quando aparece. */
  agendaPending: boolean
}) {
  const done = steps.filter((s) => s.ok).length
  const next = steps.find((s) => !s.ok)!
  const routeOf = (step: (typeof steps)[number]): PanelRoute => ({
    kind: 'area',
    area: 'clinica',
    tenantId,
    section: step.section,
    entityId: step.entityId,
  })
  const nextRoute = routeOf(next)
  const left = steps.length - done
  // DEC-367: o caminho inteiro à vista, a contar de 0; «Salas» só entra quando um serviço a pede.
  return (
    <>
      <section className="inicio-card inicio-card--setup" aria-labelledby="inicio-pronta">
        <div className="inicio-setup-head">
          {done === 0 ? <span className="inicio-setup-eyebrow">Comece por aqui</span> : null}
          <span className="inicio-setup-count">
            {done} de {steps.length}
          </span>
        </div>
        <h2 id="inicio-pronta" className="inicio-card-title">
          {left === 1 ? 'Quase pronta para atender' : 'Prepare a clínica para atender'}
        </h2>
        <div
          className="inicio-setup-bar"
          role="progressbar"
          aria-valuenow={done}
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-label="Configuração da clínica"
          style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
        >
          {steps.map((s) => (
            <span key={s.key} className={s.ok ? 'is-done' : undefined} />
          ))}
        </div>
        {left === 1 ? (
          <p className="inicio-card-sub">
            {next.key === 'whatsapp'
              ? 'Falta conectar o WhatsApp. Sem ele, nenhuma conversa chega e «Precisa de você» fica vazio.'
              : `Falta: ${next.label}. ${next.why}.`}
          </p>
        ) : null}
        <ol className="inicio-setup-steps" aria-label="Passos da configuração">
          {steps.map((step, i) => {
            const route = routeOf(step)
            const isNext = step === next
            return (
              <li key={step.key}>
                <a
                  className="inicio-setup-step"
                  data-state={step.ok ? 'done' : isNext ? 'next' : 'todo'}
                  aria-current={isNext ? 'step' : undefined}
                  href={panelHref(route)}
                  onClick={go(route)}
                >
                  <span className="inicio-setup-num" aria-hidden="true">
                    {step.ok ? <Check size={16} strokeWidth={2.5} /> : i + 1}
                  </span>
                  <span className="inicio-setup-text">
                    <strong>{step.label}</strong>
                    <span>{step.hint}</span>
                  </span>
                  {step.ok ? (
                    <span className="panel-sr-only">Pronto</span>
                  ) : isNext ? (
                    <span className="inicio-setup-now">Agora</span>
                  ) : null}
                </a>
              </li>
            )
          })}
        </ol>
        <a className="panel-btn-primary inicio-setup-cta" href={panelHref(nextRoute)} onClick={go(nextRoute)}>
          {done === 0 && next.key === 'horario' ? 'Começar pelo horário' : next.cta}
        </a>
      </section>
      {agendaPending ? (
        <p className="inicio-setup-note">A agenda do dia aparece aqui quando a clínica puder marcar.</p>
      ) : null}
    </>
  )
}

/**
 * DEC-326 (2): no celular, «Seu dia» no topo, no lugar de «Hoje na agenda». DEC-331: a forma do
 * canvas — o título pequeno ao lado do anel, a frase, os livres a verde, a faixa e a próxima.
 */
function DayCard({
  tenantId,
  today,
  timezone,
  now,
  state,
  day,
  onRetry,
  upcoming = null,
}: {
  tenantId: string
  today: string
  timezone: string
  now: number
  state: Block<AgendaViewResponse>
  day: ReturnType<typeof dayProgress>
  onRetry: () => void
  /** DEC-353: no desktop, os próximos horários e o livre por baixo da faixa, no lugar da próxima. */
  upcoming?: ReactNode
}) {
  const marcar: PanelRoute = { kind: 'area', area: 'agenda', tenantId, section: 'agendar', date: today }
  const free =
    state.phase === 'ready'
      ? freeLine(freeSlotsOfDay(state.data.availability, today), now, (ms) =>
          Number(formatClock(ms, timezone).split(':')[0]),
        )
      : null
  let body: ReactNode
  if (state.phase === 'error') body = <BlockError what="a agenda de hoje" onRetry={onRetry} />
  else if (state.phase === 'loading') body = <CardSkeleton />
  else if (!day) {
    body = (
      <>
        <p className="inicio-card-sub">A clínica não abre hoje.</p>
        <a className="panel-btn-secondary inicio-marcar" href={panelHref(marcar)} onClick={go(marcar)}>
          + Marcar
        </a>
      </>
    )
  } else {
    body = (
      <DayStrip
        progress={day}
        tenantId={tenantId}
        today={today}
        timezone={timezone}
        now={now}
        free={free}
        titleId="inicio-dia"
        showNext={!upcoming}
      />
    )
  }
  return (
    <section
      className="inicio-card inicio-card--day"
      aria-labelledby="inicio-dia"
      aria-busy={state.phase === 'loading' || undefined}
    >
      {day && state.phase === 'ready' ? null : (
        <h2 id="inicio-dia" className="inicio-day-title">
          Seu dia
        </h2>
      )}
      {body}
      {day && state.phase === 'ready' ? upcoming : null}
    </section>
  )
}

/** DEC-331: no celular «Como vai a clínica» é uma linha, como no canvas; tocar abre os cartões. */
function WeekGlance({ indicators, children }: { indicators: HomeIndicatorsData; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const arrived = seriesOf(indicators, 'arrived')
  const current = arrived.at(-1) ?? 0
  const noShows = seriesOf(indicators, 'noShows').at(-1) ?? 0
  const delta = deltaLine(indicators, 'arrived')
  const g = sparkGeometry(arrived, 64, 28, 3)
  return (
    <section className="inicio-glance" aria-labelledby="inicio-glance-t">
      <h2 id="inicio-glance-t" className="visually-hidden">
        Como vai a clínica
      </h2>
      <button
        type="button"
        className="inicio-glance-row"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <svg className="inicio-glance-spark" viewBox="0 0 64 28" width="64" height="28" aria-hidden="true">
          <path className="inicio-spark-line" d={g.line} pathLength={g.kind === 'empty' ? undefined : 1} />
        </svg>
        <span className="inicio-glance-text">
          <strong>
            7 dias: {current} {current === 1 ? 'presença' : 'presenças'}
          </strong>
          <span data-tone={delta.tone}>
            {delta.text} · {noShows} {noShows === 1 ? 'falta' : 'faltas'}
          </span>
        </span>
        <ChevronRight aria-hidden="true" size={20} className="inicio-glance-chevron" />
      </button>
      {open ? children : null}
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
  inline = false,
}: {
  tenantId: string
  today: string
  timezone: string
  now: number
  state: Block<AgendaViewResponse>
  /** Sem WhatsApp, a agenda vazia lembra que a equipe já pode marcar (M-100, DEC-240). */
  whatsappConnected: boolean
  onRetry: () => void
  /** DEC-353, desktop: só a lista (a primeira em destaque, com os minutos, e o livre), dentro de «Seu dia». */
  inline?: boolean
}) {
  if (inline && state.phase !== 'ready') return null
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
        <AgendaRow
          key={a.id}
          tenantId={tenantId}
          today={today}
          timezone={timezone}
          now={now}
          a={a}
          next={inline && a === upcoming[0]}
          minutes={inline}
        />,
      )
    }
    if (freeRow && !freePlaced) rows.push(<Fragment key="free">{freeRow}</Fragment>)
    if (inline) {
      return rows.length > 0 ? (
        <div className="inicio-day-upcoming">
          <ul className="inicio-agenda-list">{rows}</ul>
          <a className="inicio-link" href={panelHref(agendaRoute)} onClick={go(agendaRoute)}>
            Ver agenda
          </a>
        </div>
      ) : null
    }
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
  next = false,
  minutes = false,
}: {
  tenantId: string
  today: string
  timezone: string
  now: number
  a: AgendaAppointmentItem
  /** DEC-331: a próxima fica em destaque, com o «em N min» a pulsar. */
  next?: boolean
  /** DEC-331: a duração entra no detalhe («Limpeza de pele · 60 min · Ana · Sala 2»). */
  minutes?: boolean
}) {
  const route: PanelRoute = {
    kind: 'area',
    area: 'agenda',
    tenantId,
    section: 'compromisso',
    appointmentId: a.id,
    date: today,
  }
  const soon = next && a.startsAt > now ? Math.round((a.startsAt - now) / 60_000) : null
  const tag =
    soon !== null && soon < 120
      ? { label: `em ${soon} min`, tone: 'soon' as const }
      : appointmentTag(a, now)
  const detail = [
    a.serviceName,
    minutes ? `${Math.round((a.endsAt - a.startsAt) / 60_000)} min` : null,
    a.professionalName,
    a.roomResourceName,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <li data-next={next ? 'true' : undefined}>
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

/**
 * DEC-326 (3): abaixo de 1280 px, «O que correu bem hoje» — o que a assistente e as clientes
 * fizeram hoje e, só para a responsável, os sinais Pix pagos. Os números contam na primeira
 * abertura do dia (DEC-326 (1)).
 */
function GoodToday({ summary }: { summary: HomeSummary }) {
  const a = summary.assistantToday
  const pix = summary.todayPix?.signalsPaidCount ?? null
  const tiles: Array<{ key: string; value: number; label: string; tone: string }> = [
    {
      key: 'ai',
      value: a.conversationsAnswered,
      label: a.conversationsAnswered === 1 ? 'conversa respondida pela assistente' : 'conversas respondidas pela assistente',
      tone: 'primary',
    },
    {
      key: 'web',
      value: a.webBookings,
      label: a.webBookings === 1 ? 'marcação feita pela cliente' : 'marcações feitas pelas clientes',
      tone: 'care',
    },
    ...(pix !== null
      ? [{ key: 'pix', value: pix, label: pix === 1 ? 'sinal Pix pago' : 'sinais Pix pagos', tone: 'success' }]
      : []),
  ]
  // DEC-327 (1): com tudo a zero não há nada de bom para contar; o bloco não aparece.
  if (tiles.every((t) => t.value === 0)) return null
  return (
    <section className="inicio-good" aria-labelledby="inicio-bom">
      <h2 id="inicio-bom" className="inicio-good-title">
        O que correu bem hoje
      </h2>
      <ul className="inicio-good-grid" data-count={tiles.length}>
        {tiles.map((t) => (
          <li key={t.key} className="inicio-good-tile" data-tone={t.tone}>
            <CountUp className="inicio-good-figure" value={t.value} />
            <span className="inicio-good-label">{t.label}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * DEC-271(a) (Paulo, 11/12/2026): abaixo de 1280 px, Assistente hoje e Esta semana numa
 * linha cada — a mesma informação dos cartões, com menos altura; a fila fica no centro.
 * Paulo, 12/12/2026: o título por cima dos dados, para a frase não quebrar a meio de um dado.
 */
function SummaryLines({
  tenantId,
  isOwner,
  summary,
  pipeline,
  aiOn,
  onRetry,
}: {
  tenantId: string
  isOwner: boolean
  summary: Block<HomeSummary>
  pipeline: Block<PipelineListResponse>
  aiOn: boolean | null
  onRetry: () => void
}) {
  if (summary.phase === 'error' || pipeline.phase === 'error') {
    return <BlockError what="o resumo da assistente e da semana" onRetry={onRetry} />
  }
  if (summary.phase === 'loading' || pipeline.phase === 'loading') return <CardSkeleton />
  const a = summary.data.assistantToday
  const w = summary.data.week
  const open = OPEN_STAGES.reduce(
    (t, st) => t + (pipeline.data.counts.find((c) => c.stage === st.stage)?.count ?? 0),
    0,
  )
  const aiTitle = aiOn === null ? 'Assistente hoje' : aiOn ? 'Assistente ligada' : 'Assistente desligada'
  // DEC-326 (3): as respostas e as marcações de hoje estão em «O que correu bem hoje»;
  // a linha diz o estado da assistente agora.
  const aiFacts =
    aiOn === false
      ? ['não responde às clientes']
      : a.handlingNow
        ? [a.handlingNow === 1 ? 'atende 1 conversa agora' : `atende ${a.handlingNow} conversas agora`]
        : ['sem conversas agora']
  const weekFacts = [
    `${open} em andamento`,
    // DEC-338 (1): o dinheiro só chega à responsável; para a equipe o dado não aparece.
    ...(w.signalsPaidCents != null ? [`${formatBrl(w.signalsPaidCents)} em sinais`] : []),
    ...(w.noShows > 0 ? [w.noShows === 1 ? '1 falta' : `${w.noShows} faltas`] : []),
  ]
  // Só a responsável abre a Clínica (DEC-042); para a equipe a linha é só leitura.
  const aiRoute: PanelRoute | null = isOwner
    ? { kind: 'area', area: 'clinica', tenantId, section: 'assistente' }
    : null
  const weekRoute: PanelRoute = { kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' }
  const aiBody = (
    <>
      <span className="inicio-ai-dot" aria-hidden="true" />
      <LineText title={aiTitle} facts={aiFacts} />
    </>
  )
  return (
    <section className="inicio-lines" aria-label="Resumo de hoje e da semana">
      {aiRoute ? (
        <a className="inicio-line" href={panelHref(aiRoute)} onClick={go(aiRoute)}>
          {aiBody}
          <ChevronRight aria-hidden="true" size={18} className="inicio-line-chevron" />
        </a>
      ) : (
        <p className="inicio-line">{aiBody}</p>
      )}
      <a className="inicio-line" href={panelHref(weekRoute)} onClick={go(weekRoute)}>
        <LineText title="Esta semana" facts={weekFacts} />
        <ChevronRight aria-hidden="true" size={18} className="inicio-line-chevron" />
      </a>
    </section>
  )
}

/**
 * Título numa linha e os dados na seguinte. Cada dado fica inteiro: a quebra só
 * cai entre dados, nunca a meio de «2 faltas» ou «R$ 350 em sinais».
 * O espaço depois do título mantém o nome do link legível para leitor de tela.
 */
function LineText({ title, facts }: { title: string; facts: string[] }) {
  return (
    <span className="inicio-line-text">
      <strong className="inicio-line-title">{title}</strong>{' '}
      <span className="inicio-line-facts">
        {facts.map((f, i) => (
          <Fragment key={f}>
            {i > 0 ? ' · ' : null}
            <span className="inicio-line-fact">{f}</span>
          </Fragment>
        ))}
      </span>
    </span>
  )
}

const OPEN_STAGES = [
  { stage: 'novo_contato', label: 'Novo', cls: 'novo' },
  { stage: 'em_atendimento', label: 'Em atendimento', cls: 'atendimento' },
  { stage: 'horario_proposto', label: 'Proposto', cls: 'proposto' },
  { stage: 'agendado', label: 'Agendado', cls: 'agendado' },
] as const
