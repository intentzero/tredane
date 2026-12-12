import type { InboxConversation, InboxFilter } from '../../api'
import type { BadgeTone } from '../../states/Badge'
import { AI_ASSIGNEE_ID } from './urgency'
import type { StaffLabel } from '../../team/TeamDirectory'
import {
  attendanceLabel,
  attendanceOf,
  type AttendanceInput,
  type AttendanceKind,
} from '../../../../clinic/inbox/attendance'

export function contactLabel(c: { displayName: string | null; waId: string }): string {
  if (c.displayName?.trim()) return c.displayName.trim()
  return maskPhone(c.waId)
}

export function maskPhone(waId: string): string {
  const digits = waId.replace(/\D/g, '')
  if (digits.length < 4) return waId
  const last = digits.slice(-4)
  return `+${digits.slice(0, 2)} ${digits.slice(2, 4)} 9••••-${last}`
}

/**
 * Hora da última mensagem na lista (estilo WhatsApp, no fuso da clínica):
 * «agora», «N min» (< 1 h), «14:05» (hoje), «ontem», «seg.» (últimos 7 dias),
 * «12/10» (este ano) ou «12/10/25».
 */
export function relativeTime(ms: number | null, now = Date.now()): string {
  if (ms == null) return ''
  const diff = Math.max(0, now - ms)
  const min = Math.floor(diff / 60_000)
  if (min < 1) return 'agora'
  if (min < 60) return `${min} min`
  const timeZone = getClinicTimezone()
  const day = civilDay(ms)
  if (day === civilDay(now)) {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(ms))
  }
  if (day === civilDay(now - 86_400_000)) return 'ontem'
  if (diff < 6 * 86_400_000) {
    return new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'short' }).format(new Date(ms))
  }
  const sameYear =
    new Intl.DateTimeFormat('en', { timeZone, year: 'numeric' }).format(new Date(ms)) ===
    new Intl.DateTimeFormat('en', { timeZone, year: 'numeric' }).format(new Date(now))
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    ...(sameYear ? {} : { year: '2-digit' as const }),
  }).format(new Date(ms))
}

/**
 * DEC-254: o selo da conversa sai de `attendanceOf` (o mesmo cálculo do servidor). Uma
 * encerrada diz porquê; «IA atendendo» só enquanto o atendimento está vivo.
 */
export function attendanceTone(kind: AttendanceKind): BadgeTone {
  switch (kind) {
    case 'closed_idle':
    case 'closed_client':
    case 'closed_staff':
    case 'closed_blocked':
    case 'closed':
      return 'closed'
    case 'needs_person':
      return 'wait'
    case 'ai':
      return 'ai'
    case 'staff':
      return 'open'
    case 'new':
    case 'unassigned':
      return 'new'
  }
}

export function conversationBadge(c: AttendanceInput): {
  kind: AttendanceKind
  label: string
  tone: BadgeTone
} {
  const kind = attendanceOf(c)
  return { kind, label: attendanceLabel(kind), tone: attendanceTone(kind) }
}

export function filterLabel(filter: InboxFilter): string {
  switch (filter) {
    case 'all':
      return 'Todas'
    case 'new':
      return 'Novas'
    case 'mine':
      return 'Minhas'
    case 'unassigned':
      return 'Sem responsável'
    case 'needs_person':
      return 'Precisa de alguém'
    case 'for_review':
      return 'Para revisão'
    case 'closed':
      return 'Encerradas'
  }
}

/** Nome guardado como está — para telas sem diretório da equipe (ver TeamDirectory). */
const storedStaffLabel: StaffLabel = (_id, stored, fallback) => stored?.trim() || fallback

export function assigneeLine(
  c: InboxConversation,
  viewerId: string | null,
  label: StaffLabel = storedStaffLabel,
): string {
  if (!c.assigneeClerkUserId) return 'Sem responsável'
  if (viewerId && c.assigneeClerkUserId === viewerId) return 'Você'
  if (c.assigneeClerkUserId === AI_ASSIGNEE_ID) return c.assigneeDisplayName ?? 'IA'
  return label(c.assigneeClerkUserId, c.assigneeDisplayName, 'Membro da equipe')
}

/**
 * Eventos de Assumir / transferir / atribuir gravados como prévia (dados antigos
 * ou direction=system). O marcador IA/Você já diz quem atende — a lista não
 * deve repetir «Paulo transferiu para Paulo».
 */
export function isAssignmentHandoffPreview(preview: string): boolean {
  const t = preview.trim()
  if (!t) return false
  return (
    / transferiu para /.test(t) ||
    / assumiu a conversa$/.test(t) ||
    / atribuiu a /.test(t) ||
    / removeu o responsável$/.test(t)
  )
}

/**
 * Quem escreveu a mensagem enviada da prévia: a IA, você ou o nome de quem enviou. Vem do
 * autor da mensagem; quem atende agora só serve para dados sem autor (antes desta leitura).
 */
function outboundPreviewAuthor(
  c: InboxConversation,
  viewerId: string | null,
  label: StaffLabel,
): string {
  const author = c.lastOutboundAuthorClerkUserId ?? null
  if (author) {
    if (viewerId && author === viewerId) return 'Você'
    if (author === AI_ASSIGNEE_ID) return 'IA'
    return label(author, c.lastOutboundAuthorDisplayName, 'Equipe')
  }
  if (viewerId && c.assigneeClerkUserId === viewerId) return 'Você'
  return label(c.assigneeClerkUserId, c.assigneeDisplayName, 'Equipe')
}

export function previewLine(
  c: InboxConversation,
  viewerId: string | null,
  label: StaffLabel = storedStaffLabel,
): string {
  const preview = c.lastMessagePreview ?? ''
  // Dados antigos: direction=system + «X transferiu…». Novos assigns já preservam a prévia útil.
  if (isAssignmentHandoffPreview(preview)) return ''
  if (c.lastMessageDirection === 'outbound') {
    return `${outboundPreviewAuthor(c, viewerId, label)}: ${preview}`
  }
  return preview
}

/**
 * Círculo «N» da linha (DEC-160): só mensagens ainda não lidas pelo humano
 * e ainda sem resposta da IA/equipe. Outbound (prévia «IA: …») → 0, mesmo
 * que `unreadCount` legado ainda esteja > 0 antes do Deploy.
 */
export function dualUnreadCount(c: {
  unreadCount: number
  lastMessageDirection: string | null
  status: string
}): number {
  if (c.status === 'closed') return 0
  if (c.lastMessageDirection !== 'inbound') return 0
  return c.unreadCount > 0 ? c.unreadCount : 0
}

/** Rótulos §6.1 ux-ui.md — nunca expor raw deliveryState ao usuário. */
export function deliveryLabel(state: string): string {
  switch (state) {
    case 'pending':
      return 'Enviando…'
    case 'accepted':
      return 'Enviada'
    case 'delivered':
      return 'Entregue'
    case 'read':
      return 'Lida'
    case 'failed':
      return 'Não enviada'
    case 'unknown':
      return 'Verificando envio…'
    case 'received':
      return 'Recebida'
    default:
      return state
  }
}

/** Cor estável do avatar (1 a 4) a partir do nome, para distinguir pessoas de relance. */
export function avatarTone(label: string): 1 | 2 | 3 | 4 {
  let h = 0
  for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return ((h % 4) + 1) as 1 | 2 | 3 | 4
}

import { getClinicTimezone } from '../../clinicTimezone'

function civilDay(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: getClinicTimezone(),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms))
}

/** «Hoje», «Ontem» ou «27 de outubro», no fuso da clínica. */
export function dayLabel(ms: number, now: number = Date.now()): string {
  const day = civilDay(ms)
  if (day === civilDay(now)) return 'Hoje'
  if (day === civilDay(now - 86_400_000)) return 'Ontem'
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: getClinicTimezone(),
    day: 'numeric',
    month: 'long',
  }).format(new Date(ms))
}

export function sameDay(a: number, b: number): boolean {
  return civilDay(a) === civilDay(b)
}

/** «Você pode responder livremente até hoje às 12:33.» */
export function windowHint(closesAt: number | null, now: number = Date.now()): string | null {
  if (closesAt == null || closesAt <= now) return null
  const time = new Intl.DateTimeFormat('pt-BR', {
    timeZone: getClinicTimezone(),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(closesAt))
  const when = civilDay(closesAt) === civilDay(now) ? 'hoje' : 'amanhã'
  return `Você pode responder livremente até ${when} às ${time}.`
}

/**
 * Forma curta do prazo Meta («Janela 24 h · até amanhã 10:12»).
 * DEC-208: já não se mostra no compositor; mantida para testes / uso futuro.
 */
export function windowHintShort(closesAt: number | null, now: number = Date.now()): string | null {
  if (closesAt == null || closesAt <= now) return null
  const time = new Intl.DateTimeFormat('pt-BR', {
    timeZone: getClinicTimezone(),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(closesAt))
  const when = civilDay(closesAt) === civilDay(now) ? 'hoje' : 'amanhã'
  return `Janela 24 h · até ${when} ${time}`
}
