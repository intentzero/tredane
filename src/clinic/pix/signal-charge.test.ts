import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { SimulatedPixAdapter } from '../../pix'
import {
  CLINIC_SCHEMA_VERSION,
  ValidationError,
  clinicWhatsapp,
  workerCaller,
} from '../index'
import { bootClinicDb } from '../test-db'
import {
  setWeeklyWindowsOp,
  upsertResourceOp,
  upsertServiceOp,
} from '../config'
import { upsertContact } from '../contacts'
import { createConversation } from '../inbox/conversations'
import { insertMessage } from '../inbox/messages'
import { SYNTHETIC_WHATSAPP_TEMPLATES, seedSyntheticWhatsappTemplates } from '../whatsapp/templates'
import {
  ensureOpenOpportunity,
  listOpportunitiesOp,
  moveOpportunityStageOp,
} from '../pipeline/operations'
import { queryAvailabilityOp, zonedCivilToUtc } from '../scheduling'
import {
  connectPixAccountOp,
  countAppointmentAllocations,
  createSignalChargeAndSendOp,
  confirmWithoutSignalOp,
  listConversationPixChargesOp,
  PIX_REMINDED_AUDIT_ACTION,
  PIX_REMINDER_COOLDOWN_MS,
  reconcileUncertainChargeOp,
  remindPixChargeOp,
  updatePixSignalSettingsOp,
} from './index'
import { createWooviSandboxFixture } from '../../pix'
import {
  chargeMessageSendInput,
} from './signal-charge'
import {
  renderWhatsappIntent,
  SIGNAL_TEMPLATE_POLICY_FALLBACK,
  signalTemplatePolicy,
} from '../whatsapp/render'

const TZ = 'America/Sao_Paulo'
const MONDAY = '2024-01-08'

async function seedSignalClinic(
  db: ReturnType<typeof bootClinicDb>['db'],
  clock: ReturnType<typeof createControllableClock>,
  options?: { connectWa?: boolean; inboundRecent?: boolean },
) {
  const tenantId = 'clinic-demo-a'
  const caller = workerCaller(tenantId, 'user_synth_owner_a')
  const room = upsertResourceOp(
    db,
    caller,
    { kind: 'room', name: 'Sala 2', category: 'Sala com laser' },
    clock,
  )
  const pro = upsertResourceOp(
    db,
    caller,
    { kind: 'professional', name: 'Dra. Paula Reis', homeRoomId: room.id },
    clock,
  )
  const svc = upsertServiceOp(
    db,
    caller,
    {
      name: 'Depilação a laser — pernas',
      durationMinutes: 60,
      bufferMinutes: 15,
      priceCents: 54_000,
      professionalIds: [pro.id],
      roomRequirement: { mode: 'rooms', resourceIds: [room.id] },
      requiresSignal: true,
      signalKind: 'fixed',
      signalFixedCents: 5_400,
    },
    clock,
  )
  // DEC-180: cobrança lê o sinal global (serviço só espelha).
  updatePixSignalSettingsOp(
    db,
    caller,
    {
      enabled: true,
      amountKind: 'fixed',
      fixedCents: 5_400,
      deadlineSeconds: 1800,
      policyKind: 'credit_next',
      creditWindowMinutes: 24 * 60,
      creditWindowHours: 24,
    },
    clock,
  )
  setWeeklyWindowsOp(
    db,
    caller,
    {
      resourceId: pro.id,
      windows: [{ dayOfWeek: 1, startMinute: 9 * 60, endMinute: 18 * 60 }],
    },
    clock,
  )
  setWeeklyWindowsOp(
    db,
    caller,
    {
      resourceId: room.id,
      windows: [{ dayOfWeek: 1, startMinute: 9 * 60, endMinute: 18 * 60 }],
    },
    clock,
  )

  const contact = upsertContact(
    db,
    {
      tenantId,
      channel: 'whatsapp', address: '5511999000011',
      displayName: 'Ana Silva',
    },
    clock,
  )
  const conversation = createConversation(
    db,
    { tenantId, contactId: contact.id },
    clock,
  )

  if (options?.connectWa !== false) {
    clinicWhatsapp.syncWhatsappChannel(
      db,
      tenantId,
      {
        status: 'connected',
        bindingId: 'bind_signal_test',
        phoneNumberId: 'pn_signal',
        wabaId: 'waba_signal',
        displayPhone: '+15550001111',
        action: 'channel_connected',
      },
      clock,
    )
    seedSyntheticWhatsappTemplates(db, tenantId, clock)
  }

  if (options?.inboundRecent !== false) {
    insertMessage(
      db,
      {
        tenantId,
        conversationId: conversation.id,
        direction: 'inbound',
        body: 'Oi, quero agendar',
        deliveryState: 'delivered',
        createdAt: clock.nowMs() - 60_000,
      },
      clock,
    )
  }

  const sandbox = await createWooviSandboxFixture()
  const appId = 'synth_signal_charge_app_001'
  sandbox.addValidAppId(appId)
  await connectPixAccountOp(
    db,
    caller,
    { appId, clerkUserId: 'user_synth_owner_a', environment: 'synthetic' },
    clock,
    {
      environment: 'synthetic',
      fetchImpl: sandbox.fetchImpl,
      baseUrl: sandbox.baseUrl,
      webhookPublicKeys: [sandbox.publicPem],
      sealKeys: {},
    },
  )

  const startsAt = zonedCivilToUtc(TZ, 2024, 1, 8, 14, 0)
  return {
    caller,
    tenantId,
    pro,
    room,
    svc,
    contact,
    conversation,
    startsAt,
    sandbox,
    appId,
  }
}

describe('sinal Pix na conversa sem reservar (#38)', () => {
  it('migra schema 11 com scheduling_intents e pix_charge_commands', () => {
    const { db, close } = bootClinicDb()
    try {
      expect(
        db.get<{ version: number }>(
          'SELECT version FROM clinic_schema_state WHERE id = 1',
        )?.version,
      ).toBe(CLINIC_SCHEMA_VERSION)
      expect(
        db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='scheduling_intents'`,
        )?.n,
      ).toBe(1)
      expect(
        db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='pix_charge_commands'`,
        )?.n,
      ).toBe(1)
    } finally {
      close()
    }
  })

  it('cria cobrança + mensagem e não aloca horário (AC-46)', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    const adapter = new SimulatedPixAdapter({
      clock: { now: () => new Date(clock.nowMs()) },
    })
    try {
      const ctx = await seedSignalClinic(db, clock)
      const beforeAlloc = countAppointmentAllocations(db, ctx.tenantId)
      const opportunity = ensureOpenOpportunity(
        db,
        {
          tenantId: ctx.tenantId,
          contactId: ctx.contact.id,
          conversationId: ctx.conversation.id,
        },
        clock,
      ).opportunity
      moveOpportunityStageOp(
        db,
        ctx.caller,
        {
          opportunityId: opportunity.id,
          toStage: 'em_atendimento',
          actorClerkUserId: 'user_synth_owner_a',
          actorDisplayName: 'Responsável',
        },
        clock,
      )

      const result = await createSignalChargeAndSendOp(
        db,
        ctx.caller,
        {
          clientRequestId: 'req-signal-1',
          conversationId: ctx.conversation.id,
          contactId: ctx.contact.id,
          serviceId: ctx.svc.id,
          professionalId: ctx.pro.id,
          roomResourceId: ctx.room.id,
          startsAt: ctx.startsAt,
          opportunityId: opportunity.id,
          actorClerkUserId: 'user_synth_owner_a',
        },
        clock,
        { adapter },
      )

      expect(result.idempotentReplay).toBe(false)
      expect(result.charge.status).toBe('awaiting_payment')
      expect(result.charge.providerCreateState).toBe('confirmed')
      expect(result.charge.amountCents).toBe(5_400)
      expect(result.charge.pixCopyPaste).toBeTruthy()
      expect(result.intent.status).toBe('awaiting_signal')
      expect(result.messageId).toBeTruthy()
      expect(result.whatsappSendError).toBeNull()
      expect(countAppointmentAllocations(db, ctx.tenantId)).toBe(beforeAlloc)

      const avail = queryAvailabilityOp(
        db,
        ctx.caller,
        {
          serviceId: ctx.svc.id,
          date: MONDAY,
          professionalId: ctx.pro.id,
        },
        clock,
      )
      expect(
        avail.slots.some(
          (s) =>
            s.startsAt === ctx.startsAt
            && s.professionalId === ctx.pro.id,
        ),
      ).toBe(true)

      const listed = listConversationPixChargesOp(
        db,
        ctx.caller,
        ctx.conversation.id,
        clock,
      )
      expect(listed).toHaveLength(1)
      expect(listed[0]?.id).toBe(result.charge.id)
      const board = listOpportunitiesOp(
        db,
        ctx.caller,
        { stage: 'em_atendimento' },
        clock,
      )
      expect(board.items.find((item) => item.id === opportunity.id)).toMatchObject({
        stage: 'em_atendimento',
        hasPendingPix: true,
      })
      expect(
        db.get<{ stage: string }>(
          `SELECT stage FROM opportunities WHERE tenant_id = ? AND id = ?`,
          ctx.tenantId,
          opportunity.id,
        )?.stage,
      ).toBe('em_atendimento')
    } finally {
      close()
    }
  })

  it('mesmo clientRequestId não duplica cobrança', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    const adapter = new SimulatedPixAdapter({
      clock: { now: () => new Date(clock.nowMs()) },
    })
    try {
      const ctx = await seedSignalClinic(db, clock)
      const input = {
        clientRequestId: 'req-signal-idem',
        conversationId: ctx.conversation.id,
        contactId: ctx.contact.id,
        serviceId: ctx.svc.id,
        professionalId: ctx.pro.id,
        roomResourceId: ctx.room.id,
        startsAt: ctx.startsAt,
        actorClerkUserId: 'user_synth_owner_a',
      }
      const first = await createSignalChargeAndSendOp(
        db,
        ctx.caller,
        input,
        clock,
        { adapter },
      )
      const second = await createSignalChargeAndSendOp(
        db,
        ctx.caller,
        input,
        clock,
        { adapter },
      )
      expect(second.idempotentReplay).toBe(true)
      expect(second.charge.id).toBe(first.charge.id)
      expect(
        db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM pix_charges WHERE tenant_id = ?`,
          ctx.tenantId,
        )?.n,
      ).toBe(1)
      const found = await adapter.findChargeByIdempotencyKey('req-signal-idem')
      expect(found.ok).toBe(true)
    } finally {
      close()
    }
  })

  it('timeout/uncertain fica reconciliável sem nova cobrança cega', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    const adapter = new SimulatedPixAdapter({
      clock: { now: () => new Date(clock.nowMs()) },
      uncertainNextCreate: true,
    })
    try {
      const ctx = await seedSignalClinic(db, clock)
      const result = await createSignalChargeAndSendOp(
        db,
        ctx.caller,
        {
          clientRequestId: 'req-uncertain-1',
          conversationId: ctx.conversation.id,
          contactId: ctx.contact.id,
          serviceId: ctx.svc.id,
          professionalId: ctx.pro.id,
          roomResourceId: ctx.room.id,
          startsAt: ctx.startsAt,
          actorClerkUserId: 'user_synth_owner_a',
        },
        clock,
        { adapter },
      )
      expect(result.charge.providerCreateState).toBe('uncertain')
      expect(result.messageId).toBeNull()

      const reconciled = await reconcileUncertainChargeOp(
        db,
        ctx.caller,
        result.charge.id,
        clock,
        {
          adapter,
          findByIdempotencyKey: (key) => adapter.findChargeByIdempotencyKey(key),
        },
      )
      expect(reconciled.charge.providerCreateState).toBe('confirmed')
      expect(reconciled.charge.providerChargeId).toBeTruthy()
      const found = await adapter.findChargeByIdempotencyKey('req-uncertain-1')
      expect(found.ok).toBe(true)
    } finally {
      close()
    }
  })

  it('fora da janela 24h usa template tredane_cobranca_sinal_pix', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    const adapter = new SimulatedPixAdapter({
      clock: { now: () => new Date(clock.nowMs()) },
    })
    try {
      const ctx = await seedSignalClinic(db, clock, { inboundRecent: false })
      // inbound antigo (>24h)
      insertMessage(
        db,
        {
          tenantId: ctx.tenantId,
          conversationId: ctx.conversation.id,
          direction: 'inbound',
          body: 'mensagem antiga',
          deliveryState: 'delivered',
          createdAt: clock.nowMs() - 25 * 60 * 60 * 1000,
        },
        clock,
      )

      const result = await createSignalChargeAndSendOp(
        db,
        ctx.caller,
        {
          clientRequestId: 'req-tpl-1',
          conversationId: ctx.conversation.id,
          contactId: ctx.contact.id,
          serviceId: ctx.svc.id,
          professionalId: ctx.pro.id,
          roomResourceId: ctx.room.id,
          startsAt: ctx.startsAt,
          actorClerkUserId: 'user_synth_owner_a',
        },
        clock,
        { adapter },
      )
      expect(result.messageId).toBeTruthy()
      const outbound = db.get<{ template_name: string; kind: string }>(
        `SELECT template_name, kind FROM outbound_messages WHERE tenant_id = ? AND message_id = ?`,
        ctx.tenantId,
        result.messageId,
      )
      expect(outbound?.kind).toBe('template')
      expect(outbound?.template_name).toBe('tredane_cobranca_sinal_pix')
    } finally {
      close()
    }
  })

  it('falha WhatsApp não cancela nem duplica cobrança', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    const adapter = new SimulatedPixAdapter({
      clock: { now: () => new Date(clock.nowMs()) },
    })
    try {
      const ctx = await seedSignalClinic(db, clock, { connectWa: false })
      const result = await createSignalChargeAndSendOp(
        db,
        ctx.caller,
        {
          clientRequestId: 'req-wa-fail',
          conversationId: ctx.conversation.id,
          contactId: ctx.contact.id,
          serviceId: ctx.svc.id,
          professionalId: ctx.pro.id,
          roomResourceId: ctx.room.id,
          startsAt: ctx.startsAt,
          actorClerkUserId: 'user_synth_owner_a',
        },
        clock,
        { adapter },
      )
      expect(result.charge.status).toBe('awaiting_payment')
      expect(result.charge.providerCreateState).toBe('confirmed')
      expect(result.whatsappSendError).toMatch(/WhatsApp/i)
      expect(result.messageId).toBeNull()
      expect(
        db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM pix_charges WHERE tenant_id = ?`,
          ctx.tenantId,
        )?.n,
      ).toBe(1)
    } finally {
      close()
    }
  })

  it('Confirmar sem sinal exige motivo e confirma com alocação (AC-51)', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    const adapter = new SimulatedPixAdapter({
      clock: { now: () => new Date(clock.nowMs()) },
    })
    try {
      const ctx = await seedSignalClinic(db, clock)

      await expect(
        confirmWithoutSignalOp(
          db,
          ctx.caller,
          {
            clientRequestId: 'req-waive-bad',
            conversationId: ctx.conversation.id,
            contactId: ctx.contact.id,
            serviceId: ctx.svc.id,
            professionalId: ctx.pro.id,
            roomResourceId: ctx.room.id,
            startsAt: ctx.startsAt,
            waiveReason: '   ',
            actorClerkUserId: 'user_synth_owner_a',
          },
          clock,
          { adapter },
        ),
      ).rejects.toBeInstanceOf(ValidationError)

      // Cobrança prévia aberta — deve ser cancelada ao confirmar sem sinal
      const charged = await createSignalChargeAndSendOp(
        db,
        ctx.caller,
        {
          clientRequestId: 'req-before-waive',
          conversationId: ctx.conversation.id,
          contactId: ctx.contact.id,
          serviceId: ctx.svc.id,
          professionalId: ctx.pro.id,
          roomResourceId: ctx.room.id,
          startsAt: ctx.startsAt,
          actorClerkUserId: 'user_synth_owner_a',
        },
        clock,
        { adapter },
      )
      expect(countAppointmentAllocations(db, ctx.tenantId)).toBe(0)

      const waived = await confirmWithoutSignalOp(
        db,
        ctx.caller,
        {
          clientRequestId: 'req-waive-ok',
          conversationId: ctx.conversation.id,
          contactId: ctx.contact.id,
          serviceId: ctx.svc.id,
          professionalId: ctx.pro.id,
          roomResourceId: ctx.room.id,
          startsAt: ctx.startsAt,
          waiveReason: 'Cliente preferiu pagar na clínica',
          actorClerkUserId: 'user_synth_owner_a',
          supersedeChargeId: charged.charge.id,
        },
        clock,
        { adapter },
      )
      expect(waived.appointmentId).toBeTruthy()
      expect(waived.supersededChargeId).toBe(charged.charge.id)
      expect(waived.intent?.status).toBe('waived')
      expect(waived.intent?.waivedReason).toMatch(/preferiu/)
      expect(countAppointmentAllocations(db, ctx.tenantId)).toBeGreaterThan(0)

      const after = listConversationPixChargesOp(
        db,
        ctx.caller,
        ctx.conversation.id,
        clock,
      )
      expect(after[0]?.status).toBe('cancelled')
    } finally {
      close()
    }
  })
})

describe('Lembrar a cobrança da fila do Início (DEC-271(a))', () => {
  async function chargeFor(
    db: ReturnType<typeof bootClinicDb>['db'],
    clock: ReturnType<typeof createControllableClock>,
    options?: { inboundRecent?: boolean },
  ) {
    const adapter = new SimulatedPixAdapter({ clock: { now: () => new Date(clock.nowMs()) } })
    const ctx = await seedSignalClinic(db, clock, options)
    const created = await createSignalChargeAndSendOp(
      db,
      ctx.caller,
      {
        clientRequestId: 'req-remind-1',
        conversationId: ctx.conversation.id,
        contactId: ctx.contact.id,
        serviceId: ctx.svc.id,
        professionalId: ctx.pro.id,
        roomResourceId: ctx.room.id,
        startsAt: ctx.startsAt,
        actorClerkUserId: 'user_synth_owner_a',
      },
      clock,
      { adapter },
    )
    return { ctx, charge: created.charge, firstMessageId: created.messageId }
  }

  function outboundBodies(db: ReturnType<typeof bootClinicDb>['db'], conversationId: string) {
    return db
      .all<{ id: string; body: string }>(
        `SELECT id, body FROM messages WHERE conversation_id = ? AND direction = 'outbound' ORDER BY created_at, id`,
        conversationId,
      )
  }

  it('reenvia a mesma cobrança, com o mesmo código e o prazo em hora, sem cobrança nova', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    try {
      const { ctx, charge } = await chargeFor(db, clock)
      clock.advance(5 * 60_000)
      const res = remindPixChargeOp(db, ctx.caller, { chargeId: charge.id }, clock)
      expect(res.viaTemplate).toBe(false)
      const bodies = outboundBodies(db, ctx.conversation.id)
      expect(bodies).toHaveLength(2)
      expect(bodies[1]!.body).toContain(charge.pixCopyPaste!)
      expect(bodies[1]!.body).toMatch(/Prazo para pagar: até \d{1,2}h(\d{2})?\./)
      expect(
        db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM pix_charges WHERE tenant_id = ?`, ctx.tenantId)?.n,
      ).toBe(1)
      expect(
        db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM operational_audit WHERE action = ? AND object_id = ?`,
          PIX_REMINDED_AUDIT_ACTION,
          charge.id,
        )?.n,
      ).toBe(1)
    } finally {
      close()
    }
  })

  it('um lembrete a cada 10 min; depois do prazo ou pago, recusa', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    try {
      const { ctx, charge } = await chargeFor(db, clock)
      remindPixChargeOp(db, ctx.caller, { chargeId: charge.id }, clock)
      clock.advance(60_000)
      expect(() => remindPixChargeOp(db, ctx.caller, { chargeId: charge.id }, clock)).toThrow(
        expect.objectContaining({ code: 'reminder_too_soon' }),
      )
      clock.advance(PIX_REMINDER_COOLDOWN_MS)
      remindPixChargeOp(db, ctx.caller, { chargeId: charge.id }, clock)
      expect(outboundBodies(db, ctx.conversation.id)).toHaveLength(3)

      clock.advance(60 * 60_000) // o prazo era de 30 min
      expect(() => remindPixChargeOp(db, ctx.caller, { chargeId: charge.id }, clock)).toThrow(
        expect.objectContaining({ code: 'charge_expired' }),
      )
    } finally {
      close()
    }
  })

  it('com a janela de 24 h fechada sai o modelo da cobrança', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    try {
      const { ctx, charge } = await chargeFor(db, clock, { inboundRecent: false })
      clock.advance(11 * 60_000)
      const res = remindPixChargeOp(db, ctx.caller, { chargeId: charge.id }, clock)
      expect(res.viaTemplate).toBe(true)
    } finally {
      close()
    }
  })

  it('não lembra a cobrança de outra clínica', async () => {
    const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 0, 0))
    const { db, close } = bootClinicDb({ clock })
    try {
      const { charge } = await chargeFor(db, clock)
      expect(() =>
        remindPixChargeOp(db, workerCaller('outra-clinica', 'user_synth_owner_a'), { chargeId: charge.id }, clock),
      ).toThrow()
    } finally {
      close()
    }
  })
})

describe('modelo do sinal fora da janela (DEC-311)', () => {
  const base = {
    conversationId: 'conv_1',
    clientRequestId: 'req_1',
    contactName: 'Ana',
    serviceName: 'Limpeza de pele',
    totalLabel: null,
    slotLabel: 'sexta, 20/03 às 14h30',
    amountLabel: 'R$ 50,00',
    deadlineLabel: 'até 15h30',
    pixCopyPaste: '00020101021226830014br.gov.bcb.pix2561exemplo',
    authorClerkUserId: 'user_1',
    authorDisplayName: 'Atendente',
  }
  const paramsOf = (input: Partial<Parameters<typeof chargeMessageSendInput>[0]>) => {
    const out = chargeMessageSendInput({ ...base, clinicName: null, policy: '', ...input })
    const rendered = renderWhatsappIntent(out.intent, { windowOpen: false })
    if (!rendered.template) throw new Error('esperava modelo')
    return rendered.template.params
  }

  it('leva o nome da clínica, não a palavra genérica', () => {
    expect(paramsOf({ clinicName: 'Clínica Aurora' }).nome_clinica).toBe('Clínica Aurora')
    expect(paramsOf({ clinicName: '  ' }).nome_clinica).toBe('clínica')
  })

  it('o texto livre também leva o nome da clínica', () => {
    const out = chargeMessageSendInput({
      ...base,
      clinicName: 'Clínica Aurora',
      policy: '',
    })
    expect(renderWhatsappIntent(out.intent, { windowOpen: true }).body).toContain('na Clínica Aurora')
  })

  it('a política vai numa linha, sem pontuação final', () => {
    const p = paramsOf({ policy: 'Cancelamento até 24 h antes:\ndevolvemos o sinal.\n\n' })
    expect(p.politica_cancelamento).toBe('Cancelamento até 24 h antes: devolvemos o sinal')
  })

  it('política vazia ou longa demais usa a frase de reserva, nunca corta a regra', () => {
    expect(paramsOf({ policy: ' \n ' }).politica_cancelamento).toBe(SIGNAL_TEMPLATE_POLICY_FALLBACK)
    expect(paramsOf({ policy: 'x'.repeat(900) }).politica_cancelamento).toBe(
      SIGNAL_TEMPLATE_POLICY_FALLBACK,
    )
  })

  it('cada variável do catálogo tem valor e nenhuma tem quebra de linha', () => {
    const tpl = SYNTHETIC_WHATSAPP_TEMPLATES.find((t) => t.name === 'tredane_cobranca_sinal_pix')!
    const p = paramsOf({ clinicName: 'Clínica Aurora', policy: 'Linha 1\nLinha 2' })
    for (const key of tpl.paramKeys) {
      expect(p[key]?.trim(), key).toBeTruthy()
      expect(p[key], key).not.toMatch(/[\n\t]| {4}/)
    }
    expect(signalTemplatePolicy('Regra curta.', p)).toBe('Regra curta')
  })
})
