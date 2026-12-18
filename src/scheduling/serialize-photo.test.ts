import { describe, expect, it } from 'vitest'
import type { AgendaViewResult } from '../clinic/scheduling/booking-types'
import { serializeAgendaView } from './serialize'

const item = {
  id: 'apt_1',
  serviceId: 'svc_1',
  serviceName: 'Limpeza de pele',
  professionalId: 'pro_1',
  professionalName: 'Dra. Fictícia',
  roomResourceId: null,
  roomResourceName: null,
  startsAt: 1,
  endsAt: 2,
  occupiesUntil: 2,
  status: 'confirmed',
  contactLabel: 'Marina Fictícia',
  contactId: 'ctc_1',
  contactPhotoId: 'ph_1',
  conversationId: null,
  opportunityId: null,
  version: 1,
  changeReason: null,
  durationAdjusted: false,
}

function view(): AgendaViewResult {
  return {
    tenantId: 't1',
    timezone: 'America/Sao_Paulo',
    view: 'day',
    date: '2026-12-16',
    rangeStartsAt: 0,
    rangeEndsAt: 1,
    asOf: 0,
    appointments: [item],
    holds: [],
    availability: [],
    pendingPix: [],
    waits: [],
  } as unknown as AgendaViewResult
}

describe('foto do contato na Agenda (DEC-349)', () => {
  it('vai à equipe e nunca à vista restrita da profissional', () => {
    expect(serializeAgendaView(view()).appointments[0]!.contactPhotoId).toBe('ph_1')
    expect(serializeAgendaView(view(), { professionalView: true }).appointments[0]!.contactPhotoId).toBeNull()
  })
})
