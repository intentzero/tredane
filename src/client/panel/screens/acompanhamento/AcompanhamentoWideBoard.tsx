import { CalendarDays, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Input, SearchField } from 'react-aria-components'
import type { OpportunityStage, PanelApi, PipelineOpportunity } from '../../api'
import { getClinicTimezone, useClinicTimezone } from '../../clinicTimezone'
import { friendlyError } from '../../copy/errors'
import { navigatePanel } from '../../routes'
import { useOutsideClose } from '../../ui/useOutsideClose'
import { useKanbanFlip } from '../../../ui/useKanbanFlip'
import { ErrorState } from '../../states/StatusScreens'
import { ListSkeleton } from '../../states/ListSkeleton'
import { useInboxRealtime } from '../../realtime/InboxRealtime'
import { isAiActorId } from '../../../../clinic/ai-actor'
import { avatarTone, initials } from '../inbox/format'
import { AcompanhamentoDetail } from './AcompanhamentoDetail'
import { TERMINAL_WINDOW_LABEL, TerminalWindowNote } from './TerminalWindowNote'
import { shortDate, useClinicNames } from './boardModel'

/** DEC-251: cartões visíveis por coluna antes de «Ver mais». */
const COLUMN_PREVIEW = 8
import {
  STAGE_LABELS,
  appointmentLine,
  contactLabel,
  relativeTime,
} from './format'

/** Etapas com coluna própria, incluindo o destino terminal DEC-228. */
const MAIN_STAGES: OpportunityStage[] = [
  'novo_contato',
  'em_atendimento',
  'agendado',
  'concluido',
  'perdido',
]

type Filter = 'all' | 'mine' | 'unassigned' | 'needs_person'

const FILTER_LABEL: Record<Filter, string> = {
  all: 'Todos',
  mine: 'Minhas',
  unassigned: 'Sem responsável',
  needs_person: 'Precisa de alguém',
}

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  /** Contato aberto no painel (rota `…/acompanhamento/:id`). */
  openId?: string
}

/**
 * Acompanhar no desktop largo (≥ 1280 px): quadro com uma coluna por etapa em largura total,
 * barra de busca e filtros por cima e contato num painel que desliza da direita. Os cartões
 * não se arrastam: a etapa muda pela conversa (DEC-062).
 */
export function AcompanhamentoWideBoard({ tenantId, api, generation, openId }: Props) {
  useClinicTimezone(api, tenantId, generation)
  const [byStage, setByStage] = useState<Partial<Record<OpportunityStage, PipelineOpportunity[]>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [archived, setArchived] = useState<Partial<Record<OpportunityStage, number>>>({})
  const [expanded, setExpanded] = useState<Partial<Record<OpportunityStage, boolean>>>({})
  const names = useClinicNames(api, tenantId, generation)
  const [viewerId, setViewerId] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [professionals, setProfessionals] = useState<Array<{ id: string; name: string }>>([])
  const [profFilter, setProfFilter] = useState<string[]>([])
  const returnFocus = useRef<HTMLElement | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const boardRef = useRef<HTMLDivElement | null>(null)
  const { captureBeforeUpdate } = useKanbanFlip(boardRef, byStage)
  useOutsideClose(panelRef, () => closePanel(), openId != null)

  async function load(opts?: { keep?: boolean }) {
    setError(null)
    try {
      const results = await Promise.all(
        MAIN_STAGES.map((stage) =>
          api.listPipelineOpportunities(
            tenantId,
            // Concluído e Perdido são etapas finais (oportunidade «closed»): sem isto vêm sempre vazias.
            { stage, limit: 100, includeClosed: stage === 'concluido' || stage === 'perdido' },
            { generation, expectGeneration: () => generation },
          ),
        ),
      )
      const next: Partial<Record<OpportunityStage, PipelineOpportunity[]>> = {}
      MAIN_STAGES.forEach((stage, i) => {
        next[stage] = results[i]?.opportunities ?? []
      })
      const older: Partial<Record<OpportunityStage, number>> = {}
      for (const c of results[0]?.counts ?? []) {
        if (c.archivedCount) older[c.stage] = c.archivedCount
      }
      captureBeforeUpdate()
      setByStage(next)
      setArchived(older)
    } catch (err) {
      setError(friendlyError(err, 'Não conseguimos carregar. Tente de novo.'))
      // keep: true → não limpar o quadro (evita flash/skeleton em refetch ao vivo).
      if (!opts?.keep) setByStage(null)
    }
  }

  useEffect(() => {
    void load()
  }, [tenantId, generation])

  // Debounce maior no wide (várias colunas): coalescer rajadas sem jitter.
  useInboxRealtime((signals) => {
    if (signals.length === 0) return
    void load({ keep: true })
  }, 400)

  useEffect(() => {
    let cancelled = false
    void api.getMe({ generation, expectGeneration: () => generation }).then(
      (me) => {
        if (!cancelled) setViewerId(me.clerkUserId)
      },
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [api, generation])

  // Profissionais ativas da clínica para o filtro (pelo compromisso ligado ao cartão).
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const snap = await api.getClinicConfig(tenantId, { generation, expectGeneration: () => generation })
        if (cancelled) return
        setProfessionals(
          snap.resources
            .filter((r) => r.kind === 'professional' && r.active)
            .map((r) => ({ id: r.id, name: r.name })),
        )
      } catch {
        /* sem cadastro legível: o quadro segue sem o filtro por profissional */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [api, tenantId, generation])

  // Esc fecha o painel.
  useEffect(() => {
    if (!openId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePanel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openId])

  // Foco no painel ao abrir.
  useEffect(() => {
    if (openId) panelRef.current?.focus({ preventScroll: true })
  }, [openId])

  function openCard(card: PipelineOpportunity, el: HTMLElement | null) {
    if (openId === card.id) {
      closePanel()
      return
    }
    if (!openId) returnFocus.current = el
    navigatePanel({
      kind: 'area',
      area: 'acompanhamento',
      tenantId,
      section: 'detalhe',
      opportunityId: card.id,
    })
  }

  function closePanel() {
    navigatePanel({ kind: 'area', area: 'acompanhamento', tenantId, section: 'quadro' })
    returnFocus.current?.focus?.({ preventScroll: true })
  }

  const needle = q.trim().toLowerCase()

  function visible(card: PipelineOpportunity): boolean {
    if (needle) {
      const name = contactLabel(card.contact.displayName, card.contact.waId).toLowerCase()
      if (!name.includes(needle) && !card.contact.waId.includes(needle)) return false
    }
    if (profFilter.length > 0) {
      // Só cartões com compromisso ligado têm profissional (#254).
      if (!card.linkedAppointment || !profFilter.includes(card.linkedAppointment.professionalId)) return false
    }
    if (filter === 'mine') return viewerId != null && card.assigneeClerkUserId === viewerId
    if (filter === 'unassigned') return card.assigneeClerkUserId == null
    if (filter === 'needs_person') return card.needsPerson === true
    return true
  }

  if (error && !byStage) {
    return (
      <ErrorState
        title="Não foi possível carregar o Acompanhamento"
        description={error}
        actionLabel="Tentar de novo"
        onAction={() => void load()}
      />
    )
  }
  if (!byStage) return <ListSkeleton label="Carregando acompanhamento…" />

  const all = MAIN_STAGES.flatMap((s) => byStage[s] ?? [])
  // DEC-187: «contatos em andamento» = contactos distintos (gémeo não duplica o total).
  const total = new Set(
    all
      .filter((c) => c.stage !== 'concluido' && c.stage !== 'perdido')
      .map((c) => c.contactId),
  ).size
  const proCount = (id: string) =>
    all.filter(
      (c) =>
        c.cardKind !== 'open_attendance' &&
        c.linkedAppointment?.professionalId === id,
    ).length
  const profNames = professionals.filter((p) => profFilter.includes(p.id)).map((p) => p.name)
  const counts: Record<Filter, number> = {
    all: all.length,
    mine: viewerId ? all.filter((c) => c.assigneeClerkUserId === viewerId).length : 0,
    unassigned: all.filter((c) => c.assigneeClerkUserId == null).length,
    needs_person: all.filter((c) => c.needsPerson === true).length,
  }

  function columnSub(stage: OpportunityStage, cards: PipelineOpportunity[]): { text: string; tone?: 'warn' } {
    const window = TERMINAL_WINDOW_LABEL[stage]
    if (window) return { text: window }
    if (stage === 'em_atendimento') {
      const waiting = cards.filter((c) => c.needsPerson === true).length
      if (waiting > 0) return { text: waiting === 1 ? '1 espera a equipe' : `${waiting} esperam a equipe`, tone: 'warn' }
      return { text: cards.length > 0 ? 'Ninguém à espera da equipe' : '' }
    }
    if (stage === 'agendado') {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: getClinicTimezone() })
      const n = cards.filter(
        (c) =>
          c.linkedAppointment?.startsAt != null &&
          new Date(c.linkedAppointment.startsAt).toLocaleDateString('en-CA', { timeZone: getClinicTimezone() }) === today,
      ).length
      return { text: n > 0 ? `${n} hoje` : '' }
    }
    return { text: '' }
  }

  return (
    <div className="acomp-wide" data-panel={openId ? 'open' : 'closed'}>
      <div className="acomp-wide-bar">
        <span className="panel-subtitle">{total} contatos em andamento</span>
        <SearchField
          className="acomp-wide-search"
          aria-label="Buscar contato"
          value={q}
          onChange={setQ}
        >
          <Search aria-hidden size={16} strokeWidth={2} className="inbox-search-icon" />
          <Input className="inbox-search-input" placeholder="Buscar contato" autoComplete="off" />
        </SearchField>
        <div className="acomp-wide-filters" role="toolbar" aria-label="Filtros">
          {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
            <Button
              key={f}
              className={`panel-chip${f === 'needs_person' && counts.needs_person > 0 ? ' panel-chip--warn' : ''}`}
              aria-pressed={filter === f}
              onPress={() => setFilter(f)}
            >
              {FILTER_LABEL[f]}
              <span
                className={`panel-chip-count${
                  f === 'needs_person' && counts.needs_person > 0 ? ' panel-chip-count--warn' : ''
                }`}
              >
                {counts[f]}
              </span>
            </Button>
          ))}
        </div>
        {professionals.length > 1 ? (
          <div className="acomp-wide-filters" role="group" aria-label="Filtrar por profissional">
            {professionals.map((p) => (
              <Button
                key={p.id}
                className="panel-chip"
                aria-pressed={profFilter.includes(p.id)}
                onPress={() =>
                  setProfFilter((cur) => (cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id]))
                }
              >
                {p.name}
                <span className="panel-chip-count">{proCount(p.id)}</span>
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {profNames.length > 0 ? (
        <p className="acomp-wide-note" role="status">
          Mostrando só quem já tem horário com {profNames.join(' e ')}.{' '}
          <button type="button" onClick={() => setProfFilter([])}>
            Limpar
          </button>
        </p>
      ) : null}

      {error ? (
        <p className="acomp-banner-error" role="alert">
          {error}
        </p>
      ) : null}

      <div ref={boardRef} className="acomp-wide-board" role="group" aria-label="Quadro por etapa">
          {MAIN_STAGES.map((stage) => {
          const cards = (byStage[stage] ?? []).filter(visible)
          const shown = expanded[stage] ? cards : cards.slice(0, COLUMN_PREVIEW)
          const hidden = cards.length - shown.length
          const sub = columnSub(stage, cards)
          return (
            <section
              key={stage}
              className="acomp-col"
              data-stage={stage}
              aria-label={`${STAGE_LABELS[stage]}, ${cards.length}`}
            >
              <h2 className="acomp-col-head">
                <span className="acomp-col-dot" data-stage={stage} aria-hidden />
                {STAGE_LABELS[stage]}
                <span className="acomp-col-count">{cards.length}</span>
              </h2>
              <p className="acomp-col-sub" data-tone={sub.tone}>
                {sub.text}
              </p>
              <div className="acomp-col-list">
                {shown.map((card) => {
                  const name = contactLabel(card.contact.displayName, card.contact.waId)
                  const isAttendanceTwin = card.cardKind === 'open_attendance'
                  const aptCount = card.futureAppointmentCount ?? 0
                  const needsPerson = card.needsPerson === true
                  const pendingPix = card.stage === 'em_atendimento' && card.hasPendingPix === true
                  const terminal = card.stage === 'concluido' || card.stage === 'perdido'
                  return (
                    <button
                      key={card.boardKey ?? card.id}
                      type="button"
                      data-flip-key={card.boardKey ?? card.id}
                      className={`acomp-card${openId === card.id ? ' acomp-card--open' : ''}${needsPerson || pendingPix ? ' acomp-card--needs-person' : ''}`}
                      aria-label={`Abrir ${name}${needsPerson ? '. Precisa de alguém' : ''}`}
                      aria-expanded={openId === card.id}
                      aria-controls="acomp-panel"
                      data-card-kind={card.cardKind ?? 'cycle'}
                      onClick={(e) => openCard(card, e.currentTarget)}
                    >
                      <span className="acomp-card-top">
                        <span
                          className={`inbox-avatar inbox-avatar--sm inbox-avatar--${avatarTone(name)}`}
                          aria-hidden
                        >
                          {initials(name)}
                        </span>
                        <span className="acomp-card-name">{name}</span>
                        {!isAttendanceTwin && card.stage === 'agendado' && aptCount > 1 ? (
                          <span
                            className="acomp-apt-count"
                            title={`${aptCount} horários confirmados`}
                            aria-label={`${aptCount} horários confirmados`}
                          >
                            {aptCount}
                          </span>
                        ) : null}
                        <span className="acomp-card-time">{relativeTime(card.lastInteractionAt)}</span>
                      </span>
                      {!isAttendanceTwin && names.service(card.linkedAppointment?.serviceId) ? (
                        <span className="acomp-card-svc">
                          {names.service(card.linkedAppointment?.serviceId)}
                        </span>
                      ) : null}
                      {isAttendanceTwin ? (
                        <span className="acomp-card-line">Atendimento em curso</span>
                      ) : card.linkedAppointment?.startsAt != null &&
                        !card.missingAppointment &&
                        card.linkedAppointment.changeReason !== 'nao_compareceu' ? (
                        <span className="acomp-card-when">
                          <CalendarDays aria-hidden size={13} strokeWidth={2.2} />
                          {appointmentLine(card.linkedAppointment.startsAt, false)}
                        </span>
                      ) : card.stage === 'agendado' || card.linkedAppointment ? (
                        <span className="acomp-card-line">
                          {appointmentLine(
                            card.linkedAppointment?.startsAt,
                            card.missingAppointment,
                            card.linkedAppointment?.changeReason,
                          )}
                        </span>
                      ) : null}
                      <span className="acomp-card-foot">
                        {needsPerson ? (
                          <span className="acomp-chip-needs-person">Precisa de alguém</span>
                        ) : null}
                        {pendingPix ? (
                          <span className="acomp-chip-pix">Aguardando Pix</span>
                        ) : null}
                        {(card.stage === 'concluido' || card.stage === 'perdido') &&
                        card.nextAppointmentStartsAt != null ? (
                          <span className="acomp-m-back">Volta {shortDate(card.nextAppointmentStartsAt)}</span>
                        ) : null}
                        {terminal ? null : !needsPerson && !pendingPix && isAiActorId(card.assigneeClerkUserId) ? (
                          <span className="acomp-chip-ai">IA</span>
                        ) : !needsPerson && !pendingPix && card.assigneeDisplayName ? (
                          <span>{card.assigneeDisplayName}</span>
                        ) : !needsPerson && !pendingPix ? (
                          <span className="acomp-card-unassigned">Sem responsável</span>
                        ) : null}
                      </span>
                    </button>
                  )
                })}
                {hidden > 0 ? (
                  <button
                    type="button"
                    className="acomp-col-more"
                    onClick={() => setExpanded((cur) => ({ ...cur, [stage]: true }))}
                  >
                    Ver mais {hidden}
                  </button>
                ) : null}
                <TerminalWindowNote tenantId={tenantId} stage={stage} archivedCount={archived[stage]} />
              </div>
            </section>
          )
        })}
      </div>

      {openId ? (
        <aside
          id="acomp-panel"
          ref={panelRef}
          tabIndex={-1}
          className="acomp-panel"
          aria-label="Contato em andamento"
        >
          <AcompanhamentoDetail
            key={openId}
            tenantId={tenantId}
            opportunityId={openId}
            api={api}
            generation={generation}
            onClose={closePanel}
            onChanged={() => void load()}
          />
        </aside>
      ) : null}
    </div>
  )
}
