import type * as clinicSchedulingTypes from '../clinic/scheduling'
/**
 * Rotas de disponibilidade + agendamento atómico (#35/#36).
 * Permissão: `clinic.agenda.operate` (owner + attendant). A leitura do dia
 * (`GET /agenda`) também aceita `clinic.agenda.read` da profissional (DEC-204).
 * Mensagem WhatsApp fica no inbox (#33) — falha de envio não toca reserva (REQ-033).
 */
import { resolveOutboundAuthorDisplayName } from '../inbox/routes'
import { setCentralClientFeedbackSetting } from '../client-feedback/central'
import { fromD1 } from '../db/admin/async-store'
import { Hono } from 'hono'
import { requireClinicPermission } from '../auth/authorize'
import {
  authErrorResponse,
  requireAuth,
  requireTenantAccess,
  type AuthEnv,
} from '../auth/middleware'
import { isAuthError } from '../auth/errors'
import {
  ClinicError,
  ConflictError,
  NotFoundError,
  ValidationError,
  workerCaller,
} from '../clinic'
import type { AppointmentChangeReason } from '../clinic/constants'

import { clinicDurableObjectName } from '../clinic/demo/do-name'
function parseZoneIds(raw: unknown): string[] | null {
  if (raw == null) return null
  if (!Array.isArray(raw) || raw.some((id) => typeof id !== 'string' || !id.trim())) {
    throw new ValidationError('invalid_zone_ids', 'zoneIds deve ser uma lista de ids')
  }
  return raw as string[]
}
import type { WorkerBindings } from '../worker/bindings'
import type { SchedulingGateway } from './gateway'
import {
  serializeHold,
  serializeAgendaView,
  serializeAppointmentDetail,
  serializeAvailability,
  serializeChangeReasons,
  serializeCheckSlot,
} from './serialize'

type SchedulingEnv = {
  Bindings: WorkerBindings
  Variables: AuthEnv['Variables']
}

export type SchedulingRouteOptions = {
  gatewayFactory?: (
    env: WorkerBindings,
    tenantId: string,
  ) => SchedulingGateway | Promise<SchedulingGateway>
}

function schedulingErrorResponse(
  c: { json: (body: unknown, status?: number) => Response },
  err: unknown,
): Response {
  if (isAuthError(err)) return authErrorResponse(c, err)
  if (err instanceof ConflictError) {
    return c.json(
      {
        error: err.code,
        message: err.message,
        details: err.details ?? null,
      },
      409,
    )
  }
  if (err instanceof ValidationError) {
    return c.json(
      { error: err.code, message: err.message, details: err.details ?? null },
      400,
    )
  }
  if (err instanceof NotFoundError) {
    return c.json({ error: err.code, message: err.message }, 404)
  }
  if (err instanceof ClinicError) {
    const status =
      err.code === 'tenant_mismatch' || err.code === 'unauthorized_caller'
        ? 403
        : 400
    return c.json({ error: err.code, message: err.message }, status)
  }
  return c.json(
    { error: err instanceof Error ? err.message : 'scheduling_error' },
    400,
  )
}

function createDoGateway(env: WorkerBindings, tenantId: string): SchedulingGateway {
  const stub = env.CLINIC.get(env.CLINIC.idFromName(clinicDurableObjectName(tenantId)))
  return {
    queryAvailability: (caller, input) => stub.queryClinicAvailability(caller, input),
    checkSlot: (caller, input) => stub.checkClinicSlot(caller, input),
    confirmAppointment: (caller, input) => stub.confirmClinicAppointment(caller, input),
    cancelAppointment: (caller, input) => stub.cancelClinicAppointment(caller, input),
    rescheduleAppointment: (caller, input) =>
      stub.rescheduleClinicAppointment(caller, input),
    getAppointment: (caller, appointmentId) =>
      stub.getClinicAppointment(caller, appointmentId),
    queryAgenda: (caller, input) => stub.queryClinicAgenda(caller, input),
    setAttendance: (caller, input) => stub.setClinicAppointmentAttendance(caller, input),
    setCharged: (caller, input) => stub.setClinicAppointmentCharged(caller, input),
    getClientFeedback: (caller) => stub.getClientFeedbackOverview(caller),
    updateClientFeedbackSettings: (caller, input) => stub.updateClientFeedbackSettings(caller, input),
    listAgendaNovelties: (caller) => stub.listClinicAgendaNovelties(caller),
    markAgendaSeen: (caller, input) => stub.markClinicAgendaSeen(caller, input),
    getPresenceSettings: (caller) => stub.getClinicPresenceSettings(caller),
    updatePresenceSettings: (caller, input) => stub.updateClinicPresenceSettings(caller, input),
    setPresence: (caller, input) => stub.setClinicAppointmentPresence(caller, input),
    previewHold: (caller, input) => stub.previewClinicHold(caller, input),
    createHold: (caller, input) => stub.createClinicHold(caller, input),
    listHolds: (caller, input) => stub.listClinicHolds(caller, input),
    sendClientWebLink: (caller, input) => stub.sendClientWebLinkFromStaff(caller, input),
    sendAppointmentNotice: (caller, input) => stub.sendClinicAppointmentNotice(caller, input),
  }
}

async function resolveGateway(
  env: WorkerBindings,
  tenantId: string,
  opts: SchedulingRouteOptions,
): Promise<SchedulingGateway> {
  if (opts.gatewayFactory) {
    return opts.gatewayFactory(env, tenantId)
  }
  return createDoGateway(env, tenantId)
}

function displayNameFromRole(role: string): string {
  if (role === 'owner') return 'Responsável'
  if (role === 'professional') return 'Profissional'
  return 'Atendente'
}

function finiteNumber(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new ValidationError('missing_body', `${field} (número) é obrigatório`)
  }
  return v
}

function callerFromContext(tenantId: string, actorId: string) {
  return workerCaller(tenantId, actorId)
}

export function createSchedulingRoutes(opts: SchedulingRouteOptions = {}) {
  const app = new Hono<SchedulingEnv>()

  const tenant = [
    requireAuth(),
    requireTenantAccess({ param: 'tenantId' }),
  ] as const

  app.get('/api/tenants/:tenantId/availability', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const serviceId = c.req.query('serviceId')?.trim()
      const date = c.req.query('date')?.trim()
      const professionalId = c.req.query('professionalId')?.trim() || undefined
      const excludeHoldId = c.req.query('excludeHoldId')?.trim() || undefined
      const durationRaw = c.req.query('durationMinutes')?.trim()
      const durationMinutesOverride = durationRaw
        ? finiteNumber(Number(durationRaw), 'durationMinutes')
        : undefined
      if (!serviceId || !date) {
        throw new ValidationError(
          'missing_query',
          'serviceId e date (YYYY-MM-DD) são obrigatórios',
        )
      }
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.queryAvailability(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        {
          serviceId,
          date,
          professionalId,
          excludeHoldId,
          durationMinutesOverride,
          // DEC-227: a equipe vê e marca dentro da antecedência mínima.
          applyBookingLead: false,
        },
      )
      return c.json(serializeAvailability(result))
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.post('/api/tenants/:tenantId/availability/check', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const body = await c.req.json<{
        serviceId?: string
        professionalId?: string
        roomResourceId?: string | null
        startsAt?: number
        excludeAppointmentId?: string | null
        excludeHoldId?: string | null
        durationMinutes?: number | null
      }>()
      if (!body.serviceId?.trim() || !body.professionalId?.trim()) {
        throw new ValidationError(
          'missing_body',
          'serviceId e professionalId são obrigatórios',
        )
      }
      if (!Number.isFinite(body.startsAt)) {
        throw new ValidationError('missing_body', 'startsAt (epoch ms) é obrigatório')
      }
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.checkSlot(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        {
          serviceId: body.serviceId.trim(),
          professionalId: body.professionalId.trim(),
          roomResourceId: body.roomResourceId ?? null,
          startsAt: body.startsAt!,
          excludeAppointmentId: body.excludeAppointmentId ?? null,
          excludeHoldId: body.excludeHoldId ?? null,
          durationMinutesOverride:
            body.durationMinutes == null ? null : finiteNumber(body.durationMinutes, 'durationMinutes'),
          applyBookingLead: false,
        },
      )
      return c.json(serializeCheckSlot(result))
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.get('/api/tenants/:tenantId/appointments/reasons', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      return c.json({ reasons: serializeChangeReasons() })
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.get('/api/tenants/:tenantId/agenda', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      if (ctx.role === 'professional') requireClinicPermission(ctx, 'clinic.agenda.read')
      else requireClinicPermission(ctx, 'clinic.agenda.operate')
      const date = c.req.query('date')?.trim()
      const view = (c.req.query('view')?.trim() || 'day') as 'day' | 'week' | 'month'
      if (!date) {
        throw new ValidationError('missing_query', 'date (YYYY-MM-DD) é obrigatório')
      }
      if (view !== 'day' && view !== 'week' && view !== 'month') {
        throw new ValidationError('invalid_view', 'view deve ser day, week ou month')
      }
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.queryAgenda(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        {
          date,
          view,
          weekStart: c.req.query('weekStart')?.trim() === 'date' ? 'date' : 'monday',
          professionalId: c.req.query('professionalId')?.trim() || null,
          roomResourceId: c.req.query('roomResourceId')?.trim() || null,
          includeCancelled: c.req.query('includeCancelled') === '1',
        },
      )
      return c.json(
        serializeAgendaView(result, {
          professionalView: ctx.role === 'professional',
          money: ctx.role === 'owner',
        }),
      )
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  /**
   * DEC-248(2) / #1107 — novidades da agenda deste membro: o que a cliente
   * marcou, remarcou ou cancelou e ele ainda não viu. Só quem opera a agenda.
   */
  app.get('/api/tenants/:tenantId/agenda/novidades', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.listAgendaNovelties(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
      )
      c.header('Cache-Control', 'no-store')
      return c.json(result)
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  /** «Vi»: `{ all: true }` ou `{ appointmentId }`; só afeta o próprio membro. */
  app.post('/api/tenants/:tenantId/agenda/novidades/visto', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const body = await c.req
        .json<{ all?: unknown; appointmentId?: unknown }>()
        .catch(() => ({}) as { all?: unknown; appointmentId?: unknown })
      let input: clinicSchedulingTypes.MarkAgendaSeenInput
      if (body.all === true) input = { all: true }
      else if (typeof body.appointmentId === 'string' && body.appointmentId.trim()) {
        input = { appointmentId: body.appointmentId.trim() }
      } else {
        throw new ValidationError('missing_body', 'all: true ou appointmentId é obrigatório')
      }
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.markAgendaSeen(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        input,
      )
      return c.json(result)
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.get('/api/tenants/:tenantId/appointments/:appointmentId', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const detail = await gw.getAppointment(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        c.req.param('appointmentId'),
      )
      return c.json(serializeAppointmentDetail(detail, { money: ctx.role === 'owner' }))
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  /** DEC-326 (6)(vi): valor cobrado num atendimento com «Chegou»; só a responsável. */
  app.put('/api/tenants/:tenantId/appointments/:appointmentId/charged', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      if (ctx.role !== 'owner') {
        return c.json({ error: 'forbidden', message: 'Só a responsável registra o valor cobrado' }, 403)
      }
      const body = await c.req.json<{ chargedCents?: number | null }>().catch(() => null)
      if (!body || !('chargedCents' in body)) {
        throw new ValidationError('missing_body', 'chargedCents é obrigatório')
      }
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.setCharged(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        { appointmentId: c.req.param('appointmentId'), chargedCents: body.chargedCents ?? null },
      )
      return c.json(result)
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  /**
   * DEC-234: a equipe regista que a cliente confirmou por outro meio (`confirm`) ou pergunta
   * de novo (`reask`). Não marca, não remarca e não cancela.
   */
  app.post(
    '/api/tenants/:tenantId/appointments/:appointmentId/presence',
    ...tenant,
    async (c) => {
      try {
        const ctx = c.get('tenantContext')!
        requireClinicPermission(ctx, 'clinic.agenda.operate')
        const body = await c.req.json<{ action?: unknown }>().catch(() => null)
        if (!body || (body.action !== 'confirm' && body.action !== 'reask')) {
          throw new ValidationError('invalid_presence_action', 'action deve ser confirm ou reask')
        }
        const gw = await resolveGateway(c.env, ctx.tenantId, opts)
        const result = await gw.setPresence(
          callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
          { appointmentId: c.req.param('appointmentId'), action: body.action },
        )
        return c.json(result)
      } catch (err) {
        return schedulingErrorResponse(c, err)
      }
    },
  )

  /** DEC-252 (M-107): avaliações das clientes e interruptor. Só a responsável (DEC-042). */
  app.get('/api/tenants/:tenantId/config/client-feedback', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.config.write')
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      c.header('Cache-Control', 'no-store')
      return c.json(await gw.getClientFeedback(callerFromContext(ctx.tenantId, c.get('principal').clerkUserId)))
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.patch('/api/tenants/:tenantId/config/client-feedback', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.config.write')
      const body = await c.req.json<{ enabled?: unknown }>().catch(() => null)
      if (!body || typeof body.enabled !== 'boolean') {
        throw new ValidationError('invalid_client_feedback_enabled', 'enabled deve ser verdadeiro ou falso')
      }
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const settings = await gw.updateClientFeedbackSettings(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        { enabled: body.enabled },
      )
      // DEC-252(10): a Platform Admin mostra as clínicas com a pergunta desligada.
      if (c.env.DB) {
        try {
          await setCentralClientFeedbackSetting(fromD1(c.env.DB), ctx.tenantId, settings.enabled, Date.now())
        } catch {
          /* best-effort: a clínica continua a decidir */
        }
      }
      return c.json(settings)
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  /** DEC-234: configuração da confirmação de presença. Só a responsável (DEC-042). */
  app.get('/api/tenants/:tenantId/config/presence', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.config.write')
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      return c.json(
        await gw.getPresenceSettings(
          callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        ),
      )
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.patch('/api/tenants/:tenantId/config/presence', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.config.write')
      const body = await c.req
        .json<{ enabled?: unknown; responseMinutes?: unknown }>()
        .catch(() => null)
      if (!body || typeof body !== 'object') {
        throw new ValidationError('invalid_body', 'Corpo inválido')
      }
      const input: { enabled?: boolean; responseMinutes?: number } = {}
      if (body.enabled !== undefined) {
        if (typeof body.enabled !== 'boolean') {
          throw new ValidationError('invalid_presence_enabled', 'enabled deve ser verdadeiro ou falso')
        }
        input.enabled = body.enabled
      }
      if (body.responseMinutes !== undefined) {
        if (typeof body.responseMinutes !== 'number') {
          throw new ValidationError('invalid_presence_response', 'responseMinutes deve ser número')
        }
        input.responseMinutes = body.responseMinutes
      }
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      return c.json(
        await gw.updatePresenceSettings(
          callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
          input,
        ),
      )
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  /** DEC-205: chegou / não veio / limpar. */
  app.post(
    '/api/tenants/:tenantId/appointments/:appointmentId/attendance',
    ...tenant,
    async (c) => {
      try {
        const ctx = c.get('tenantContext')!
        requireClinicPermission(ctx, 'clinic.agenda.attendance')
        const body = await c.req.json<{ attendance?: 'arrived' | 'no_show' | null }>().catch(() => null)
        if (!body || !('attendance' in body)) {
          throw new ValidationError('missing_body', 'attendance é obrigatório')
        }
        if (
          body.attendance !== null
          && body.attendance !== 'arrived'
          && body.attendance !== 'no_show'
        ) {
          throw new ValidationError('invalid_attendance', 'Comparecimento inválido')
        }
        let restrictToProfessionalId: string | null = null
        if (ctx.role === 'professional') {
          const linked = await c.get('authServices').adminDb.get<{ resource_id: string }>(
            `SELECT resource_id FROM professional_logins
             WHERE tenant_id = ? AND clerk_user_id = ?`,
            ctx.tenantId,
            c.get('principal').clerkUserId,
          )
          if (!linked?.resource_id) {
            throw new ValidationError(
              'professional_login_missing',
              'A sua conta não está ligada a uma ficha de agenda',
            )
          }
          restrictToProfessionalId = linked.resource_id
        }
        const gw = await resolveGateway(c.env, ctx.tenantId, opts)
        const result = await gw.setAttendance(
          callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
          {
            appointmentId: c.req.param('appointmentId'),
            attendance: body.attendance,
            restrictToProfessionalId,
          },
        )
        return c.json(result)
      } catch (err) {
        return schedulingErrorResponse(c, err)
      }
    },
  )

  /**
   * DEC-202: a equipe envia o link «Abrir agenda» à cliente. Não marca nada: a cliente escolhe
   * e confirma na página (ADR-0018). Só com conversa e dentro da janela de 24 h.
   */
  // DEC-304: a equipe avisa a cliente sobre um horário (folha «Avisar sobre este horário»).
  app.post(
    '/api/tenants/:tenantId/appointments/:appointmentId/notice',
    ...tenant,
    async (c) => {
      try {
        const ctx = c.get('tenantContext')!
        requireClinicPermission(ctx, 'clinic.agenda.operate')
        const body = await c.req.json<{ clientRequestId?: string; kind?: string }>()
        if (!body.clientRequestId?.trim()) {
          throw new ValidationError('client_request_id_required', 'clientRequestId obrigatório')
        }
        if (body.kind !== 'reschedule_request' && body.kind !== 'talk') {
          throw new ValidationError('invalid_notice_kind', 'Motivo do aviso inválido')
        }
        const actor = c.get('principal').clerkUserId
        const gw = await resolveGateway(c.env, ctx.tenantId, opts)
        const result = await gw.sendAppointmentNotice(callerFromContext(ctx.tenantId, actor), {
          appointmentId: c.req.param('appointmentId'),
          kind: body.kind,
          clientRequestId: body.clientRequestId.trim(),
          actorClerkUserId: actor,
          actorDisplayName: await resolveOutboundAuthorDisplayName(c.env, actor, null),
        })
        return c.json(result, result.status === 'sent' ? 201 : 200)
      } catch (err) {
        return schedulingErrorResponse(c, err)
      }
    },
  )

  app.post('/api/tenants/:tenantId/client-web-links', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const body = await c.req.json<{
        conversationId?: string
        purpose?: string
        serviceId?: string | null
        appointmentId?: string | null
      }>()
      if (!body.conversationId?.trim()) {
        throw new ValidationError('missing_body', 'conversationId é obrigatório')
      }
      const purpose = body.purpose ?? 'home'
      if (
        purpose !== 'home' &&
        purpose !== 'agendar' &&
        purpose !== 'remarcar' &&
        purpose !== 'cancelar'
      ) {
        throw new ValidationError('missing_body', 'purpose inválido')
      }
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.sendClientWebLink(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        {
          conversationId: body.conversationId.trim(),
          purpose,
          serviceId: body.serviceId?.trim() || null,
          appointmentId: body.appointmentId?.trim() || null,
        },
      )
      return c.json(result, result.status === 'sent' ? 201 : 200)
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.post('/api/tenants/:tenantId/appointments', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const body = await c.req.json<{
        clientRequestId?: string
        serviceId?: string
        professionalId?: string
        roomResourceId?: string | null
        startsAt?: number
        contactLabel?: string | null
        contactId?: string | null
        conversationId?: string | null
        opportunityId?: string | null
        durationMinutes?: number | null
        zoneIds?: unknown
      }>()
      if (!body.clientRequestId?.trim()) {
        throw new ValidationError(
          'client_request_id_required',
          'clientRequestId obrigatório',
        )
      }
      if (!body.serviceId?.trim() || !body.professionalId?.trim()) {
        throw new ValidationError(
          'missing_body',
          'serviceId e professionalId são obrigatórios',
        )
      }
      if (!Number.isFinite(body.startsAt)) {
        throw new ValidationError('missing_body', 'startsAt é obrigatório')
      }
      const actor = c.get('principal').clerkUserId
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.confirmAppointment(
        callerFromContext(ctx.tenantId, actor),
        {
          clientRequestId: body.clientRequestId.trim(),
          serviceId: body.serviceId.trim(),
          professionalId: body.professionalId.trim(),
          roomResourceId: body.roomResourceId ?? null,
          startsAt: body.startsAt!,
          contactLabel: body.contactLabel ?? null,
          contactId: body.contactId ?? null,
          conversationId: body.conversationId ?? null,
          opportunityId: body.opportunityId ?? null,
          actorClerkUserId: actor,
          actorDisplayName: displayNameFromRole(ctx.role),
          appliedDurationMinutes:
            body.durationMinutes == null ? null : finiteNumber(body.durationMinutes, 'durationMinutes'),
          zoneIds: parseZoneIds(body.zoneIds),
          applyBookingLead: false,
        },
      )
      return c.json(
        {
          ...serializeAppointmentDetail(result.value),
          createdReservation: true as const,
          idempotentReplay: result.idempotentReplay,
        },
        result.idempotentReplay ? 200 : 201,
      )
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.post(
    '/api/tenants/:tenantId/appointments/:appointmentId/cancel',
    ...tenant,
    async (c) => {
      try {
        const ctx = c.get('tenantContext')!
        requireClinicPermission(ctx, 'clinic.agenda.operate')
        const body = await c.req.json<{
          clientRequestId?: string
          reason?: string
          expectedVersion?: number | null
          /** DEC-274(5): `false` = não avisar o contato. Por defeito avisa (DEC-095). */
          notifyContact?: boolean
        }>()
        if (!body.clientRequestId?.trim()) {
          throw new ValidationError(
            'client_request_id_required',
            'clientRequestId obrigatório',
          )
        }
        if (!body.reason?.trim()) {
          throw new ValidationError(
            'change_reason_required',
            'Motivo obrigatório (REQ-032)',
          )
        }
        const actor = c.get('principal').clerkUserId
        const gw = await resolveGateway(c.env, ctx.tenantId, opts)
        const result = await gw.cancelAppointment(
          callerFromContext(ctx.tenantId, actor),
          {
            clientRequestId: body.clientRequestId.trim(),
            appointmentId: c.req.param('appointmentId'),
            reason: body.reason.trim() as AppointmentChangeReason,
            actorClerkUserId: actor,
            expectedVersion: body.expectedVersion ?? null,
            skipCancelNotice: body.notifyContact === false,
            // DEC-304: fora da janela de 24 h o aviso sai pelo modelo.
            noticeByTemplate: body.notifyContact !== false,
            actorDisplayName: await resolveOutboundAuthorDisplayName(c.env, actor, null),
          },
        )
        return c.json({
          ...serializeAppointmentDetail(result.value),
          idempotentReplay: result.idempotentReplay,
          cancelNotice: result.cancelNotice ?? 'skipped',
        })
      } catch (err) {
        return schedulingErrorResponse(c, err)
      }
    },
  )

  app.post(
    '/api/tenants/:tenantId/appointments/:appointmentId/reschedule',
    ...tenant,
    async (c) => {
      try {
        const ctx = c.get('tenantContext')!
        requireClinicPermission(ctx, 'clinic.agenda.operate')
        const body = await c.req.json<{
          clientRequestId?: string
          reason?: string
          serviceId?: string
          professionalId?: string
          roomResourceId?: string | null
          startsAt?: number
          expectedVersion?: number | null
          zoneIds?: unknown
        }>()
        if (!body.clientRequestId?.trim()) {
          throw new ValidationError(
            'client_request_id_required',
            'clientRequestId obrigatório',
          )
        }
        if (!body.reason?.trim()) {
          throw new ValidationError(
            'change_reason_required',
            'Motivo obrigatório (REQ-032)',
          )
        }
        if (!body.professionalId?.trim() || !Number.isFinite(body.startsAt)) {
          throw new ValidationError(
            'missing_body',
            'professionalId e startsAt são obrigatórios',
          )
        }
        const actor = c.get('principal').clerkUserId
        const gw = await resolveGateway(c.env, ctx.tenantId, opts)
        const result = await gw.rescheduleAppointment(
          callerFromContext(ctx.tenantId, actor),
          {
            clientRequestId: body.clientRequestId.trim(),
            appointmentId: c.req.param('appointmentId'),
            reason: body.reason.trim() as AppointmentChangeReason,
            serviceId: body.serviceId?.trim(),
            professionalId: body.professionalId.trim(),
            roomResourceId: body.roomResourceId ?? null,
            startsAt: body.startsAt!,
            actorClerkUserId: actor,
            expectedVersion: body.expectedVersion ?? null,
            zoneIds: parseZoneIds(body.zoneIds),
            applyBookingLead: false,
            // DEC-304: fora da janela de 24 h o aviso sai pelo modelo.
            noticeByTemplate: true,
            actorDisplayName: await resolveOutboundAuthorDisplayName(c.env, actor, null),
          },
        )
        return c.json({
          ...serializeAppointmentDetail(result.value),
          idempotentReplay: result.idempotentReplay,
          rescheduleNotice: result.rescheduleNotice ?? 'skipped',
        })
      } catch (err) {
        return schedulingErrorResponse(c, err)
      }
    },
  )

  // ── Reserva por bloco ────────────────────────────────────────────────
  app.post('/api/tenants/:tenantId/holds/preview', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const body = await c.req.json<Record<string, unknown>>()
      const professionalId = typeof body.professionalId === 'string' ? body.professionalId.trim() : ''
      if (!professionalId) throw new ValidationError('missing_body', 'professionalId é obrigatório')
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.previewHold(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        {
          professionalId,
          windowStartsAt: finiteNumber(body.windowStartsAt, 'windowStartsAt'),
          windowEndsAt: finiteNumber(body.windowEndsAt, 'windowEndsAt'),
          durationMinutes: finiteNumber(body.durationMinutes, 'durationMinutes'),
        },
      )
      return c.json(result)
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.get('/api/tenants/:tenantId/holds', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const statusParam = c.req.query('status')?.trim()
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const holds = await gw.listHolds(
        callerFromContext(ctx.tenantId, c.get('principal').clerkUserId),
        {
          conversationId: c.req.query('conversationId')?.trim() || null,
          professionalId: c.req.query('professionalId')?.trim() || null,
          statuses: statusParam ? statusParam.split(',').map((x) => x.trim()) : null,
        },
      )
      return c.json({ holds: holds.map(serializeHold) })
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  app.post('/api/tenants/:tenantId/holds', ...tenant, async (c) => {
    try {
      const ctx = c.get('tenantContext')!
      requireClinicPermission(ctx, 'clinic.agenda.operate')
      const body = await c.req.json<Record<string, unknown>>()
      const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string).trim() : '')
      if (!str('clientRequestId')) {
        throw new ValidationError('client_request_id_required', 'clientRequestId obrigatório')
      }
      if (!str('conversationId') || !str('serviceId') || !str('professionalId')) {
        throw new ValidationError(
          'missing_body',
          'conversationId, serviceId e professionalId são obrigatórios',
        )
      }
      const actor = c.get('principal').clerkUserId
      const gw = await resolveGateway(c.env, ctx.tenantId, opts)
      const result = await gw.createHold(callerFromContext(ctx.tenantId, actor), {
        clientRequestId: str('clientRequestId'),
        conversationId: str('conversationId'),
        serviceId: str('serviceId'),
        professionalId: str('professionalId'),
        windowStartsAt: finiteNumber(body.windowStartsAt, 'windowStartsAt'),
        windowEndsAt: finiteNumber(body.windowEndsAt, 'windowEndsAt'),
        durationMinutes: finiteNumber(body.durationMinutes, 'durationMinutes'),
        startsAt: finiteNumber(body.startsAt, 'startsAt'),
        roomResourceId: typeof body.roomResourceId === 'string' ? body.roomResourceId : null,
        actorClerkUserId: actor,
        actorDisplayName: displayNameFromRole(ctx.role),
      })
      return c.json(
        {
          hold: serializeHold(result.value.hold),
          appointment: serializeAppointmentDetail(result.value.appointment),
          idempotentReplay: result.idempotentReplay === true,
        },
        result.idempotentReplay ? 200 : 201,
      )
    } catch (err) {
      return schedulingErrorResponse(c, err)
    }
  })

  return app
}
