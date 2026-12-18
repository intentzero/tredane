/**
 * Fila única do Início (DEC-271(a), mock M-109): uma linha por pessoa, as mais urgentes
 * primeiro, e a ação na própria linha. **Assumir** atribui a conversa e abre-a; **Lembrar**
 * reenvia a cobrança Pix que ainda espera; **Abrir** leva ao sítio onde a coisa se resolve.
 * O âmbar só marca o que já passou do prazo (DEC-231(1)) ou o Pix que vence em menos de 1 h.
 */
import { Check, Clock, MessageCircle, UserPlus } from 'lucide-react'
import { Boneco } from '../../../ui/Boneco'
import { Confetti, CountUp, useLeaving } from './homeMotion'
import { useState } from 'react'
import { Button } from 'react-aria-components'
import type { HomeQueueItem, HomeSummary, PanelApi } from '../../api'
import { friendlyError } from '../../copy/errors'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { dayAndTime, dueLabel, formatBrl, formatClock, waitLabel } from './inicioModel'
import { useStaffLabel } from '../../team/TeamDirectory'

/** Igual ao servidor (`HOME_PIX_SOON_MS`). */
const PIX_SOON_MS = 60 * 60_000

export type QueueRow = {
  key: string
  who: string
  what: string
  due: string | null
  late: boolean
  /** Onde a linha leva ao tocar no nome. */
  route: PanelRoute
  action: { kind: 'assume' | 'remind' | 'open'; label: string }
  /** DEC-331: a linha lê-se como frase («Júlia quer falar com alguém») e a linha de baixo diz quando. */
  title: string
  sub: string
  /** O ícone e a cor do círculo: conversa (rosé), Pix (âmbar), presença ou resposta (lilás). */
  tone: 'talk' | 'pix' | 'presence' | 'mine'
}

function cap(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Texto, prazo, destino e ação de cada linha; puro, para testar sem tela. */
export function queueRow(
  item: HomeQueueItem,
  tenantId: string,
  timezone: string,
  now: number,
): QueueRow {
  const thread = (conversationId: string): PanelRoute => ({
    kind: 'area',
    area: 'conversas',
    tenantId,
    section: 'thread',
    conversationId,
  })
  switch (item.kind) {
    case 'unassigned':
      return {
        key: item.key,
        who: item.contactLabel,
        what: item.needsPerson ? 'Precisa de alguém' : 'Sem responsável',
        due: `espera há ${waitLabel(now - item.since)}`,
        late: item.needsPerson || (item.waitAlertAt != null && now >= item.waitAlertAt),
        route: thread(item.conversationId),
        action: { kind: 'assume', label: 'Assumir' },
        title: item.needsPerson
          ? `${item.contactLabel} quer falar com alguém`
          : `${item.contactLabel} está sem responsável`,
        sub: `Há ${waitLabel(now - item.since)}`,
        tone: 'talk',
      }
    case 'pix':
      return {
        key: item.key,
        who: item.contactLabel,
        what: [
          `Sinal de ${formatBrl(item.amountCents)}`,
          item.startsAt != null ? dayAndTime(item.startsAt, timezone, now) : null,
        ]
          .filter(Boolean)
          .join(' · '),
        due: item.expiresAt != null ? dueLabel('Pix vence', item.expiresAt, timezone, now) : null,
        late: item.expiresAt != null && item.expiresAt - now <= PIX_SOON_MS,
        route: item.conversationId
          ? thread(item.conversationId)
          : { kind: 'area', area: 'agenda', tenantId, section: 'dia' },
        action: { kind: 'remind', label: 'Lembrar' },
        title: `Sinal Pix de ${item.contactLabel} por pagar`,
        sub: [
          item.startsAt != null ? cap(dayAndTime(item.startsAt, timezone, now)) : null,
          item.expiresAt != null ? dueLabel('vence', item.expiresAt, timezone, now) : null,
        ]
          .filter(Boolean)
          .join(' · '),
        tone: 'pix',
      }
    case 'presence':
      return {
        key: item.key,
        who: item.contactLabel,
        what: `Presença ${dayAndTime(item.startsAt, timezone, now)}`,
        due: item.deadlineAt != null ? dueLabel('prazo', item.deadlineAt, timezone, now) : null,
        late: false,
        route: {
          kind: 'area',
          area: 'agenda',
          tenantId,
          section: 'compromisso',
          appointmentId: item.appointmentId,
        },
        action: { kind: 'open', label: 'Abrir' },
        title: `${item.contactLabel} não confirmou presença`,
        sub: [
          cap(dayAndTime(item.startsAt, timezone, now)),
          item.deadlineAt != null ? dueLabel('prazo', item.deadlineAt, timezone, now) : null,
        ]
          .filter(Boolean)
          .join(' · '),
        tone: 'presence',
      }
    case 'attendance':
      // DEC-372 (1): a mesma presença por marcar que a Agenda mostra; abre o horário, que traz
      // «Chegou» e «Não veio».
      return {
        key: item.key,
        who: item.contactLabel,
        what: `Presença por marcar · ${formatClock(item.startsAt, timezone)}`,
        due: null,
        late: false,
        route: {
          kind: 'area',
          area: 'agenda',
          tenantId,
          section: 'compromisso',
          appointmentId: item.appointmentId,
        },
        action: { kind: 'open', label: 'Abrir' },
        title: `${item.contactLabel}: chegou?`,
        sub: `Começou às ${formatClock(item.startsAt, timezone)} · presença por marcar`,
        tone: 'presence',
      }
    case 'mine':
      return {
        key: item.key,
        who: item.single ? item.single.contactLabel : `${item.count} conversas com você`,
        what: item.count === 1 ? 'Espera a sua resposta' : 'Esperam a sua resposta',
        due: item.since != null ? `desde ${formatClock(item.since, timezone)}` : null,
        late: false,
        route: item.single
          ? thread(item.single.conversationId)
          : { kind: 'area', area: 'conversas', tenantId, section: 'lista', filter: 'mine' },
        action: { kind: 'open', label: 'Abrir' },
        title: item.single
          ? `${item.single.contactLabel} espera a sua resposta`
          : `${item.count} conversas esperam a sua resposta`,
        sub: item.since != null ? `Desde ${formatClock(item.since, timezone)}` : 'Com você',
        tone: 'mine',
      }
  }
}

type RowState = { busy: boolean; note: string | null; done: boolean }

const TONE_ICON = { talk: MessageCircle, pix: Clock, presence: UserPlus, mine: MessageCircle } as const

/**
 * A ação de uma linha (Assumir, Lembrar, Abrir), a mesma na fila e na pré-visualização do
 * desktop: o botão da pré-visualização faz o que o botão da linha faz.
 */
export function useQueueAction({
  api,
  tenantId,
  generation,
  authorName,
  onChanged,
}: {
  api: PanelApi
  tenantId: string
  generation: number
  authorName: string | null
  onChanged: () => void
}) {
  const staffName = useStaffLabel()
  const [states, setStates] = useState<Record<string, RowState>>({})
  const set = (key: string, s: Partial<RowState>) =>
    setStates((prev) => ({
      ...prev,
      [key]: { busy: false, note: null, done: false, ...prev[key], ...s },
    }))
  const opts = { generation, expectGeneration: () => generation }

  async function act(item: HomeQueueItem, row: QueueRow) {
    if (row.action.kind === 'open') {
      navigatePanel(row.route)
      return
    }
    set(row.key, { busy: true, note: null })
    try {
      if (item.kind === 'unassigned') {
        const res = await api.assignInboxConversation(
          tenantId,
          item.conversationId,
          { expectedAssignmentVersion: item.assignmentVersion },
          opts,
        )
        if (res.versionMatched === false) {
          set(row.key, {
            busy: false,
            note: `${staffName(res.conversation.assigneeClerkUserId, res.conversation.assigneeDisplayName, 'Outra pessoa')} assumiu antes de você.`,
          })
          onChanged()
          return
        }
        set(row.key, { busy: false })
        navigatePanel(row.route)
        onChanged()
      } else if (item.kind === 'pix') {
        const res = await api.remindPixCharge(tenantId, item.chargeId, { authorDisplayName: authorName }, opts)
        set(row.key, {
          busy: false,
          done: true,
          note: res.viaTemplate
            ? 'Lembrete enviado pelo modelo da cobrança.'
            : 'Lembrete enviado.',
        })
      }
    } catch (err) {
      const code = (err as { code?: string } | null)?.code
      set(row.key, {
        busy: false,
        note:
          code === 'reminder_too_soon'
            ? 'O lembrete acabou de sair. Dá para lembrar de novo daqui a 10 min.'
            : friendlyError(
                err,
                item.kind === 'pix'
                  ? 'Não foi possível enviar o lembrete.'
                  : 'Não foi possível assumir a conversa.',
              ),
      })
      if (code === 'charge_not_pending' || code === 'charge_expired') onChanged()
    }
  }

  /** O rótulo do botão: «…» enquanto corre e «Enviado» depois de lembrar. */
  function label(row: QueueRow): string {
    const st = states[row.key]
    if (st?.busy) return '…'
    return row.action.kind === 'remind' && st?.done ? 'Enviado' : row.action.label
  }
  function disabled(row: QueueRow): boolean {
    const st = states[row.key]
    return st?.busy === true || (row.action.kind === 'remind' && st?.done === true)
  }
  return { states, act, label, disabled }
}

/** O círculo colorido com o ícone do tipo de pendência (DEC-331, como no canvas). */
export function QueueIcon({ tone, done = false }: { tone: QueueRow['tone']; done?: boolean }) {
  const Icon = TONE_ICON[tone]
  return (
    <span className="inicio-queue-icon" data-tone={tone} aria-hidden="true">
      <Icon size={20} strokeWidth={2} />
      {done ? (
        <span className="inicio-queue-tick">
          <Check size={20} strokeWidth={3} />
        </span>
      ) : null}
    </span>
  )
}

export function NeedsYouQueue({
  api,
  tenantId,
  generation,
  summary,
  timezone,
  now,
  onChanged,
  authorName = null,
  celebrate = false,
  limit,
  layout = 'wide',
}: {
  api: PanelApi
  tenantId: string
  generation: number
  summary: HomeSummary
  timezone: string
  now: number
  /** Depois de uma ação, refaz o resumo. */
  onChanged: () => void
  /** Primeiro nome de quem está logada: assina o «Lembrar» (como o envio em Conversas, DEC-088). */
  authorName?: string | null
  /** DEC-318: a fila acabou de esvaziar nesta sessão; o boneco festeja. */
  celebrate?: boolean
  /** DEC-326 (4) e DEC-353: no celular e no desktop, quantas linhas mostrar antes de «Ver todas (N)». */
  limit?: number
  /** DEC-331: no celular o título fica por cima do cartão; do tablet para cima, dentro dele. */
  layout?: 'phone' | 'wide'
}) {
  const { states, act, label, disabled } = useQueueAction({ api, tenantId, generation, authorName, onChanged })
  const [expanded, setExpanded] = useState(false)
  const queue = summary.needsYou.queue ?? []
  const total = summary.needsYou.total ?? queue.length
  const rows = queue.map((item) => {
    const row = queueRow(item, tenantId, timezone, now)
    return { item, row, key: row.key }
  })
  // DEC-318: quem saiu da fila fica um instante com um visto antes de fechar.
  const leaving = useLeaving(rows)

  if (queue.length === 0 && leaving.length === 0) {
    const a = summary.assistantToday
    return (
      <section
        className="inicio-card inicio-card--done"
        data-layout={layout}
        data-celebrate={celebrate ? 'true' : undefined}
        aria-labelledby="inicio-emdia"
      >
        {/* DEC-318: o boneco descansa; quando a fila acaba de esvaziar, festeja uma vez. */}
        <span className="inicio-done-boneco">
          <Boneco gesto={celebrate ? 'festejar' : 'descansar'} size={layout === 'phone' ? 96 : 64} halo />
        </span>
        {celebrate ? <Confetti /> : null}
        <div className="inicio-done-line">
          <h2 id="inicio-emdia" className="inicio-done-title">
            {layout === 'phone' ? 'Tudo em dia!' : 'Tudo em dia'}
          </h2>
          <p className="inicio-card-sub">
            Ninguém espera por você.
            {a.handlingNow
              ? ` A assistente atende ${a.handlingNow} agora e avisa se precisar.`
              : a.conversationsAnswered > 0
                ? ' A assistente segue nas conversas e avisa se precisar.'
                : ''}
          </p>
        </div>
      </section>
    )
  }

  const shownCount = queue.reduce((n, i) => n + (i.kind === 'mine' ? i.count : 1), 0)
  const more = total - shownCount
  // DEC-326 (4): no celular, as mais urgentes primeiro (a fila já vem por urgência) e o resto
  // abre no mesmo lugar, porque a fila mistura conversas, Pix e presença.
  const folded = limit !== undefined && !expanded && rows.length > limit
  const visible = folded ? rows.slice(0, limit) : rows
  const part = needsPersonPart(total, summary.needsYou.needsPersonCount)

  return (
    <section className="inicio-needs" data-layout={layout} aria-labelledby="inicio-precisa">
      <div className="inicio-needs-head">
        <h2 id="inicio-precisa" className="inicio-needs-title">
          {layout === 'phone' ? 'Só você resolve' : 'Precisam de você'}{' '}
          <span className="inicio-needs-count">
            · <CountUp value={total} />
          </span>
        </h2>
        <span className="inicio-needs-order">o mais urgente primeiro</span>
      </div>
      <div className="inicio-needs-card">
        {part ? <p className="inicio-card-sub inicio-needs-part">{part}</p> : null}
        <ul className="inicio-queue">
          {visible.map(({ item, row }, index) => {
            const st = states[row.key]
            // Como no canvas: só a primeira ação é cheia; as outras em contorno.
            const solid = index === 0
            return (
              <li
                key={row.key}
                className="inicio-queue-row"
                data-late={row.late ? 'true' : undefined}
              >
                <a
                  className="inicio-queue-main"
                  href={panelHref(row.route)}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                    e.preventDefault()
                    navigatePanel(row.route)
                  }}
                >
                  <QueueIcon tone={row.tone} />
                  <span className="inicio-queue-text">
                    <strong className="inicio-queue-who">{row.title}</strong>
                    <span className="inicio-queue-what">{row.sub}</span>
                    {st?.note ? (
                      <span className="inicio-queue-note" role="status">
                        {st.note}
                      </span>
                    ) : null}
                  </span>
                </a>
                <Button
                  className={`${solid ? 'panel-btn-primary' : 'panel-btn-secondary'} inicio-queue-action`}
                  aria-label={`${row.action.label}: ${row.who}`}
                  isDisabled={disabled(row)}
                  onPress={() => void act(item, row)}
                >
                  {label(row)}
                </Button>
              </li>
            )
          })}
          {leaving.map(({ row }) => (
            <li key={`saiu-${row.key}`} className="inicio-queue-row" data-leaving="true" aria-hidden="true">
              <span className="inicio-queue-main">
                <QueueIcon tone={row.tone} done />
                <span className="inicio-queue-text">
                  <strong className="inicio-queue-who">{row.title}</strong>
                  <span className="inicio-queue-what">{row.sub}</span>
                </span>
              </span>
            </li>
          ))}
        </ul>
        {folded ? (
          <Button
            className="inicio-queue-more inicio-queue-all"
            aria-expanded="false"
            onPress={() => setExpanded(true)}
          >
            {`Ver todas (${total})`}
          </Button>
        ) : null}
        {!folded && more > 0 ? (
          <a
            className="inicio-queue-more"
            href={panelHref({ kind: 'area', area: 'conversas', tenantId, section: 'lista' })}
            onClick={(e) => {
              e.preventDefault()
              navigatePanel({ kind: 'area', area: 'conversas', tenantId, section: 'lista' })
            }}
          >
            {more === 1 ? 'E mais 1 em Conversas e na Agenda' : `E mais ${more} em Conversas e na Agenda`}
          </a>
        ) : null}
      </div>
    </section>
  )
}

/** DEC-326 (4): linhas da fila à vista no celular antes de «Ver todas». */
export const PHONE_QUEUE_ROWS = 3

/**
 * O cartão conta tudo o que precisa de você; a faixa e o separador contam só as conversas
 * «Precisa de alguém». Quando os dois números diferem, o cartão diz a parte, para que a
 * mesma tela nunca mostre dois números sem dizer de quê.
 */
export function needsPersonPart(total: number, needsPerson: number | undefined): string | null {
  if (needsPerson == null || needsPerson <= 0 || needsPerson === total) return null
  // A faixa conta também as que uma colega já assumiu; a fila do Início não as repete.
  if (needsPerson > total) {
    return needsPerson === 1
      ? '1 conversa pede alguém da equipe e já tem responsável.'
      : `${needsPerson} conversas pedem alguém da equipe; as que já têm responsável não entram aqui.`
  }
  return needsPerson === 1
    ? 'Uma delas é uma conversa que pede alguém da equipe.'
    : `${needsPerson} delas são conversas que pedem alguém da equipe.`
}
