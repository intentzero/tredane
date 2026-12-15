/**
 * Pré-visualização do Início no desktop (DEC-271(e), Paulo 11/12/2026; mock
 * `desktop/InicioFilaPrevia`): à direita da fila, a conversa ou o horário da linha escolhida.
 * Na conversa responde-se ali mesmo: **Assumir e enviar** quando não tem responsável (ou está
 * com a assistente), **Enviar** quando já é de quem está logada. Usa os mesmos pedidos da
 * conversa (atribuir com a versão, enviar com `clientRequestId`) e as mesmas barreiras: janela
 * de 24 h, conversa encerrada e cliente bloqueada mandam para Conversas. Sem atalhos de teclado:
 * a regra de teclado do painel é uma só e ainda está por decidir.
 */
import { useEffect, useRef, useState } from 'react'
import { Button, TextArea, TextField } from 'react-aria-components'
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
import { isAiActorId } from '../../../../clinic/ai-actor'
import { dayAndTime, formatClock } from './inicioModel'
import type { QueueRow } from './NeedsYouQueue'
import { useStaffLabel } from '../../team/TeamDirectory'

/** Mensagens à vista: o bastante para perceber o pedido sem rolar. */
const PREVIEW_MESSAGES = 6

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
  /** Depois de assumir ou enviar, refaz o resumo do Início. */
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
  const { item, row } = props
  const conversationId =
    item.kind === 'unassigned' || item.kind === 'pix'
      ? item.conversationId
      : item.kind === 'mine'
        ? (item.single?.conversationId ?? null)
        : null
  // DEC-318: trocar de linha na fila troca o conteúdo com uma entrada curta; abrir não anima.
  const swaps = useChangeCount(row.key)
  return (
    <section
      id="inicio-preview"
      className="inicio-card inicio-preview"
      aria-label={`Pré-visualização: ${row.who}`}
      data-swapped={swaps > 0 ? 'true' : undefined}
    >
      {conversationId ? (
        <ConversationPreview key={conversationId} {...props} conversationId={conversationId} />
      ) : item.kind === 'presence' ? (
        <AppointmentPreview key={item.appointmentId} {...props} appointmentId={item.appointmentId} />
      ) : (
        <div key={row.key} className="inicio-preview-plain">
          <h2 className="inicio-card-title">{row.who}</h2>
          <p className="inicio-card-sub">
            {row.what}
            {row.due ? ` · ${row.due}` : ''}
          </p>
          <a className="panel-btn-secondary panel-btn-compact" href={panelHref(row.route)} onClick={go(row.route)}>
            {item.kind === 'mine' ? 'Abrir Conversas' : 'Abrir na Agenda'}
          </a>
        </div>
      )}
    </section>
  )
}

type Load<T> = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; data: T }

function ConversationPreview({
  api,
  tenantId,
  generation,
  row,
  viewerId,
  authorName,
  timezone,
  refreshKey,
  onChanged,
  conversationId,
}: Props & { conversationId: string }) {
  const staffName = useStaffLabel()
  const [state, setState] = useState<Load<InboxConversationDetail>>({ phase: 'loading' })
  const [retry, setRetry] = useState(0)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const seq = useRef(0)
  const opts = { generation, expectGeneration: () => generation }

  useEffect(() => {
    const mine = ++seq.current
    void api
      .getInboxConversation(tenantId, conversationId, { messageLimit: PREVIEW_MESSAGES }, opts)
      .then((data) => {
        if (seq.current === mine) setState({ phase: 'ready', data })
      })
      .catch((err) => {
        if (seq.current !== mine) return
        // Releitura ao vivo que falha não apaga o que já estava à vista.
        setState((prev) =>
          prev.phase === 'ready'
            ? prev
            : { phase: 'error', message: friendlyError(err, 'Não foi possível abrir a conversa.') },
        )
      })
  }, [api, tenantId, conversationId, generation, refreshKey, retry])

  const thread: PanelRoute = { kind: 'area', area: 'conversas', tenantId, section: 'thread', conversationId }

  if (state.phase === 'loading') {
    return (
      <>
        <PreviewHead row={row} href={thread} />
        <div className="inicio-skel inicio-skel--inner" aria-hidden="true" />
        <p className="visually-hidden" role="status">
          Abrindo a conversa…
        </p>
      </>
    )
  }
  if (state.phase === 'error') {
    return (
      <>
        <PreviewHead row={row} href={thread} />
        <div role="alert" className="inicio-preview-error">
          <p>{state.message}</p>
          <Button className="panel-btn-secondary panel-btn-compact" onPress={() => setRetry((n) => n + 1)}>
            Tentar de novo
          </Button>
        </div>
      </>
    )
  }

  const d = state.data
  const assignee = d.assigneeClerkUserId
  const isMine = assignee != null && assignee === viewerId
  const free = assignee == null || isAiActorId(assignee)
  const blocked = d.contact?.blockedAt != null
  const windowOpen = d.messagingWindow?.open !== false
  const reason = d.needsPerson
    ? ((d.pendingCommunications ?? []).find(
        (c) => c.kind === 'alter_awaiting_team' && (c.status === 'alerted' || c.status === 'open'),
      )
        ?.detailText ?? null)
    : null
  const messages = d.messages.filter((m) => m.direction !== 'system' && m.body.trim() !== '').slice(-PREVIEW_MESSAGES)

  // Onde não se responde daqui, diz porquê e leva à conversa — nunca um botão que falha.
  const blocker =
    d.status === 'closed'
      ? 'A conversa está encerrada.'
      : blocked
        ? 'Cliente bloqueada.'
        : !windowOpen
          ? 'Já passaram 24 h desde a última mensagem do cliente: só dá para enviar um modelo aprovado, em Conversas.'
          : !isMine && !free
            ? `Está com ${staffName(d.assigneeClerkUserId, d.assigneeDisplayName, 'outra pessoa')}.`
            : null

  async function send() {
    const text = draft.trim()
    if (!text || busy) return
    setBusy(true)
    setNote(null)
    try {
      let current = d
      if (!isMine) {
        const res = await api.assignInboxConversation(
          tenantId,
          conversationId,
          { expectedAssignmentVersion: d.assignmentVersion },
          opts,
        )
        // Quem «chegou primeiro» foi a própria pessoa (tentativa anterior assumiu e o envio falhou):
        // segue para o envio em vez de a nomear a ela.
        const mineNow = res.conversation.assigneeClerkUserId != null && res.conversation.assigneeClerkUserId === viewerId
        if (res.versionMatched === false && !mineNow) {
          // Não envia por cima de quem chegou primeiro: o texto fica no campo.
          setNote(`${staffName(res.conversation.assigneeClerkUserId, res.conversation.assigneeDisplayName, 'Outra pessoa')} assumiu antes de você. A mensagem não foi enviada.`)
          setState({ phase: 'ready', data: { ...d, ...res.conversation } })
          onChanged()
          return
        }
        current = { ...d, ...res.conversation }
        // Guarda já a conversa assumida: se o envio falhar, a próxima tentativa só envia.
        setState({ phase: 'ready', data: current })
        const { closeConversationNotifications } = await import('../../notifications')
        void closeConversationNotifications(tenantId, conversationId)
      }
      const sent = await api.sendInboxMessage(
        tenantId,
        conversationId,
        { body: text, clientRequestId: crypto.randomUUID(), authorDisplayName: authorName ?? undefined },
        opts,
      )
      setDraft('')
      setNote('Enviada.')
      setState({
        phase: 'ready',
        data: {
          ...current,
          ...sent.conversation,
          messages: sent.duplicate ? current.messages : [...current.messages, sent.message],
        },
      })
      onChanged()
    } catch (err) {
      setNote(friendlyError(err, 'A mensagem não foi enviada. Tente de novo.'))
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PreviewHead row={row} href={thread} />
      <ol className="inicio-preview-msgs" aria-label="Últimas mensagens">
        {messages.map((m) => (
          <PreviewMessage key={m.id} m={m} timezone={timezone} />
        ))}
      </ol>
      {reason ? <p className="inicio-preview-reason">{reason}</p> : null}
      {blocker ? (
        <p className="inicio-preview-blocker">
          {blocker}{' '}
          <a href={panelHref(thread)} onClick={go(thread)}>
            Abrir em Conversas
          </a>
        </p>
      ) : (
        <form
          className="inicio-preview-reply"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <TextField
            className="inicio-preview-field"
            aria-label={`Resposta para ${row.who}`}
            value={draft}
            onChange={setDraft}
            isDisabled={busy}
          >
            <TextArea className="inicio-preview-input" rows={2} placeholder="Escreva a resposta" />
          </TextField>
          <Button
            type="submit"
            className="panel-btn-primary panel-btn-compact"
            isDisabled={busy || draft.trim() === ''}
          >
            {busy ? '…' : isMine ? 'Enviar' : 'Assumir e enviar'}
          </Button>
        </form>
      )}
      {note ? (
        <p className="inicio-preview-note" role="status">
          {note}
        </p>
      ) : null}
    </>
  )
}

function PreviewHead({ row, href }: { row: QueueRow; href: PanelRoute }) {
  return (
    <div className="inicio-preview-head">
      <div className="inicio-preview-who">
        <h2 className="inicio-card-title">{row.who}</h2>
        <p className="inicio-card-sub" data-late={row.late ? 'true' : undefined}>
          {row.what}
          {row.due ? ` · ${row.due}` : ''}
        </p>
      </div>
      <a className="inicio-link" href={panelHref(href)} onClick={go(href)}>
        {href.kind === 'area' && href.area === 'agenda' ? 'Abrir na Agenda' : 'Abrir em Conversas'}
      </a>
    </div>
  )
}

function PreviewMessage({ m, timezone }: { m: InboxMessage; timezone: string }) {
  const out = m.direction === 'outbound'
  const who = out ? (m.authorDisplayName === 'IA' ? 'IA' : (m.authorDisplayName ?? 'Equipe')) : null
  return (
    <li className={`inicio-preview-msg${out ? ' inicio-preview-msg--out' : ''}`}>
      {who ? <span className="inicio-preview-msg-who">{who}</span> : null}
      <span className="inicio-preview-msg-body">{m.body}</span>
      <time className="inicio-preview-msg-time">{formatClock(m.createdAt, timezone)}</time>
    </li>
  )
}

function AppointmentPreview({
  api,
  tenantId,
  generation,
  row,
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

  const route: PanelRoute = { kind: 'area', area: 'agenda', tenantId, section: 'compromisso', appointmentId }
  return (
    <>
      <PreviewHead row={row} href={route} />
      {state.phase === 'loading' ? <div className="inicio-skel inicio-skel--inner" aria-hidden="true" /> : null}
      {state.phase === 'error' ? (
        <div role="alert" className="inicio-preview-error">
          <p>{state.message}</p>
          <Button className="panel-btn-secondary panel-btn-compact" onPress={() => setRetry((n) => n + 1)}>
            Tentar de novo
          </Button>
        </div>
      ) : null}
      {state.phase === 'ready' ? (
        <dl className="inicio-preview-facts">
          <dt>Quando</dt>
          <dd>{dayAndTime(state.data.startsAt, timezone, now)}</dd>
          <dt>Serviço</dt>
          <dd>{state.data.serviceName}</dd>
          <dt>Com</dt>
          <dd>
            {[state.data.professionalName, state.data.roomResourceName].filter(Boolean).join(' · ')}
          </dd>
        </dl>
      ) : null}
      <p className="inicio-preview-blocker">A resposta de presença é registrada no horário, na Agenda.</p>
    </>
  )
}
