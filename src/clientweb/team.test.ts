import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../db/clock'
import { setWeeklyWindowsOp, upsertResourceOp } from '../clinic/config'
import { upsertContact } from '../clinic/contacts'
import { readAiReplyPause } from '../clinic/ai/human-handoff'
import { TEAM_ALERT_COMMENT_MAX } from '../clinic/ai/promise-team-follow-up'
import { workerCaller } from '../clinic'
import { createConversation } from '../clinic/inbox/conversations'
import { insertMessage } from '../clinic/inbox/messages'
import { bootClinicDb } from '../clinic/test-db'
import { syncWhatsappChannel } from '../clinic/whatsapp/channel'
import { callTeamFromWeb, signalTeamAlertDetail } from './team'

const TENANT = 'clinic-demo-a'
const OPEN = Date.UTC(2026, 9, 28, 15, 0) // quarta 12:00 America/Sao_Paulo
const CLOSED = Date.UTC(2026, 10, 7, 20, 0) // sábado 17:00 America/Sao_Paulo

function seed(nowMs: number) {
  const clock = createControllableClock(nowMs)
  const boot = bootClinicDb({ clock })
  const { db } = boot
  const caller = workerCaller(TENANT, 'user_synth_owner_a')
  syncWhatsappChannel(
    db,
    TENANT,
    {
      status: 'connected',
      bindingId: 'bind_team',
      phoneNumberId: 'pn_team',
      wabaId: 'waba_team',
      displayPhone: '+5511900000021',
      displayName: 'Clínica Equipe',
      action: 'channel_connected',
    },
    clock,
  )
  const gi = upsertResourceOp(db, caller, { kind: 'professional', name: 'Gi' }, clock)
  setWeeklyWindowsOp(
    db,
    caller,
    { resourceId: gi.id, windows: [1, 2, 3, 4, 5].map((d) => ({ dayOfWeek: d, startMinute: 540, endMinute: 1080 })) },
    clock,
  )
  const contact = upsertContact(db, { tenantId: TENANT, channel: 'whatsapp', address: '5511900000022', displayName: 'Ana' }, clock)
  const cnv = createConversation(db, { tenantId: TENANT, contactId: contact.id, status: 'open' }, clock)
  insertMessage(
    db,
    { tenantId: TENANT, conversationId: cnv.id, direction: 'inbound', body: 'Oi', deliveryState: 'received', createdAt: nowMs - 60_000 },
    clock,
  )
  return { db, clock, cnv, close: boot.close }
}

function openAlerts(db: ReturnType<typeof seed>['db'], conversationId: string) {
  return db.all(
    "SELECT kind, status, detail_text FROM pending_communications WHERE conversation_id = ? AND status != 'resolved'",
    conversationId,
  ) as Array<{ kind: string; status: string; detail_text: string }>
}

const ALERT = signalTeamAlertDetail(
  { name: 'Depilação', zones: [{ id: 'z1', name: 'Axilas' }, { id: 'z2', name: 'Virilha' }] },
  ['z1'],
  '2026-11-09T10:00',
)

describe('DEC-287 — chamar a equipe pela página', () => {
  it('o texto do alerta diz o serviço, as zonas e a hora pedidos e que nada foi marcado', () => {
    expect(ALERT).toBe(
      'Pela página, o cliente pediu Depilação (Axilas) em 09/11 às 10:00. Sem conta Pix para o sinal: combine o sinal e marque. Nada foi marcado.',
    )
  })

  it('o texto do alerta cabe sempre no comentário da revisão: encolhe o nome, nunca a hora nem o pedido', () => {
    const zones = Array.from({ length: 12 }, (_, i) => ({ id: `z${i}`, name: `Zona com nome comprido ${i}` }))
    for (const nameLen of [1, 20, 60, 120, 200, 400]) {
      for (const picked of [0, 1, 4, 12]) {
        const text = signalTeamAlertDetail(
          { name: 'S'.repeat(nameLen), zones },
          zones.slice(0, picked).map((z) => z.id),
          '2026-11-09T10:00',
        )
        expect(text.length).toBeLessThanOrEqual(TEAM_ALERT_COMMENT_MAX)
        expect(text.startsWith('Pela página, o cliente pediu S')).toBe(true)
        expect(text.endsWith(' em 09/11 às 10:00. Sem conta Pix para o sinal: combine o sinal e marque. Nada foi marcado.')).toBe(true)
      }
    }
  })

  it('fora do horário, o pedido com sinal sem conta abre o alerta à equipe sem pausar a IA', () => {
    const s = seed(CLOSED)
    try {
      const call = callTeamFromWeb(s.db, TENANT, { conversationId: s.cnv.id, clientRequestId: 'r1', afterHoursAlert: ALERT }, s.clock)
      expect(call.status).toBe('after_hours')
      expect(readAiReplyPause(s.db, TENANT, s.cnv.id)).toBeNull()
      const alerts = openAlerts(s.db, s.cnv.id)
      expect(alerts).toHaveLength(1)
      expect(alerts[0]!.detail_text).toBe(ALERT)
      const review = s.db.get<{ review_client_comment: string | null }>(
        'SELECT review_client_comment FROM conversations WHERE id = ?',
        s.cnv.id,
      )
      expect(review?.review_client_comment).toBe(ALERT)
    } finally {
      s.close()
    }
  })

  it('fora do horário, «Falar com a equipe» continua sem alerta (DEC-224)', () => {
    const s = seed(CLOSED)
    try {
      const call = callTeamFromWeb(s.db, TENANT, { conversationId: s.cnv.id, clientRequestId: 'r2' }, s.clock)
      expect(call.status).toBe('after_hours')
      expect(openAlerts(s.db, s.cnv.id)).toHaveLength(0)
    } finally {
      s.close()
    }
  })

  it('dentro do horário, pausa a IA e alerta a equipe', () => {
    const s = seed(OPEN)
    try {
      const call = callTeamFromWeb(s.db, TENANT, { conversationId: s.cnv.id, clientRequestId: 'r3', afterHoursAlert: ALERT }, s.clock)
      expect(call.status).toBe('asked')
      expect(readAiReplyPause(s.db, TENANT, s.cnv.id)).not.toBeNull()
    } finally {
      s.close()
    }
  })
})
