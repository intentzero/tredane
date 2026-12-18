import { AGENDA_CHANGED_EVENT } from '../agendaNovelties'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { PanelApiError, type PanelApi } from '../api'
import { setAppBadgePart } from '../badge'
import {
  installSoundUnlock,
  maybePlayAppointmentConfirmedSound,
  maybePlayHandoffEscalateSound,
  maybePlayHandoffSound,
  maybePlayInboundSound,
} from '../sound'
import {
  buildInboxWsUrl,
  createRealtimeConnection,
  RealtimeFatalError,
  type RealtimeServerEvent,
  type RealtimeState,
} from './connection'
import { useReportRealtimeState } from './connectionStatus'

/**
 * Sinal entregue aos ecrãs do inbox:
 * - `resync`: (re)ligação ou aba visível — refazer fetch de tudo o que está aberto.
 * - `event`: evento persistido no DO da clínica — refazer fetch do afetado.
 */
export type InboxRealtimeSignal =
  | { kind: 'resync'; reason: 'connected' | 'reconnected' | 'visible' }
  | { kind: 'event'; event: RealtimeServerEvent }

type Listener = (signal: InboxRealtimeSignal) => void

type Ctx = {
  subscribe(listener: Listener): () => void
  state: RealtimeState
}

const InboxRealtimeContext = createContext<Ctx | null>(null)

/** Eventos que afetam lista/conversa (outros tipos são ignorados pelo inbox). */
export function isInboxEvent(event: RealtimeServerEvent): boolean {
  return (
    event.eventType.startsWith('message.') ||
    event.eventType.startsWith('conversation.') ||
    event.eventType.startsWith('contact.') ||
    // DEC-062: a etapa mostrada na conversa muda sozinha e por correção de outra pessoa.
    event.eventType === 'opportunity.stage_changed' ||
    // DEC-155: reforço de alerta «Precisa de alguém».
    event.eventType === 'conversation.needs_person_escalate'
  )
}

/**
 * Eventos que invalidam o quadro Acompanhar (cartões: última atividade, responsável, horário).
 * Mais amplo que `isInboxEvent`: inclui `opportunity.*` (created / appointment_linked) e
 * `appointment.*` (confirmado / cancelado / remarcado) e `cobranca.*` (chip Pix)
 * sem canal dedicado.
 */
export function isAcompanhamentoEvent(event: RealtimeServerEvent): boolean {
  return (
    event.eventType.startsWith('message.') ||
    event.eventType.startsWith('conversation.') ||
    event.eventType.startsWith('opportunity.') ||
    event.eventType.startsWith('appointment.') ||
    event.eventType.startsWith('cobranca.') ||
    event.eventType.startsWith('contact.')
  )
}

/**
 * Eventos da configuração da clínica (DEC-240): definições, serviços, profissionais, horários,
 * canal WhatsApp e conta Pix. O Início relê com eles o progresso da configuração e o estado de
 * «A clínica», sem esperar por outro evento.
 */
export function isClinicConfigEvent(event: RealtimeServerEvent): boolean {
  return (
    event.eventType.startsWith('config.')
    || event.eventType.startsWith('pix.')
    || event.eventType === 'whatsapp.channel_updated'
    // Interrupção avisada pela Meta (webhook): o DO emite este tipo, não channel_updated.
    || event.eventType === 'whatsapp.interrupted'
  )
}

/** Eventos que mudam a grade de horários do Agendar (DEC-057). */
export function isScheduleEvent(event: RealtimeServerEvent): boolean {
  return (
    event.eventType.startsWith('appointment.')
    || event.eventType.startsWith('schedule_hold.')
    || event.eventType === 'cobranca.paga'
    // Exclusão anonimiza compromissos — a grade precisa refetch (REQ-071 / AC-52).
    || event.eventType === 'contact.deleted'
  )
}

/**
 * Eventos que invalidam Clínica → Equipe (DEC-038).
 * Aceite de convite publica `invitation.accepted`; create/cancel/role podem seguir a mesma família.
 */
export function isTeamEvent(event: RealtimeServerEvent): boolean {
  return (
    event.eventType.startsWith('invitation.')
    || event.eventType.startsWith('membership.')
    || event.eventType === 'team.updated'
    || event.eventType.startsWith('support.request.')
  )
}

/** conversationId afetado (payload ou entidade), se houver. */
export function eventConversationId(event: RealtimeServerEvent): string | null {
  const fromPayload = event.payload?.conversationId
  if (typeof fromPayload === 'string') return fromPayload
  if (event.entity?.type === 'conversation') return event.entity.id
  return null
}

/** contactId no payload de `contact.*` (sem PII). */
export function eventContactId(event: RealtimeServerEvent): string | null {
  const fromPayload = event.payload?.contactId
  if (typeof fromPayload === 'string') return fromPayload
  if (event.entity?.type === 'contact') return event.entity.id
  return null
}

/**
 * O evento diz respeito a este contato: traz o `contactId` dele ou o id de uma
 * das conversas dele. Os eventos da conversa (`conversation.assigned`,
 * `conversation.ai_pause`, …) só trazem `conversationId`, por isso quem mostra
 * um resumo do contato tem de passar as conversas que conhece.
 */
export function eventConcernsContact(
  event: RealtimeServerEvent,
  contactId: string,
  conversationIds: Iterable<string>,
): boolean {
  if (eventContactId(event) === contactId) return true
  const conversationId = eventConversationId(event)
  if (conversationId === null) return false
  for (const id of conversationIds) if (id === conversationId) return true
  return false
}

/**
 * A conversa foi apagada com o contacto (`contact.deleted` com conversationIds).
 * Usado pelo thread para não manter mensagens em cache após exclusão.
 */
export function eventDeletesConversation(
  event: RealtimeServerEvent,
  conversationId: string,
): boolean {
  if (event.eventType !== 'contact.deleted') return false
  const ids = event.payload?.conversationIds
  return Array.isArray(ids) && ids.includes(conversationId)
}

export function InboxRealtimeProvider({
  tenantId,
  api,
  generation,
  children,
  acceptEvent = isInboxEvent,
}: {
  tenantId: string
  api: PanelApi
  generation: number
  children: ReactNode
  /** Filtro de eventos entregues aos ecrãs (padrão: inbox). */
  acceptEvent?: (event: RealtimeServerEvent) => boolean
}) {
  const listeners = useRef(new Set<Listener>())
  const [state, setState] = useState<RealtimeState>('idle')
  const [ctx] = useState<Omit<Ctx, 'state'>>(() => ({
    subscribe(listener: Listener) {
      listeners.current.add(listener)
      return () => {
        listeners.current.delete(listener)
      }
    },
  }))

  useEffect(() => {
    if (typeof WebSocket === 'undefined' || typeof api.getRealtimeTicket !== 'function') {
      return
    }
    const soundSeen = new Set<string>()
    const removeSoundUnlock = installSoundUnlock()
    const emit = (signal: InboxRealtimeSignal) => {
      for (const l of [...listeners.current]) {
        try {
          l(signal)
        } catch {
          /* listener isolado */
        }
      }
    }
    // Badge do ícone: refetch leve (limit=1 → counts.unread), coalescido.
    let badgeTimer: ReturnType<typeof setTimeout> | null = null
    let badgeStopped = false
    const refreshBadge = () => {
      if (typeof api.listInboxConversations !== 'function') return
      if (badgeTimer) clearTimeout(badgeTimer)
      badgeTimer = setTimeout(() => {
        badgeTimer = null
        // Faixa/título do shell (DEC-156 A+E) — sem segundo WebSocket.
        window.dispatchEvent(new Event('tredane:needs-person-refresh'))
        api
          .listInboxConversations(tenantId, { limit: 1 })
          .then((res) => {
            if (badgeStopped) return
            const unread = res?.counts?.unread ?? 0
            const needsPerson = res?.counts?.needsPerson ?? 0
            setAppBadgePart('inbox', Math.max(unread, needsPerson))
          })
          .catch(() => undefined)
      }, 400)
    }
    const isVisible = () =>
      typeof document === 'undefined' || document.visibilityState === 'visible'
    const conn = createRealtimeConnection({
      getVisible: isVisible,
      getUrl: async () => {
        try {
          const { ticket } = await api.getRealtimeTicket(tenantId, {
            generation,
            expectGeneration: () => generation,
          })
          return buildInboxWsUrl(window.location, tenantId, ticket)
        } catch (err) {
          if (err instanceof PanelApiError && err.status === 403) {
            throw new RealtimeFatalError(err.code)
          }
          throw err
        }
      },
      onEvent: (event) => {
        // Uma mudança chegou: as respostas pré-buscadas das outras áreas podem estar velhas.
        api.dropPrefetched?.()
        // Sons do painel aberto: fora de acceptEvent — `appointment.confirmed`
        // não é inbox event, mas a campainha deve tocar em qualquer área com WS.
        if (!soundSeen.has(event.eventId)) {
          soundSeen.add(event.eventId)
          if (soundSeen.size > 200) soundSeen.delete(soundSeen.values().next().value as string)
          maybePlayInboundSound(event)
          maybePlayHandoffSound(event)
          maybePlayHandoffEscalateSound(event)
          maybePlayAppointmentConfirmedSound(event)
        }
        // DEC-248(2): novidades da agenda (contador na barra) e horários do contato
        // (DEC-274) em qualquer área com WS. O tipo do evento está em `eventType`;
        // `type` é sempre «event» (até 12/12/2026 lia-se `type` e o sinal nunca saía).
        if (event.eventType.startsWith('appointment.')) {
          window.dispatchEvent(new Event(AGENDA_CHANGED_EVENT))
        }
        if (acceptEvent(event)) {
          emit({ kind: 'event', event })
          refreshBadge()
        }
      },
      onResync: (reason) => {
        // Religou ou voltou à vista: pode ter perdido eventos. A primeira ligação não conta:
        // é a da área que acabou de abrir, e a tela relê a API por cima já a seguir.
        if (reason !== 'connected') api.dropPrefetched?.()
        emit({ kind: 'resync', reason })
        refreshBadge()
      },
      onStateChange: setState,
    })
    conn.start()
    const onVisibility = () => {
      conn.sendPresence()
      if (document.visibilityState === 'visible') {
        conn.notifyVisible()
        refreshBadge()
      }
    }
    const onOnline = () => conn.notifyVisible()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      removeSoundUnlock()
      badgeStopped = true
      if (badgeTimer) clearTimeout(badgeTimer)
      conn.stop()
    }
  }, [api, tenantId, generation, acceptEvent])

  // O estado desta ligação entra no estado único do shell (menu, cabeçalho, aviso do Início).
  useReportRealtimeState(state)

  return (
    <InboxRealtimeContext.Provider value={{ ...ctx, state }}>
      {children}
    </InboxRealtimeContext.Provider>
  )
}

/**
 * Subscreve sinais do inbox com coalescência (vários eventos seguidos → 1 fetch).
 * `handler` recebe a lista de sinais acumulados. Sem provider → no-op.
 */
export function useInboxRealtime(
  handler: (signals: InboxRealtimeSignal[]) => void,
  debounceMs = 150,
): RealtimeState | null {
  const ctx = useContext(InboxRealtimeContext)
  const handlerRef = useRef(handler)
  handlerRef.current = handler

  const subscribe = ctx?.subscribe
  useEffect(() => {
    if (!subscribe) return
    let pending: InboxRealtimeSignal[] = []
    let timer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = subscribe((signal) => {
      pending.push(signal)
      if (timer !== null) return
      timer = setTimeout(() => {
        timer = null
        const batch = pending
        pending = []
        handlerRef.current(batch)
      }, debounceMs)
    })
    return () => {
      unsubscribe()
      if (timer !== null) clearTimeout(timer)
    }
  }, [subscribe, debounceMs])

  return ctx?.state ?? null
}
