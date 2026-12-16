/**
 * S4 (#175): envio interactive da proposta, resultados determinísticos, H7, botões.
 * Dados fictícios; Meta sintético; sem AI_AUTOBOOK nem envio real.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import {
  CLINIC_SCHEMA_VERSION,
  PENDING_COMMUNICATION_ALERT_MS,
  PROPOSAL_SEND_CLIENT_REQUEST_PREFIX,
} from '../constants'
import {
  replaceServiceZonesOp,
  setAiProfileOp,
  setWeeklyWindowsOp,
  upsertResourceOp,
  upsertServiceOp,
} from '../config'
import { OPEN_MAP_CTA_TEXT } from '../ai/location-map-offer'
import { BOOKED_DOUBT_FALLBACK } from './render'
import { upsertContact } from '../contacts'
import { queueCaller, workerCaller } from '../index'
import { conversationNeedsPerson, createConversation } from '../inbox/conversations'
import { insertMessage } from '../inbox/messages'
import { clinicInbox, clinicWhatsapp } from '../index'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from '../whatsapp/channel'
import {
  createProposal,
  evaluateProposalAuthorization,
  getProposal,
  handleProposalButtonClick,
  markProposalConfirmed,
  markProposalSent,
  parseProposalButtonId,
  proposalButtonId,
  proposalBookedMapUrl,
  renderProposalInteractive,
  renderProposalResultBody,
  sendProposalResultMessageOp,
  sendProposalToWhatsAppOp,
  sweepPendingCommunicationAlerts,
  listOpenPendingCommunicationsForConversation,
  resolveSupersededProposalSendPendings,
  reconcileProposalOutboundSend,
  reconcileProposalResultOutboundSend,
} from './index'
import { parseWhatsappWebhookPayload } from '../../whatsapp/webhook-parse'

const T0 = Date.UTC(2026, 9, 29, 15, 0)

function seed(tenantId = 'clinic-demo-s4-a') {
  const clock = createControllableClock(T0)
  const boot = bootClinicDb({ clock })
  const { db } = boot
  const caller = workerCaller(tenantId, 'user_synth_owner_a')
  syncWhatsappChannel(
    db,
    tenantId,
    {
      status: 'connected',
      bindingId: 'bind_s4',
      phoneNumberId: 'pn_s4',
      wabaId: 'waba_s4',
      displayPhone: '+5511999000000',
      displayName: 'Clínica S4',
      action: 'channel_connected',
    },
    clock,
  )
  clinicWhatsapp.seedSyntheticWhatsappTemplates(db, tenantId, clock)
  const room = upsertResourceOp(db, caller, { kind: 'room', name: 'Sala 1' }, clock)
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
      name: 'Limpeza de pele',
      durationMinutes: 60,
      bufferMinutes: 15,
      priceCents: 18_000,
      professionalIds: [pro.id],
      roomRequirement: { mode: 'none' },
    },
    clock,
  )
  setWeeklyWindowsOp(
    db,
    caller,
    {
      resourceId: pro.id,
      // Mon–Fri — T0 é quinta; proposta traz sempre «Falar com a equipe» (item 6).
      windows: [1, 2, 3, 4, 5].map((d) => ({
        dayOfWeek: d,
        startMinute: 9 * 60,
        endMinute: 18 * 60,
      })),
    },
    clock,
  )
  setAiProfileOp(db, caller, { googleBusinessUrl: 'https://maps.app.goo.gl/clinica-teste' }, clock)
  const contact = upsertContact(
    db,
    { tenantId, channel: 'whatsapp', address: '5511999000202', displayName: 'Ana Silva' },
    clock,
  )
  const conversation = createConversation(
    db,
    { tenantId, contactId: contact.id, status: 'open' },
    clock,
  )
  // Abre janela 24 h.
  insertMessage(
    db,
    {
      tenantId,
      conversationId: conversation.id,
      direction: 'inbound',
      body: 'Oi, quero horário',
      externalMessageId: 'wamid.in_s4_1',
      deliveryState: 'received',
      authorClerkUserId: null,
      authorDisplayName: null,
      createdAt: clock.nowMs(),
    },
    clock,
  )
  const startsAt = T0 + 24 * 60 * 60 * 1000
  return { ...boot, clock, caller, tenantId, pro, svc, contact, conversation, startsAt }
}

/** Simula aceitação Meta sem Graph — aplica resultado + reconcile S4. */
function simulateMetaAccepted(
  db: ReturnType<typeof bootClinicDb>['db'],
  tenantId: string,
  clock: ReturnType<typeof createControllableClock>,
  clientRequestId: string,
) {
  const outbound = clinicInbox.findOutboundByClientRequestId(db, tenantId, clientRequestId)
  if (!outbound?.outboxEventId) throw new Error('outbound_missing')
  clinicInbox.applyOutboundSendResultOp(
    db,
    queueCaller(tenantId),
    {
      outboundId: outbound.id,
      outboxEventId: outbound.outboxEventId,
      idempotencyKey: `channel.send:${clientRequestId}`,
      outcome: 'succeeded',
      providerMessageId: `wamid.synth_${clientRequestId.slice(-12)}`,
    },
    clock,
  )
  const fresh = clinicInbox.findOutboundByClientRequestId(db, tenantId, clientRequestId)!
  reconcileProposalOutboundSend(db, tenantId, fresh, 'succeeded', clock)
  reconcileProposalResultOutboundSend(db, tenantId, fresh, 'succeeded', clock)
}

describe('S4: schema', () => {
  it('migração 29 sobe CLINIC_SCHEMA_VERSION e cria pending_communications', () => {
    const { db, close } = bootClinicDb()
    try {
      expect(CLINIC_SCHEMA_VERSION).toBeGreaterThanOrEqual(29)
      const state = db.get<{ version: number; status: string }>(
        'SELECT version, status FROM clinic_schema_state WHERE id = 1',
      )
      expect(state).toEqual({ version: CLINIC_SCHEMA_VERSION, status: 'ready' })
      const kind = db.get<{ sql: string }>(
        `SELECT sql FROM sqlite_master WHERE type='table' AND name='outbound_messages'`,
      )
      expect(kind?.sql).toContain('interactive')
      const pending = db.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name='pending_communications'`,
      )
      expect(pending?.name).toBe('pending_communications')
    } finally {
      close()
    }
  })
})

describe('S4: render determinístico', () => {
  it('corpo e botões vêm do snapshot; ids amarram versão', () => {
    const s = seed()
    try {
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: s.svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt,
        },
        s.clock,
      )
      const rendered = renderProposalInteractive(proposal)
      expect(rendered.body).toContain('Limpeza de pele')
      // DEC-211 opção B: URL do mapa não entra no corpo (CTA no Agendado).
      expect(rendered.body).not.toMatch(/Local:|maps\.|https:\/\//i)
      expect(proposalBookedMapUrl(proposal)).toContain('maps.app.goo.gl/clinica-teste')
      expect(rendered.body).not.toMatch(/Beneficiár/)
      expect(rendered.body).not.toMatch(/LLM|sugestão livre/i)
      // Relógio local da clínica; IANA fica só no snapshot interno.
      expect(rendered.body).toMatch(/Fica assim:.*\d{2}:\d{2}/)
      expect(rendered.body).toMatch(/Posso confirmar\?/)
      expect(rendered.body).not.toMatch(/Válida até/i)
      expect(rendered.body).not.toContain('America/Sao_Paulo')
      expect(rendered.body).not.toMatch(/\([A-Za-z]+\/[A-Za-z_]+\)/)
      expect(renderProposalResultBody(proposal, 'booked')).not.toContain('America/Sao_Paulo')
      expect(rendered.buttons).toHaveLength(3)
      expect(rendered.buttons[2]!.title).toBe('Falar com a equipe')
      expect(rendered.buttons[0]!.title).toBe('Confirmar')
      expect(rendered.buttons[1]!.title).toBe('Alterar detalhes')
      expect(rendered.buttons[0]!.id).toBe(proposalButtonId(proposal.id, 1, 'confirm'))
      expect(parseProposalButtonId(rendered.buttons[1]!.id)).toEqual({
        proposalId: proposal.id,
        version: 1,
        action: 'alter',
      })
    } finally {
      s.close()
    }
  })

  it('proposta e Agendado: morada se houver; sem sala nem intervalo (DEC-090)', () => {
    const s = seed()
    try {
      const room = upsertResourceOp(s.db, s.caller, { kind: 'room', name: 'Sala Depilação', category: 'Sala' }, s.clock)
      const svc = upsertServiceOp(
        s.db,
        s.caller,
        {
          name: 'Depilação',
          durationMinutes: 15,
          bufferMinutes: 15,
          priceCents: 5000,
          professionalIds: [s.pro.id],
          roomRequirement: { mode: 'rooms', resourceIds: [room.id] },
        },
        s.clock,
      )
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt,
        },
        s.clock,
      )
      const rendered = renderProposalInteractive(proposal, s.db)
      // DEC-211 opção B: sem URL cru no corpo da proposta (mapa no Agendado via CTA).
      expect(rendered.body).not.toMatch(/Local:/)
      expect(rendered.body).not.toContain('maps.app.goo.gl')
      expect(rendered.body).toMatch(/R\$ 50,00/)
      expect(rendered.body).not.toMatch(/Sala:/i)
      expect(rendered.body).not.toContain('Sala Depilação')
      expect(rendered.body).not.toMatch(/Intervalo:/i)
      expect(rendered.body).not.toMatch(/ocupa a agenda|15 min depois/i)

      const booked = renderProposalResultBody(proposal, 'booked')
      expect(booked).toMatch(/^Agendado:/)
      // DEC-174: curto — weekday DD/MM + só início; sem ano/fim/«feira»/dúvida (follow-up segue).
      // DEC-211 opção B: sem «Local: <url>» no corpo (CTA «Abrir mapa» no envio).
      expect(booked).toBe(
        'Agendado: Depilação · sexta 30/10 às 12:00 com Dra. Paula Reis. Total: R$ 50,00.',
      )
      expect(booked).not.toMatch(/Local:|maps\.|https:\/\//i)
      expect(proposalBookedMapUrl(proposal)).toBe('https://maps.app.goo.gl/clinica-teste')
      expect(booked).not.toMatch(/feira|novembro|2026|–\s*\d{2}:\d{2}|Qualquer dúvida/i)
      expect(booked).not.toContain('Sala Depilação')
      expect(booked).not.toMatch(/intervalo|buffer/i)
      expect(booked).not.toContain('America/Sao_Paulo')
      expect(booked).not.toMatch(/\([A-Za-z]+\/[A-Za-z_]+\)/)
      expect(rendered.body).not.toContain('America/Sao_Paulo')

      setAiProfileOp(s.db, s.caller, { googleBusinessUrl: '' }, s.clock)
      const bare = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt + 3_600_000,
        },
        s.clock,
      )
      expect(bare.clinicLocationText).toBe('')
      expect(proposalBookedMapUrl(bare)).toBeNull()
      expect(renderProposalInteractive(bare, s.db).body).not.toMatch(/^Local:/m)
      expect(renderProposalResultBody(bare, 'booked')).not.toMatch(/Local:/)
      expect(renderProposalResultBody(bare, 'booked', { omitDoubtFallback: false })).toMatch(
        new RegExp(`${BOOKED_DOUBT_FALLBACK.replace(/\./g, '\\.')}$`),
      )
    } finally {
      s.close()
    }
  })

  it('Agendado (DEC-174): variante no rótulo zoneLabel e forma curta', () => {
    const s = seed()
    try {
      const svc = upsertServiceOp(
        s.db,
        s.caller,
        {
          name: 'Massagem',
          durationMinutes: 60,
          bufferMinutes: 0,
          priceCents: 20_000,
          professionalIds: [s.pro.id],
          roomRequirement: { mode: 'none' },
          variantKind: 'tipo',
          variantKindPlural: 'tipos',
        },
        s.clock,
      )
      const zones = replaceServiceZonesOp(
        s.db,
        s.caller,
        svc.id,
        [{ name: 'relaxante', durationMinutes: 60, priceCents: 20_000, audience: 'ambos' }],
        s.clock,
      )
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt,
          zoneIds: [zones[0]!.id],
        },
        s.clock,
      )
      const snaps = [
        {
          name: 'relaxante',
          audience: 'ambos' as const,
          durationMinutes: 60,
          priceCents: 20_000,
        },
      ]
      const booked = renderProposalResultBody(proposal, 'booked', { zones: snaps })
      expect(booked).toBe(
        'Agendado: Massagem · relaxante · sexta 30/10 às 12:00 com Dra. Paula Reis. Valores: relaxante R$ 200,00. Total: R$ 200,00.',
      )
      expect(booked).not.toMatch(/Local:|https:\/\//i)
      expect(proposalBookedMapUrl(proposal)).toBe('https://maps.app.goo.gl/clinica-teste')
      expect(booked).not.toContain(BOOKED_DOUBT_FALLBACK)
    } finally {
      s.close()
    }
  })
})

describe('S4: envio WhatsApp', () => {
  it('enfileira interactive, marca enviada após Meta e regista provider message id', async () => {
    const s = seed()
    try {
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: s.svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt,
        },
        s.clock,
      )
      const queued = sendProposalToWhatsAppOp(
        s.db,
        s.caller,
        { proposalId: proposal.id },
        s.clock,
      )
      expect(queued.status).toBe('queued')
      if (queued.status !== 'queued') return
      expect(queued.outbound.kind).toBe('interactive')
      expect(queued.outbound.clientRequestId.startsWith(PROPOSAL_SEND_CLIENT_REQUEST_PREFIX)).toBe(
        true,
      )
      expect(queued.outbound.interactiveButtons).toHaveLength(3)
      expect(getProposal(s.db, s.tenantId, proposal.id)?.state).toBe('enviada')
      expect(getProposal(s.db, s.tenantId, proposal.id)?.expiresAt).toBe(
        s.clock.nowMs() + 30 * 60 * 1000,
      )

      simulateMetaAccepted(s.db, s.tenantId, s.clock, queued.outbound.clientRequestId)
      const sent = getProposal(s.db, s.tenantId, proposal.id)!
      expect(sent.state).toBe('enviada')
      expect(sent.sendOutboundId).toBe(queued.outbound.id)
      expect(sent.sendProviderMessageId).toMatch(/^wamid\./)
      expect(sent.expiresAt).toBe(s.clock.nowMs() + 30 * 60 * 1000)

      const auth = evaluateProposalAuthorization(
        s.db,
        {
          tenantId: s.tenantId,
          proposalId: proposal.id,
          contactId: s.contact.id,
          conversationId: s.conversation.id,
        },
        s.clock,
      )
      expect(auth.allowed).toBe(true)
    } finally {
      s.close()
    }
  })

  it('janela fechada → handoff à equipe sem envio irregular', () => {
    const s = seed()
    try {
      // Fecha a janela avançando o relógio > 24 h sem novo inbound.
      s.clock.advance(25 * 60 * 60 * 1000)
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: s.svc.id,
          professionalId: s.pro.id,
          startsAt: s.clock.nowMs() + 48 * 60 * 60 * 1000,
        },
        s.clock,
      )
      const result = sendProposalToWhatsAppOp(
        s.db,
        s.caller,
        { proposalId: proposal.id },
        s.clock,
      )
      expect(result.status).toBe('handed_off_closed_window')
      if (result.status !== 'handed_off_closed_window') return
      expect(result.systemMessage.body).toMatch(/janela/i)
      const sends = s.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM outbound_messages WHERE tenant_id = ? AND kind = 'interactive'`,
        s.tenantId,
      )
      expect(sends?.n).toBe(0)
      const pending = s.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM pending_communications
         WHERE tenant_id = ? AND proposal_id = ? AND kind = 'proposal_send' AND status = 'open'`,
        s.tenantId,
        proposal.id,
      )
      expect(pending?.n).toBe(1)
    } finally {
      s.close()
    }
  })

  it('clientRequestId idempotente não duplica outbound', () => {
    const s = seed()
    try {
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: s.svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt,
        },
        s.clock,
      )
      const a = sendProposalToWhatsAppOp(s.db, s.caller, { proposalId: proposal.id }, s.clock)
      const b = sendProposalToWhatsAppOp(s.db, s.caller, { proposalId: proposal.id }, s.clock)
      expect(a.status).toBe('queued')
      expect(b.status).toBe('already_sent')
      if (a.status !== 'queued') return
      expect(getProposal(s.db, s.tenantId, proposal.id)?.state).toBe('enviada')
      const n = s.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM outbound_messages WHERE tenant_id = ?`,
        s.tenantId,
      )
      expect(n?.n).toBe(1)
    } finally {
      s.close()
    }
  })
})

describe('S4: botões e resultado', () => {
  it('Alterar detalhes invalida proposta sem cancelar compromisso (reoffer IA)', () => {
    const s = seed()
    try {
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: s.svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt,
        },
        s.clock,
      )
      // Simula enviada.
      markProposalSent(s.db, s.tenantId, proposal.id, s.clock)
      const click = handleProposalButtonClick(
        s.db,
        {
          tenantId: s.tenantId,
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          buttonId: proposalButtonId(proposal.id, 1, 'alter'),
          buttonTitle: 'Alterar detalhes',
        },
        s.clock,
      )
      expect(click.handled).toBe(true)
      if (!('action' in click) || click.action !== 'alter' || !('reoffer' in click)) return
      expect(click.cancelledExistingAppointment).toBe(false)
      expect(click.reoffer).toBe(true)
      expect(click.proposal.state).toBe('substituida')
      const appts = s.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM appointments`)
      expect(appts?.n).toBe(0)
      const sys = s.db.get<{ body: string }>(
        `SELECT body FROM messages WHERE tenant_id = ? AND direction = 'system' ORDER BY created_at DESC LIMIT 1`,
        s.tenantId,
      )
      expect(sys?.body).toMatch(/alterar a proposta/i)
      expect(click.outbox.some((row) => row.type === 'channel.send')).toBe(false)
    } finally {
      s.close()
    }
  })

  it('Confirmar só devolve handoff (book/Pix ficam em executeProposalConfirmOp)', () => {
    const s = seed()
    try {
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: s.svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt,
        },
        s.clock,
      )
      markProposalSent(s.db, s.tenantId, proposal.id, s.clock)
      const click = handleProposalButtonClick(
        s.db,
        {
          tenantId: s.tenantId,
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          buttonId: proposalButtonId(proposal.id, 1, 'confirm'),
        },
        s.clock,
      )
      expect(click.handled).toBe(true)
      if (!('action' in click) || click.action !== 'confirm' || !('handoff' in click)) return
      expect(click.handoff.s5Todo).toBe('confirmAppointment_or_pix_signal')
      expect(click.handoff.authorization.allowed).toBe(true)
      expect(s.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM appointments`)?.n).toBe(0)
    } finally {
      s.close()
    }
  })

  it('resultado booked só após confirmada; falha deixa pendente', async () => {
    const s = seed()
    try {
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: s.svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt,
        },
        s.clock,
      )
      markProposalSent(s.db, s.tenantId, proposal.id, s.clock)
      markProposalConfirmed(s.db, s.tenantId, proposal.id, s.clock, 'appt_fake_s4')
      const result = sendProposalResultMessageOp(
        s.db,
        s.caller,
        { proposalId: proposal.id, resultKind: 'booked' },
        s.clock,
      )
      expect(result.status).toBe('queued')
      if (result.status !== 'queued') return
      expect(result.body).toMatch(/^Agendado: Limpeza de pele · sexta 30\/10 às 12:00/)
      expect(result.body).not.toMatch(/Qualquer dúvida/)
      expect(result.body).not.toMatch(/Local:|https:\/\//i)
      // DEC-211 opção B: cta_url «Abrir mapa» com o link da proposta.
      expect(result.outbound.interactiveCtaUrl).toEqual({
        displayText: OPEN_MAP_CTA_TEXT,
        url: 'https://maps.app.goo.gl/clinica-teste',
      })

      // Força falha no Meta — aplicamos failed + reconcile (sem retry cego).
      clinicInbox.applyOutboundSendResultOp(
        s.db,
        queueCaller(s.tenantId),
        {
          outboundId: result.outbound.id,
          outboxEventId: result.outbound.outboxEventId ?? 'evt_fail',
          idempotencyKey: `channel.send:${result.outbound.clientRequestId}`,
          outcome: 'failed',
          errorCode: 'meta_send_rejected',
        },
        s.clock,
      )
      reconcileProposalResultOutboundSend(
        s.db,
        s.tenantId,
        result.outbound,
        'failed',
        s.clock,
      )
      const pending = s.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM pending_communications
         WHERE tenant_id = ? AND proposal_id = ? AND kind = 'result_send' AND status IN ('open','alerted')`,
        s.tenantId,
        proposal.id,
      )
      expect(pending?.n).toBeGreaterThan(0)
    } finally {
      s.close()
    }
  })
})

describe('S4: H7 alerta 5 min', () => {
  it('sweep marca alerted após PENDING_COMMUNICATION_ALERT_MS', () => {
    const s = seed()
    try {
      const proposal = createProposal(
        s.db,
        s.tenantId,
        {
          contactId: s.contact.id,
          conversationId: s.conversation.id,
          serviceId: s.svc.id,
          professionalId: s.pro.id,
          startsAt: s.startsAt,
        },
        s.clock,
      )
      s.clock.advance(25 * 60 * 60 * 1000)
      sendProposalToWhatsAppOp(s.db, s.caller, { proposalId: proposal.id }, s.clock)
      expect(sweepPendingCommunicationAlerts(s.db, s.tenantId, s.clock)).toHaveLength(0)
      s.clock.advance(PENDING_COMMUNICATION_ALERT_MS + 1)
      const alerted = sweepPendingCommunicationAlerts(s.db, s.tenantId, s.clock)
      expect(alerted.length).toBeGreaterThan(0)
      expect(alerted[0]!.status).toBe('alerted')
    } finally {
      s.close()
    }
  })
})

describe('S4: webhook button_reply', () => {
  it('parseia interactive.button_reply da Cloud API', () => {
    const parsed = parseWhatsappWebhookPayload({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'pn_s4' },
                contacts: [{ wa_id: '5511999000202', profile: { name: 'Ana' } }],
                messages: [
                  {
                    id: 'wamid.btn1',
                    from: '5511999000202',
                    timestamp: '1730000000',
                    type: 'interactive',
                    interactive: {
                      type: 'button_reply',
                      button_reply: {
                        id: 'prop:aprop_x:v1:confirm',
                        title: 'Confirmar',
                      },
                    },
                    context: { id: 'wamid.proposal' },
                  },
                ],
              },
            },
          ],
        },
      ],
    })
    expect(parsed.items).toHaveLength(1)
    const item = parsed.items[0]!
    expect(item.kind).toBe('button_reply')
    if (item.kind !== 'button_reply') return
    expect(item.buttonId).toBe('prop:aprop_x:v1:confirm')
    expect(item.buttonTitle).toBe('Confirmar')
    expect(item.contextMessageId).toBe('wamid.proposal')
  })
})

describe('M5: webhook list_reply (#415)', () => {
  it('parseia interactive.list_reply da Cloud API', () => {
    const parsed = parseWhatsappWebhookPayload({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'pn_m5' },
                contacts: [{ wa_id: '5511999000415', profile: { name: 'Carla' } }],
                messages: [
                  {
                    id: 'wamid.list1',
                    from: '5511999000415',
                    timestamp: '1730000000',
                    type: 'interactive',
                    interactive: {
                      type: 'list_reply',
                      list_reply: {
                        id: 'ch1~horario~1%3A2~10%3A00',
                        title: '06/11 10:00',
                      },
                    },
                    context: { id: 'wamid.offer' },
                  },
                ],
              },
            },
          ],
        },
      ],
    })
    expect(parsed.items).toHaveLength(1)
    const item = parsed.items[0]!
    expect(item.kind).toBe('list_reply')
    if (item.kind !== 'list_reply') return
    expect(item.buttonId).toBe('ch1~horario~1%3A2~10%3A00')
    expect(item.buttonTitle).toBe('06/11 10:00')
    expect(item.contextMessageId).toBe('wamid.offer')
  })
})

/**
 * Bug 16/11/2026 (staging): «Precisa de alguém · Aguardando aceitação Meta da
 * proposta» ficava aberto depois de a cliente confirmar pelo botão. Dados fictícios.
 */
describe('proposal_send ultrapassado não fica pendente', () => {
  function sendOne(s: ReturnType<typeof seed>) {
    const proposal = createProposal(
      s.db,
      s.tenantId,
      {
        contactId: s.contact.id,
        conversationId: s.conversation.id,
        serviceId: s.svc.id,
        professionalId: s.pro.id,
        startsAt: s.startsAt,
      },
      s.clock,
    )
    const queued = sendProposalToWhatsAppOp(s.db, s.caller, { proposalId: proposal.id }, s.clock)
    if (queued.status !== 'queued') throw new Error('expected_queued')
    return { proposal, queued }
  }

  function openPendingCount(s: ReturnType<typeof seed>) {
    return (
      s.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM pending_communications
         WHERE tenant_id = ? AND kind = 'proposal_send' AND status IN ('open', 'alerted')`,
        s.tenantId,
      )?.n ?? -1
    )
  }

  it('resultado Meta depois do Confirmar não rebenta e resolve o pendente', () => {
    const s = seed()
    try {
      const { proposal, queued } = sendOne(s)
      expect(openPendingCount(s)).toBe(1)
      s.clock.advance(30_000)
      markProposalConfirmed(s.db, s.tenantId, proposal.id, s.clock, 'appt_fake_late')
      // Antes: confirmada→enviada lançava e o pendente nunca era resolvido.
      expect(() =>
        simulateMetaAccepted(s.db, s.tenantId, s.clock, queued.outbound.clientRequestId),
      ).not.toThrow()
      expect(getProposal(s.db, s.tenantId, proposal.id)?.state).toBe('confirmada')
      expect(openPendingCount(s)).toBe(0)
    } finally {
      s.close()
    }
  })

  it('proposta confirmada sem resultado Meta: some da conversa e o sweep não alerta', () => {
    const s = seed()
    try {
      const { proposal } = sendOne(s)
      markProposalConfirmed(s.db, s.tenantId, proposal.id, s.clock, 'appt_fake_nometa')
      expect(
        listOpenPendingCommunicationsForConversation(s.db, s.tenantId, s.conversation.id),
      ).toHaveLength(0)
      expect(conversationNeedsPerson(s.db, s.tenantId, s.conversation.id)).toBe(false)
      s.clock.advance(PENDING_COMMUNICATION_ALERT_MS + 1)
      expect(sweepPendingCommunicationAlerts(s.db, s.tenantId, s.clock)).toHaveLength(0)
      expect(openPendingCount(s)).toBe(0)
    } finally {
      s.close()
    }
  })

  it('pendente já alertado é resolvido quando a proposta avança depois', () => {
    const s = seed()
    try {
      const { proposal } = sendOne(s)
      s.clock.advance(PENDING_COMMUNICATION_ALERT_MS + 1)
      expect(sweepPendingCommunicationAlerts(s.db, s.tenantId, s.clock)).toHaveLength(1)
      markProposalConfirmed(s.db, s.tenantId, proposal.id, s.clock, 'appt_fake_after_alert')
      expect(resolveSupersededProposalSendPendings(s.db, s.tenantId, s.clock)).toBe(1)
      expect(openPendingCount(s)).toBe(0)
    } finally {
      s.close()
    }
  })

  it('cliente escreve depois do envio: resolve; envio falhado continua visível', () => {
    const s = seed()
    try {
      sendOne(s)
      s.clock.advance(60_000)
      insertMessage(
        s.db,
        {
          tenantId: s.tenantId,
          conversationId: s.conversation.id,
          direction: 'inbound',
          body: 'mensagem fictícia',
          externalMessageId: 'wamid.in_s4_after',
          deliveryState: 'received',
          authorClerkUserId: null,
          authorDisplayName: null,
          createdAt: s.clock.nowMs(),
        },
        s.clock,
      )
      expect(
        listOpenPendingCommunicationsForConversation(s.db, s.tenantId, s.conversation.id),
      ).toHaveLength(0)
      expect(resolveSupersededProposalSendPendings(s.db, s.tenantId, s.clock)).toBe(1)
    } finally {
      s.close()
    }

    const f = seed('clinic-demo-s4-fail')
    try {
      const { queued } = sendOne(f)
      clinicInbox.applyOutboundSendResultOp(
        f.db,
        queueCaller(f.tenantId),
        {
          outboundId: queued.outbound.id,
          outboxEventId: queued.outbound.outboxEventId ?? 'evt_fail',
          idempotencyKey: `channel.send:${queued.outbound.clientRequestId}`,
          outcome: 'failed',
          errorCode: 'meta_send_rejected',
        },
        f.clock,
      )
      const failed = clinicInbox.findOutboundByClientRequestId(
        f.db,
        f.tenantId,
        queued.outbound.clientRequestId,
      )!
      reconcileProposalOutboundSend(f.db, f.tenantId, failed, 'failed', f.clock)
      f.clock.advance(60_000)
      insertMessage(
        f.db,
        {
          tenantId: f.tenantId,
          conversationId: f.conversation.id,
          direction: 'inbound',
          body: 'mensagem fictícia',
          externalMessageId: 'wamid.in_s4_fail_after',
          deliveryState: 'received',
          authorClerkUserId: null,
          authorDisplayName: null,
          createdAt: f.clock.nowMs(),
        },
        f.clock,
      )
      expect(
        listOpenPendingCommunicationsForConversation(f.db, f.tenantId, f.conversation.id),
      ).toHaveLength(1)
    } finally {
      f.close()
    }
  })

  it('conversa encerrada ou outbound aceite pelo Meta: não fica pendente', () => {
    const s = seed()
    try {
      sendOne(s)
      s.db.run(
        `UPDATE conversations SET status = 'closed' WHERE tenant_id = ? AND id = ?`,
        s.tenantId,
        s.conversation.id,
      )
      expect(resolveSupersededProposalSendPendings(s.db, s.tenantId, s.clock)).toBe(1)
    } finally {
      s.close()
    }

    const a = seed('clinic-demo-s4-acc')
    try {
      const { queued } = sendOne(a)
      // Só o resultado Meta, sem reconcile (como quando o reconcile falhava).
      clinicInbox.applyOutboundSendResultOp(
        a.db,
        queueCaller(a.tenantId),
        {
          outboundId: queued.outbound.id,
          outboxEventId: queued.outbound.outboxEventId ?? 'evt_ok',
          idempotencyKey: `channel.send:${queued.outbound.clientRequestId}`,
          outcome: 'succeeded',
          providerMessageId: 'wamid.synth_accepted_only',
        },
        a.clock,
      )
      expect(
        listOpenPendingCommunicationsForConversation(a.db, a.tenantId, a.conversation.id),
      ).toHaveLength(0)
      expect(resolveSupersededProposalSendPendings(a.db, a.tenantId, a.clock)).toBe(1)
    } finally {
      a.close()
    }
  })
})
