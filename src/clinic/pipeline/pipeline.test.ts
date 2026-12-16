import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { ingestContactMessage, workerCaller } from '../index'
import { bootClinicDb } from '../test-db'
import { ConflictError } from '../errors'
import {
  ensureOpenOpportunity,
  getOpportunityOp,
  listOpportunitiesOp,
  moveOpportunityStageOp,
  reopenOpportunityCycleOp,
  seedSyntheticPipelineOp,
} from './index'
import { findOpenOpportunityForConversation } from './opportunities'

describe('Pipeline / Acompanhamento (#30)', () => {
  it('migração 5 cria oportunidades e histórico; schema inclui pipeline', () => {
    const { db, close } = bootClinicDb()
    try {
      const state = db.get<{ version: number; status: string }>(
        'SELECT version, status FROM clinic_schema_state WHERE id = 1',
      )
      expect(state?.status).toBe('ready')
      expect(state?.version).toBeGreaterThanOrEqual(5)
      const tables = db.all<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('opportunities','opportunity_stage_history')`,
      )
      expect(tables.map((t) => t.name).sort()).toEqual([
        'opportunities',
        'opportunity_stage_history',
      ])
    } finally {
      close()
    }
  })

  it('ingest cria oportunidade (AC-04); isolamento A/B', () => {
    const a = bootClinicDb()
    const b = bootClinicDb()
    try {
      const ra = ingestContactMessage(
        a.db,
        workerCaller('clinic-demo-a'),
        {
          providerEventKey: 'wa:a:1',
          channel: 'whatsapp', address: '5511999990001',
          displayName: 'Marina A',
          body: 'Oi',
        },
        a.clock,
      )
      const rb = ingestContactMessage(
        b.db,
        workerCaller('clinic-demo-b'),
        {
          providerEventKey: 'wa:b:1',
          channel: 'whatsapp', address: '5511999990001',
          displayName: 'Marina B',
          body: 'Oi',
        },
        b.clock,
      )
      expect(ra.conversation).not.toBeNull()
      const oppA = findOpenOpportunityForConversation(
        a.db,
        'clinic-demo-a',
        ra.conversation!.id,
      )
      const oppB = findOpenOpportunityForConversation(
        b.db,
        'clinic-demo-b',
        rb.conversation!.id,
      )
      expect(oppA?.stage).toBe('novo_contato')
      expect(oppB?.id).not.toBe(oppA?.id)
      expect(oppA?.contactId).not.toBe(oppB?.contactId)

      const listB = listOpportunitiesOp(
        b.db,
        workerCaller('clinic-demo-b'),
        {},
        b.clock,
      )
      expect(listB.items.every((o) => o.tenantId === 'clinic-demo-b')).toBe(true)
      expect(listB.items.some((o) => o.id === oppA!.id)).toBe(false)
    } finally {
      a.close()
      b.close()
    }
  })

  it('mover etapa atualiza histórico; Agendado sem compromisso; não altera agenda', () => {
    const { db, clock, close } = bootClinicDb()
    try {
      const ingested = ingestContactMessage(
        db,
        workerCaller('clinic-demo-a', 'user_synth_attendant_a'),
        {
          providerEventKey: 'wa:move:1',
          channel: 'whatsapp', address: '5511987002001',
          displayName: 'Beatriz',
          body: 'Quero horário',
        },
        clock,
      )
      const opp = findOpenOpportunityForConversation(
        db,
        'clinic-demo-a',
        ingested.conversation!.id,
      )!
      const beforeAptCount = db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM appointments WHERE tenant_id = ?`,
        'clinic-demo-a',
      )!.n

      const moved = moveOpportunityStageOp(
        db,
        workerCaller('clinic-demo-a', 'user_synth_attendant_a'),
        {
          opportunityId: opp.id,
          toStage: 'agendado',
          actorClerkUserId: 'user_synth_attendant_a',
          actorDisplayName: 'Atendente',
        },
        clock,
      )
      expect(moved.value.stage).toBe('agendado')
      expect(moved.value.missingAppointment).toBe(true)
      expect(moved.value.linkedAppointmentId).toBeNull()
      expect(moved.value.history.length).toBeGreaterThanOrEqual(2)
      expect(moved.outbox[0]?.type).toBe('opportunity.stage_changed')

      const afterAptCount = db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM appointments WHERE tenant_id = ?`,
        'clinic-demo-a',
      )!.n
      expect(afterAptCount).toBe(beforeAptCount)

      // DEC-228: registo legado continua persistido, mas é projectado em
      // Em atendimento e somado nessa contagem.
      const legacy = moveOpportunityStageOp(
        db,
        workerCaller('clinic-demo-a', 'user_synth_attendant_a'),
        {
          opportunityId: opp.id,
          toStage: 'horario_proposto',
          actorClerkUserId: 'user_synth_attendant_a',
          actorDisplayName: 'Atendente',
        },
        clock,
      )
      expect(legacy.value.stage).toBe('em_atendimento')
      expect(
        db.get<{ stage: string }>(
          `SELECT stage FROM opportunities WHERE tenant_id = ? AND id = ?`,
          'clinic-demo-a',
          opp.id,
        )?.stage,
      ).toBe('horario_proposto')
      const projected = listOpportunitiesOp(
        db,
        workerCaller('clinic-demo-a'),
        { stage: 'em_atendimento' },
        clock,
      )
      expect(projected.items.some((item) => item.id === opp.id && item.stage === 'em_atendimento')).toBe(true)
      expect(projected.counts.find((c) => c.stage === 'em_atendimento')?.count).toBe(1)
      expect(projected.counts.find((c) => c.stage === 'horario_proposto')?.count).toBe(0)
      expect(
        db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM appointments WHERE tenant_id = ?`,
          'clinic-demo-a',
        )!.n,
      ).toBe(beforeAptCount)
    } finally {
      close()
    }
  })

  it('falha de concorrência preserva estado anterior (AC)', () => {
    const { db, clock, close } = bootClinicDb()
    try {
      const ingested = ingestContactMessage(
        db,
        workerCaller('clinic-demo-a', 'user_a'),
        {
          providerEventKey: 'wa:stale:1',
          channel: 'whatsapp', address: '5511987002002',
          displayName: 'Carla',
          body: 'Oi',
        },
        clock,
      )
      const opp = findOpenOpportunityForConversation(
        db,
        'clinic-demo-a',
        ingested.conversation!.id,
      )!
      expect(() =>
        moveOpportunityStageOp(
          db,
          workerCaller('clinic-demo-a', 'user_a'),
          {
            opportunityId: opp.id,
            toStage: 'em_atendimento',
            actorClerkUserId: 'user_a',
            actorDisplayName: 'A',
            expectedUpdatedAt: opp.updatedAt - 1,
          },
          clock,
        ),
      ).toThrow(ConflictError)

      const still = getOpportunityOp(
        db,
        workerCaller('clinic-demo-a'),
        opp.id,
        clock,
      )
      expect(still.stage).toBe('novo_contato')
      expect(still.history.filter((h) => h.toStage === 'em_atendimento')).toHaveLength(0)
    } finally {
      close()
    }
  })

  it('VAL-02 fixtures: uma open por conversa; reabertura cria ciclo; Concluído fecha', () => {
    const { db, clock, close } = bootClinicDb()
    try {
      const seeded = seedSyntheticPipelineOp(
        db,
        workerCaller('clinic-demo-a', 'user_synth_owner_a'),
        clock,
      )
      expect(seeded.seeded).toBe(true)
      expect(seeded.val02Fixtures.hypothesis).toBe('VAL-02')
      expect(seeded.opportunityCount).toBeGreaterThanOrEqual(5)

      const listed = listOpportunitiesOp(
        db,
        workerCaller('clinic-demo-a'),
        { includeClosed: true },
        clock,
      )
      const byConv = new Map<string, number>()
      // VAL-02: uma oportunidade open por conversa (gémeos DEC-187 não contam).
      for (const o of listed.items.filter(
        (x) => x.status === 'open' && (x.cardKind ?? 'cycle') === 'cycle',
      )) {
        byConv.set(o.conversationId, (byConv.get(o.conversationId) ?? 0) + 1)
      }
      for (const n of byConv.values()) expect(n).toBe(1)

      const beatriz = listed.items.find((o) => o.id === 'opp_seed_beatriz')
      expect(beatriz?.stage).toBe('agendado')
      expect(beatriz?.missingAppointment).toBe(true)

      const carla = listed.items.find((o) => o.id === 'opp_seed_carla')
      expect(carla?.linkedAppointmentId).toBe('apt_seed_carla')
      expect(carla?.missingAppointment).toBe(false)

      const renata = listed.items.find((o) => o.id === 'opp_seed_renata_c1')
      expect(renata?.stage).toBe('concluido')
      expect(renata?.status).toBe('closed')

      const reopened = reopenOpportunityCycleOp(
        db,
        workerCaller('clinic-demo-a', 'user_synth_owner_a'),
        {
          conversationId: 'cnv_seed_renata',
          actorClerkUserId: 'user_synth_owner_a',
          actorDisplayName: 'Responsável',
        },
        clock,
      )
      expect(reopened.value.status).toBe('open')
      expect(reopened.value.cycleNumber).toBe(2)
      expect(reopened.value.stage).toBe('novo_contato')

      // Segunda open na mesma conversa é rejeitada
      expect(() =>
        reopenOpportunityCycleOp(
          db,
          workerCaller('clinic-demo-a', 'user_synth_owner_a'),
          {
            conversationId: 'cnv_seed_renata',
            actorClerkUserId: 'user_synth_owner_a',
            actorDisplayName: 'Responsável',
          },
          clock,
        ),
      ).toThrow(ConflictError)
    } finally {
      close()
    }
  })

  it('DEC-251: Concluído projecta 7 dias e Perdido 30; o resto conta como arquivo', () => {
    const controllableClock = createControllableClock()
    const { db, clock, close } = bootClinicDb({ clock: controllableClock })
    const caller = workerCaller('clinic-demo-a', 'user_synth_owner_a')
    const DAY = 86_400_000
    try {
      const closeAs = (n: number, toStage: 'concluido' | 'perdido') => {
        const ingested = ingestContactMessage(
          db,
          caller,
          {
            providerEventKey: `wa:window:${n}`,
            channel: 'whatsapp', address: `55119870031${String(n).padStart(2, '0')}`,
            displayName: `Cliente ${n}`,
            body: 'Oi',
          },
          clock,
        )
        const open = findOpenOpportunityForConversation(
          db,
          'clinic-demo-a',
          ingested.conversation!.id,
        )!
        moveOpportunityStageOp(
          db,
          caller,
          {
            opportunityId: open.id,
            toStage,
            actorClerkUserId: 'user_synth_owner_a',
            actorDisplayName: 'Responsável',
          },
          clock,
        )
        return open.id
      }
      const oldDone = closeAs(1, 'concluido')
      const oldLost = closeAs(2, 'perdido')
      controllableClock.advance(8 * DAY)
      const recentDone = closeAs(3, 'concluido')
      // Um toque posterior (ex.: vínculo da agenda) não devolve o ciclo antigo ao quadro.
      db.run(
        `UPDATE opportunities SET updated_at = ? WHERE tenant_id = ? AND id = ?`,
        clock.nowMs(),
        'clinic-demo-a',
        oldDone,
      )

      const done = listOpportunitiesOp(db, caller, { stage: 'concluido', includeClosed: true }, clock)
      expect(done.items.map((i) => i.id)).toEqual([recentDone])
      // O cartão traz o dia de entrada na etapa e o próximo horário (nenhum aqui).
      expect(done.items[0]?.stageEnteredAt).toBe(clock.nowMs())
      expect(done.items[0]?.nextAppointmentStartsAt).toBeNull()
      const doneCount = done.counts.find((c) => c.stage === 'concluido')
      expect(doneCount?.count).toBe(1)
      expect(doneCount?.archivedCount).toBe(1)

      // Perdido com 8 dias continua na janela de 30.
      const lostRecent = listOpportunitiesOp(db, caller, { stage: 'perdido', includeClosed: true }, clock)
      expect(lostRecent.items.map((i) => i.id)).toEqual([oldLost])

      controllableClock.advance(23 * DAY)
      const lostLater = listOpportunitiesOp(db, caller, { stage: 'perdido', includeClosed: true }, clock)
      expect(lostLater.items).toEqual([])
      const lostCount = lostLater.counts.find((c) => c.stage === 'perdido')
      expect(lostCount?.count).toBe(0)
      expect(lostCount?.archivedCount).toBe(1)

      // As etapas em andamento não ganham archivedCount.
      expect(lostLater.counts.find((c) => c.stage === 'agendado')?.archivedCount).toBeUndefined()
      // A ficha continua a ler o ciclo arquivado.
      expect(getOpportunityOp(db, caller, oldDone, clock).id).toBe(oldDone)
    } finally {
      close()
    }
  })

  it('DEC-229: Perdido projecta só o estado actual do contacto', () => {
    const controllableClock = createControllableClock()
    const { db, clock, close } = bootClinicDb({ clock: controllableClock })
    const caller = workerCaller('clinic-demo-a', 'user_synth_owner_a')
    try {
      const ingested = ingestContactMessage(
        db,
        caller,
        {
          providerEventKey: 'wa:lost-projection:1',
          channel: 'whatsapp', address: '5511987002099',
          displayName: 'Paulo',
          body: 'Oi',
        },
        clock,
      )
      const conversationId = ingested.conversation!.id
      const contactId = ingested.contact!.id
      const loseOpenCycle = () => {
        const open = findOpenOpportunityForConversation(
          db,
          'clinic-demo-a',
          conversationId,
        )!
        controllableClock.advance(1)
        moveOpportunityStageOp(
          db,
          caller,
          {
            opportunityId: open.id,
            toStage: 'perdido',
            actorClerkUserId: 'user_synth_owner_a',
            actorDisplayName: 'Responsável',
          },
          clock,
        )
        return open.id
      }
      const reopen = () =>
        reopenOpportunityCycleOp(
          db,
          caller,
          {
            conversationId,
            actorClerkUserId: 'user_synth_owner_a',
            actorDisplayName: 'Responsável',
          },
          clock,
        )

      loseOpenCycle()
      controllableClock.advance(1)
      reopen()
      loseOpenCycle()
      controllableClock.advance(1)
      reopen()
      const latestLostId = loseOpenCycle()

      const lost = listOpportunitiesOp(
        db,
        caller,
        { stage: 'perdido', includeClosed: true },
        clock,
      )
      expect(lost.items.map((item) => item.id)).toEqual([latestLostId])
      expect(lost.counts.find((count) => count.stage === 'perdido')?.count).toBe(1)

      controllableClock.advance(1)
      reopen()
      const duringNewAttendance = listOpportunitiesOp(
        db,
        caller,
        { stage: 'perdido', includeClosed: true },
        clock,
      )
      expect(duringNewAttendance.items).toEqual([])
      expect(
        duringNewAttendance.counts.find((count) => count.stage === 'perdido')?.count,
      ).toBe(0)

      const lostBeforeBookingId = loseOpenCycle()
      const startsAt = clock.nowMs() + 60 * 60_000
      db.run(
        `INSERT INTO appointments (
           id, tenant_id, service_id, professional_id, starts_at, ends_at, status,
           created_at, contact_id, conversation_id, confirmed_by
         ) VALUES (?, ?, 'svc_fake', 'pro_fake', ?, ?, 'confirmed', ?, ?, ?, ?)`,
        'apt_lost_projection',
        'clinic-demo-a',
        startsAt,
        startsAt + 40 * 60_000,
        clock.nowMs(),
        contactId,
        conversationId,
        'user_synth_owner_a',
      )
      const afterBooking = listOpportunitiesOp(
        db,
        caller,
        { stage: 'perdido', includeClosed: true },
        clock,
      )
      expect(afterBooking.items).toEqual([])
      expect(afterBooking.counts.find((count) => count.stage === 'perdido')?.count).toBe(0)

      db.run(
        `UPDATE appointments SET status = 'cancelled' WHERE tenant_id = ? AND id = ?`,
        'clinic-demo-a',
        'apt_lost_projection',
      )
      const afterCancellation = listOpportunitiesOp(
        db,
        caller,
        { stage: 'perdido', includeClosed: true },
        clock,
      )
      expect(afterCancellation.items.map((item) => item.id)).toEqual([
        lostBeforeBookingId,
      ])

      db.run(
        `UPDATE appointments
         SET status = 'confirmed', starts_at = ?, ends_at = ?
         WHERE tenant_id = ? AND id = ?`,
        clock.nowMs() - 60 * 60_000,
        clock.nowMs() - 20 * 60_000,
        'clinic-demo-a',
        'apt_lost_projection',
      )
      const afterAppointmentEnded = listOpportunitiesOp(
        db,
        caller,
        { stage: 'perdido', includeClosed: true },
        clock,
      )
      expect(afterAppointmentEnded.items.map((item) => item.id)).toEqual([
        lostBeforeBookingId,
      ])
    } finally {
      close()
    }
  })

  it('ensureOpenOpportunity é idempotente', () => {
    const { db, clock, close } = bootClinicDb()
    try {
      const ingested = ingestContactMessage(
        db,
        workerCaller('clinic-demo-a'),
        {
          providerEventKey: 'wa:ens:1',
          channel: 'whatsapp', address: '5511987002003',
          displayName: 'Pat',
          body: 'Oi',
        },
        clock,
      )
      const first = ensureOpenOpportunity(
        db,
        {
          tenantId: 'clinic-demo-a',
          contactId: ingested.contact!.id,
          conversationId: ingested.conversation!.id,
        },
        clock,
      )
      const second = ensureOpenOpportunity(
        db,
        {
          tenantId: 'clinic-demo-a',
          contactId: ingested.contact!.id,
          conversationId: ingested.conversation!.id,
        },
        clock,
      )
      expect(first.created).toBe(false) // já criada no ingest
      expect(second.created).toBe(false)
      expect(second.opportunity.id).toBe(first.opportunity.id)
    } finally {
      close()
    }
  })

  it('contagens da etapa inteira: o quadro carrega até `limit`, os números contam tudo', () => {
    const { db, clock, close } = bootClinicDb()
    try {
      const tenantId = 'clinic-demo-counts'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      for (let i = 0; i < 7; i++) {
        ingestContactMessage(
          db,
          caller,
          { providerEventKey: `wa:counts:${i}`, channel: 'whatsapp', address: `55119999900${10 + i}`, body: 'Oi' },
          clock,
        )
      }
      const convs = db.all<{ id: string }>(
        `SELECT id FROM conversations WHERE tenant_id = ? ORDER BY id`,
        tenantId,
      )
      // Duas pausadas sem responsável (precisam de alguém), uma comigo, uma com uma colega.
      db.run(`UPDATE conversations SET ai_reply_paused_at = 1 WHERE id IN (?, ?)`, convs[0]!.id, convs[1]!.id)
      db.run(
        `UPDATE opportunities SET assignee_clerk_user_id = 'user_synth_owner_a' WHERE conversation_id = ?`,
        convs[2]!.id,
      )
      db.run(
        `UPDATE opportunities SET assignee_clerk_user_id = 'user_synth_colega' WHERE conversation_id = ?`,
        convs[3]!.id,
      )

      const page = listOpportunitiesOp(db, caller, { stage: 'novo_contato', limit: 2 }, clock)
      expect(page.items).toHaveLength(2)
      const novo = page.counts.find((c) => c.stage === 'novo_contato')!
      expect(novo.count).toBe(7)
      expect(novo.needsPersonCount).toBe(2)
      expect(novo.needsYouCount).toBe(2)
      expect(novo.unassignedCount).toBe(5)
      expect(novo.mineCount).toBe(1)
      expect(page.activeContactCount).toBe(7)
      // Etapas finais não ganham estas contagens.
      expect(page.counts.find((c) => c.stage === 'perdido')?.needsPersonCount).toBeUndefined()

      // Em Em atendimento, Pix à espera também é «precisa de você» (o âmbar do cartão).
      const contact = db.get<{ contact_id: string }>(
        `SELECT contact_id FROM opportunities WHERE conversation_id = ?`,
        convs[4]!.id,
      )!
      db.run(
        `UPDATE opportunities SET stage = 'em_atendimento' WHERE conversation_id IN (?, ?)`,
        convs[4]!.id,
        convs[0]!.id,
      )
      db.run(
        `INSERT INTO pix_charges (id, tenant_id, account_id, provider, external_reference, contact_id,
           amount_cents, status, expires_at, created_at, updated_at)
         VALUES ('pix_counts_1', ?, 'acc', 'woovi', 'ref_counts_1', ?, 5000, 'awaiting_payment', ?, ?, ?)`,
        tenantId,
        contact.contact_id,
        clock.nowMs() + 3_600_000,
        clock.nowMs(),
        clock.nowMs(),
      )
      const att = listOpportunitiesOp(db, caller, { stage: 'em_atendimento', limit: 1 }, clock)
        .counts.find((c) => c.stage === 'em_atendimento')!
      expect(att.count).toBe(2)
      expect(att.needsPersonCount).toBe(1)
      expect(att.needsYouCount).toBe(2)

      // Sem quem pede, «Minhas» é zero.
      const anon = listOpportunitiesOp(db, workerCaller(tenantId), { limit: 1 }, clock)
      expect(anon.counts.find((c) => c.stage === 'novo_contato')?.mineCount).toBe(0)
    } finally {
      close()
    }
  })
})
