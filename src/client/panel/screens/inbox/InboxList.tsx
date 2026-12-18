import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button, Input, SearchField } from 'react-aria-components'
import type { InboxConversation, InboxCounts, InboxFilter, PanelApi } from '../../api'
import { inboxListQuery } from '../../areaQueries'
import { navigatePanel } from '../../routes'
import { EmptyState, ErrorState } from '../../states/StatusScreens'
import {
  assigneeLine,
  contactLabel,
  dualUnreadCount,
  filterLabel,
  previewLine,
  conversationBadge,
  relativeTime,
} from './format'
import {
  eventConversationId,
  useInboxRealtime,
  type InboxRealtimeSignal,
} from '../../realtime/InboxRealtime'
import { friendlyError } from '../../copy/errors'
import { Badge } from '../../states/Badge'
import { ListSkeleton } from '../../states/ListSkeleton'
import { setAppBadgePart } from '../../badge'
import { AI_DRAFTING_SR_LABEL, draftingFlagFromAiDraftState } from './aiDrafting'
import { isClosedAttendance } from '../../../../clinic/inbox/attendance'
import {
  groupByUrgency,
  isWaitOverdue,
  isWaitingOnTeam,
  urgencyGroupLabel,
  waitingLabel,
} from './urgency'
import { InboxEmptyStart } from './InboxEmptyStart'
import { STAGE_TAB_LABELS } from '../acompanhamento/format'
import { ContactAvatarMark } from '../../ui/ContactPhoto'
import { namesakeNotice, phoneTail, repeatedFirstNames, visitHint } from './contactIdentity'
import { useClinicTimezone } from '../../clinicTimezone'
import { useStaffLabel } from '../../team/TeamDirectory'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { MEDIA } from '../../ui/breakpoints'

/** DEC-271(b): etapa do ciclo aberto em texto neutro antes da prévia. */
export function rowStageLabel(c: InboxConversation): string | null {
  if (!c.stage?.open) return null
  return STAGE_TAB_LABELS[c.stage.stage] ?? null
}

/**
 * DEC-271(b): a urgência do grupo vai para o cabeçalho — a espera mais antiga
 * entre as linhas em que o cliente falou por último.
 */
export function oldestWaitSince(rows: InboxConversation[]): number | null {
  let oldest: number | null = null
  for (const c of rows) {
    if (!isWaitingOnTeam(c)) continue
    const at = c.lastMessageAt as number
    if (oldest == null || at < oldest) oldest = at
  }
  return oldest
}

/** «a mais antiga há 42 min» a partir do mesmo formato da linha (DEC-231). */
export function oldestWaitHint(since: number, now: number): string {
  const label = waitingLabel(since, now)
  return label === 'espera agora' ? 'a mais antiga agora' : label.replace(/^espera há/, 'a mais antiga há')
}

type TakeState = { busy: boolean; note?: string | null }

// DEC-161: «Precisam de alguém» logo a seguir a «Todas» (a ação mais urgente fica à vista).
const FILTERS: InboxFilter[] = [
  'all',
  'needs_person',
  'new',
  'mine',
  'unassigned',
  // DEC-159: filtro «Para revisão» removido do painel — análise via MCP central.
  'closed',
]

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  viewerClerkUserId: string
  /** Conversa aberta ao lado (desktop): a linha fica marcada. */
  activeConversationId?: string
  /** Filtro pedido pelo endereço (`?filtro=minhas`); a área fica montada entre navegações. */
  initialFilter?: 'mine'
}

/** Aplica sinais WS ao mapa de drafting (imutável se nada mudar). */
export function applyDraftingSignals(
  prev: Record<string, boolean>,
  signals: InboxRealtimeSignal[],
): Record<string, boolean> {
  let next = prev
  for (const signal of signals) {
    if (signal.kind === 'resync') continue
    const { event } = signal
    const id = eventConversationId(event)
    if (!id) continue
    if (event.eventType === 'conversation.ai_draft') {
      const flag = draftingFlagFromAiDraftState(event.payload?.state)
      if (flag == null) continue
      if (next === prev) next = { ...prev }
      next[id] = flag
      continue
    }
    // Pausa DEC-083 cancela o job — desliga o spinner sem esperar o refetch.
    if (
      event.eventType === 'conversation.ai_pause' &&
      event.payload?.aiReplyPaused === true
    ) {
      if (next === prev) next = { ...prev }
      next[id] = false
    }
  }
  return next
}

function draftingMapFromList(conversations: InboxConversation[]): Record<string, boolean> {
  const map: Record<string, boolean> = {}
  for (const c of conversations) {
    if (c.aiDrafting) map[c.id] = true
  }
  return map
}

function InboxAiDraftingIndicator() {
  return (
    <span
      className="inbox-row-ai"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="inbox-row-ai-spinner" aria-hidden />
      <span className="panel-sr-only">{AI_DRAFTING_SR_LABEL}</span>
    </span>
  )
}

/**
 * DEC-361 (Paulo, 17/12/2026): no celular a lista tem o título «Conversas», como Clientes (DEC-357).
 * O h1 do shell segue só para o leitor de tela (DEC-347), por isso este é `aria-hidden`.
 */
function PhoneTitle() {
  return (
    <p className="inbox-phone-title" aria-hidden="true">
      Conversas
    </p>
  )
}

export function InboxList({
  tenantId,
  api,
  generation,
  viewerClerkUserId,
  activeConversationId,
  initialFilter,
}: Props) {
  const staffName = useStaffLabel()
  // DEC-306: no celular a linha não tem «Assumir».
  const phone = useMediaQuery(MEDIA.phone)
  const [filter, setFilter] = useState<InboxFilter>(initialFilter ?? 'all')
  // A área não remonta ao voltar a Conversas: um novo link com filtro aplica-o.
  useEffect(() => {
    if (initialFilter) setFilter(initialFilter)
  }, [initialFilter])
  function chooseFilter(f: InboxFilter) {
    setFilter(f)
    // O endereço acompanha «Minhas», para o mesmo link do Início voltar a aplicá-lo.
    if (!activeConversationId && (f === 'mine') !== (initialFilter === 'mine')) {
      navigatePanel(
        f === 'mine'
          ? { kind: 'area', area: 'conversas', tenantId, section: 'lista', filter: 'mine' }
          : { kind: 'area', area: 'conversas', tenantId, section: 'lista' },
      )
    }
  }
  const [q, setQ] = useState('')
  const [items, setItems] = useState<InboxConversation[] | null>(null)
  const [counts, setCounts] = useState<InboxCounts | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  /** DEC-231 (1): relógio de 1 min — «espera há N» avança e o âmbar acende sem refetch. */
  const [now, setNow] = useState(() => Date.now())
  // DEC-008: dias e horas da linha no fuso da clínica.
  const timeZone = useClinicTimezone(api, tenantId, generation)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  /** Overlay WS: true/false por conversa até o próximo refetch reconciliar. */
  const [draftingById, setDraftingById] = useState<Record<string, boolean>>({})
  /** DEC-155: reforço aos 5 min — destaque até Assumir / refetch. */
  const [escalatedById, setEscalatedById] = useState<Record<string, boolean>>({})
  /** DEC-271(b): estado do «Assumir» por linha (a ocupar, ou quem assumiu antes). */
  const [takeById, setTakeById] = useState<Record<string, TakeState>>({})

  async function take(c: InboxConversation) {
    setTakeById((prev) => ({ ...prev, [c.id]: { busy: true } }))
    try {
      const res = await api.assignInboxConversation(
        tenantId,
        c.id,
        { expectedAssignmentVersion: c.assignmentVersion },
        { generation, expectGeneration: () => generation },
      )
      if (res.versionMatched === false) {
        setTakeById((prev) => ({
          ...prev,
          [c.id]: {
            busy: false,
            note: `${staffName(res.conversation.assigneeClerkUserId, res.conversation.assigneeDisplayName, 'Outra pessoa')} assumiu antes de você.`,
          },
        }))
        void load({ keep: true })
        return
      }
      setTakeById((prev) => {
        const next = { ...prev }
        delete next[c.id]
        return next
      })
      navigatePanel({
        kind: 'area',
        area: 'conversas',
        tenantId,
        section: 'thread',
        conversationId: c.id,
      })
      void load({ keep: true })
    } catch (err) {
      setTakeById((prev) => ({
        ...prev,
        [c.id]: { busy: false, note: friendlyError(err, 'Não deu para assumir. Tente de novo.') },
      }))
    }
  }

  async function load(opts?: { keep?: boolean }) {
    if (!opts?.keep) setLoading(true)
    setError(null)
    try {
      const res = await api.listInboxConversations(
        tenantId,
        inboxListQuery(filter, q),
        { generation, expectGeneration: () => generation },
      )
      setItems(res.conversations)
      setCounts(res.counts)
      // API é a fonte de verdade após refetch (resync / evento).
      setDraftingById(draftingMapFromList(res.conversations))
      // Badge do ícone coerente com a lista que a pessoa está vendo.
      const unread = res.counts?.unread ?? 0
      const needsPerson = res.counts?.needsPerson ?? 0
      setAppBadgePart('inbox', Math.max(unread, needsPerson))
    } catch (err) {
      setError(friendlyError(err, 'Não conseguimos carregar as conversas.'))
      if (!opts?.keep) setItems(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [tenantId, generation, filter, q])

  // Tempo real: actualiza o spinner já no payload; refetch silencioso reconcilia.
  useInboxRealtime((signals) => {
    setDraftingById((prev) => applyDraftingSignals(prev, signals))
    setEscalatedById((prev) => {
      let next = prev
      for (const signal of signals) {
        if (signal.kind !== 'event') continue
        const { event } = signal
        const id = eventConversationId(event)
        if (!id) continue
        if (event.eventType === 'conversation.needs_person_escalate') {
          if (next === prev) next = { ...prev }
          next[id] = true
        }
        // DEC-155 ganchos: Assumir limpa alerta; timeout/manual resume também.
        const clearedAssign =
          event.eventType === 'conversation.assigned' &&
          event.payload?.clearedAwaitingTeam === true
        const resumed =
          event.eventType === 'conversation.ai_pause' &&
          event.payload?.aiReplyPaused === false
        if (clearedAssign || resumed) {
          if (next[id]) {
            if (next === prev) next = { ...prev }
            delete next[id]
          }
        }
      }
      return next
    })
    void load({ keep: true })
  })

  if (loading && !items) {
    return <ListSkeleton label="Carregando conversas…" />
  }

  if (error && !items) {
    return (
      <ErrorState
        title="Não foi possível carregar a caixa de entrada"
        description={error}
        actionLabel="Tentar de novo"
        onAction={() => void load()}
      />
    )
  }

  const list = items ?? []
  const emptyAll = list.length === 0 && filter === 'all' && !q.trim()

  // DEC-162: sem nenhuma conversa, busca e filtros não têm o que filtrar.
  if (emptyAll) {
    return (
      <div className="inbox-root inbox-root--empty">
        <PhoneTitle />
        <InboxEmptyStart tenantId={tenantId} api={api} generation={generation} />
      </div>
    )
  }

  // DEC-162: grupos por urgência; «Encerradas» fica numa lista simples.
  const groups =
    filter === 'closed' ? [{ group: null, items: list }] : groupByUrgency(list)
  // DEC-349 (REQ-133): duas pessoas com o mesmo primeiro nome à vista pedem o final do número.
  const namesake = namesakeNotice(
    repeatedFirstNames(list.map((c) => ({ contactId: c.contactId, label: c.contact.displayName ?? '' }))),
  )

  function renderRow(c: InboxConversation) {
    const label = contactLabel(c.contact)
    const tail = phoneTail(c.contact.waId)
    const visit = visitHint(c, timeZone, now)
    const drafting = draftingById[c.id] === true
    const escalated = escalatedById[c.id] === true
    const waiting = isWaitingOnTeam(c)
    // DEC-231 (1): âmbar só depois de 15 min de horário aberto; antes, neutro.
    const overdue = isWaitOverdue(c, now)
    // DEC-160: círculo só dual-unread (humano + IA); prévia «IA: …» limpa o badge.
    const attentionUnread = dualUnreadCount(c)
    // DEC-254: um só selo de estado, do mesmo cálculo do servidor.
    const badge = conversationBadge(c)
    const showBadge = badge.kind !== 'staff' && badge.kind !== 'unassigned'
    const showAssignee =
      !isClosedAttendance(badge.kind) && badge.kind !== 'ai' && c.assigneeClerkUserId != null
    // DEC-271(b): «Assumir» na própria linha quando a conversa está sem responsável.
    // DEC-306: no celular não — o botão roubava a largura da prévia; lá assume-se
    // dentro da conversa (barra colada ao compositor, DEC-169).
    const canTake = !phone && c.status !== 'closed' && !c.assigneeClerkUserId
    const takeState = takeById[c.id]
    const stage = rowStageLabel(c)
    return (
      <li key={c.id} className={`inbox-row-wrap${canTake ? ' inbox-row-wrap--take' : ''}`}>
        <button
          type="button"
          className={`inbox-row${attentionUnread > 0 ? ' inbox-row--unread' : ''}${c.needsPerson ? ' inbox-row--needs-person' : ''}${escalated ? ' inbox-row--needs-person-escalate' : ''}${c.id === activeConversationId ? ' inbox-row--active' : ''}`}
          aria-current={c.id === activeConversationId ? 'page' : undefined}
          onClick={() =>
            navigatePanel({
              kind: 'area',
              area: 'conversas',
              tenantId,
              section: 'thread',
              conversationId: c.id,
            })
          }
        >
          {/* DEC-271(b): a lista é num só tom; DEC-349: a foto entra quando existe, e o final do número ao lado do nome. */}
          <span className="inbox-avatar inbox-avatar--neutral" aria-hidden>
            <ContactAvatarMark api={api} tenantId={tenantId} contactId={c.contactId} photoId={c.contact.photoId} label={label} />
          </span>
          <span className="inbox-row-main">
            <span className="inbox-row-top">
              <span className="inbox-row-name">
                {label}
                {tail && c.contact.displayName ? <span className="inbox-row-tail"> {tail}</span> : null}
              </span>
              <span className={`inbox-row-time${overdue ? ' inbox-row-time--waiting' : ''}`}>
                {waiting && c.lastMessageAt != null
                  ? waitingLabel(c.lastMessageAt, now)
                  : relativeTime(c.lastMessageAt)}
              </span>
            </span>
            {/* DEC-349 (REQ-133, M-130): o próximo horário ou o último procedimento separa homónimos. */}
            {visit ? (
              <span className={`inbox-row-visit${visit.next ? ' inbox-row-visit--next' : ''}`}>{visit.text}</span>
            ) : null}
            <span className="inbox-row-preview-line">
              <span className="inbox-row-preview">
                {stage ? <span className="inbox-row-stage">{stage} · </span> : null}
                {previewLine(c, viewerClerkUserId, staffName)}
              </span>
              {attentionUnread > 0 ? (
                <span className="inbox-unread" aria-label={`${attentionUnread} não lidas`}>
                  {attentionUnread}
                </span>
              ) : null}
            </span>
            {/* DEC-162: etiqueta só quando pede ação; o responsável aparece fora do grupo «Sem responsável». */}
            <span className="inbox-row-meta">
              {showBadge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
              {drafting ? <InboxAiDraftingIndicator /> : null}
              {showAssignee ? (
                <span className="inbox-row-assignee">
                  {assigneeLine(c, viewerClerkUserId, staffName)}
                </span>
              ) : null}
              {takeState?.note ? (
                <span className="inbox-row-take-note" role="status">
                  {takeState.note}
                </span>
              ) : null}
            </span>
          </span>
        </button>
        {canTake && !takeState?.note ? (
          <Button
            className="panel-btn-primary inbox-row-take"
            aria-label={`Assumir: ${label}`}
            isDisabled={takeState?.busy === true}
            onPress={() => void take(c)}
          >
            Assumir
          </Button>
        ) : null}
      </li>
    )
  }

  return (
    <div className="inbox-root">
      <PhoneTitle />
      <SearchField
        className="inbox-search"
        aria-label="Buscar nome ou telefone"
        value={q}
        onChange={setQ}
      >
        <Search aria-hidden size={18} strokeWidth={2} className="inbox-search-icon" />
        <Input
          className="inbox-search-input"
          placeholder="Buscar nome ou telefone"
          autoComplete="off"
          data-form-type="other"
          data-lpignore="true"
          data-1p-ignore
        />
      </SearchField>

      <div
        className="inbox-filters"
        role="toolbar"
        aria-label="Filtros da caixa de entrada"
      >
        {FILTERS.map((f) => {
          const count =
            counts == null
              ? null
              : f === 'all'
                ? counts.all
                : f === 'new'
                  ? counts.new
                  : f === 'mine'
                    ? counts.mine
                    : f === 'unassigned'
                      ? counts.unassigned
                      : f === 'needs_person'
                        ? (counts.needsPerson ?? 0)
                        : counts.closed
          const selected = filter === f
          return (
            <Button
              key={f}
              className={`panel-chip${f === 'needs_person' && count != null && count > 0 ? ' panel-chip--warn' : ''}`}
              aria-pressed={selected}
              onPress={() => chooseFilter(f)}
            >
              {filterLabel(f)}
              {/* DEC-161: contador 0 não aparece (menos ruído); «Encerradas» nunca leva contador quente. */}
              {count != null && count > 0 ? (
                <span
                  className={`panel-chip-count${f !== 'closed' ? ' panel-chip-count--hot' : ''}${f === 'needs_person' ? ' panel-chip-count--warn' : ''}`}
                >
                  {count}
                </span>
              ) : null}
            </Button>
          )
        })}
      </div>

      {list.length === 0 ? (
        <EmptyState
          title="Nenhuma conversa neste filtro"
          description="Escolha outro filtro ou limpe a busca."
          actionLabel="Limpar filtro"
          onAction={() => {
            chooseFilter('all')
            setQ('')
          }}
        />
      ) : (
        <div className="inbox-groups">
          {namesake ? (
            <p className="inbox-namesake" role="note">
              {namesake}
            </p>
          ) : null}
          {groups.map(({ group, items: rows }) =>
            group == null ? (
              <ul key="all" className="inbox-list">
                {rows.map(renderRow)}
              </ul>
            ) : (
              <section
                key={group}
                className={`inbox-group inbox-group--${group}`}
                aria-labelledby={`inbox-group-${group}`}
              >
                <h2 id={`inbox-group-${group}`} className="inbox-group-title">
                  <span className="inbox-group-label">
                    {urgencyGroupLabel(group)} · {rows.length}
                  </span>
                  {group === 'unassigned' ? <GroupWaitHint rows={rows} now={now} /> : null}
                </h2>
                <ul className="inbox-list">{rows.map(renderRow)}</ul>
              </section>
            ),
          )}
        </div>
      )}
    </div>
  )
}

/** DEC-271(b): «a mais antiga há N» no cabeçalho; âmbar só pela DEC-231(1). */
function GroupWaitHint({ rows, now }: { rows: InboxConversation[]; now: number }) {
  const since = oldestWaitSince(rows)
  if (since == null) return null
  const late = rows.some((c) => isWaitOverdue(c, now))
  return (
    <span className={`inbox-group-hint${late ? ' inbox-group-hint--late' : ''}`}>
      {oldestWaitHint(since, now)}
    </span>
  )
}
