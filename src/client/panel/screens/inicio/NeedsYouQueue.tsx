/**
 * Fila única do Início (DEC-271(a), mock M-109): uma linha por pessoa, as mais urgentes
 * primeiro, e a ação na própria linha. **Assumir** atribui a conversa e abre-a; **Lembrar**
 * reenvia a cobrança Pix que ainda espera; **Abrir** leva ao sítio onde a coisa se resolve.
 * O âmbar só marca o que já passou do prazo (DEC-231(1)) ou o Pix que vence em menos de 1 h.
 */
import { avatarTone } from '../../../ui/avatarInitials'
import { AvatarMark } from '../../ui/AvatarMark'
import { Check } from 'lucide-react'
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
      }
  }
}

type RowState = { busy: boolean; note: string | null; done: boolean }

export function NeedsYouQueue({
  api,
  tenantId,
  generation,
  summary,
  timezone,
  now,
  onChanged,
  authorName = null,
  selectedKey = null,
  onSelect,
  celebrate = false,
  limit,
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
  /** DEC-271(e): no desktop, tocar no nome escolhe a linha para a pré-visualização. */
  selectedKey?: string | null
  onSelect?: (item: HomeQueueItem) => void
  /** DEC-318: a fila acabou de esvaziar nesta sessão; o boneco festeja. */
  celebrate?: boolean
  /** DEC-326 (4): no celular, quantas linhas mostrar antes de «Ver todas (N)». */
  limit?: number
}) {
  const staffName = useStaffLabel()
  const [states, setStates] = useState<Record<string, RowState>>({})
  const [expanded, setExpanded] = useState(false)
  const queue = summary.needsYou.queue ?? []
  const total = summary.needsYou.total ?? queue.length
  const set = (key: string, s: Partial<RowState>) =>
    setStates((prev) => ({
      ...prev,
      [key]: { busy: false, note: null, done: false, ...prev[key], ...s },
    }))
  const opts = { generation, expectGeneration: () => generation }
  const rows = queue.map((item) => {
    const row = queueRow(item, tenantId, timezone, now)
    return { item, row, key: row.key }
  })
  // DEC-318: quem saiu da fila fica um instante com um visto antes de fechar.
  const leaving = useLeaving(rows)

  if (queue.length === 0 && leaving.length === 0) {
    return (
      <section
        className="inicio-card inicio-card--done"
        data-celebrate={celebrate ? 'true' : undefined}
        aria-labelledby="inicio-emdia"
      >
        {/* DEC-318: o boneco descansa; quando a fila acaba de esvaziar, festeja uma vez. */}
        <span className="inicio-done-boneco">
          <Boneco gesto={celebrate ? 'festejar' : 'descansar'} size={56} halo />
        </span>
        {celebrate ? <Confetti /> : null}
        {/* DEC-315: uma linha, não uma faixa; o título e a frase seguem juntos. */}
        <div className="inicio-done-line">
          <h2 id="inicio-emdia" className="inicio-card-title">
            Tudo em dia
          </h2>
          <p className="inicio-card-sub">
            Nenhuma conversa espera por você.
            {summary.assistantToday.handlingNow
              ? ` A assistente atende ${summary.assistantToday.handlingNow} agora.`
              : ''}
          </p>
        </div>
      </section>
    )
  }

  const waiting = queue
    .map((i) => (i.kind === 'unassigned' ? i.since : i.kind === 'mine' ? i.since : null))
    .filter((t): t is number => t != null)
  const oldest = waiting.length > 0 ? Math.min(...waiting) : null
  const shownCount = queue.reduce((n, i) => n + (i.kind === 'mine' ? i.count : 1), 0)
  const more = total - shownCount
  // DEC-326 (4): no celular, as mais urgentes primeiro (a fila já vem por urgência) e o resto
  // abre no mesmo lugar, porque a fila mistura conversas, Pix e presença.
  const folded = limit !== undefined && !expanded && rows.length > limit
  const visible = folded ? rows.slice(0, limit) : rows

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

  return (
    <section className="inicio-card inicio-card--queue" aria-labelledby="inicio-precisa">
      <div className="inicio-needs-head">
        <CountUp className="inicio-needs-count" value={total} />
        <h2 id="inicio-precisa" className="inicio-card-title">
          {total === 1 ? 'precisa de você' : 'precisam de você'}
        </h2>
        {/* DEC-318: no celular o boneco olha para a fila (a saudação não tem lugar para ele). */}
        <Boneco gesto="olhar" size={48} className="inicio-needs-boneco" />
      </div>
      {needsPersonPart(total, summary.needsYou.needsPersonCount) ? (
        <p className="inicio-card-sub">{needsPersonPart(total, summary.needsYou.needsPersonCount)}</p>
      ) : null}
      {oldest !== null ? (
        <p className="inicio-card-sub">A mais antiga espera há {waitLabel(now - oldest)}.</p>
      ) : null}
      <ul className="inicio-queue">
        {visible.map(({ item, row }) => {
          const st = states[row.key]
          const solid = row.action.kind === 'assume'
          return (
            <li
              key={row.key}
              className="inicio-queue-row"
              data-late={row.late ? 'true' : undefined}
              data-selected={onSelect && selectedKey === row.key ? 'true' : undefined}
            >
              {'contactLabel' in item ? (
                <span className="panel-avatar-tone" data-tone={avatarTone(row.who)} aria-hidden="true">
                  <AvatarMark label={row.who} />
                </span>
              ) : null}
              <a
                className="inicio-queue-main"
                href={panelHref(row.route)}
                aria-current={onSelect && selectedKey === row.key ? 'true' : undefined}
                aria-controls={onSelect ? 'inicio-preview' : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                  e.preventDefault()
                  if (onSelect) onSelect(item)
                  else navigatePanel(row.route)
                }}
              >
                <strong className="inicio-queue-who">{row.who}</strong>
                <span className="inicio-queue-what">
                  {row.what}
                  {row.due ? (
                    <>
                      {' · '}
                      <span className="inicio-queue-due">{row.due}</span>
                    </>
                  ) : null}
                </span>
                {st?.note ? (
                  <span className="inicio-queue-note" role="status">
                    {st.note}
                  </span>
                ) : null}
              </a>
              <Button
                className={`${solid ? 'panel-btn-primary' : 'panel-btn-secondary'} panel-btn-compact inicio-queue-action`}
                aria-label={`${row.action.label}: ${row.who}`}
                isDisabled={st?.busy === true || (row.action.kind === 'remind' && st?.done === true)}
                onPress={() => void act(item, row)}
              >
                {st?.busy ? '…' : row.action.kind === 'remind' && st?.done ? 'Enviado' : row.action.label}
              </Button>
            </li>
          )
        })}
        {leaving.map(({ item, row }) => (
          <li key={`saiu-${row.key}`} className="inicio-queue-row" data-leaving="true" aria-hidden="true">
            {'contactLabel' in item ? (
              <span className="panel-avatar-tone" data-tone={avatarTone(row.who)}>
                <AvatarMark label={row.who} />
              </span>
            ) : null}
            <span className="inicio-queue-main">
              <strong className="inicio-queue-who">{row.who}</strong>
              <span className="inicio-queue-what">{row.what}</span>
            </span>
            <span className="inicio-queue-gone">
              <Check size={18} strokeWidth={2.5} />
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
