/**
 * DEC-287 — matriz da regra única do sinal: sinal global × dispensa da cliente × conta Pix,
 * conferida na regra, no catálogo da página da cliente e na proposta que o executor confirma.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { createWooviSandboxFixture } from '../../pix'
import { listClientWebSlots, readClientWebCatalog } from '../../clientweb/booking'
import { setWeeklyWindowsOp, upsertResourceOp, upsertServiceOp } from '../config'
import { getService } from '../config/services'
import { upsertContact } from '../contacts'
import { workerCaller } from '../index'
import { createConversation } from '../inbox/conversations'
import { createProposal } from '../proposals/proposals'
import { bootClinicDb } from '../test-db'
import { resolveBookingSignal } from './booking-signal'
import { SIGNAL_MIN_LEAD_MINUTES } from './signal-deadline'
import { setContactSignalWaiveOp } from './contact-signal-waive'
import { connectPixAccountOp, updatePixSignalSettingsOp } from './index'

const TENANT = 'clinic-demo-a'

async function seed(opts: { signalOn: boolean; waived: boolean; pixConnected: boolean }) {
  // 09:05 em São Paulo: a antecedência do sinal (15 min) corta o 09:15 mas não a clínica sem sinal.
  const clock = createControllableClock(Date.UTC(2024, 0, 8, 12, 5))
  const { db } = bootClinicDb({ clock })
  const caller = workerCaller(TENANT, 'user_synth_owner_a')
  const pro = upsertResourceOp(db, caller, { kind: 'professional', name: 'Dra. Paula Reis' }, clock)
  const service = upsertServiceOp(
    db,
    caller,
    { name: 'Limpeza de pele', durationMinutes: 60, bufferMinutes: 0, priceCents: 20_000, professionalIds: [pro.id], roomRequirement: { mode: 'none' } },
    clock,
  )
  setWeeklyWindowsOp(
    db,
    caller,
    { resourceId: pro.id, windows: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dayOfWeek: d, startMinute: 360, endMinute: 1320 })) },
    clock,
  )
  updatePixSignalSettingsOp(
    db,
    caller,
    { enabled: opts.signalOn, amountKind: 'fixed', fixedCents: 5_000 },
    clock,
  )
  const contact = upsertContact(db, { tenantId: TENANT, channel: 'whatsapp', address: '5511999000011', displayName: 'Ana Teste' }, clock)
  const conversation = createConversation(db, { tenantId: TENANT, contactId: contact.id }, clock)
  if (opts.waived) {
    setContactSignalWaiveOp(
      db,
      caller,
      { contactId: contact.id, waived: true, reason: 'Cliente frequente', actorClerkUserId: 'u', actorDisplayName: 'Dona' },
      clock,
    )
  }
  if (opts.pixConnected) {
    const sandbox = await createWooviSandboxFixture()
    sandbox.addValidAppId('synth_booking_signal_app')
    await connectPixAccountOp(
      db,
      caller,
      { appId: 'synth_booking_signal_app', clerkUserId: 'user_synth_owner_a', environment: 'synthetic' },
      clock,
      {
        environment: 'synthetic',
        fetchImpl: sandbox.fetchImpl,
        baseUrl: sandbox.baseUrl,
        webhookPublicKeys: [sandbox.publicPem],
        sealKeys: {},
      },
    )
  }
  return { db, clock, pro, service: { id: service.id }, contact, conversation }
}

const MATRIX = [
  { signalOn: false, waived: false, pixConnected: false, expected: 'none' },
  { signalOn: false, waived: false, pixConnected: true, expected: 'none' },
  { signalOn: true, waived: true, pixConnected: false, expected: 'none' },
  { signalOn: true, waived: true, pixConnected: true, expected: 'none' },
  { signalOn: true, waived: false, pixConnected: true, expected: 'pix' },
  { signalOn: true, waived: false, pixConnected: false, expected: 'team' },
] as const

describe('DEC-287 — sinal efetivo da marcação', () => {
  for (const row of MATRIX) {
    const name = `sinal ${row.signalOn ? 'ligado' : 'desligado'}, ${row.waived ? 'dispensada' : 'sem dispensa'}, ${row.pixConnected ? 'com' : 'sem'} conta → ${row.expected}`
    it(name, async () => {
      const { db, clock, service, contact, conversation, pro } = await seed(row)
      const svc = getService(db, TENANT, service.id)!
      expect(resolveBookingSignal(db, TENANT, { contactId: contact.id, service: svc }, clock)).toBe(row.expected)

      // A página da cliente mostra o mesmo que a regra decide.
      const catalog = readClientWebCatalog(db, TENANT, clock, contact.id)
      expect(catalog.services.find((s) => s.id === service.id)?.signal).toBe(row.expected)

      // A proposta (o que o executor confere) só pede sinal quando a regra o pede.
      const proposal = createProposal(
        db,
        TENANT,
        {
          contactId: contact.id,
          conversationId: conversation.id,
          serviceId: service.id,
          professionalId: pro.id,
          startsAt: Date.UTC(2024, 0, 9, 13),
        },
        clock,
      )
      expect(proposal.requiresSignal).toBe(row.expected !== 'none')

      // DEC-256: a antecedência do sinal só vale para quem leva sinal (a regra única, não o
      // espelho do serviço): a cliente dispensada ou com o sinal desligado vê o 09:15.
      const slots = await listClientWebSlots(db, TENANT, clock, {
        serviceId: service.id,
        variantIds: [],
        from: '2024-01-08',
        to: '2024-01-08',
        contactId: contact.id,
      })
      expect(slots.ok).toBe(true)
      if (!slots.ok) return
      expect(slots.slots[0]!.time).toBe(row.expected === 'none' ? '09:15' : '09:30')
      expect(SIGNAL_MIN_LEAD_MINUTES).toBe(15)
    })
  }
})
