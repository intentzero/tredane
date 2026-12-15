/**
 * Visitas da própria cliente num dia (DEC-334 (B)): marcações confirmadas, horários com o Pix do
 * sinal por pagar e pedidos de marcação ainda abertos à equipe (DEC-287). Servem a escolha das horas na página para duas coisas:
 *
 * - a cliente não está em dois lugares ao mesmo tempo: uma hora que se sobrepõe a uma visita dela
 *   nunca é oferecida, seja qual for o serviço ou a profissional;
 * - as horas coladas a uma visita dela (antes ou depois, até `OWN_NEXT_TO_MAX_GAP_MINUTES`) saem
 *   primeiro, com o rótulo «logo depois da sua …».
 *
 * Lido na hora a partir da sessão da página; nada é gravado e o pedido nunca traz o contato.
 */
import type { ClinicDb } from '../clinic/store'

/** Intervalo máximo que ainda conta como «seguido» (DEC-334 (iii), valor Proposto). */
export const OWN_NEXT_TO_MAX_GAP_MINUTES = 30

const MIN_MS = 60_000

export type OwnVisit = { startsAt: number; endsAt: number; serviceName: string }

export type NextTo = { side: 'before' | 'after'; gapMinutes: number; serviceName: string }

/** `NextTo` com a posição da visita em `visits`, para escolher a melhor hora de cada lado de cada visita. */
export type NextToHit = NextTo & { visitIndex: number }

export function listOwnDayVisits(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
  day: { dayStartsAt: number; dayEndsAt: number },
  nowMs: number,
  excludeAppointmentId?: string | null,
): OwnVisit[] {
  const appointments = db.all<{ id: string; starts_at: number; ends_at: number; name: string | null }>(
    `SELECT a.id, a.starts_at, a.ends_at, s.name
       FROM appointments a
       LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
      WHERE a.tenant_id = ? AND a.contact_id = ? AND a.status = 'confirmed'
        AND a.starts_at < ? AND a.ends_at > ?`,
    tenantId,
    contactId,
    day.dayEndsAt,
    day.dayStartsAt,
  )
  const pending = db.all<{ starts_at: number; ends_at: number | null; name: string | null }>(
    `SELECT p.starts_at, p.ends_at, s.name
       FROM pix_charges p
       LEFT JOIN services s ON s.tenant_id = p.tenant_id AND s.id = p.service_id
      WHERE p.tenant_id = ? AND p.contact_id = ? AND p.status = 'awaiting_payment'
        AND (p.expires_at IS NULL OR p.expires_at > ?)
        AND p.starts_at IS NOT NULL AND p.ends_at IS NOT NULL
        AND p.starts_at < ? AND p.ends_at > ?`,
    tenantId,
    contactId,
    nowMs,
    day.dayEndsAt,
    day.dayStartsAt,
  )
  const requests = db.all<{ starts_at: number; ends_at: number; service_name: string }>(
    `SELECT starts_at, ends_at, service_name
       FROM client_web_requests
      WHERE tenant_id = ? AND contact_id = ? AND kind = 'book' AND state = 'open'
        AND starts_at < ? AND ends_at > ?`,
    tenantId,
    contactId,
    day.dayEndsAt,
    day.dayStartsAt,
  )
  const out: OwnVisit[] = []
  for (const a of appointments) {
    if (excludeAppointmentId && a.id === excludeAppointmentId) continue
    out.push({ startsAt: a.starts_at, endsAt: a.ends_at, serviceName: a.name?.trim() || 'marcação' })
  }
  for (const p of pending) {
    out.push({ startsAt: p.starts_at, endsAt: p.ends_at!, serviceName: p.name?.trim() || 'marcação' })
  }
  for (const r of requests) {
    out.push({ startsAt: r.starts_at, endsAt: r.ends_at, serviceName: r.service_name.trim() || 'marcação' })
  }
  return out.sort((a, b) => a.startsAt - b.startsAt)
}

/** A visita de `durationMinutes` a começar em `startsAt` sobrepõe-se a alguma visita dela? */
export function overlapsOwnVisit(startsAt: number, durationMinutes: number, visits: readonly OwnVisit[]): boolean {
  const endsAt = startsAt + durationMinutes * MIN_MS
  return visits.some((v) => startsAt < v.endsAt && endsAt > v.startsAt)
}

/**
 * Relação de uma hora livre com as visitas dela: a mais próxima até `OWN_NEXT_TO_MAX_GAP_MINUTES`
 * (empate: «depois», o caso de quem acabou de marcar e quer juntar outro serviço).
 */
export function nextToOwnVisit(startsAt: number, durationMinutes: number, visits: readonly OwnVisit[]): NextToHit | null {
  const endsAt = startsAt + durationMinutes * MIN_MS
  let best: NextToHit | null = null
  visits.forEach((v, visitIndex) => {
    const after = startsAt >= v.endsAt ? (startsAt - v.endsAt) / MIN_MS : null
    const before = endsAt <= v.startsAt ? (v.startsAt - endsAt) / MIN_MS : null
    for (const [side, gap] of [
      ['after', after],
      ['before', before],
    ] as const) {
      if (gap == null || gap > OWN_NEXT_TO_MAX_GAP_MINUTES) continue
      if (!best || gap < best.gapMinutes || (gap === best.gapMinutes && side === 'after' && best.side === 'before')) {
        best = { side, gapMinutes: gap, serviceName: v.serviceName, visitIndex }
      }
    }
  })
  return best
}
