/**
 * Início (TEL-14 / DEC-240; mocks M-96 a M-100 e desktop/Inicio).
 *
 * Tela inicial da responsável e da atendente. Cada bloco carrega e falha
 * sozinho (M-99): o resumo do servidor (`/home`), a caixa de entrada, a agenda
 * de hoje, as etapas do Acompanhamento e a configuração da clínica. Qualquer
 * evento em tempo real refaz o carregamento sem piscar (§6.2).
 */
import { HomeIndicators, Sparkline } from './HomeIndicators'
import { useUser } from '@clerk/react'
import { ChevronRight, RotateCw, SlidersHorizontal } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from 'react-aria-components'
import type {
  AgendaAppointmentItem,
  AgendaViewResponse,
  ClinicConfigSnapshot,
  HomeQueueItem,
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
import { freeSlotsOfDay } from '../agenda/freeSlots'
import { shortName } from '../agenda/dayList'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { ShellSlot } from '../../shell/ShellSlot'
import { Boneco } from '../../../ui/Boneco'
import { useTenant } from '../../tenant/TenantContext'
import { clinicSetupSteps } from '../clinic/setupSteps'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { publishHomeQueueCount } from './homeQueueCount'
import { HomePreview } from './HomePreview'
import {
  CountUp,
  HomeIntroContext,
  useArrivalWave,
  useChangeCount,
  useDailyIntro,
  useJustCleared,
} from './homeMotion'
import { NeedsYouQueue, PHONE_QUEUE_ROWS, queueRow } from './NeedsYouQueue'
import { DayRing, DayStrip, DayTimeline } from './DayStrip'
import { NoShowList } from './NoShowList'
import { dayProgress } from './dayProgress'
import {
  agendaHeadline,
  appointmentTag,
  civilToday,
  formatBrl,
  formatClock,
  formatToday,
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
            (i) => i.kind === 'pix' || i.kind === 'presence',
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

  // DEC-271(e): a pré-visualização relê a cada evento aceite, como os blocos.
  const [refreshKey, setRefreshKey] = useState(0)
  const [picked, setPicked] = useState<HomeQueueItem | null>(null)
  const realtime = useInboxRealtime((signals) => {
    if (signals.length === 0) return
    setRefreshKey((n) => n + 1)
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
  const wide = useMediaQuery('(min-width: 1280px)')
  // DEC-326 (4): no celular a fila mostra as 3 mais urgentes; do tablet para cima, todas.
  const phone = useMediaQuery('not all and (min-width: 768px)')
  // DEC-326 (1): a entrada animada só na primeira abertura do dia.
  const intro = useDailyIntro(tenantId, viewerId, today)

  // DEC-271(e): a escolha segue a versão nova da mesma linha; se a linha saiu da fila (ex.: depois
  // de enviar), a pré-visualização fica com ela até escolher outra. Sem escolha, a primeira.
  const queue = summary.state.phase === 'ready' ? (summary.state.data.needsYou.queue ?? []) : []
  const previewItem = wide
    ? ((picked && (queue.find((i) => i.key === picked.key) ?? picked)) ?? queue[0] ?? null)
    : null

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
    isOwner && config.state.phase === 'ready' ? clinicSetupSteps(config.state.data.readiness) : null
  const setupIncomplete = setupSteps !== null && setupSteps.some((s) => !s.ok)
  const whatsappConnected =
    summary.state.phase === 'ready' ? summary.state.data.clinic.whatsapp === 'connected' : true
  const aiOn =
    config.state.phase === 'ready' ? config.state.data.settings.aiAssistEnabled === true : null

  const hello = (
    <div className="inicio-hello">
      {/* DEC-318: o boneco acena ao lado da saudação; só ilustra. */}
      <Boneco gesto="acenar" size={44} className="inicio-hello-boneco" />
      <div className="inicio-hello-text">
        <p className="inicio-greeting">
          {firstName ? `${greeting(timezone, now)}, ${firstName}` : greeting(timezone, now)}
        </p>
        <p className="inicio-date">{formatToday(timezone, now)}</p>
      </div>
    </div>
  )

  return (
    <HomeIntroContext.Provider value={intro}>
    <div className="inicio" data-intro={intro ? 'true' : undefined}>
      <ClinicHeaderLink tenantId={tenantId} isOwner={isOwner} />
      {realtime === 'reconnecting' ? (
        <p className="inicio-reconnecting" role="status">
          <RotateCw aria-hidden="true" size={16} />
          Reconectando… as informações podem estar desatualizadas.
        </p>
      ) : null}

      {/* DEC-284 no desktop, DEC-315 no celular e no tablet: a saudação é o título da tela, no cabeçalho. */}
      <ShellSlot>{hello}</ShellSlot>

      {wide && !setupIncomplete && summary.state.phase === 'ready' ? (
        <div className="inicio-top">
          <DayHero
            tenantId={tenantId}
            timezone={timezone}
            now={now}
            queue={queue}
            total={summaryTotal ?? queue.length}
            celebrate={celebrate}
            day={day}
            upcoming={
              agenda.state.phase === 'ready'
                ? agenda.state.data.appointments.filter((a) => a.status === 'confirmed' && a.endsAt > now).length
                : null
            }
          />
        </div>
      ) : null}

      {wide && !setupIncomplete && summary.state.phase === 'ready' ? (
        <HomeIndicators
          indicators={indicators}
          lead={<OccupancyFigure state={week.state} trend={occupancyTrend(indicators?.windows ?? null)} />}
          noShowsList={noShowsList}
          trail={
            <>
            {whatsappConnected ? (
              <section className="inicio-figure inicio-figure--ai" aria-labelledby="inicio-fig-ia">
                <h2 id="inicio-fig-ia" className="inicio-figure-title">
                  A assistente hoje
                </h2>
                <p className="panel-figure">
                  <CountUp value={summary.state.data.assistantToday.conversationsAnswered} />
                </p>
                <p className="inicio-figure-sub">
                  {summary.state.data.assistantToday.conversationsAnswered === 1
                    ? 'conversa respondida'
                    : 'conversas respondidas'}
                  {` · ${summary.state.data.assistantToday.webBookings} ${
                    summary.state.data.assistantToday.webBookings === 1 ? 'marcação' : 'marcações'
                  } pela página`}
                  {summary.state.data.assistantToday.handlingNow
                    ? ` · atende ${summary.state.data.assistantToday.handlingNow} agora`
                    : ''}
                  {/* DEC-326 (3): no desktop «O que correu bem hoje» junta-se aqui; o Pix só para a responsável
                      e, pela DEC-327 (2), só com pelo menos um sinal pago. */}
                  {(summary.state.data.todayPix?.signalsPaidCount ?? 0) > 0
                    ? ` · ${summary.state.data.todayPix!.signalsPaidCount} ${
                        summary.state.data.todayPix!.signalsPaidCount === 1 ? 'sinal Pix pago' : 'sinais Pix pagos'
                      }`
                    : ''}
                  {aiOn === false ? ' · desligada' : ''}
                </p>
                {indicators ? (
                  <>
                    <Sparkline
                      values={indicators.assistantDaily.map((d) => d.conversationsAnswered)}
                      label="A assistente: conversas respondidas por dia em 7 dias"
                    />
                    <span className="inicio-kpi-foot">
                      <span className="inicio-kpi-span">7 dias</span>
                    </span>
                  </>
                ) : null}
              </section>
            ) : null}
            </>
          }
        />
      ) : null}

      <div className="inicio-grid">
        <div className="inicio-col inicio-col--main">
          {phone ? (
            <DayCard
              tenantId={tenantId}
              today={today}
              timezone={timezone}
              now={now}
              state={agenda.state}
              day={day}
              onRetry={() => agenda.reload()}
            />
          ) : null}
          {setupIncomplete && setupSteps ? (
            <SetupCard tenantId={tenantId} steps={setupSteps} />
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
              selectedKey={previewItem?.key ?? null}
              onSelect={wide ? setPicked : undefined}
              celebrate={celebrate}
              limit={phone ? PHONE_QUEUE_ROWS : undefined}
            />
          )}
          {!wide && whatsappConnected && !setupIncomplete && summary.state.phase === 'ready' ? (
            <GoodToday summary={summary.state.data} />
          ) : null}
          {phone ? null : (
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
          {!wide && !setupIncomplete && summary.state.phase === 'ready' ? (
            // DEC-286 e DEC-315: no celular e no tablet os indicadores vêm depois da fila e de «Hoje».
            <HomeIndicators
              indicators={indicators}
              lead={<OccupancyFigure state={week.state} trend={occupancyTrend(indicators?.windows ?? null)} />}
              noShowsList={noShowsList}
            />
          ) : null}
        </div>

        <div className="inicio-col inicio-col--side">
          {previewItem && !setupIncomplete ? (
            <HomePreview
              api={api}
              tenantId={tenantId}
              generation={generation}
              item={previewItem}
              row={queueRow(previewItem, tenantId, timezone, now)}
              viewerId={viewerId}
              authorName={firstName}
              timezone={timezone}
              now={now}
              refreshKey={refreshKey}
              onChanged={() => summary.reload(true)}
            />
          ) : null}
          {whatsappConnected && !wide ? (
            // DEC-271(a): no celular e no tablet, Assistente e Esta semana numa linha cada.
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
          {whatsappConnected && wide ? (
            <>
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
    </HomeIntroContext.Provider>
  )
}

const NUMBER_WORDS = ['Nenhum', 'Um', 'Dois', 'Três', 'Quatro', 'Cinco', 'Seis', 'Sete', 'Oito', 'Nove', 'Dez']

function numberWord(n: number, feminine = false): string {
  if (n > 10) return String(n)
  if (feminine && n === 1) return 'Uma'
  if (feminine && n === 2) return 'Duas'
  return NUMBER_WORDS[n] ?? String(n)
}

/** A frase do dia (DEC-284): quem precisa de alguém agora e o que ainda falta da agenda de hoje. */
export function dayHeroSentence(total: number, upcoming: number | null): string {
  const first =
    total === 0
      ? 'Tudo em dia: ninguém espera por você'
      : `${numberWord(total)} ${total === 1 ? 'cliente precisa' : 'clientes precisam'} de você`
  if (upcoming === null) return `${first}.`
  if (upcoming === 0) return `${first} e não há mais horários hoje.`
  return `${first} e ainda ${upcoming === 1 ? 'há um horário' : `há ${numberWord(upcoming).toLowerCase()} horários`} hoje.`
}

function DayHero({
  tenantId,
  timezone,
  now,
  queue,
  total,
  upcoming,
  celebrate,
  day,
}: {
  tenantId: string
  timezone: string
  now: number
  queue: HomeQueueItem[]
  total: number
  upcoming: number | null
  /** DEC-318: a fila acabou de esvaziar; o boneco festeja uma vez. */
  celebrate: boolean
  /** DEC-326 (2): o anel e a faixa do dia, por baixo da frase. */
  day: ReturnType<typeof dayProgress>
}) {
  // A mais antiga: a que espera há mais tempo entre as que têm hora de início da espera.
  const oldest = queue.reduce<HomeQueueItem | null>((best, item) => {
    const since = 'since' in item ? item.since : null
    const bestSince = best && 'since' in best ? best.since : null
    if (since === null) return best
    return bestSince === null || since < bestSince ? item : best
  }, null) ?? queue[0] ?? null
  const route = oldest ? queueRow(oldest, tenantId, timezone, now).route : null
  // DEC-318: o boneco acena ao chegar; a frase só entra quando muda, nunca ao abrir.
  const waving = useArrivalWave()
  const sentence = dayHeroSentence(total, upcoming)
  // Enquanto a agenda de hoje não chega, a frase ainda vai mudar: isso não é uma mudança.
  const sentenceChanges = useChangeCount(upcoming === null ? null : sentence)
  return (
    <section className="inicio-hero" aria-labelledby="inicio-hero-t">
      <span className="inicio-hero-aura inicio-hero-aura--care" aria-hidden="true" />
      <span className="inicio-hero-aura inicio-hero-aura--primary" aria-hidden="true" />
      <div className="inicio-hero-text">
        <h2 id="inicio-hero-t" className="inicio-hero-eyebrow">
          O dia até agora
        </h2>
        <p
          key={sentenceChanges}
          className="inicio-hero-sentence"
          data-changed={sentenceChanges > 0 ? 'true' : undefined}
        >
          {sentence}
        </p>
        {route ? (
          <a className="panel-btn inicio-hero-cta" href={panelHref(route)} onClick={go(route)}>
            Atender a mais antiga
          </a>
        ) : null}
        {day ? (
          <div className="inicio-hero-day">
            <DayRing done={day.done} total={day.total} />
            <DayTimeline progress={day} timezone={timezone} now={now} />
          </div>
        ) : null}
      </div>
      <Boneco
        gesto={celebrate ? 'festejar' : waving ? 'acenar' : total === 0 ? 'descansar' : 'olhar'}
        size={150}
        halo="var(--color-surface-card)"
      />
    </section>
  )
}

/**
 * DEC-326 (6)(iv): a linha da Ocupação usa as janelas com dias gravados, da primeira que tem
 * valor até à atual; uma janela pelo meio sem valor repete a anterior.
 */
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
  return (
    <section className="inicio-figure" aria-labelledby="inicio-fig-oc" aria-busy={!ready || undefined}>
      <h2 id="inicio-fig-oc" className="inicio-figure-title">
        Ocupação em 7 dias
      </h2>
      <div className="inicio-figure-row">
        <p className="panel-figure">
          {ready ? <CountUp value={open > 0 ? pct : 0} format={(n) => `${n}%`} /> : '…'}
        </p>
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
      </div>
      <p className="inicio-figure-sub">
        {ready
          ? open > 0
            ? `${hours(busy)} de ${hours(open)} horas ocupadas`
            : 'Sem expediente nos próximos 7 dias'
          : 'Calculando a ocupação…'}
      </p>
      {trend.length >= 2 ? (
        <>
          <Sparkline values={trend} label={`Ocupação das últimas ${trend.length} semanas`} />
          <span className="inicio-kpi-foot">
            <span className="inicio-kpi-span">{trend.length} semanas</span>
          </span>
        </>
      ) : null}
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
  selectedKey,
  onSelect,
  celebrate,
  limit,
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
  selectedKey: string | null
  onSelect?: (item: HomeQueueItem) => void
  celebrate: boolean
  limit?: number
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
      selectedKey={selectedKey}
      onSelect={onSelect}
      celebrate={celebrate}
      limit={limit}
    />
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

/** DEC-326 (2): no celular, «Seu dia» no topo, no lugar de «Hoje na agenda». */
function DayCard({
  tenantId,
  today,
  timezone,
  now,
  state,
  day,
  onRetry,
}: {
  tenantId: string
  today: string
  timezone: string
  now: number
  state: Block<AgendaViewResponse>
  day: ReturnType<typeof dayProgress>
  onRetry: () => void
}) {
  const agendaRoute: PanelRoute = { kind: 'area', area: 'agenda', tenantId, section: 'dia' }
  const marcar: PanelRoute = { kind: 'area', area: 'agenda', tenantId, section: 'agendar', date: today }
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
  } else body = <DayStrip progress={day} tenantId={tenantId} today={today} timezone={timezone} now={now} />
  return (
    <section
      className="inicio-card inicio-card--day"
      aria-labelledby="inicio-dia"
      aria-busy={state.phase === 'loading' || undefined}
    >
      <div className="inicio-card-head">
        <h2 id="inicio-dia" className="inicio-card-title">
          Seu dia
        </h2>
        <a className="inicio-link" href={panelHref(agendaRoute)} onClick={go(agendaRoute)}>
          Ver agenda
        </a>
      </div>
      {body}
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
    `${formatBrl(w.signalsPaidCents)} em sinais`,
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
