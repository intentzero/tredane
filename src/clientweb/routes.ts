/**
 * Rotas públicas da página web da cliente — sem Clerk (DEC-196 a DEC-199, ADR-0018).
 *
 *   POST /api/c/exchange  troca o token do link por uma sessão curta (cookie)
 *   GET  /api/c/state     nome da clínica e marcações futuras do contacto da sessão
 *
 * `GET /c/:token` é a casca da SPA servida como asset: abrir o link não gasta o token.
 * A clínica e o contacto saem SÓ da sessão; o pedido nunca traz `tenant_id` nem `contact_id`.
 */
import type { ClientDetailsPatch, ClientWebDetails } from '../clinic/profile/contact-details'
import {
  PHOTO_MAX_BYTES,
  contactPhotoR2Key,
  deleteContactPhoto,
  imagesBindingPhotoRecoder,
  newPhotoId,
  photoRejectionStatus,
  photoResponseHeaders,
  preparePhoto,
  type PhotoRecoder,
} from '../contact-photo/photo'
import { clinicAccentOf, logoPublicPath, type ClinicAccent } from '../clinic-brand/accents'
import { copyCentralClientFeedback } from '../client-feedback/central'
import type { AnswerClientFeedbackResult, OfferClientFeedbackResult } from '../clinic/feedback/client-feedback'
import { fromD1 } from '../db/admin/async-store'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { systemClock, type Clock } from '../db/clock'
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import { createChannelLogger } from '../ops/log'
import type { WorkerBindings } from '../worker/bindings'
import type { ClientWebBookResult, ClientWebCatalog, ClientWebSlotsResult, WebBookingInput } from './booking'
import type { RescheduleSlotsResult, WebCancelResult, pickRescheduleSlots } from './manage'
import type { ClientWebPickResult, ClientWebWhen } from './pick'
import {
  CLIENT_WEB_EXCHANGE_LIMIT,
  CLIENT_WEB_STATE_LIMIT,
  hitRateLimit,
  pruneRateLimits,
  rateBucket,
} from './rate-limit'
import {
  exchangeClientWebLink,
  getClientWebSession,
  CLIENT_WEB_SESSION_TTL_MS,
  type ClientWebSession,
} from './links'

type AppEnv = { Bindings: WorkerBindings }

export const CLIENT_WEB_COOKIE = 'tredane_cw'

export type ClientWebAppointment = {
  id: string
  serviceName: string
  startsAt: number
  endsAt: number
  /** DEC-218: serviço e profissional (pré-escolha ao remarcar). */
  serviceId: string
  professionalId: string
  professionalName: string
  /** Sinal pago: a cliente não cancela sozinha (DEC-198). */
  hasPaidSignal: boolean
  /** Variantes da visita (snapshot); vazio sem zonas. */
  zoneNames: string[]
  /** Combo aplicado na visita, se houver. */
  comboName: string | null
  /** Preço cotado (combo / soma zonas / linha do serviço). */
  priceCents: number | null
}

export type ClientWebState = {
  clinicName: string
  /** DEC-340: logotipo da clínica no topo da página (`/marca/<id>.png`) ou null. */
  clinicLogoUrl?: string | null
  /** DEC-340: acento da página (só aqui; o painel continua violeta). */
  clinicAccent?: ClinicAccent
  firstName: string | null
  timezone: string
  /** DEC-211: «Como chegar» (link do Google Business). */
  locationUrl?: string | null
  /** DEC-281: sexo a pré-escolher em «Para quem é?»; a troca continua à vista. */
  suggestedLine?: 'feminino' | 'masculino' | null
  /** DEC-349: já há aniversário (o cartão opcional não aparece). */
  birthdayKnown?: boolean
  appointments: ClientWebAppointment[]
  sessionExpiresAt: number
}

/** DEC-349 — «Seus dados»: o que a rota pede ao Clinic DO (os testes substituem). */
export type ClientWebDetailsPort = {
  read(): Promise<ClientWebDetails | null>
  update(patch: ClientDetailsPatch): Promise<{ details: ClientWebDetails } | { error: string } | null>
  setPhoto(photoId: string | null): Promise<{ details: ClientWebDetails; previousPhotoId: string | null } | null>
  photoId(): Promise<string | null>
  requestDeletion(): Promise<{ status: 'requested' | 'already' } | null>
}

export type ClientWebRouteOptions = {
  /** Testes (DEC-349): substituem o Clinic DO, o R2 e o recodificador de «Seus dados». */
  detailsPort?: (env: WorkerBindings, session: ClientWebSession) => ClientWebDetailsPort
  photoBucketFactory?: (env: WorkerBindings) => R2Bucket
  photoRecoderFactory?: (env: WorkerBindings) => PhotoRecoder | null
  /** Testes (DEC-252): substituem as chamadas ao Clinic DO da avaliação. */
  feedbackOfferLookup?: (
    env: WorkerBindings,
    session: ClientWebSession,
    input: { purpose: unknown; appointmentId?: unknown; serviceId?: unknown; pageVersion: string | null; pageVersionAt: number | null },
  ) => Promise<OfferClientFeedbackResult | null>
  feedbackAnswerLookup?: (
    env: WorkerBindings,
    session: ClientWebSession,
    input: { feedbackId: unknown; choice: unknown; comment?: unknown },
  ) => Promise<AnswerClientFeedbackResult | null>
  dbFactory?: (env: WorkerBindings) => D1Database
  clockFactory?: () => Clock
  /** Testes: substitui a leitura do D1 (nome da clínica) e do Clinic DO. */
  stateLookup?: (env: WorkerBindings, session: ClientWebSession) => Promise<Omit<ClientWebState, 'sessionExpiresAt'> | null>
  /** Testes: substituem as chamadas ao Clinic DO. */
  catalogLookup?: (env: WorkerBindings, session: ClientWebSession) => Promise<ClientWebCatalog | null>
  slotsLookup?: (
    env: WorkerBindings,
    session: ClientWebSession,
    input: {
      serviceId: string
      variantIds: string[]
      from: string
      to: string
      daysOnly?: boolean
      professionalId?: string | null
    },
  ) => Promise<ClientWebSlotsResult | null>
  /** DEC-227: horas escolhidas para a conveniência pedida (agendar). */
  pickLookup?: (
    env: WorkerBindings,
    session: ClientWebSession,
    input: PickBody & { serviceId: string; variantIds: string[]; professionalId?: string | null },
  ) => Promise<ClientWebPickResult | null>
  /** DEC-227: o mesmo para remarcar. */
  reschedulePickLookup?: (
    env: WorkerBindings,
    session: ClientWebSession,
    input: PickBody & { appointmentId: string; professionalId?: string | null },
  ) => Promise<ReturnType<typeof pickRescheduleSlots> | null>
  bookLookup?: (env: WorkerBindings, session: ClientWebSession, input: WebBookingInput) => Promise<ClientWebBookResult | null>
  rescheduleSlotsLookup?: (
    env: WorkerBindings,
    session: ClientWebSession,
    input: {
      appointmentId: string
      from: string
      to: string
      daysOnly?: boolean
      professionalId?: string | null
    },
  ) => Promise<RescheduleSlotsResult | null>
  rescheduleLookup?: (
    env: WorkerBindings,
    session: ClientWebSession,
    input: { appointmentId: string; slotId: string; professionalId?: string | null },
  ) => Promise<ClientWebBookResult | null>
  cancelLookup?: (env: WorkerBindings, session: ClientWebSession, input: { appointmentId: string }) => Promise<WebCancelResult | null>
  askTeamLookup?: (
    env: WorkerBindings,
    session: ClientWebSession,
    input?: { appointmentId: string | null },
  ) => Promise<{ status: 'asked' | 'after_hours' } | null>
  withdrawRequestLookup?: (
    env: WorkerBindings,
    session: ClientWebSession,
    input: { requestId: string },
  ) => Promise<{ status: 'withdrawn' | 'not_found' } | null>
}

type PickBody = {
  when: ClientWebWhen
  requestedTime?: string | null
  askTime?: string | null
}

const WHEN_WORDS = new Set(['agora', 'hoje_manha', 'hoje_tarde', 'amanha', 'amanha_manha', 'amanha_tarde'])
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** `when` da página: uma palavra fixa ou `{ date, dayPart? }`. Qualquer outra coisa é pedido inválido. */
function parsePickBody(body: Record<string, unknown>): PickBody | null {
  const w = body.when
  let when: ClientWebWhen | null = null
  if (typeof w === 'string' && WHEN_WORDS.has(w)) when = w as ClientWebWhen
  else if (w && typeof w === 'object') {
    const o = w as { date?: unknown; dayPart?: unknown }
    if (typeof o.date === 'string' && DATE_RE.test(o.date)) {
      const dayPart = o.dayPart === 'manha' || o.dayPart === 'tarde' || o.dayPart === 'noite' ? o.dayPart : null
      if (o.dayPart != null && !dayPart) return null
      when = { date: o.date, dayPart }
    }
  }
  if (!when) return null
  const requestedTime =
    body.requestedTime == null ? null : typeof body.requestedTime === 'string' && HHMM_RE.test(body.requestedTime) ? body.requestedTime : undefined
  if (requestedTime === undefined) return null
  const askTime =
    body.askTime == null ? null : typeof body.askTime === 'string' && HHMM_RE.test(body.askTime) ? body.askTime : undefined
  if (askTime === undefined) return null
  return { when, requestedTime, ...(askTime ? { askTime } : {}) }
}

/** O corpo da resposta não leva o discriminante `ok` (o estado HTTP já o diz). */
function withoutOk<T extends { ok: true }>(r: T): Omit<T, 'ok'> {
  const { ok, ...rest } = r
  void ok
  return rest
}

const MAX_ID = 120
const SLOT_ID_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function str(v: unknown, max = MAX_ID): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= max ? v : null
}

function strList(v: unknown): string[] | null {
  if (v == null) return []
  if (!Array.isArray(v) || v.length > 20) return null
  const out: string[] = []
  for (const x of v) {
    const s = str(x)
    if (!s) return null
    out.push(s)
  }
  return out
}

function clinicStub(env: WorkerBindings, session: ClientWebSession) {
  return env.CLINIC.get(env.CLINIC.idFromName(clinicDurableObjectName(session.tenantId)))
}

const log = createChannelLogger('client_web')

/**
 * Nome da clínica, só se estiver ativa. Clínica suspensa ou em exclusão não serve a página:
 * a sessão deixa de valer na prática (ADR-0018 §7a), sem depender de revogar uma a uma.
 */
export async function loadActiveTenantName(db: D1Database, tenantId: string): Promise<string | null> {
  const tenant = await db
    .prepare('SELECT name, status FROM tenants WHERE id = ?')
    .bind(tenantId)
    .first<{ name: string; status: string | null }>()
  if (!tenant || (tenant.status ?? 'active') !== 'active') return null
  return tenant.name
}

/** DEC-340: nome, logotipo e acento da clínica ativa (página da cliente e prévia do link). */
export async function loadActiveTenantPage(
  db: D1Database,
  tenantId: string,
): Promise<{ name: string; logoUrl: string | null; accent: ClinicAccent } | null> {
  const tenant = await db
    .prepare('SELECT name, status, accent, logo_id FROM tenants WHERE id = ?')
    .bind(tenantId)
    .first<{ name: string; status: string | null; accent: string | null; logo_id: string | null }>()
  if (!tenant || (tenant.status ?? 'active') !== 'active') return null
  return { name: tenant.name, logoUrl: logoPublicPath(tenant.logo_id), accent: clinicAccentOf(tenant.accent) }
}

async function defaultStateLookup(
  env: WorkerBindings,
  db: D1Database,
  session: ClientWebSession,
): Promise<Omit<ClientWebState, 'sessionExpiresAt'> | null> {
  const tenant = await loadActiveTenantPage(db, session.tenantId)
  if (!tenant) return null
  const stub = env.CLINIC.get(env.CLINIC.idFromName(clinicDurableObjectName(session.tenantId)))
  const data = await stub.clientWebState({
    tenantId: session.tenantId,
    contactId: session.contactId,
    conversationId: session.conversationId,
  })
  if (!data) return null
  return { clinicName: tenant.name, clinicLogoUrl: tenant.logoUrl, clinicAccent: tenant.accent, ...data }
}

function sameOrigin(c: Context<AppEnv>): boolean {
  const origin = c.req.header('Origin')
  if (!origin) return false
  try {
    return new URL(origin).origin === new URL(c.req.url).origin
  } catch {
    return false
  }
}

export function createClientWebRoutes(opts: ClientWebRouteOptions = {}) {
  const app = new Hono<AppEnv>()
  const clock = () => opts.clockFactory?.() ?? systemClock
  const dbOf = (env: WorkerBindings) => opts.dbFactory?.(env) ?? env.DB

  app.use('/api/c/*', async (c, next) => {
    // Página pessoal, sempre presente (DEC-202, revisão 18/11/2026): nunca em cache, sem referrer, fora dos motores de busca, sem moldura.
    c.header('Cache-Control', 'no-store')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Robots-Tag', 'noindex')
    c.header('X-Frame-Options', 'DENY')
    c.header('Content-Security-Policy', "frame-ancestors 'none'")
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !sameOrigin(c)) {
      return c.json({ error: 'forbidden_origin' }, 403)
    }
    await next()
  })

  app.post('/api/c/exchange', async (c) => {
    const db = dbOf(c.env)
    const ip = c.req.header('cf-connecting-ip') ?? 'desconhecido'
    const limited = await hitRateLimit(db, clock(), {
      bucket: await rateBucket('exchange:ip', ip),
      limit: CLIENT_WEB_EXCHANGE_LIMIT,
    })
    if (!limited.allowed) {
      c.header('Retry-After', String(limited.retryAfterSec))
      log({ level: 'warn', event: 'client_web.rate_limited', detail: { route: 'exchange' } })
      return c.json({ error: 'rate_limited' }, 429)
    }
    // Limpeza oportunista (1 em 50 trocas).
    if (Math.random() < 0.02) void pruneRateLimits(db, clock())
    let token = ''
    try {
      const body = (await c.req.json()) as { token?: unknown }
      if (typeof body.token === 'string') token = body.token
    } catch {
      /* corpo inválido: tratado como link indisponível */
    }
    const result = await exchangeClientWebLink(db, clock(), token)
    if (!result) {
      // Mesma resposta para inexistente, usado, expirado ou substituído (sem enumeração).
      log({ level: 'info', event: 'client_web.exchange_refused', detail: {} })
      return c.json({ error: 'link_unavailable' }, 410)
    }
    setCookie(c, CLIENT_WEB_COOKIE, result.sessionToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/api/c',
      maxAge: Math.floor(CLIENT_WEB_SESSION_TTL_MS / 1000),
    })
    log({ level: 'info', event: 'client_web.exchange_ok', detail: { purpose: result.purpose } })
    return c.json({
      ok: true,
      purpose: result.purpose,
      appointmentId: result.appointmentId,
      serviceId: result.serviceId,
      audienceLine: result.audienceLine,
      variantIds: result.variantIds,
      preferredDate: result.preferredDate,
      dayPart: result.dayPart,
      expiresAt: result.expiresAt,
    })
  })

  app.get('/api/c/state', async (c) => {
    const sessionToken = getCookie(c, CLIENT_WEB_COOKIE) ?? ''
    const db = dbOf(c.env)
    const ip = c.req.header('cf-connecting-ip') ?? 'desconhecido'
    const limited = await hitRateLimit(db, clock(), {
      bucket: await rateBucket(sessionToken ? 'state:sessao' : 'state:ip', sessionToken || ip),
      limit: CLIENT_WEB_STATE_LIMIT,
    })
    if (!limited.allowed) {
      c.header('Retry-After', String(limited.retryAfterSec))
      log({ level: 'warn', event: 'client_web.rate_limited', detail: { route: 'state' } })
      return c.json({ error: 'rate_limited' }, 429)
    }
    const session = await getClientWebSession(db, clock(), sessionToken)
    if (!session) {
      deleteCookie(c, CLIENT_WEB_COOKIE, { path: '/api/c' })
      return c.json({ error: 'session_required' }, 401)
    }
    const state = opts.stateLookup
      ? await opts.stateLookup(c.env, session)
      : await defaultStateLookup(c.env, db, session)
    if (!state) return c.json({ error: 'session_required' }, 401)
    const body: ClientWebState = { ...state, sessionExpiresAt: session.expiresAt }
    return c.json(body)
  })

  /** Resolve a sessão do cookie, com o mesmo limite por sessão. Devolve a resposta de erro, se for o caso. */
  async function requireSession(
    c: Context<AppEnv>,
    kind: string,
    limit: number,
  ): Promise<{ session: ClientWebSession } | { response: Response }> {
    const sessionToken = getCookie(c, CLIENT_WEB_COOKIE) ?? ''
    const db = dbOf(c.env)
    const ip = c.req.header('cf-connecting-ip') ?? 'desconhecido'
    const limited = await hitRateLimit(db, clock(), {
      bucket: await rateBucket(`${kind}:${sessionToken ? 'sessao' : 'ip'}`, sessionToken || ip),
      limit,
    })
    if (!limited.allowed) {
      c.header('Retry-After', String(limited.retryAfterSec))
      return { response: c.json({ error: 'rate_limited' }, 429) }
    }
    const session = await getClientWebSession(db, clock(), sessionToken)
    if (!session) return { response: c.json({ error: 'session_required' }, 401) }
    // Clínica suspensa ou em exclusão não serve a página (ADR-0018 §7a).
    if (!opts.stateLookup && !(await loadActiveTenantName(db, session.tenantId))) {
      return { response: c.json({ error: 'session_required' }, 401) }
    }
    return { session }
  }

  // ─── DEC-349: «Seus dados» ────────────────────────────────────────────────
  const detailsOf = (env: WorkerBindings, session: ClientWebSession): ClientWebDetailsPort => {
    if (opts.detailsPort) return opts.detailsPort(env, session)
    const stub = clinicStub(env, session)
    const who = { tenantId: session.tenantId, contactId: session.contactId, conversationId: session.conversationId }
    return {
      read: () => stub.clientWebDetails(who),
      update: (patch) => stub.clientWebUpdateDetails({ ...who, patch }),
      setPhoto: (photoId) => stub.clientWebSetPhoto({ ...who, photoId }),
      photoId: () => stub.clientWebPhotoId(who),
      requestDeletion: () => stub.clientWebRequestDataDeletion(who),
    }
  }
  const photoBucketOf = (env: WorkerBindings) => opts.photoBucketFactory?.(env) ?? env.ATTACHMENTS
  const photoRecoderOf = (env: WorkerBindings): PhotoRecoder | null =>
    opts.photoRecoderFactory
      ? opts.photoRecoderFactory(env)
      : env.IMAGES
        ? imagesBindingPhotoRecoder(env.IMAGES)
        : null

  app.get('/api/c/me', async (c) => {
    const got = await requireSession(c, 'state', CLIENT_WEB_STATE_LIMIT)
    if ('response' in got) return got.response
    const details = await detailsOf(c.env, got.session).read()
    return details ? c.json(details) : c.json({ error: 'session_required' }, 401)
  })

  app.patch('/api/c/me', async (c) => {
    const got = await requireSession(c, 'book', 30)
    if ('response' in got) return got.response
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return c.json({ error: 'invalid_request' }, 400)
    // Só estes três campos; nunca o nome do cadastro, o número ou a foto por aqui.
    const patch: ClientDetailsPatch = {}
    if ('preferredName' in body) patch.preferredName = body.preferredName
    if ('birthday' in body) {
      const b = body.birthday
      if (b !== null && (typeof b !== 'object' || Array.isArray(b))) return c.json({ error: 'invalid_birthday' }, 400)
      patch.birthday = b as ClientDetailsPatch['birthday']
    }
    if ('offers' in body) patch.offers = body.offers
    if (Object.keys(patch).length === 0) return c.json({ error: 'invalid_request' }, 400)
    const result = await detailsOf(c.env, got.session).update(patch)
    if (!result) return c.json({ error: 'session_required' }, 401)
    if ('error' in result) return c.json({ error: result.error }, 400)
    log({ level: 'info', event: 'client_web.details_updated', detail: { fields: Object.keys(patch) } })
    return c.json(result.details)
  })

  app.put('/api/c/me/photo', async (c) => {
    const got = await requireSession(c, 'photo', 10)
    if ('response' in got) return got.response
    const declared = Number(c.req.header('content-length') ?? '0')
    if (declared > PHOTO_MAX_BYTES) return c.json({ error: 'photo_too_large' }, 413)
    const recoder = photoRecoderOf(c.env)
    if (!recoder) return c.json({ error: 'photo_unavailable' }, 503)
    const prepared = await preparePhoto(new Uint8Array(await c.req.arrayBuffer()), recoder)
    if (!prepared.ok) {
      log({ level: 'info', event: 'client_web.photo_refused', detail: { reason: prepared.reason } })
      return c.json({ error: prepared.reason }, photoRejectionStatus(prepared.reason))
    }
    const { tenantId, contactId } = got.session
    const photoId = newPhotoId()
    const bucket = photoBucketOf(c.env)
    await bucket.put(contactPhotoR2Key(tenantId, contactId, photoId), prepared.jpeg, {
      httpMetadata: { contentType: 'image/jpeg' },
    })
    const result = await detailsOf(c.env, got.session).setPhoto(photoId)
    if (!result) {
      await deleteContactPhoto(bucket, tenantId, contactId, photoId)
      return c.json({ error: 'session_required' }, 401)
    }
    await deleteContactPhoto(bucket, tenantId, contactId, result.previousPhotoId)
    log({ level: 'info', event: 'client_web.photo_set', detail: {} })
    return c.json(result.details)
  })

  app.delete('/api/c/me/photo', async (c) => {
    const got = await requireSession(c, 'photo', 10)
    if ('response' in got) return got.response
    const result = await detailsOf(c.env, got.session).setPhoto(null)
    if (!result) return c.json({ error: 'session_required' }, 401)
    await deleteContactPhoto(photoBucketOf(c.env), got.session.tenantId, got.session.contactId, result.previousPhotoId)
    log({ level: 'info', event: 'client_web.photo_removed', detail: {} })
    return c.json(result.details)
  })

  app.get('/api/c/me/photo', async (c) => {
    const got = await requireSession(c, 'state', CLIENT_WEB_STATE_LIMIT)
    if ('response' in got) return got.response
    const photoId = await detailsOf(c.env, got.session).photoId()
    if (!photoId) return c.json({ error: 'photo_not_found' }, 404)
    const obj = await photoBucketOf(c.env).get(contactPhotoR2Key(got.session.tenantId, got.session.contactId, photoId))
    if (!obj) return c.json({ error: 'photo_not_found' }, 404)
    const headers = photoResponseHeaders()
    // A página pede `?v=<id>`; sem cache partilhada e sem guardar depois de sair da sessão.
    headers['Cache-Control'] = 'private, no-store'
    return new Response(obj.body, { headers })
  })

  app.post('/api/c/me/delete-request', async (c) => {
    const got = await requireSession(c, 'book', 30)
    if ('response' in got) return got.response
    const result = await detailsOf(c.env, got.session).requestDeletion()
    if (!result) return c.json({ error: 'session_required' }, 401)
    log({ level: 'info', event: 'client_web.data_deletion_requested', detail: { status: result.status } })
    return c.json(result)
  })

  app.get('/api/c/catalog', async (c) => {
    const got = await requireSession(c, 'catalog', CLIENT_WEB_STATE_LIMIT)
    if ('response' in got) return got.response
    const catalog = opts.catalogLookup
      ? await opts.catalogLookup(c.env, got.session)
      : await clinicStub(c.env, got.session).clientWebCatalog({ tenantId: got.session.tenantId, contactId: got.session.contactId })
    return catalog ? c.json(catalog) : c.json({ error: 'session_required' }, 401)
  })

  app.post('/api/c/availability', async (c) => {
    const got = await requireSession(c, 'avail', 120)
    if ('response' in got) return got.response
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const from = typeof body.from === 'string' && DATE_RE.test(body.from) ? body.from : null
    const to = typeof body.to === 'string' && DATE_RE.test(body.to) ? body.to : null
    // Remarcar: pede as horas de uma marcação (serviço e zonas vêm dela).
    const appointmentId = body.appointmentId === undefined ? null : str(body.appointmentId)
    const professionalId =
      body.professionalId === undefined || body.professionalId === null
        ? null
        : str(body.professionalId)
    if (body.professionalId !== undefined && body.professionalId !== null && !professionalId) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    // DEC-227: «Quando prefere?» — até 3 horas escolhidas pelo servidor; sem `from`/`to`.
    if (body.when !== undefined) {
      const pick = parsePickBody(body)
      if (!pick) return c.json({ error: 'invalid_request' }, 400)
      if (body.appointmentId !== undefined) {
        if (!appointmentId) return c.json({ error: 'invalid_request' }, 400)
        const rinput = { ...pick, appointmentId, ...(professionalId ? { professionalId } : {}) }
        const rres = opts.reschedulePickLookup
          ? await opts.reschedulePickLookup(c.env, got.session, rinput)
          : await clinicStub(c.env, got.session).clientWebReschedulePick({
              tenantId: got.session.tenantId,
              contactId: got.session.contactId,
              conversationId: got.session.conversationId,
              ...rinput,
            })
        if (!rres) return c.json({ error: 'session_required' }, 401)
        if (!rres.ok) return c.json({ error: rres.error }, rres.error === 'appointment_not_found' ? 404 : 422)
        return c.json(withoutOk(rres))
      }
      const pserviceId = str(body.serviceId)
      const pvariantIds = strList(body.variantIds)
      if (!pserviceId || !pvariantIds) return c.json({ error: 'invalid_request' }, 400)
      const pinput = { ...pick, serviceId: pserviceId, variantIds: pvariantIds, ...(professionalId ? { professionalId } : {}) }
      const pres = opts.pickLookup
        ? await opts.pickLookup(c.env, got.session, pinput)
        : await clinicStub(c.env, got.session).clientWebPick({
            tenantId: got.session.tenantId,
            contactId: got.session.contactId,
            conversationId: got.session.conversationId,
            ...pinput,
          })
      if (!pres) return c.json({ error: 'session_required' }, 401)
      if (!pres.ok) return c.json({ error: pres.error }, 422)
      return c.json(withoutOk(pres))
    }
    if (body.appointmentId !== undefined) {
      if (!appointmentId || !from || !to) return c.json({ error: 'invalid_request' }, 400)
      const rinput = {
        appointmentId,
        from,
        to,
        ...(body.daysOnly === true ? { daysOnly: true } : {}),
        ...(professionalId ? { professionalId } : {}),
      }
      const rres = opts.rescheduleSlotsLookup
        ? await opts.rescheduleSlotsLookup(c.env, got.session, rinput)
        : await clinicStub(c.env, got.session).clientWebRescheduleSlots({
            tenantId: got.session.tenantId,
            contactId: got.session.contactId,
            conversationId: got.session.conversationId,
            ...rinput,
          })
      if (!rres) return c.json({ error: 'session_required' }, 401)
      if (!rres.ok) return c.json({ error: rres.error }, rres.error === 'appointment_not_found' ? 404 : 422)
      return c.json({ slots: rres.slots, from: rres.from, to: rres.to, emptyDays: rres.emptyDays })
    }
    const serviceId = str(body.serviceId)
    const variantIds = strList(body.variantIds)
    if (!serviceId || !variantIds || !from || !to) return c.json({ error: 'invalid_request' }, 400)
    const input = {
      serviceId,
      variantIds,
      from,
      to,
      ...(body.daysOnly === true ? { daysOnly: true } : {}),
      ...(professionalId ? { professionalId } : {}),
    }
    const result = opts.slotsLookup
      ? await opts.slotsLookup(c.env, got.session, input)
      : await clinicStub(c.env, got.session).clientWebSlots({
          tenantId: got.session.tenantId,
          contactId: got.session.contactId,
          conversationId: got.session.conversationId,
          ...input,
        })
    if (!result) return c.json({ error: 'session_required' }, 401)
    if (!result.ok) return c.json({ error: result.error }, 422)
    return c.json({ slots: result.slots, from: result.from, to: result.to, emptyDays: result.emptyDays })
  })

  app.post('/api/c/book', async (c) => {
    const got = await requireSession(c, 'book', 30)
    if ('response' in got) return got.response
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const serviceId = str(body.serviceId)
    const variantIds = strList(body.variantIds)
    const slotId = typeof body.slotId === 'string' && SLOT_ID_RE.test(body.slotId) ? body.slotId : null
    const line = body.line === 'feminino' || body.line === 'masculino' ? body.line : body.line == null ? null : undefined
    const professionalId =
      body.professionalId === undefined || body.professionalId === null
        ? null
        : str(body.professionalId)
    if (body.professionalId !== undefined && body.professionalId !== null && !professionalId) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    if (!serviceId || !variantIds || !slotId || line === undefined) return c.json({ error: 'invalid_request' }, 400)
    const input: WebBookingInput = {
      serviceId,
      variantIds,
      line,
      slotId,
      professionalId,
    }
    const result = opts.bookLookup
      ? await opts.bookLookup(c.env, got.session, input)
      : await clinicStub(c.env, got.session).clientWebBook({
          tenantId: got.session.tenantId,
          contactId: got.session.contactId,
          conversationId: got.session.conversationId,
          ...input,
        })
    if (!result) return c.json({ error: 'session_required' }, 401)
    log({ level: 'info', event: 'client_web.book', detail: { status: result.status } })
    // 200 mesmo quando a hora já não está livre: é um resultado esperado, não um erro de pedido.
    return c.json(result)
  })

  app.post('/api/c/reschedule', async (c) => {
    const got = await requireSession(c, 'book', 30)
    if ('response' in got) return got.response
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const appointmentId = str(body.appointmentId)
    const slotId = typeof body.slotId === 'string' && SLOT_ID_RE.test(body.slotId) ? body.slotId : null
    const professionalId =
      body.professionalId === undefined || body.professionalId === null
        ? null
        : str(body.professionalId)
    if (body.professionalId !== undefined && body.professionalId !== null && !professionalId) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    if (!appointmentId || !slotId) return c.json({ error: 'invalid_request' }, 400)
    const input = { appointmentId, slotId, professionalId }
    const result = opts.rescheduleLookup
      ? await opts.rescheduleLookup(c.env, got.session, input)
      : await clinicStub(c.env, got.session).clientWebReschedule({
          tenantId: got.session.tenantId,
          contactId: got.session.contactId,
          conversationId: got.session.conversationId,
          ...input,
        })
    if (!result) return c.json({ error: 'session_required' }, 401)
    log({ level: 'info', event: 'client_web.reschedule', detail: { status: result.status } })
    return c.json(result)
  })

  app.post('/api/c/cancel', async (c) => {
    const got = await requireSession(c, 'book', 30)
    if ('response' in got) return got.response
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const appointmentId = str(body.appointmentId)
    if (!appointmentId) return c.json({ error: 'invalid_request' }, 400)
    const input = { appointmentId }
    const result = opts.cancelLookup
      ? await opts.cancelLookup(c.env, got.session, input)
      : await clinicStub(c.env, got.session).clientWebCancel({
          tenantId: got.session.tenantId,
          contactId: got.session.contactId,
          conversationId: got.session.conversationId,
          ...input,
        })
    if (!result) return c.json({ error: 'session_required' }, 401)
    log({ level: 'info', event: 'client_web.cancel', detail: { status: result.status } })
    return c.json(result)
  })

  app.post('/api/c/ask-team', async (c) => {
    const got = await requireSession(c, 'book', 30)
    if ('response' in got) return got.response
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const appointmentId = body.appointmentId == null ? null : str(body.appointmentId)
    if (body.appointmentId != null && !appointmentId) return c.json({ error: 'invalid_request' }, 400)
    const result = opts.askTeamLookup
      ? await opts.askTeamLookup(c.env, got.session, { appointmentId })
      : await clinicStub(c.env, got.session).clientWebAskTeam({
          tenantId: got.session.tenantId,
          contactId: got.session.contactId,
          conversationId: got.session.conversationId,
          appointmentId,
        })
    if (!result) return c.json({ error: 'session_required' }, 401)
    log({ level: 'info', event: 'client_web.ask_team', detail: { status: result.status, cancel: appointmentId != null } })
    return c.json(result)
  })

  /** DEC-323 (3): o cliente desiste de um pedido à equipe ainda aberto. */
  app.post('/api/c/requests/withdraw', async (c) => {
    const got = await requireSession(c, 'book', 30)
    if ('response' in got) return got.response
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const requestId = str(body.requestId)
    if (!requestId) return c.json({ error: 'invalid_request' }, 400)
    const result = opts.withdrawRequestLookup
      ? await opts.withdrawRequestLookup(c.env, got.session, { requestId })
      : await clinicStub(c.env, got.session).clientWebWithdrawRequest({
          tenantId: got.session.tenantId,
          contactId: got.session.contactId,
          conversationId: got.session.conversationId,
          requestId,
        })
    if (!result) return c.json({ error: 'session_required' }, 401)
    log({ level: 'info', event: 'client_web.request_withdrawn', detail: { status: result.status } })
    return c.json(result)
  })

  /**
   * DEC-252: depois de marcar, remarcar ou cancelar, a página pergunta se pode mostrar «Foi fácil?».
   * A clínica decide (ligada, sem bloqueio nem pedido para parar, uma vez a cada 30 dias).
   */
  app.post('/api/c/feedback/offer', async (c) => {
    const got = await requireSession(c, 'feedback', 30)
    if ('response' in got) return got.response
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const version = pageVersionOf(c.env)
    const input = {
      purpose: body.purpose,
      appointmentId: body.appointmentId,
      serviceId: body.serviceId,
      pageVersion: version.version,
      pageVersionAt: version.at,
    }
    const result = opts.feedbackOfferLookup
      ? await opts.feedbackOfferLookup(c.env, got.session, input)
      : await clinicStub(c.env, got.session).clientWebFeedbackOffer({
          tenantId: got.session.tenantId,
          contactId: got.session.contactId,
          conversationId: got.session.conversationId,
          ...input,
        })
    if (!result) return c.json({ error: 'session_required' }, 401)
    if (!result.ask) return c.json({ ask: false })
    return c.json({ ask: true, feedbackId: result.feedbackId, purpose: result.purpose })
  })

  /** DEC-252: regista a escolha e o comentário opcional; copia para a Platform Admin (DEC-252(8)). */
  app.post('/api/c/feedback', async (c) => {
    const got = await requireSession(c, 'feedback', 30)
    if ('response' in got) return got.response
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const input = { feedbackId: body.feedbackId, choice: body.choice, comment: body.comment }
    const result = opts.feedbackAnswerLookup
      ? await opts.feedbackAnswerLookup(c.env, got.session, input)
      : await clinicStub(c.env, got.session).clientWebFeedbackAnswer({
          tenantId: got.session.tenantId,
          contactId: got.session.contactId,
          conversationId: got.session.conversationId,
          ...input,
        })
    if (!result) return c.json({ error: 'session_required' }, 401)
    if (result.status !== 'saved') {
      return c.json({ status: result.status }, result.status === 'invalid' ? 400 : 409)
    }
    const f = result.feedback
    if (f.choice && f.answeredAt != null) {
      try {
        const db = dbOf(c.env)
        await copyCentralClientFeedback(fromD1(db), {
          tenantId: got.session.tenantId,
          tenantName: await loadActiveTenantName(db, got.session.tenantId),
          feedback: { ...f, choice: f.choice, answeredAt: f.answeredAt },
          nowMs: clock().nowMs(),
        })
      } catch (err) {
        log({ level: 'error', event: 'client_web.feedback_copy_failed', detail: { message: err instanceof Error ? err.message : 'unknown' } })
      }
    }
    log({ level: 'info', event: 'client_web.feedback', detail: { choice: f.choice, purpose: f.purpose, comment: Boolean(f.comment) } })
    return c.json({ status: 'saved' })
  })

  return app
}

/** DEC-252: versão em produção da página (Worker). Sem binding (testes, dev) → nula. */
export function pageVersionOf(env: WorkerBindings): { version: string | null; at: number | null } {
  const meta = env.CF_VERSION_METADATA
  if (!meta?.id) return { version: null, at: null }
  const at = meta.timestamp ? Date.parse(meta.timestamp) : NaN
  return { version: meta.tag || meta.id.slice(0, 8), at: Number.isFinite(at) ? at : null }
}
