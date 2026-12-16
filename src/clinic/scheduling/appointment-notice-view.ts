/**
 * DEC-304 — leitura dos avisos da clínica sobre um horário (sem envio: a ficha do contato e
 * a agenda importam isto sem puxar o caminho de envio).
 */
import type { OutboundPurpose } from '../channel/intent'
import { allInChunks } from '../sql-in'
import type { ClinicDb } from '../store'

export type AppointmentNoticeKind = 'reschedule_request' | 'talk' | 'cancelled' | 'moved'
export type NoticeChannel = 'text' | 'template'

/**
 * O propósito de cada aviso (ADR-0024 F2). Fora da conversa aberta, o canal escolhe por ele
 * a mensagem pré-aprovada (TMPL-07 a TMPL-10 no WhatsApp).
 */
export const NOTICE_PURPOSES: Record<AppointmentNoticeKind, OutboundPurpose> = {
  reschedule_request: 'aviso_remarcar',
  talk: 'aviso_falar',
  cancelled: 'aviso_cancelado',
  moved: 'aviso_alterado',
}

/**
 * DEC-310: a mensagem pré-aprovada de cada aviso está pronta nesta clínica? O painel só
 * oferece o envio fora da janela com ela pronta; o servidor recusa na mesma regra. Quem
 * responde é o canal (`ready`), por isso esta leitura não puxa o caminho de envio.
 */
export function noticeTemplateApprovals(
  ready: (purpose: OutboundPurpose) => boolean,
): Record<AppointmentNoticeKind, boolean> {
  const out = {} as Record<AppointmentNoticeKind, boolean>
  for (const kind of Object.keys(NOTICE_PURPOSES) as AppointmentNoticeKind[]) {
    out[kind] = ready(NOTICE_PURPOSES[kind])
  }
  return out
}

export type AppointmentNoticeView = {
  id: string
  kind: AppointmentNoticeKind
  channel: NoticeChannel
  sentAt: number
  answeredAt: number | null
  authorDisplayName: string | null
  /** Estado de entrega da mensagem (pendente, enviado, entregue, lido, falhou). */
  deliveryState: string | null
}

/** Último aviso de cada horário pedido (estado no horário, DEC-304(8)). */
export function latestAppointmentNotices(
  db: ClinicDb,
  tenantId: string,
  appointmentIds: readonly string[],
): Map<string, AppointmentNoticeView> {
  const out = new Map<string, AppointmentNoticeView>()
  if (appointmentIds.length === 0) return out
  const rows = allInChunks(appointmentIds, 1, (marks, chunk) =>
    db.all<{
      id: string
      appointment_id: string
      kind: AppointmentNoticeKind
      channel: NoticeChannel
      sent_at: number
      answered_at: number | null
      author_display_name: string | null
      delivery_state: string | null
    }>(
      `SELECT n.id, n.appointment_id, n.kind, n.channel, n.sent_at, n.answered_at,
              n.author_display_name, m.delivery_state
       FROM appointment_notices n
       LEFT JOIN messages m ON m.tenant_id = n.tenant_id AND m.id = n.message_id
       WHERE n.tenant_id = ? AND n.appointment_id IN (${marks})`,
      tenantId,
      ...chunk,
    ),
  ).sort((a, b) => b.sent_at - a.sent_at || (a.id < b.id ? 1 : -1))
  for (const r of rows) {
    if (out.has(r.appointment_id)) continue
    out.set(r.appointment_id, {
      id: r.id,
      kind: r.kind,
      channel: r.channel,
      sentAt: r.sent_at,
      answeredAt: r.answered_at,
      authorDisplayName: r.author_display_name,
      deliveryState: r.delivery_state,
    })
  }
  return out
}
