import type { ClockText } from '../panel/format/hour'
/**
 * Cliente HTTP da página web do cliente. Só chama `/api/c/*` (mesma origem, cookie de sessão).
 * Nunca envia nem recebe `tenant_id` ou `contact_id`; o token só vai no corpo da troca.
 */

import type { ClinicAccent } from '../../clinic-brand/accents'

export type ClientWebAppointment = {
  id: string
  serviceName: string
  startsAt: number
  endsAt: number
  /** DEC-218: serviço e profissional da marcação (pré-escolha ao remarcar). */
  serviceId: string
  professionalId: string
  professionalName: string
  /** Sinal pago: o cliente não cancela sozinho, pede à equipe (DEC-198). */
  hasPaidSignal: boolean
  /** Variantes da visita (snapshot); vazio sem zonas. */
  zoneNames: string[]
  /** Combo aplicado na visita, se houver. */
  comboName: string | null
  /** Preço cotado (combo / soma zonas / linha do serviço). */
  priceCents: number | null
  /** DEC-323 (2): o cliente já pediu à equipe o cancelamento (sinal pago). */
  cancelRequested?: boolean
}

/** DEC-322 (1): última marcação a que o cliente compareceu («Repetir»). */
export type ClientWebLastVisit = {
  serviceId: string
  serviceName: string
  zoneIds: string[]
  professionalId: string
  professionalName: string
  startsAt: number
  priceCents: number | null
}

/** DEC-323 (1): Pix do sinal à espera; o horário só fica reservado depois do pagamento. */
export type ClientWebPendingSignal = {
  id: string
  serviceName: string
  startsAt: number
  endsAt: number
  professionalName: string | null
  amountCents: number
  expiresAt: number
}

/** DEC-323 (3): pedido à equipe ainda aberto (marcar com sinal pela equipe ou cancelar com sinal pago). */
export type ClientWebRequest = {
  id: string
  kind: 'book' | 'cancel'
  serviceId: string
  serviceName: string
  zoneIds: string[]
  zoneNames: string[]
  line: 'feminino' | 'masculino' | null
  startsAt: number
  endsAt: number
  professionalId: string | null
  professionalName: string | null
  appointmentId: string | null
  createdAt: number
}

export type ClientWebState = {
  clinicName: string
  /** DEC-340: logotipo da clínica (`/marca/<id>.png`); ausente ou null sem logotipo. */
  clinicLogoUrl?: string | null
  /** DEC-340: acento da página (só aqui; o painel continua violeta). */
  clinicAccent?: ClinicAccent
  firstName: string | null
  timezone: string
  /** DEC-211: «Como chegar» (link do Google Business); ausente sem link. */
  locationUrl?: string | null
  /** DEC-281: sexo a pré-escolher em «Para quem é?»; a troca continua à vista. */
  suggestedLine?: 'feminino' | 'masculino' | null
  /** DEC-349: já disse o aniversário (o cartão opcional não aparece). */
  birthdayKnown?: boolean
  /** DEC-323 (4): morada lida do link do mapa; ausente quando o link não a traz. */
  address?: string | null
  appointments: ClientWebAppointment[]
  lastVisit?: ClientWebLastVisit | null
  popularServiceIds?: string[]
  pendingSignals?: ClientWebPendingSignal[]
  requests?: ClientWebRequest[]
  sessionExpiresAt: number
}

export type CatalogZone = {
  id: string
  name: string
  /** Só para a pesquisa casar (DEC-110); nunca se mostra. */
  synonyms: string[]
  audience: 'feminino' | 'masculino' | 'ambos'
  durationMinutes: number
  priceCents: number | null
}

/** Combo activo e aplicável (DEC-080): preço próprio, 2+ zonas activas. */
export type CatalogCombo = {
  id: string
  name: string
  priceCents: number
  zoneIds: string[]
}

export type CatalogProfessional = { id: string; name: string }

export type CatalogService = {
  id: string
  name: string
  /** Só para a pesquisa casar (DEC-110); nunca se mostra. */
  synonyms: string[]
  durationMinutes: number
  priceCents: number | null
  audience: 'feminino' | 'masculino' | 'qualquer'
  variantKind: string | null
  variantKindPlural: string | null
  variantSelection: 'uma' | 'varias'
  /**
   * DEC-287: `pix` = o Pix do sinal chega no WhatsApp; `team` = pede sinal mas a clínica não
   * consegue cobrar agora (a página não marca e chama a equipe); `none` = sem sinal.
   */
  signal: 'none' | 'pix' | 'team'
  zones: CatalogZone[]
  /** DEC-080 — omitido ou vazio = sem combos. */
  combos?: CatalogCombo[]
  /** DEC-218: profissionais ativas do serviço (ordenadas por nome). */
  professionals: CatalogProfessional[]
}

export type Catalog = {
  timezone: string
  horizonDays: number
  today: string
  services: CatalogService[]
}

export type Slot = {
  id: string
  date: string
  time: ClockText
  /** DEC-336 (B): hora colada a uma visita da própria cliente («logo depois da sua …»). */
  nextTo?: { side: 'before' | 'after'; gapMinutes: number; serviceName: string }
}

/** Dia sem vagas: fechada (sem expediente / bloqueio clínica) ou cheia. Sem nome de feriado. */
export type EmptyDayReason = 'closed' | 'ended' | 'full'
export type EmptyDay = { date: string; reason: EmptyDayReason }

export type Line = 'feminino' | 'masculino'

export type BookInput = {
  serviceId: string
  variantIds: string[]
  line: Line | null
  slotId: string
  /** null = Sem preferência (DEC-218). */
  professionalId: string | null
}

export type BookResult =
  | {
      status: 'booked'
      appointment: {
        id: string
        startsAt: number
        endsAt: number
        serviceName: string
        professionalName: string | null
      }
    }
  | { status: 'pix_signal' }
  | { status: 'signal_team'; team: 'asked' | 'after_hours' }
  | { status: 'slot_taken' }
  | { status: 'paused' }
  | { status: 'error'; error: string }

/** Finalidade do link: abre a página já no ecrã de remarcar ou de cancelar (ADR-0018, Fase 5). */
export type LinkPurpose = 'home' | 'agendar' | 'remarcar' | 'cancelar'
export type ExchangeResult =
  | {
      kind: 'ok'
      purpose: LinkPurpose
      appointmentId: string | null
      serviceId: string | null
      audienceLine: Line | null
      variantIds: string[]
      preferredDate: string | null
      dayPart: 'manha' | 'tarde' | 'noite' | null
    }
  | 'unavailable'
  | 'error'
export type StateResult =
  | { kind: 'ok'; state: ClientWebState }
  | { kind: 'unauthorized' }
  | { kind: 'error' }

/**
 * A troca é de uso único: em React StrictMode o efeito corre duas vezes em desenvolvimento,
 * e a segunda troca falharia. Uma troca por token, partilhada.
 */
const exchanges = new Map<string, Promise<ExchangeResult>>()

export function exchangeLink(token: string): Promise<ExchangeResult> {
  const existing = exchanges.get(token)
  if (existing) return existing
  const run = (async (): Promise<ExchangeResult> => {
    try {
      const res = await fetch('/api/c/exchange', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      if (res.ok) {
        const body = await json<{
          purpose?: LinkPurpose
          appointmentId?: string | null
          serviceId?: string | null
          audienceLine?: string | null
          variantIds?: string[]
          preferredDate?: string | null
          dayPart?: string | null
        }>(res)
        const audienceLine =
          body?.audienceLine === 'feminino' || body?.audienceLine === 'masculino' ? body.audienceLine : null
        const variantIds = Array.isArray(body?.variantIds)
          ? body.variantIds.filter((x): x is string => typeof x === 'string')
          : []
        const preferredDate =
          typeof body?.preferredDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.preferredDate)
            ? body.preferredDate
            : null
        const dayPart =
          body?.dayPart === 'manha' || body?.dayPart === 'tarde' || body?.dayPart === 'noite' ? body.dayPart : null
        return {
          kind: 'ok',
          purpose: body?.purpose ?? 'home',
          appointmentId: body?.appointmentId ?? null,
          serviceId: body?.serviceId ?? null,
          audienceLine,
          variantIds,
          preferredDate,
          dayPart,
        }
      }
      return res.status === 410 ? 'unavailable' : 'error'
    } catch {
      return 'error'
    }
  })()
  exchanges.set(token, run)
  return run
}

export async function fetchState(): Promise<StateResult> {
  try {
    const res = await fetch('/api/c/state', { credentials: 'same-origin' })
    if (res.status === 401) return { kind: 'unauthorized' }
    if (!res.ok) return { kind: 'error' }
    return { kind: 'ok', state: (await res.json()) as ClientWebState }
  } catch {
    return { kind: 'error' }
  }
}

/** Só para testes. */
export function resetExchangesForTest(): void {
  exchanges.clear()
}

async function json<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T
  } catch {
    return null
  }
}

/** `null` = sem sessão (mostrar o aviso de link); `'error'` = falha de rede ou servidor. */
export async function fetchCatalog(): Promise<Catalog | 'unauthorized' | 'error'> {
  try {
    const res = await fetch('/api/c/catalog', { credentials: 'same-origin' })
    if (res.status === 401) return 'unauthorized'
    if (!res.ok) return 'error'
    return (await json<Catalog>(res)) ?? 'error'
  } catch {
    return 'error'
  }
}

export type SlotsResult =
  | { kind: 'ok'; slots: Slot[]; emptyDays: EmptyDay[] }
  | { kind: 'unauthorized' }
  | { kind: 'error' }

function parseEmptyDays(raw: unknown): EmptyDay[] {
  if (!Array.isArray(raw)) return []
  const out: EmptyDay[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const date = (row as { date?: unknown }).date
    const reason = (row as { reason?: unknown }).reason
    if (typeof date !== 'string' || (reason !== 'closed' && reason !== 'ended' && reason !== 'full')) continue
    out.push({ date, reason })
  }
  return out
}

export async function fetchSlots(input: {
  serviceId: string
  variantIds: string[]
  from: string
  to: string
  /** Calendário: só a primeira hora de cada dia. */
  daysOnly?: boolean
  /** DEC-218: preferência; omitido/null = Sem preferência. */
  professionalId?: string | null
}): Promise<SlotsResult> {
  try {
    const res = await fetch('/api/c/availability', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (res.status === 401) return { kind: 'unauthorized' }
    // 422: pedido fora do horizonte ou serviço que deixou de estar marcável.
    if (res.status === 422) return { kind: 'ok', slots: [], emptyDays: [] }
    if (!res.ok) return { kind: 'error' }
    const body = await json<{ slots: Slot[]; emptyDays?: unknown }>(res)
    return body ? { kind: 'ok', slots: body.slots, emptyDays: parseEmptyDays(body.emptyDays) } : { kind: 'error' }
  } catch {
    return { kind: 'error' }
  }
}

/** DEC-227: «Quando prefere?» — a conveniência pedida; o servidor escolhe até 3 horas. */
export type PickWhen =
  | 'agora'
  | 'hoje_manha'
  | 'hoje_tarde'
  | 'amanha'
  | 'amanha_manha'
  | 'amanha_tarde'
  | { date: string; dayPart?: 'manha' | 'tarde' | 'noite' | null }

export type PickQuery = {
  when: PickWhen
  /** `HH:MM` em múltiplos de 15 min. */
  requestedTime?: ClockText | null
  /** «Outra hora?»: `HH:MM` perguntada; a resposta traz só essa hora ou a mais próxima. */
  askTime?: ClockText | null
  professionalId?: string | null
}

export type PickPage = {
  date: string
  slots: Slot[]
  /** Fila curada do dia (inclui as sugeridas): poucas horas por período, nunca a agenda toda. */
  rail: Slot[]
  /** Só com `askTime`. */
  ask: { slot: Slot; exact: boolean } | null
  /** Antecedência mínima cortou a primeira hora: «O mais cedo possível é às HH:MM.» */
  earliestPossible: ClockText | null
  emptyReason: 'closed' | 'ended' | 'full' | 'past' | null
  nextAvailable: Slot | null
}

export type PickResult = ({ kind: 'ok' } & PickPage) | { kind: 'unauthorized' } | { kind: 'error' }

function parsePick(body: Partial<PickPage> | null): PickResult {
  if (!body || !Array.isArray(body.slots) || typeof body.date !== 'string') return { kind: 'error' }
  return {
    kind: 'ok',
    date: body.date,
    slots: body.slots,
    rail: Array.isArray(body.rail) ? body.rail : body.slots,
    ask: body.ask && typeof body.ask.slot?.id === 'string' ? { slot: body.ask.slot, exact: body.ask.exact === true } : null,
    earliestPossible: typeof body.earliestPossible === 'string' ? body.earliestPossible : null,
    emptyReason:
      body.emptyReason === 'closed' || body.emptyReason === 'ended' || body.emptyReason === 'full' || body.emptyReason === 'past' ? body.emptyReason : null,
    nextAvailable: body.nextAvailable && typeof body.nextAvailable.id === 'string' ? body.nextAvailable : null,
  }
}

/** Pedido recusado (fora do horizonte, serviço que deixou de estar marcável): sem horas, sem alarme. */
function emptyPick(): PickResult {
  return {
    kind: 'ok',
    date: '',
    slots: [],
    rail: [],
    ask: null,
    earliestPossible: null,
    emptyReason: 'full',
    nextAvailable: null,
  }
}

async function postPick(body: Record<string, unknown>): Promise<PickResult> {
  try {
    const res = await fetch('/api/c/availability', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.status === 401) return { kind: 'unauthorized' }
    if (res.status === 404 || res.status === 422) return emptyPick()
    if (!res.ok) return { kind: 'error' }
    return parsePick(await json<Partial<PickPage>>(res))
  } catch {
    return { kind: 'error' }
  }
}

export function fetchPick(input: { serviceId: string; variantIds: string[] } & PickQuery): Promise<PickResult> {
  return postPick(input)
}

export function fetchReschedulePick(input: { appointmentId: string } & PickQuery): Promise<PickResult> {
  return postPick(input)
}

export async function bookSlot(input: BookInput): Promise<BookResult | 'unauthorized' | 'error'> {
  try {
    const res = await fetch('/api/c/book', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (res.status === 401) return 'unauthorized'
    if (!res.ok) return 'error'
    return (await json<BookResult>(res)) ?? 'error'
  } catch {
    return 'error'
  }
}

export type CancelResult = { status: 'cancelled'; serviceName: string; startsAt: number } | { status: 'needs_team' } | { status: 'not_found' }

/** Horas para remarcar: serviço e zonas vêm da própria marcação. */
export async function fetchRescheduleSlots(input: {
  appointmentId: string
  from: string
  to: string
  daysOnly?: boolean
  professionalId?: string | null
}): Promise<SlotsResult> {
  try {
    const res = await fetch('/api/c/availability', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (res.status === 401) return { kind: 'unauthorized' }
    if (res.status === 404 || res.status === 422) return { kind: 'ok', slots: [], emptyDays: [] }
    if (!res.ok) return { kind: 'error' }
    const body = await json<{ slots: Slot[]; emptyDays?: unknown }>(res)
    return body ? { kind: 'ok', slots: body.slots, emptyDays: parseEmptyDays(body.emptyDays) } : { kind: 'error' }
  } catch {
    return { kind: 'error' }
  }
}

export async function rescheduleSlot(input: {
  appointmentId: string
  slotId: string
  professionalId?: string | null
}): Promise<BookResult | 'unauthorized' | 'error'> {
  try {
    const res = await fetch('/api/c/reschedule', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (res.status === 401) return 'unauthorized'
    if (!res.ok) return 'error'
    return (await json<BookResult>(res)) ?? 'error'
  } catch {
    return 'error'
  }
}

export async function cancelAppointment(input: { appointmentId: string }): Promise<CancelResult | 'unauthorized' | 'error'> {
  try {
    const res = await fetch('/api/c/cancel', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (res.status === 401) return 'unauthorized'
    if (!res.ok) return 'error'
    return (await json<CancelResult>(res)) ?? 'error'
  } catch {
    return 'error'
  }
}

/** «Pedir à equipe». Com `appointmentId` é o pedido de cancelamento de uma marcação com sinal pago (DEC-323). */
export async function askTeam(
  appointmentId: string | null = null,
): Promise<'asked' | 'after_hours' | 'unauthorized' | 'error'> {
  try {
    const res = await fetch('/api/c/ask-team', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(appointmentId ? { appointmentId } : {}),
    })
    if (res.status === 401) return 'unauthorized'
    if (!res.ok) return 'error'
    const body = await json<{ status: 'asked' | 'after_hours' }>(res)
    return body?.status ?? 'error'
  } catch {
    return 'error'
  }
}

/** DEC-323 (3): «Desistir» de um pedido à equipe. */
export async function withdrawRequest(requestId: string): Promise<'withdrawn' | 'not_found' | 'unauthorized' | 'error'> {
  try {
    const res = await fetch('/api/c/requests/withdraw', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId }),
    })
    if (res.status === 401) return 'unauthorized'
    if (!res.ok) return 'error'
    const body = await json<{ status: 'withdrawn' | 'not_found' }>(res)
    return body?.status ?? 'error'
  } catch {
    return 'error'
  }
}

/* DEC-252: «Foi fácil marcar?» depois de marcar, remarcar ou cancelar. */
export type FeedbackPurpose = 'book' | 'reschedule' | 'cancel'
export type FeedbackChoice = 'easy' | 'medium' | 'hard'

/** Pergunta à clínica se pode mostrar a avaliação. Falha de rede ou sessão → não mostra. */
export async function offerFeedback(input: {
  purpose: FeedbackPurpose
  appointmentId?: string | null
  serviceId?: string | null
}): Promise<{ feedbackId: string } | null> {
  try {
    const res = await fetch('/api/c/feedback/offer', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (!res.ok) return null
    const body = await json<{ ask?: boolean; feedbackId?: string }>(res)
    return body?.ask && body.feedbackId ? { feedbackId: body.feedbackId } : null
  } catch {
    return null
  }
}

export async function sendFeedback(input: {
  feedbackId: string
  choice: FeedbackChoice
  comment?: string | null
}): Promise<'saved' | 'error'> {
  try {
    const res = await fetch('/api/c/feedback', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    return res.ok ? 'saved' : 'error'
  } catch {
    return 'error'
  }
}

/* DEC-349: «Seus dados». A clínica e o contato vêm só da sessão (ADR-0018). */
export type ClientWebDetails = {
  displayName: string | null
  preferredName: string | null
  birthday: { day: number; month: number; year: number | null } | null
  offers: boolean
  offersAt: number | null
  photoVersion: string | null
  dataDeletionRequested: boolean
}

export type DetailsResult = ClientWebDetails | 'unauthorized' | 'invalid' | 'error'

async function detailsCall(path: string, init: RequestInit): Promise<DetailsResult> {
  try {
    const res = await fetch(path, { credentials: 'same-origin', ...init })
    if (res.status === 401) return 'unauthorized'
    if (res.status === 400 || res.status === 413 || res.status === 415 || res.status === 422) return 'invalid'
    if (!res.ok) return 'error'
    return (await json<ClientWebDetails>(res)) ?? 'error'
  } catch {
    return 'error'
  }
}

export function fetchMyDetails(): Promise<DetailsResult> {
  return detailsCall('/api/c/me', {})
}

export function updateMyDetails(patch: {
  preferredName?: string | null
  birthday?: { day: number; month: number; year: number | null } | null
  offers?: boolean
}): Promise<DetailsResult> {
  return detailsCall('/api/c/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

export function uploadMyPhoto(file: Blob): Promise<DetailsResult> {
  return detailsCall('/api/c/me/photo', {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  })
}

export function removeMyPhoto(): Promise<DetailsResult> {
  return detailsCall('/api/c/me/photo', { method: 'DELETE' })
}

/** URL da foto da própria cliente (pela sessão); `v` muda a cada troca. */
export function myPhotoUrl(version: string): string {
  return `/api/c/me/photo?v=${encodeURIComponent(version)}`
}

export async function requestDataDeletion(): Promise<'requested' | 'already' | 'unauthorized' | 'error'> {
  try {
    const res = await fetch('/api/c/me/delete-request', { method: 'POST', credentials: 'same-origin' })
    if (res.status === 401) return 'unauthorized'
    if (!res.ok) return 'error'
    const body = await json<{ status: 'requested' | 'already' }>(res)
    return body?.status ?? 'error'
  } catch {
    return 'error'
  }
}
