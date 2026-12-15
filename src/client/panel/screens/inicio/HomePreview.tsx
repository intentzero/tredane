/**
 * Pré-visualização do Início no desktop (DEC-271(e), Paulo 11/12/2026): à direita da fila, a
 * conversa ou o horário da linha escolhida. DEC-331 (Paulo, 15/12/2026): a forma do canvas
 * «Início animado com o boneco» — a inicial, o nome, a linha de quando, os últimos balões e dois
 * botões: a ação da linha (a mesma da fila: Assumir, Lembrar, Abrir) e abrir a conversa. Já não se
 * responde daqui; responde-se em Conversas.
 */
import { useEffect, useState } from 'react'
import { Button } from 'react-aria-components'
import type {
  AppointmentDetailResponse,
  HomeQueueItem,
  InboxConversationDetail,
  InboxMessage,
  PanelApi,
} from '../../api'
import { friendlyError } from '../../copy/errors'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { useChangeCount } from './homeMotion'
import { dayAndTime } from './inicioModel'
import { useQueueAction, type QueueRow } from './NeedsYouQueue'

/** Mensagens à vista: o bastante para perceber o pedido sem rolar. */
const PREVIEW_MESSAGES = 4

type Props = {
  api: PanelApi
  tenantId: string
  generation: number
  item: HomeQueueItem
  row: QueueRow
  viewerId: string | null
  authorName: string | null
  timezone: string
  now: number
  /** Muda a cada evento ao vivo aceite pelo Início: relê sem piscar. */
  refreshKey: number
  /** Depois de uma ação, refaz o resumo do Início. */
  onChanged: () => void
}

function go(route: PanelRoute) {
  return (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    navigatePanel(route)
  }
}

export function HomePreview(props: Props) {
  const { api, tenantId, generation, item, row, authorName, onChanged } = props
  const conversationId =
    item.kind === 'unassigned' || item.kind === 'pix'
      ? item.conversationId
      : item.kind === 'mine'
        ? (item.single?.conversationId ?? null)
        : null
  const { states, act, label, disabled } = useQueueAction({ api, tenantId, generation, authorName, onChanged })
  // DEC-318: trocar de linha na fila troca o conteúdo com uma entrada curta; abrir não anima.
  const swaps = useChangeCount(row.key)
  const open: PanelRoute = conversationId
    ? { kind: 'area', area: 'conversas', tenantId, section: 'thread', conversationId }
    : row.route
  const openLabel = conversationId ? 'Abrir conversa' : item.kind === 'presence' ? 'Abrir na Agenda' : 'Abrir Conversas'
  const note = states[row.key]?.note ?? null
  return (
    <section
      id="inicio-preview"
      className="inicio-card inicio-preview"
      aria-label={`Pré-visualização: ${row.who}`}
      data-swapped={swaps > 0 ? 'true' : undefined}
    >
      <div key={row.key} className="inicio-preview-body">
        <div className="inicio-preview-head">
          <span className="inicio-preview-avatar" data-tone={row.tone} aria-hidden="true">
            {row.who.trim().charAt(0).toUpperCase()}
          </span>
          <div className="inicio-preview-who">
            <h2 className="inicio-preview-name">{row.who}</h2>
            <p className="inicio-preview-meta" data-late={row.late ? 'true' : undefined}>
              {row.what}
              {row.due ? ` · ${row.due}` : ''}
            </p>
          </div>
        </div>
        {conversationId ? (
          <ConversationMessages key={conversationId} {...props} conversationId={conversationId} />
        ) : item.kind === 'presence' ? (
          <AppointmentFacts key={item.appointmentId} {...props} appointmentId={item.appointmentId} />
        ) : null}
        {note ? (
          <p className="inicio-preview-note" role="status">
            {note}
          </p>
        ) : null}
        <div className="inicio-preview-actions">
          {row.action.kind === 'open' ? null : (
            <Button
              className="panel-btn-primary inicio-preview-act"
              isDisabled={disabled(row)}
              onPress={() => void act(item, row)}
            >
              {label(row)}
            </Button>
          )}
          <a
            className={`${row.action.kind === 'open' ? 'panel-btn-primary' : 'panel-btn-secondary'} inicio-preview-open`}
            href={panelHref(open)}
            onClick={go(open)}
          >
            {openLabel}
          </a>
        </div>
      </div>
    </section>
  )
}

type Load<T> = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; data: T }

function ConversationMessages({
  api,
  tenantId,
  generation,
  refreshKey,
  conversationId,
}: Props & { conversationId: string }) {
  const [state, setState] = useState<Load<InboxConversationDetail>>({ phase: 'loading' })
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let cancelled = false
    void api
      .getInboxConversation(
        tenantId,
        conversationId,
        { messageLimit: PREVIEW_MESSAGES + 2 },
        { generation, expectGeneration: () => generation },
      )
      .then((data) => {
        if (!cancelled) setState({ phase: 'ready', data })
      })
      .catch((err) => {
        if (cancelled) return
        // Releitura ao vivo que falha não apaga o que já estava à vista.
        setState((prev) =>
          prev.phase === 'ready'
            ? prev
            : { phase: 'error', message: friendlyError(err, 'Não foi possível abrir a conversa.') },
        )
      })
    return () => {
      cancelled = true
    }
  }, [api, tenantId, conversationId, generation, refreshKey, retry])

  if (state.phase === 'loading') {
    return (
      <>
        <div className="inicio-skel inicio-skel--inner" aria-hidden="true" />
        <p className="visually-hidden" role="status">
          Abrindo a conversa…
        </p>
      </>
    )
  }
  if (state.phase === 'error') {
    return (
      <div role="alert" className="inicio-preview-error">
        <p>{state.message}</p>
        <Button className="panel-btn-secondary panel-btn-compact" onPress={() => setRetry((n) => n + 1)}>
          Tentar de novo
        </Button>
      </div>
    )
  }
  const messages = state.data.messages
    .filter((m) => m.direction !== 'system' && m.body.trim() !== '')
    .slice(-PREVIEW_MESSAGES)
  return (
    <ol className="inicio-preview-msgs" aria-label="Últimas mensagens">
      {messages.map((m) => (
        <PreviewMessage key={m.id} m={m} />
      ))}
    </ol>
  )
}

function PreviewMessage({ m }: { m: InboxMessage }) {
  const out = m.direction === 'outbound'
  return <li className={`inicio-preview-msg${out ? ' inicio-preview-msg--out' : ''}`}>{m.body}</li>
}

function AppointmentFacts({
  api,
  tenantId,
  generation,
  timezone,
  now,
  refreshKey,
  appointmentId,
}: Props & { appointmentId: string }) {
  const [state, setState] = useState<Load<AppointmentDetailResponse>>({ phase: 'loading' })
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let cancelled = false
    void api
      .getAppointment(tenantId, appointmentId, { generation, expectGeneration: () => generation })
      .then((data) => {
        if (!cancelled) setState({ phase: 'ready', data })
      })
      .catch((err) => {
        if (!cancelled) {
          setState((prev) =>
            prev.phase === 'ready'
              ? prev
              : { phase: 'error', message: friendlyError(err, 'Não foi possível abrir o horário.') },
          )
        }
      })
    return () => {
      cancelled = true
    }
  }, [api, tenantId, appointmentId, generation, refreshKey, retry])

  if (state.phase === 'loading') return <div className="inicio-skel inicio-skel--inner" aria-hidden="true" />
  if (state.phase === 'error') {
    return (
      <div role="alert" className="inicio-preview-error">
        <p>{state.message}</p>
        <Button className="panel-btn-secondary panel-btn-compact" onPress={() => setRetry((n) => n + 1)}>
          Tentar de novo
        </Button>
      </div>
    )
  }
  return (
    <dl className="inicio-preview-facts">
      <dt>Quando</dt>
      <dd>{dayAndTime(state.data.startsAt, timezone, now)}</dd>
      <dt>Serviço</dt>
      <dd>{state.data.serviceName}</dd>
      <dt>Com</dt>
      <dd>{[state.data.professionalName, state.data.roomResourceName].filter(Boolean).join(' · ')}</dd>
    </dl>
  )
}
