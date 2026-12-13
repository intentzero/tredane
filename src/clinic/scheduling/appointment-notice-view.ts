/**
 * DEC-304 — leitura dos avisos da clínica sobre um horário (sem envio: a ficha do contato e
 * a agenda importam isto sem puxar o caminho de envio).
 */
import { allInChunks } from '../sql-in'
import type { ClinicDb } from '../store'

export type AppointmentNoticeKind = 'reschedule_request' | 'talk' | 'cancelled' | 'moved'
export type NoticeChannel = 'text' | 'template'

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
