import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button, Input, SearchField } from 'react-aria-components'
import type { InboxConversation, InboxCounts, InboxFilter, PanelApi } from '../../api'
import { navigatePanel } from '../../routes'
import { EmptyState, ErrorState } from '../../states/StatusScreens'
import {
  assigneeLine,
  avatarTone,
  contactLabel,
  dualUnreadCount,
  filterLabel,
  initials,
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

export function InboxList({
  tenantId,
  api,
  generation,
  viewerClerkUserId,
  activeConversationId,
}: Props) {
  const [filter, setFilter] = useState<InboxFilter>('all')
  const [q, setQ] = useState('')
  const [items, setItems] = useState<InboxConversation[] | null>(null)
  const [counts, setCounts] = useState<InboxCounts | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  /** DEC-231 (1): relógio de 1 min — «espera há N» avança e o âmbar acende sem refetch. */
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  /** Overlay WS: true/false por conversa até o próximo refetch reconciliar. */
  const [draftingById, setDraftingById] = useState<Record<string, boolean>>({})
  /** DEC-155: reforço aos 5 min — destaque até Assumir / refetch. */
  const [escalatedById, setEscalatedById] = useState<Record<string, boolean>>({})

  async function load(opts?: { keep?: boolean }) {
    if (!opts?.keep) setLoading(true)
    setError(null)
    try {
      const res = await api.listInboxConversations(
        tenantId,
        { filter, q: q.trim() || undefined, limit: 50 },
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
      <div className="inbox-root">
        <InboxEmptyStart tenantId={tenantId} api={api} generation={generation} />
      </div>
    )
  }

  // DEC-162: grupos por urgência; «Encerradas» fica numa lista simples.
  const groups =
    filter === 'closed' ? [{ group: null, items: list }] : groupByUrgency(list)

  function renderRow(c: InboxConversation) {
    const label = contactLabel(c.contact)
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
    return (
      <li key={c.id}>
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
          <span className={`inbox-avatar inbox-avatar--${avatarTone(label)}`} aria-hidden>
            {initials(label)}
          </span>
          <span className="inbox-row-main">
            <span className="inbox-row-top">
              <span className="inbox-row-name">{label}</span>
              <span className={`inbox-row-time${overdue ? ' inbox-row-time--waiting' : ''}`}>
                {waiting && c.lastMessageAt != null
                  ? waitingLabel(c.lastMessageAt, now)
                  : relativeTime(c.lastMessageAt)}
              </span>
            </span>
            <span className="inbox-row-preview-line">
              <span className="inbox-row-preview">{previewLine(c, viewerClerkUserId)}</span>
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
                  {assigneeLine(c, viewerClerkUserId)}
                </span>
              ) : null}
            </span>
          </span>
        </button>
      </li>
    )
  }

  return (
    <div className="inbox-root">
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
              onPress={() => setFilter(f)}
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
            setFilter('all')
            setQ('')
          }}
        />
      ) : (
        <div className="inbox-groups">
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
                  {urgencyGroupLabel(group)} · {rows.length}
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
