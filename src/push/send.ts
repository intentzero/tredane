/**
 * Envio Web Push (#42) — live via @block65/webcrypto-web-push; synthetic em CI.
 */
import { buildPushPayload } from '@block65/webcrypto-web-push'
import { formatBookedWhenAt } from '../clinic/scheduling/format-booked-when'
import type { VapidConfig } from './vapid'
import { createSimulatedPushTransport, type SimulatedPushTransport } from './synthetic'
import type {
  NewConversationPushPayload,
  PushSubscriptionKeys,
  PushTransport,
  PushTransportResult,
} from './types'

/** Limite do corpo (assertSafePushPayload + centro de notificações). */
export const PUSH_BODY_MAX = 160

export function createLivePushTransport(vapid: VapidConfig): PushTransport {
  return {
    async send(
      subscription: { endpoint: string; keys: PushSubscriptionKeys },
      payload: NewConversationPushPayload,
    ): Promise<PushTransportResult> {
      try {
        const requestInit = await buildPushPayload(
          {
            data: JSON.stringify(payload),
            options: { ttl: 3600, urgency: 'high' },
          },
          {
            endpoint: subscription.endpoint,
            expirationTime: null,
            keys: {
              p256dh: subscription.keys.p256dh,
              auth: subscription.keys.auth,
            },
          },
          {
            subject: vapid.subject,
            publicKey: vapid.publicKey,
            privateKey: vapid.privateKey,
          },
        )
        const res = await fetch(subscription.endpoint, requestInit)
        if (res.status === 404 || res.status === 410) {
          return { ok: false, gone: true, status: res.status }
        }
        if (!res.ok) {
          return {
            ok: false,
            gone: false,
            status: res.status,
            errorCode: `http_${res.status}`,
          }
        }
        return { ok: true, status: res.status }
      } catch (err) {
        return {
          ok: false,
          gone: false,
          status: 0,
          errorCode: err instanceof Error ? err.message.slice(0, 80) : 'send_failed',
        }
      }
    },
  }
}

export function createPushTransport(
  vapid: VapidConfig,
  opts?: { simulated?: SimulatedPushTransport },
): PushTransport {
  if (vapid.mode === 'synthetic') {
    return opts?.simulated ?? createSimulatedPushTransport()
  }
  return createLivePushTransport(vapid)
}

/** Fallback quando o contacto não tem nome de apresentação (DEC-040 / copy 13/11/2026). */
export const PUSH_CONTACT_FALLBACK = 'Cliente'

/**
 * Motivos de handoff → rótulo curto e fixo no corpo do push (DEC-156).
 * Desconhecido → omitir o segmento (não inventar).
 */
export const HANDOFF_REASON_PUSH_LABELS: Readonly<Record<string, string>> = {
  customer_requested: 'pediu a equipe',
  off_purpose: 'fora do assunto',
  payment_proof: 'comprovativo',
  human_only: 'outro',
  media_after_ask: 'outro',
  // DEC-300: motivo visível à equipe.
  improper_request: 'pedido de teor sexual',
}

const ALLOWED_HANDOFF_REASON_LABELS = new Set(
  Object.values(HANDOFF_REASON_PUSH_LABELS),
)

export function handoffReasonPushLabel(
  reason: string | null | undefined,
): string | null {
  if (!reason) return null
  return HANDOFF_REASON_PUSH_LABELS[reason] ?? null
}

/** Nome da clínica no corpo — mesma sanitização do contacto (sem « · »). */
function clinicLabel(tenantName: string): string {
  return sanitizePushLabel(tenantName) ?? 'clínica'
}

/** Nome do contacto no corpo do push — sanitizado ou «Cliente». */
export function resolvePushContactLabel(
  raw: string | null | undefined,
): string {
  return sanitizePushLabel(raw) ?? PUSH_CONTACT_FALLBACK
}

/**
 * Texto legado DEC-040 / harness — DEC-173 já não dispara no ingest.
 * Corpo: `{contacto} · {clínica}` (sem preview da mensagem).
 */
export function buildNewConversationPayload(input: {
  tenantId: string
  tenantName: string
  conversationId: string
  contactLabel?: string | null
}): NewConversationPushPayload {
  const clinic = clinicLabel(input.tenantName)
  const contact = resolvePushContactLabel(input.contactLabel)
  return {
    kind: 'new_conversation',
    title: 'Nova conversa',
    body: `${contact} · ${clinic}`,
    tag: conversationPushTag(input.tenantId, input.conversationId),
    url: `/c/${encodeURIComponent(input.tenantId)}/conversas/${encodeURIComponent(input.conversationId)}`,
    tenantId: input.tenantId,
    conversationId: input.conversationId,
  }
}

/**
 * Tag por conversa: avisos repetidos da mesma conversa substituem-se
 * (não empilham) no centro de notificações.
 */
export function conversationPushTag(tenantId: string, conversationId: string): string {
  return `conversation:${tenantId}:${conversationId}`
}

export function appointmentPushTag(tenantId: string, appointmentId: string): string {
  return `appointment:${tenantId}:${appointmentId}`
}

/**
 * DEC-173 — inbound só em fio assumido/handoff.
 * Corpo: `{contacto} · {clínica}` (sem eco do título; sem telefone nem texto WhatsApp).
 * Copy Confirmada Paulo 14/11/2026: drop «Mensagem de».
 */
export function buildNewMessagePayload(input: {
  tenantId: string
  tenantName: string
  conversationId: string
  contactLabel?: string | null
}): NewConversationPushPayload {
  const clinic = clinicLabel(input.tenantName)
  const contact = resolvePushContactLabel(input.contactLabel)
  return {
    kind: 'new_message',
    title: 'Nova mensagem',
    body: `${contact} · ${clinic}`,
    tag: conversationPushTag(input.tenantId, input.conversationId),
    url: `/c/${encodeURIComponent(input.tenantId)}/conversas/${encodeURIComponent(input.conversationId)}`,
    tenantId: input.tenantId,
    conversationId: input.conversationId,
  }
}

/**
 * DEC-156 — cliente pediu equipe / handoff.
 * Corpo: `{contacto} · {clínica}` [· motivo]; escalate acrescenta «há 5 min».
 */
export function buildNeedsPersonPayload(input: {
  tenantId: string
  tenantName: string
  conversationId: string
  contactLabel?: string | null
  /** `ai_reply_pause_reason` — só rótulos do mapa curto entram no corpo. */
  handoffReason?: string | null
  escalate?: boolean
}): NewConversationPushPayload {
  const clinic = clinicLabel(input.tenantName)
  const contact = resolvePushContactLabel(input.contactLabel)
  if (input.escalate) {
    return {
      kind: 'needs_person_escalate',
      title: 'Ainda precisa de alguém',
      body: `${contact} · ${clinic} · há 5 min`,
      tag: conversationPushTag(input.tenantId, input.conversationId),
      url: `/c/${encodeURIComponent(input.tenantId)}/conversas/${encodeURIComponent(input.conversationId)}`,
      tenantId: input.tenantId,
      conversationId: input.conversationId,
    }
  }
  const reason = handoffReasonPushLabel(input.handoffReason)
  const body = reason
    ? `${contact} · ${clinic} · ${reason}`
    : `${contact} · ${clinic}`
  return {
    kind: 'needs_person',
    title: 'Precisa de alguém',
    body,
    tag: conversationPushTag(input.tenantId, input.conversationId),
    url: `/c/${encodeURIComponent(input.tenantId)}/conversas/${encodeURIComponent(input.conversationId)}`,
    tenantId: input.tenantId,
    conversationId: input.conversationId,
  }
}

/**
 * DEC-173 / DEC-040 (revisão Paulo 14/11/2026) — agendamento confirmado
 * (botão Confirmar, Pix, painel).
 *
 * Título = tipo (sem eco no corpo). Corpo:
 * `{contacto} · {serviço}[ · variante] · {weekday} {DD/MM} às {HH:MM} com {profissional}`
 * (forma do quando = DEC-174). Clínica só se couber ≤ {@link PUSH_BODY_MAX};
 * prioridade: dia/hora/pro > clínica. Sem telefone/waId/preview.
 *
 * `serviceName` pode já vir com variante via `zoneLabel` (`Massagem · relaxante`);
 * cada segmento entre « · » é sanitizado à parte.
 */
export function buildAppointmentConfirmedPayload(
  input: AppointmentPushInput,
): NewConversationPushPayload {
  return buildAppointmentChangePayload('appointment_confirmed', input)
}

/** Título de cada aviso de agenda (DEC-040: título = tipo; o corpo não o repete). */
export const APPOINTMENT_PUSH_TITLES = {
  appointment_confirmed: 'Agendamento confirmado',
  appointment_rescheduled: 'Horário remarcado',
  appointment_cancelled: 'Horário cancelado',
} as const

export type AppointmentPushKind = keyof typeof APPOINTMENT_PUSH_TITLES

export function isAppointmentPushKind(kind: string | undefined): kind is AppointmentPushKind {
  return kind != null && Object.prototype.hasOwnProperty.call(APPOINTMENT_PUSH_TITLES, kind)
}

/**
 * DEC-173 + DEC-248(3): um só formato para os avisos de agenda. Corpo igual ao do
 * confirmado (`{contacto} · {serviço} · {quando} com {profissional}`); na remarcação
 * o quando é o horário novo, no cancelamento é o horário que ficou livre.
 * Confirmado abre a conversa se houver; remarcar e cancelar abrem o horário na agenda
 * (onde também deixa de ser «Novo», DEC-248(2)).
 */
export function buildAppointmentChangePayload(
  kind: AppointmentPushKind,
  input: AppointmentPushInput,
): NewConversationPushPayload {
  const body = buildAppointmentConfirmedBody(input)
  const conversationId = input.conversationId?.trim() || ''
  const agendaUrl = `/c/${encodeURIComponent(input.tenantId)}/agenda/compromisso/${encodeURIComponent(input.appointmentId)}`
  const url =
    kind === 'appointment_confirmed' && conversationId
      ? `/c/${encodeURIComponent(input.tenantId)}/conversas/${encodeURIComponent(conversationId)}`
      : agendaUrl
  return {
    kind,
    title: APPOINTMENT_PUSH_TITLES[kind],
    body,
    tag: appointmentPushTag(input.tenantId, input.appointmentId),
    url,
    tenantId: input.tenantId,
    conversationId: conversationId || input.appointmentId,
  }
}

export type AppointmentPushInput = {
  tenantId: string
  tenantName: string
  appointmentId: string
  conversationId?: string | null
  contactLabel?: string | null
  /** Nome do serviço, opcionalmente com variante (`zoneLabel`). */
  serviceName?: string | null
  /** Início UTC do compromisso (ms). */
  startsAt?: number | null
  /** IANA da clínica — só para formatar; nunca no texto. */
  timezone?: string | null
  professionalName?: string | null
}

/**
 * DEC-248(1) — aviso de teste pedido no ecrã Avisos, só para o aparelho que pediu.
 * Corpo `Avisos ligados · {clínica}`; abre o ecrã Avisos.
 */
export function buildTestPushPayload(input: {
  tenantId: string
  tenantName: string
}): NewConversationPushPayload {
  return {
    kind: 'test',
    title: 'Aviso de teste',
    body: `Avisos ligados · ${clinicLabel(input.tenantName)}`,
    tag: `test:${input.tenantId}`,
    url: `/c/${encodeURIComponent(input.tenantId)}/avisos`,
    tenantId: input.tenantId,
    conversationId: '',
  }
}

/** Monta o corpo do push de agendamento confirmado (testável à parte). */
export function buildAppointmentConfirmedBody(input: {
  tenantName: string
  contactLabel?: string | null
  serviceName?: string | null
  startsAt?: number | null
  timezone?: string | null
  professionalName?: string | null
}): string {
  const contact = resolvePushContactLabel(input.contactLabel)
  const serviceParts = splitPushLabelSegments(input.serviceName)
  const when =
    typeof input.startsAt === 'number' &&
    Number.isFinite(input.startsAt) &&
    input.timezone?.trim()
      ? formatBookedWhenAt(input.timezone.trim(), input.startsAt)
      : null
  const professional = sanitizePushLabel(input.professionalName)

  const head = [contact, ...serviceParts, when].filter(Boolean) as string[]
  let body = head.join(' · ')
  if (professional) {
    body = body ? `${body} com ${professional}` : `com ${professional}`
  }
  if (!body) body = resolvePushContactLabel(null)

  const clinic = clinicLabel(input.tenantName)
  const withClinic = `${body} · ${clinic}`
  if (withClinic.length <= PUSH_BODY_MAX) {
    return withClinic
  }
  if (body.length <= PUSH_BODY_MAX) {
    return body
  }
  // Último recurso: cortar com reticências (sanitização já limita rótulos).
  return `${body.slice(0, PUSH_BODY_MAX - 1).trimEnd()}…`
}

/** Parte um rótulo que possa trazer « · » (ex. zoneLabel) em segmentos seguros. */
function splitPushLabelSegments(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return []
  return raw
    .split(/\s*·\s*/)
    .map((part) => sanitizePushLabel(part))
    .filter((part): part is string => Boolean(part))
}

/** Rótulo curto para o corpo do push — sem telefone / control chars / separador. */
export function sanitizePushLabel(raw: string | null | undefined): string | null {
  if (!raw) return null
  let cleaned = ''
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    cleaned += code <= 0x1f || code === 0x7f ? ' ' : raw[i]!
  }
  // O corpo usa « · » como separador de segmentos — não deixar no rótulo.
  let s = cleaned.replace(/·/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s) return null
  // Recusa se parecer número de telefone (E.164 / nacional denso).
  if (/^\+?\d[\d\s().-]{6,}$/.test(s)) return null
  if (s.length > 48) s = `${s.slice(0, 45).trimEnd()}…`
  return s
}

/** Rejeita payloads que incluam campos sensíveis (defesa em profundidade). */
export function assertSafePushPayload(payload: NewConversationPushPayload): void {
  const allowed = new Set([
    'new_conversation',
    'new_message',
    'needs_person',
    'needs_person_escalate',
    'appointment_confirmed',
    'appointment_rescheduled',
    'appointment_cancelled',
    'test',
  ])
  if (!allowed.has(payload.kind)) {
    throw new Error('unsupported_push_kind')
  }
  // Chaves proibidas no JSON (o nome do contacto só pode ir no `body`, nunca como campo).
  const forbidden = ['waId', 'bodyPreview', 'phone', 'messageBody', 'displayName']
  const json = JSON.stringify(payload)
  for (const key of forbidden) {
    if (json.includes(`"${key}"`)) {
      throw new Error('push_payload_contains_sensitive_field')
    }
  }
  const body = payload.body
  if (!body || /\r|\n/.test(body) || body.length > PUSH_BODY_MAX) {
    throw new Error('push_body_unexpected')
  }
  // Templates Confirmados (13/11/2026; agendamento 14/11/2026): título = tipo;
  // corpo = segmentos com « · ». Sem preview WhatsApp.
  switch (payload.kind) {
    case 'new_conversation': {
      if (!/^[^·]+ · [^·]+$/.test(body)) throw new Error('push_body_unexpected')
      break
    }
    case 'new_message': {
      if (!/^[^·]+ · [^·]+$/.test(body)) {
        throw new Error('push_body_unexpected')
      }
      break
    }
    case 'needs_person': {
      const parts = body.split(' · ')
      if (parts.length === 2) {
        if (!parts[0]?.trim() || !parts[1]?.trim()) {
          throw new Error('push_body_unexpected')
        }
      } else if (parts.length === 3) {
        if (
          !parts[0]?.trim() ||
          !parts[1]?.trim() ||
          !ALLOWED_HANDOFF_REASON_LABELS.has(parts[2]!)
        ) {
          throw new Error('push_body_unexpected')
        }
      } else {
        throw new Error('push_body_unexpected')
      }
      break
    }
    case 'needs_person_escalate': {
      if (!/^[^·]+ · [^·]+ · há 5 min$/.test(body)) {
        throw new Error('push_body_unexpected')
      }
      break
    }
    case 'appointment_confirmed':
    case 'appointment_rescheduled':
    case 'appointment_cancelled': {
      // Sem eco do título; contacto · … (serviço / quando / clínica).
      if (payload.title !== APPOINTMENT_PUSH_TITLES[payload.kind] || body.startsWith(payload.title)) {
        throw new Error('push_body_unexpected')
      }
      if (!/^[^·]+ · .+/.test(body)) {
        throw new Error('push_body_unexpected')
      }
      break
    }
    case 'test': {
      if (!/^Avisos ligados · [^·]+$/.test(body)) throw new Error('push_body_unexpected')
      break
    }
    default:
      throw new Error('unsupported_push_kind')
  }
}
