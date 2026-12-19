/**
 * Página web do cliente: chamar a equipe (ADR-0018).
 *
 * Dentro do horário, pausa a IA e alerta a equipe (DEC-083). Fora do horário, o «Falar com a
 * equipe» só explica a próxima abertura e não abre alerta (DEC-224). DEC-287: o pedido de marcação
 * de um serviço com sinal sem conta Pix é exceção — fora do horário abre também o alerta à equipe,
 * sem pausar a IA, com o serviço e a hora pedidos, para alguém retomar quando a clínica abrir.
 */
import type { Clock } from '../db/clock'
import { promiseTeamFollowUp, TEAM_ALERT_COMMENT_MAX } from '../clinic/ai/promise-team-follow-up'
import {
  isHumanTeamOfferAllowed,
  notifyHumanHandoff,
  replyAfterHoursHumanRequest,
} from '../clinic/ai/human-handoff'
import type { OutboxRow } from '../clinic/outbox'
import type { ClinicDb } from '../clinic/store'
import { spokenClock } from '../clinic/scheduling/spoken-time'

export type WebTeamCall = { status: 'asked' | 'after_hours'; outbox: OutboxRow[] }

export function callTeamFromWeb(
  db: ClinicDb,
  tenantId: string,
  input: {
    conversationId: string
    clientRequestId: string
    /** DEC-287: texto do alerta aberto fora do horário. Sem ele, fora do horário não há alerta. */
    afterHoursAlert?: string | null
  },
  clock: Clock,
): WebTeamCall {
  if (!isHumanTeamOfferAllowed(db, tenantId, clock)) {
    const afterHours = replyAfterHoursHumanRequest(
      db,
      tenantId,
      { conversationId: input.conversationId, clientRequestId: input.clientRequestId },
      clock,
    )
    const outbox = [...afterHours.outbox]
    if (input.afterHoursAlert) {
      outbox.push(
        ...promiseTeamFollowUp(
          db,
          tenantId,
          { conversationId: input.conversationId, detailText: input.afterHoursAlert },
          clock,
        ).outbox,
      )
    }
    return { status: 'after_hours', outbox }
  }
  const handoff = notifyHumanHandoff(
    db,
    tenantId,
    { conversationId: input.conversationId, reason: 'customer_requested', clientRequestId: input.clientRequestId },
    clock,
  )
  return { status: 'asked', outbox: handoff.outbox }
}

/**
 * DEC-287: texto do alerta à equipe quando a página não marca por falta de conta Pix.
 * Cabe sempre no comentário da revisão: se o serviço e as zonas forem longos, é o nome
 * que encolhe (com «…»), nunca a data nem o que a equipe tem de fazer.
 */
export function signalTeamAlertDetail(
  service: { name: string; zones: ReadonlyArray<{ id: string; name: string }> },
  variantIds: readonly string[],
  slotId: string,
): string {
  const zones = service.zones.filter((z) => variantIds.includes(z.id)).map((z) => z.name)
  const what = zones.length > 0 ? `${service.name} (${zones.join(', ')})` : service.name
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(slotId)
  const when = m ? `${m[3]}/${m[2]} às ${spokenClock(m[4]!)}` : slotId
  const head = 'Pela página, o cliente pediu '
  const tail = ` em ${when}. Sem conta Pix para o sinal: combine o sinal e marque. Nada foi marcado.`
  const room = TEAM_ALERT_COMMENT_MAX - head.length - tail.length
  const fitted = what.length <= room ? what : `${what.slice(0, Math.max(0, room - 1)).trimEnd()}…`
  return head + fitted + tail
}
