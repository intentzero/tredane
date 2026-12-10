/**
 * Fan-out de push de nova conversa (#42 / DEC-040).
 * Autoriza membership ativa no envio; remove subs 404/410; sem conteúdo da mensagem.
 */
import type { Clock } from '../db/clock'
import type { AdminDb } from '../db/admin/store'
import type { AsyncAdminDb } from '../db/admin/async-store'
import { getMembership, getTenant } from '../db/admin'
import {
  deletePushSubscriptionById,
  listNewConversationSubscriptions,
} from './subscriptions'
import {
  deletePushSubscriptionByIdAsync,
  listNewConversationSubscriptionsAsync,
  listPushSubscriptionsForUserAsync,
} from './subscriptions-async'
import {
  assertSafePushPayload,
  buildAppointmentChangePayload,
  isAppointmentPushKind,
  buildNeedsPersonPayload,
  buildNewConversationPayload,
  buildNewMessagePayload,
  buildTestPushPayload,
  createPushTransport,
} from './send'
import type { PushPayloadKind } from './types'
import { resolveVapidConfig, type VapidConfig } from './vapid'
import type { PushTransport, PushSendRecord } from './types'
import type { SimulatedPushTransport } from './synthetic'

export type NotifyNewConversationResult = {
  attempted: number
  sent: number
  skippedUnauthorized: number
  removedGone: number
  failed: number
  records: PushSendRecord[]
}

export type NotifyNewConversationDeps = {
  db: AdminDb
  clock: Clock
  vapid?: VapidConfig
  transport?: PushTransport
  simulated?: SimulatedPushTransport
}

export type NotifyNewConversationAsyncDeps = {
  db: AsyncAdminDb
  clock: Clock
  vapid?: VapidConfig
  transport?: PushTransport
  simulated?: SimulatedPushTransport
  /** Nome do tenant quando já conhecido (evita round-trip). */
  tenantName?: string
  tenantStatus?: 'active' | 'suspended' | 'pending_deletion' | 'purged'
}

/**
 * Notifica members com preferência + membership ativa (AdminDb sync — testes).
 */
export async function notifyNewConversation(
  deps: NotifyNewConversationDeps,
  input: {
    tenantId: string
    conversationId: string
    tenantName?: string
    /**
     * Default legado: nova conversa (DEC-173 deixa de disparar no ingest).
     * Activos: `needs_person` / escalate (DEC-156), `appointment_confirmed` (DEC-173).
     */
    kind?: PushPayloadKind
    appointmentId?: string
    contactLabel?: string | null
    serviceName?: string | null
    startsAt?: number | null
    timezone?: string | null
    professionalName?: string | null
    /** Motivo de handoff (`ai_reply_pause_reason`) — só para needs_person. */
    handoffReason?: string | null
    /** Badge do ícone (conversas com não lidas). */
    badgeCount?: number
    /** Utilizadores com a app aberta e visível — não recebem push. */
    suppressUserIds?: readonly string[]
  },
): Promise<NotifyNewConversationResult> {
  const tenant = getTenant(deps.db, input.tenantId)
  if (!tenant || tenant.status !== 'active') {
    return emptyResult()
  }

  const payload = buildPushPayloadForKind(input.kind, {
    tenantId: input.tenantId,
    tenantName: input.tenantName ?? tenant.name,
    conversationId: input.conversationId,
    appointmentId: input.appointmentId,
    contactLabel: input.contactLabel,
    serviceName: input.serviceName,
    startsAt: input.startsAt,
    timezone: input.timezone,
    professionalName: input.professionalName,
    handoffReason: input.handoffReason,
  })
  if (typeof input.badgeCount === 'number' && input.badgeCount >= 0) {
    payload.badgeCount = Math.floor(input.badgeCount)
  }
  assertSafePushPayload(payload)

  const vapid = deps.vapid ?? resolveVapidConfig({})
  const transport =
    deps.transport ?? createPushTransport(vapid, { simulated: deps.simulated })

  const subs = listNewConversationSubscriptions(deps.db, input.tenantId)
  return deliverToSubs({
    subs,
    payload,
    vapidMode: vapid.mode,
    transport,
    clock: deps.clock,
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    suppressUserIds: input.suppressUserIds,
    isAuthorized: (clerkUserId) => {
      const membership = getMembership(deps.db, input.tenantId, clerkUserId)
      return Boolean(membership && membership.status === 'active')
    },
    removeSub: (id) => {
      deletePushSubscriptionById(deps.db, id)
    },
  })
}

/**
 * Variante async para Worker/D1 (queue consumer + harness).
 */
export async function notifyNewConversationAsync(
  deps: NotifyNewConversationAsyncDeps,
  input: {
    tenantId: string
    conversationId: string
    tenantName?: string
    /**
     * Default legado: nova conversa (DEC-173 deixa de disparar no ingest).
     * Activos: `needs_person` / escalate (DEC-156), `appointment_confirmed` (DEC-173).
     */
    kind?: PushPayloadKind
    appointmentId?: string
    contactLabel?: string | null
    serviceName?: string | null
    startsAt?: number | null
    timezone?: string | null
    professionalName?: string | null
    /** Motivo de handoff (`ai_reply_pause_reason`) — só para needs_person. */
    handoffReason?: string | null
    /** Badge do ícone (conversas com não lidas). */
    badgeCount?: number
    /** Utilizadores com a app aberta e visível — não recebem push. */
    suppressUserIds?: readonly string[]
  },
): Promise<NotifyNewConversationResult> {
  let tenantName = input.tenantName ?? deps.tenantName
  let status = deps.tenantStatus

  if (!tenantName || !status) {
    const row = await deps.db.get<{ name: string; status: string }>(
      `SELECT name, status FROM tenants WHERE id = ?`,
      input.tenantId,
    )
    if (!row || row.status !== 'active') return emptyResult()
    tenantName = tenantName ?? row.name
    status = row.status as 'active'
  } else if (status !== 'active') {
    return emptyResult()
  }

  const payload = buildPushPayloadForKind(input.kind, {
    tenantId: input.tenantId,
    tenantName: tenantName!,
    conversationId: input.conversationId,
    appointmentId: input.appointmentId,
    contactLabel: input.contactLabel,
    serviceName: input.serviceName,
    startsAt: input.startsAt,
    timezone: input.timezone,
    professionalName: input.professionalName,
    handoffReason: input.handoffReason,
  })
  if (typeof input.badgeCount === 'number' && input.badgeCount >= 0) {
    payload.badgeCount = Math.floor(input.badgeCount)
  }
  assertSafePushPayload(payload)

  const vapid = deps.vapid ?? resolveVapidConfig({})
  const transport =
    deps.transport ?? createPushTransport(vapid, { simulated: deps.simulated })

  const subs = await listNewConversationSubscriptionsAsync(deps.db, input.tenantId)

  return deliverToSubs({
    subs,
    payload,
    vapidMode: vapid.mode,
    transport,
    clock: deps.clock,
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    suppressUserIds: input.suppressUserIds,
    isAuthorized: async (clerkUserId) => {
      const membership = await deps.db.get<{ status: string }>(
        `SELECT status FROM tenant_memberships
         WHERE tenant_id = ? AND clerk_user_id = ?`,
        input.tenantId,
        clerkUserId,
      )
      return membership?.status === 'active'
    },
    removeSub: async (id) => {
      await deletePushSubscriptionByIdAsync(deps.db, id)
    },
  })
}

function emptyResult(): NotifyNewConversationResult {
  return {
    attempted: 0,
    sent: 0,
    skippedUnauthorized: 0,
    removedGone: 0,
    failed: 0,
    records: [],
  }
}

function buildPushPayloadForKind(
  kind: PushPayloadKind | undefined,
  input: {
    tenantId: string
    tenantName: string
    conversationId: string
    appointmentId?: string
    contactLabel?: string | null
    serviceName?: string | null
    startsAt?: number | null
    timezone?: string | null
    professionalName?: string | null
    handoffReason?: string | null
  },
) {
  if (kind === 'new_message') {
    return buildNewMessagePayload({
      ...input,
      contactLabel: input.contactLabel,
    })
  }
  if (kind === 'needs_person') {
    return buildNeedsPersonPayload({
      ...input,
      contactLabel: input.contactLabel,
      handoffReason: input.handoffReason,
    })
  }
  if (kind === 'needs_person_escalate') {
    return buildNeedsPersonPayload({
      ...input,
      contactLabel: input.contactLabel,
      escalate: true,
    })
  }
  if (isAppointmentPushKind(kind)) {
    return buildAppointmentChangePayload(kind, {
      tenantId: input.tenantId,
      tenantName: input.tenantName,
      appointmentId: input.appointmentId || input.conversationId,
      conversationId: input.conversationId,
      contactLabel: input.contactLabel,
      serviceName: input.serviceName,
      startsAt: input.startsAt,
      timezone: input.timezone,
      professionalName: input.professionalName,
    })
  }
  return buildNewConversationPayload(input)
}

async function deliverToSubs(input: {
  subs: Array<{
    id: string
    clerkUserId: string
    endpoint: string
    p256dh: string
    auth: string
  }>
  payload: ReturnType<typeof buildNewConversationPayload>
  vapidMode: 'synthetic' | 'live'
  transport: PushTransport
  clock: Clock
  tenantId: string
  conversationId: string
  suppressUserIds?: readonly string[]
  isAuthorized: (clerkUserId: string) => boolean | Promise<boolean>
  removeSub: (id: string) => void | Promise<void>
}): Promise<NotifyNewConversationResult> {
  let sent = 0
  let skippedUnauthorized = 0
  let removedGone = 0
  let failed = 0
  const records: PushSendRecord[] = []

  const suppressed = new Set(input.suppressUserIds ?? [])
  for (const sub of input.subs) {
    // App aberta e visível neste utilizador: sem push (nem silencioso — iOS
    // exige notificação visível por push). O WS já atualiza o ecrã.
    if (suppressed.has(sub.clerkUserId)) continue
    const authorized = await input.isAuthorized(sub.clerkUserId)
    if (!authorized) {
      await input.removeSub(sub.id)
      skippedUnauthorized += 1
      continue
    }

    const result = await input.transport.send(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      input.payload,
    )

    const record: PushSendRecord = {
      id: `notify_${sub.id}_${input.clock.nowMs()}`,
      tenantId: input.tenantId,
      clerkUserId: sub.clerkUserId,
      endpoint: sub.endpoint,
      conversationId: input.conversationId,
      payload: input.payload,
      sentAt: input.clock.nowMs(),
      mode: input.vapidMode,
      status: result.ok ? 'sent' : result.gone ? 'gone' : 'failed',
      errorCode: result.ok
        ? undefined
        : result.gone
          ? 'gone'
          : 'errorCode' in result
            ? result.errorCode
            : 'failed',
    }
    records.push(record)

    if (result.ok) {
      sent += 1
      continue
    }
    if (result.gone) {
      await input.removeSub(sub.id)
      removedGone += 1
      continue
    }
    failed += 1
  }

  return {
    attempted: input.subs.length,
    sent,
    skippedUnauthorized,
    removedGone,
    failed,
    records,
  }
}

/**
 * DEC-248(1) — «Enviar aviso de teste»: só à subscrição deste aparelho
 * (endpoint do próprio utilizador neste tenant). Ignora a preferência M-14:
 * o teste prova a entrega, não o recorte de eventos. 404/410 remove a
 * subscrição, como no fan-out.
 */
export async function sendTestPushAsync(
  deps: NotifyNewConversationAsyncDeps,
  input: { tenantId: string; clerkUserId: string; endpoint: string },
): Promise<NotifyNewConversationResult & { found: boolean }> {
  const row = await deps.db.get<{ name: string; status: string }>(
    `SELECT name, status FROM tenants WHERE id = ?`,
    input.tenantId,
  )
  if (!row || row.status !== 'active') return { ...emptyResult(), found: false }

  const own = await listPushSubscriptionsForUserAsync(deps.db, input.tenantId, input.clerkUserId)
  const sub = own.find((s) => s.endpoint === input.endpoint)
  if (!sub) return { ...emptyResult(), found: false }

  const payload = buildTestPushPayload({ tenantId: input.tenantId, tenantName: row.name })
  assertSafePushPayload(payload)

  const vapid = deps.vapid ?? resolveVapidConfig({})
  const transport =
    deps.transport ?? createPushTransport(vapid, { simulated: deps.simulated })

  const result = await deliverToSubs({
    subs: [sub],
    payload,
    vapidMode: vapid.mode,
    transport,
    clock: deps.clock,
    tenantId: input.tenantId,
    conversationId: '',
    isAuthorized: async (clerkUserId) => {
      const m = await deps.db.get<{ status: string }>(
        `SELECT status FROM tenant_memberships WHERE tenant_id = ? AND clerk_user_id = ?`,
        input.tenantId,
        clerkUserId,
      )
      return m?.status === 'active'
    },
    removeSub: async (id) => {
      await deletePushSubscriptionByIdAsync(deps.db, id)
    },
  })
  return { ...result, found: true }
}
