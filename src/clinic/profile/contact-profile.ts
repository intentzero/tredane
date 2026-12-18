/**
 * DEC-281 — perfil do contato: o que já aconteceu nas marcações dele, lido na hora.
 *
 * Nada aqui é gravado: as contagens, o gasto, as etiquetas e a sugestão de sexo saem das
 * marcações, dos eventos e dos instantâneos de variante. Só o sexo escolhido pela equipe fica
 * no contato (migração 0089). O perfil informa a equipe; nenhuma regra automática o lê e ele
 * não entra no contexto da IA. O único uso automático é pré-escolher «Para quem é?» na página.
 */
import type { Clock } from '../../db/clock'
import type { AppointmentChangeReason } from '../constants'
import { assertClinicSchemaReady } from '../migrations'
import { PROFILE_LABEL_RULES, PROFILE_LABEL_TEXT, type ProfileLabelId } from './label-rules'
import { isMissedAppointment } from '../scheduling/outcome'
import { WEB_BOOKING_ACTOR_ID } from '../proposals/execute-confirm'
import type { ClinicDb } from '../store'

export type ContactSex = 'feminino' | 'masculino'

/**
 * DEC-281 (ii) (Paulo, 18/12/2026): que motivo de cancelar ou remarcar diz algo sobre a pessoa.
 * Um `Record` sobre todos os motivos: um motivo novo não compila sem ser classificado aqui.
 * `nao_compareceu` é falta, não cancelamento (`isMissedAppointment`), e nunca chega a esta conta.
 */
export const CHANGE_REASON_IS_CONTACTS_OWN: Record<AppointmentChangeReason, boolean> = {
  contato_desistiu: true,
  contato_remarcou: true,
  clinica_cancelou: false,
  nao_compareceu: false,
  outro: false,
}

/** O cancelamento ou a remarcação foi da própria pessoa: feito na página, ou pela equipe a pedido dela. */
export function isContactsOwnChange(change: { actorId: string | null; reason: string | null }): boolean {
  if (change.actorId === WEB_BOOKING_ACTOR_ID) return true
  const reason = change.reason as AppointmentChangeReason | null
  return reason != null && Object.hasOwn(CHANGE_REASON_IS_CONTACTS_OWN, reason)
    ? CHANGE_REASON_IS_CONTACTS_OWN[reason]
    : false
}

export { PROFILE_LABEL_RULES, PROFILE_LABEL_TEXT, type ProfileLabelId }

const DAY_MS = 86_400_000

export type ProfileLabel = {
  id: ProfileLabelId
  text: string
  /** Os números que deram a etiqueta, para a equipe não ter de adivinhar. */
  reason: string
}

/** Uma marcação do contato, já com o que o perfil precisa. */
export type ProfileVisit = {
  serviceId: string
  serviceName: string
  startsAt: number
  status: 'confirmed' | 'cancelled'
  attendance: 'arrived' | 'no_show' | null
  cancelledBy: string | null
  /** Motivo da última mudança do horário; num cancelado, o do cancelamento. */
  changeReason: string | null
  /** Preço da visita: combo, soma das variantes ou preço do serviço; null se faltar algum. */
  priceCents: number | null
  /** Marcação feita para outra pessoa: não diz nada sobre o sexo do contato. */
  forThirdParty: boolean
  /** Sexo que o serviço ou as variantes desta marcação exigem; null se não exigem ou se divergem. */
  line: ContactSex | null
}

export type ContactProfile = {
  /** Horários marcados no total, incluindo cancelados e futuros. */
  booked: number
  attended: number
  noShows: number
  /** Horários que já passaram sem «chegou» nem «não veio». */
  unrecorded: number
  cancelled: number
  /** Dos cancelados, quantos a própria pessoa cancelou na página. */
  cancelledByClient: number
  /** Dos cancelados, quantos foram da pessoa (página ou equipe a pedido dela); só estes dão etiqueta. */
  cancelledByContact: number
  rescheduled: number
  rescheduledByClient: number
  /** Das remarcações, quantas foram da pessoa (página ou equipe a pedido dela); só estas dão etiqueta. */
  rescheduledByContact: number
  /** Soma dos horários com «chegou». */
  spentCents: number
  /** Horários com «chegou» sem preço cadastrado: ficam fora da soma. */
  attendedWithoutPrice: number
  lastAttendedAt: number | null
  /** Próximo horário confirmado ainda por vir; null se não há. */
  nextAppointmentAt: number | null
  procedures: Array<{ serviceId: string; name: string; count: number; lastAt: number }>
  labels: ProfileLabel[]
  sex: {
    value: ContactSex | null
    /** `team`: escolhido na ficha; `bookings`: lido das marcações da própria pessoa. */
    source: 'team' | 'bookings' | null
    setByDisplayName: string | null
    setAt: number | null
  }
}

function pct(part: number, whole: number): number {
  return whole > 0 ? (part * 100) / whole : 0
}

/**
 * Sexo que as marcações da própria pessoa indicam. Só responde quando todas as marcações com
 * serviço ou variante de um sexo apontam para o mesmo; uma divergência e não há sugestão.
 */
export function inferSexFromVisits(visits: readonly ProfileVisit[]): ContactSex | null {
  const seen = new Set<ContactSex>()
  for (const v of visits) {
    if (v.status !== 'confirmed' || v.forThirdParty || !v.line) continue
    seen.add(v.line)
  }
  if (seen.size !== 1) return null
  return [...seen][0]!
}

export function profileLabels(
  p: Pick<ContactProfile, 'booked' | 'attended' | 'noShows' | 'cancelledByContact' | 'rescheduledByContact'> &
    Partial<Pick<ContactProfile, 'lastAttendedAt' | 'nextAppointmentAt'>>,
  /** Sem o instante, «Sem voltar» não se calcula. */
  nowMs?: number,
): ProfileLabel[] {
  const out: ProfileLabel[] = []
  const r = PROFILE_LABEL_RULES
  if (p.attended >= r.frequente.minAttended) {
    out.push({ id: 'frequente', text: PROFILE_LABEL_TEXT.frequente, reason: `Compareceu ${p.attended} vezes` })
  }
  const decided = p.attended + p.noShows
  if (p.noShows >= r.falta.minCount && pct(p.noShows, decided) >= r.falta.minSharePct) {
    out.push({
      id: 'falta',
      text: PROFILE_LABEL_TEXT.falta,
      reason: `Faltou a ${p.noShows} de ${decided} horários`,
    })
  }
  const cancelled = p.cancelledByContact
  if (cancelled >= r.desmarca.minCount && pct(cancelled, p.booked) >= r.desmarca.minSharePct) {
    out.push({
      id: 'desmarca',
      text: PROFILE_LABEL_TEXT.desmarca,
      reason: `Cancelou ${cancelled} de ${p.booked} horários`,
    })
  }
  const rescheduled = p.rescheduledByContact
  if (rescheduled >= r.remarca.minCount && pct(rescheduled, p.booked) >= r.remarca.minSharePct) {
    out.push({
      id: 'remarca',
      text: PROFILE_LABEL_TEXT.remarca,
      reason: `Remarcou ${rescheduled} vezes em ${p.booked} horários`,
    })
  }
  if (nowMs != null && p.lastAttendedAt != null && p.nextAppointmentAt == null) {
    const days = Math.floor((nowMs - p.lastAttendedAt) / DAY_MS)
    if (days >= r.semVoltar.minDays) {
      out.push({ id: 'semVoltar', text: PROFILE_LABEL_TEXT.semVoltar, reason: `Última visita há ${days} dias` })
    }
  }
  return out
}

export function summarizeContactProfile(input: {
  visits: readonly ProfileVisit[]
  /** Cada remarcação: quem a fez (id do ator) e o motivo gravado. */
  reschedules: readonly { actorId: string | null; reason: string | null }[]
  teamSex: { value: ContactSex; setByDisplayName: string | null; setAt: number | null } | null
  nowMs: number
}): ContactProfile {
  const { visits, nowMs } = input
  let attended = 0
  let noShows = 0
  let unrecorded = 0
  let cancelled = 0
  let cancelledByClient = 0
  let cancelledByContact = 0
  let spentCents = 0
  let attendedWithoutPrice = 0
  let lastAttendedAt: number | null = null
  let nextAppointmentAt: number | null = null
  const byService = new Map<string, { serviceId: string; name: string; count: number; lastAt: number }>()

  for (const v of visits) {
    // A falta tem duas formas gravadas (cancelado com «não compareceu» ou «não veio»): é falta.
    if (isMissedAppointment({ changeReason: v.changeReason, attendance: v.attendance })) {
      noShows += 1
      continue
    }
    if (v.status === 'cancelled') {
      cancelled += 1
      if (v.cancelledBy === WEB_BOOKING_ACTOR_ID) cancelledByClient += 1
      if (isContactsOwnChange({ actorId: v.cancelledBy, reason: v.changeReason })) cancelledByContact += 1
      continue
    }
    if (v.attendance !== 'arrived') {
      if (v.startsAt < nowMs) unrecorded += 1
      else if (nextAppointmentAt == null || v.startsAt < nextAppointmentAt) nextAppointmentAt = v.startsAt
      continue
    }
    attended += 1
    if (v.priceCents == null) attendedWithoutPrice += 1
    else spentCents += v.priceCents
    if (lastAttendedAt == null || v.startsAt > lastAttendedAt) lastAttendedAt = v.startsAt
    const cur = byService.get(v.serviceId)
    if (cur) {
      cur.count += 1
      if (v.startsAt > cur.lastAt) {
        cur.lastAt = v.startsAt
        cur.name = v.serviceName
      }
    } else {
      byService.set(v.serviceId, { serviceId: v.serviceId, name: v.serviceName, count: 1, lastAt: v.startsAt })
    }
  }

  const counts = {
    booked: visits.length,
    attended,
    noShows,
    cancelled,
    cancelledByContact,
    rescheduled: input.reschedules.length,
    rescheduledByContact: input.reschedules.filter(isContactsOwnChange).length,
  }
  const inferred = input.teamSex ? null : inferSexFromVisits(visits)
  return {
    ...counts,
    unrecorded,
    cancelledByClient,
    rescheduledByClient: input.reschedules.filter((r) => r.actorId === WEB_BOOKING_ACTOR_ID).length,
    spentCents,
    attendedWithoutPrice,
    lastAttendedAt,
    nextAppointmentAt,
    procedures: [...byService.values()].sort(
      (a, b) => b.count - a.count || b.lastAt - a.lastAt || a.name.localeCompare(b.name),
    ),
    labels: profileLabels({ ...counts, lastAttendedAt, nextAppointmentAt }, nowMs),
    sex: input.teamSex
      ? { value: input.teamSex.value, source: 'team', setByDisplayName: input.teamSex.setByDisplayName, setAt: input.teamSex.setAt }
      : { value: inferred, source: inferred ? 'bookings' : null, setByDisplayName: null, setAt: null },
  }
}

function asSex(value: string | null | undefined): ContactSex | null {
  return value === 'feminino' || value === 'masculino' ? value : null
}

/**
 * Preço de uma visita pelo cadastro: combo, soma das variantes, ou o serviço. `null` quando
 * falta o preço de alguma parte. Usado pelo perfil do contato e pelos indicadores do Início.
 */
export function visitPriceCents(
  comboCents: number | null | undefined,
  zones: ReadonlyArray<{ priceCents: number | null }>,
  serviceCents: number | null,
): number | null {
  if (comboCents != null) return comboCents
  if (zones.length > 0) {
    return zones.every((z) => z.priceCents != null)
      ? zones.reduce((n, z) => n + (z.priceCents ?? 0), 0)
      : null
  }
  return serviceCents
}

function readProfileVisits(db: ClinicDb, tenantId: string, contactId: string): ProfileVisit[] {
  return readProfileVisitsBy(db, tenantId, contactId).get(contactId) ?? []
}

/** Visitas por contato: de um só (`contactId`) ou de todos os da clínica (`null`). */
function readProfileVisitsBy(db: ClinicDb, tenantId: string, contactId: string | null): Map<string, ProfileVisit[]> {
  const only = contactId == null ? '' : ' AND a.contact_id = ?'
  const onlyParams = contactId == null ? [] : [contactId]
  const rows = db.all<{
    id: string
    contact_id: string
    service_id: string
    starts_at: number
    status: string
    attendance: string | null
    charged_cents: number | null
    cancelled_by: string | null
    change_reason: string | null
    service_name: string | null
    service_audience: string | null
    service_price_cents: number | null
    third_party: number
  }>(
    `SELECT a.id, a.contact_id, a.service_id, a.starts_at, a.status, a.attendance, a.charged_cents, a.cancelled_by,
            a.change_reason, s.name AS service_name, s.audiencia AS service_audience, s.price_cents AS service_price_cents,
            EXISTS (
              SELECT 1 FROM appointment_proposals p
              WHERE p.tenant_id = a.tenant_id AND p.appointment_id = a.id
                AND p.beneficiary_kind = 'terceiro'
            ) AS third_party
     FROM appointments a
     LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
     WHERE a.tenant_id = ? AND a.contact_id IS NOT NULL${only}
     ORDER BY a.starts_at, a.id`,
    tenantId,
    ...onlyParams,
  )
  const out = new Map<string, ProfileVisit[]>()
  if (rows.length === 0) return out

  const zones = new Map<string, Array<{ priceCents: number | null; audience: string | null }>>()
  for (const z of db.all<{ owner_id: string; price_cents: number | null; audience: string | null }>(
    `SELECT z.owner_id, z.price_cents, z.audience
     FROM visit_zone_snapshots z
     JOIN appointments a ON a.tenant_id = z.tenant_id AND a.id = z.owner_id
     WHERE z.tenant_id = ? AND z.owner_kind = 'appointment'${only}`,
    tenantId,
    ...onlyParams,
  )) {
    const list = zones.get(z.owner_id) ?? []
    list.push({ priceCents: z.price_cents, audience: z.audience })
    zones.set(z.owner_id, list)
  }
  const combos = new Map<string, number>()
  for (const c of db.all<{ owner_id: string; price_cents: number }>(
    `SELECT c.owner_id, c.price_cents
     FROM visit_combo_snapshots c
     JOIN appointments a ON a.tenant_id = c.tenant_id AND a.id = c.owner_id
     WHERE c.tenant_id = ? AND c.owner_kind = 'appointment'${only}`,
    tenantId,
    ...onlyParams,
  )) {
    combos.set(c.owner_id, c.price_cents)
  }

  for (const row of rows) {
    const visitZones = zones.get(row.id) ?? []
    const combo = combos.get(row.id)
    // DEC-327 (5)(a): o valor cobrado registrado vale mais do que o preço do cadastro (a mesma
    // regra do faturamento). Sem ele, a do cartão da visita na página: combo, variantes, serviço.
    const priceCents =
      row.charged_cents != null && row.attendance === 'arrived'
        ? Number(row.charged_cents)
        : visitPriceCents(combo, visitZones, row.service_price_cents)

    let line = asSex(row.service_audience)
    if (!line) {
      const fromZones = new Set(visitZones.map((z) => asSex(z.audience)).filter((s) => s != null))
      line = fromZones.size === 1 ? [...fromZones][0]! : null
    }
    const visit: ProfileVisit = {
      serviceId: row.service_id,
      serviceName: row.service_name?.trim() || 'Atendimento',
      startsAt: row.starts_at,
      status: row.status === 'cancelled' ? 'cancelled' : 'confirmed',
      attendance: row.attendance === 'arrived' || row.attendance === 'no_show' ? row.attendance : null,
      cancelledBy: row.cancelled_by,
      changeReason: row.change_reason,
      priceCents,
      forThirdParty: row.third_party === 1,
      line,
    }
    const list = out.get(row.contact_id)
    if (list) list.push(visit)
    else out.set(row.contact_id, [visit])
  }
  return out
}

function readReschedulesBy(
  db: ClinicDb,
  tenantId: string,
  contactId: string | null,
): Map<string, { actorId: string | null; reason: string | null }[]> {
  const out = new Map<string, { actorId: string | null; reason: string | null }[]>()
  for (const r of db.all<{ contact_id: string; actor_id: string | null; reason: string | null }>(
    `SELECT a.contact_id, e.actor_id, e.reason
     FROM appointment_events e
     JOIN appointments a ON a.tenant_id = e.tenant_id AND a.id = e.appointment_id
     WHERE e.tenant_id = ? AND e.operation = 'rescheduled' AND a.contact_id IS NOT NULL${contactId == null ? '' : ' AND a.contact_id = ?'}`,
    tenantId,
    ...(contactId == null ? [] : [contactId]),
  )) {
    const list = out.get(r.contact_id) ?? []
    list.push({ actorId: r.actor_id, reason: r.reason })
    out.set(r.contact_id, list)
  }
  return out
}

/**
 * DEC-281 (M-121): o perfil de cada contato com horários, para o filtro por etiqueta de Clientes.
 * Usa a mesma leitura e a mesma regra da ficha (`summarizeContactProfile`): o filtro nunca diz
 * outra coisa que a ficha. Sem o sexo (não entra no filtro). Só leitura, nada gravado.
 */
export function readProfilesByContact(db: ClinicDb, tenantId: string, nowMs: number): Map<string, ContactProfile> {
  assertClinicSchemaReady(db)
  const visits = readProfileVisitsBy(db, tenantId, null)
  const reschedules = readReschedulesBy(db, tenantId, null)
  const out = new Map<string, ContactProfile>()
  for (const [contactId, list] of visits) {
    out.set(
      contactId,
      summarizeContactProfile({ visits: list, reschedules: reschedules.get(contactId) ?? [], teamSex: null, nowMs }),
    )
  }
  return out
}

/** Perfil do contato; `null` se o contato não existe nesta clínica. */
export function readContactProfile(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
  clock: Clock,
): ContactProfile | null {
  assertClinicSchemaReady(db)
  const contact = db.get<{
    sex: string | null
    sex_set_by_display_name: string | null
    sex_set_at: number | null
  }>(
    `SELECT sex, sex_set_by_display_name, sex_set_at FROM contacts WHERE tenant_id = ? AND id = ?`,
    tenantId,
    contactId,
  )
  if (!contact) return null
  const reschedules = readReschedulesBy(db, tenantId, contactId).get(contactId) ?? []
  const teamSex = asSex(contact.sex)
  return summarizeContactProfile({
    visits: readProfileVisits(db, tenantId, contactId),
    reschedules,
    teamSex: teamSex
      ? { value: teamSex, setByDisplayName: contact.sex_set_by_display_name, setAt: contact.sex_set_at }
      : null,
    nowMs: clock.nowMs(),
  })
}

/** Sexo a pré-escolher em «Para quem é?»: o da ficha ou, sem ele, o das marcações. */
export function suggestedSexForContact(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
): ContactSex | null {
  const contact = db.get<{ sex: string | null }>(
    `SELECT sex FROM contacts WHERE tenant_id = ? AND id = ?`,
    tenantId,
    contactId,
  )
  if (!contact) return null
  return asSex(contact.sex) ?? inferSexFromVisits(readProfileVisits(db, tenantId, contactId))
}

/**
 * DEC-327 (6): o gasto é dinheiro e só sai da API para a responsável; para os outros papéis a
 * ficha segue com `spentCents` e `attendedWithoutPrice` a `null` (as contagens ficam).
 */
export function contactProfileForRole(
  profile: ContactProfile,
  role: string,
): Omit<ContactProfile, 'spentCents' | 'attendedWithoutPrice'> & {
  spentCents: number | null
  attendedWithoutPrice: number | null
} {
  return role === 'owner' ? profile : { ...profile, spentCents: null, attendedWithoutPrice: null }
}
