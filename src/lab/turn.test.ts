import { describe, expect, it, vi } from 'vitest'
import { workerCaller } from '../clinic'
import { DEMO_CLINIC_TENANT_ID } from '../clinic/demo/ids'
import { ingestContactMessage } from '../clinic/operations'
import { bootClinicDb } from '../clinic/test-db'
import { LabBudgetError, readLabState, runLabTurn, type LabHooks } from './turn'

const WA = '550000000001'

function setup() {
  const { db, clock, close } = bootClinicDb()
  const caller = workerCaller(DEMO_CLINIC_TENANT_ID, 'user_lab_test')
  let n = 0
  const hooks: LabHooks = {
    nowMs: () => clock.nowMs(),
    newId: () => `id${++n}`,
    ingest: async (i) => {
      const r = ingestContactMessage(
        db,
        caller,
        { providerEventKey: i.providerEventKey, channel: 'whatsapp', address: i.waId, displayName: i.displayName, body: i.body },
        clock,
      )
      return { conversationId: r.conversation?.id ?? null, contactId: r.conversation?.contactId ?? null }
    },
    click: vi.fn().mockResolvedValue({ handled: true }),
    runAutoDrafts: vi.fn().mockResolvedValue([]),
    settleOutbound: vi.fn().mockResolvedValue(undefined),
  }
  return { db, clock, close, hooks }
}

const budget = (used = 0, cap = 5) => ({ used, cap, commit: vi.fn().mockResolvedValue(undefined) })

describe('turno do laboratório (DEC-186)', () => {
  it('texto: ingere, força a IA já (sem esperar o debounce) e devolve as mensagens do turno', async () => {
    const { db, hooks, close } = setup()
    try {
      const b = budget()
      const out = await runLabTurn(db, DEMO_CLINIC_TENANT_ID, { waId: WA, text: ' Quero massagem ' }, hooks, b)
      expect(hooks.runAutoDrafts).toHaveBeenCalledTimes(1)
      expect(hooks.runAutoDrafts).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: out.conversationId, limit: 1 }),
      )
      expect(b.commit).toHaveBeenCalledWith(1)
      expect(out.turnsUsedToday).toBe(1)
      expect(out.messages.map((m) => [m.direction, m.body])).toEqual([['inbound', 'Quero massagem']])
      expect(out.conversationId).toBeTruthy()
    } finally {
      close()
    }
  })

  it('toque: ingere o rótulo como o WhatsApp e chama o handler de botões, sem correr a IA', async () => {
    const { db, hooks, close } = setup()
    try {
      const out = await runLabTurn(
        db,
        DEMO_CLINIC_TENANT_ID,
        { waId: WA, tap: { buttonId: 'ch1~abc', title: 'Costas', kind: 'list' } },
        hooks,
        budget(),
      )
      expect(hooks.runAutoDrafts).not.toHaveBeenCalled()
      expect(hooks.click).toHaveBeenCalledWith(
        expect.objectContaining({ buttonId: 'ch1~abc', buttonTitle: 'Costas' }),
      )
      expect(out.messages[0]!.body).toBe('[Lista] Costas')
      expect(out.click).toEqual({ handled: true })
    } finally {
      close()
    }
  })

  it('envios com botões marcam-se como entregues e expõem o que se pode tocar', async () => {
    const { db, hooks, close, clock } = setup()
    try {
      hooks.runAutoDrafts = vi.fn().mockImplementation(async () => {
        const conv = db.get<{ id: string }>('SELECT id FROM conversations WHERE tenant_id = ?', DEMO_CLINIC_TENANT_ID)!
        db.run(
          `INSERT INTO messages (id, tenant_id, conversation_id, direction, body, delivery_state, created_at)
           VALUES ('m_out', ?, ?, 'outbound', 'Quer confirmar?', 'pending', ?)`,
          DEMO_CLINIC_TENANT_ID,
          conv.id,
          clock.nowMs(),
        )
        db.run(
          `INSERT INTO outbox_events (id, tenant_id, type, aggregate_type, aggregate_id, processing_state, payload_json, idempotency_key, occurred_at)
           VALUES ('ob1', ?, 'channel.send', 'outbound_message', 'out1', 'pending', ?, 'k1', ?)`,
          DEMO_CLINIC_TENANT_ID,
          JSON.stringify({
            outboundId: 'out1',
            messageId: 'm_out',
            conversationId: conv.id,
            interactiveButtons: [{ id: 'confirm', title: 'Confirmar' }],
            interactiveList: null,
          }),
          clock.nowMs(),
        )
        return [{ status: 'drafted', conversationId: conv.id }]
      })
      const out = await runLabTurn(db, DEMO_CLINIC_TENANT_ID, { waId: WA, text: 'oi' }, hooks, budget())
      expect(hooks.settleOutbound).toHaveBeenCalledWith({
        outboxEventId: 'ob1',
        idempotencyKey: 'k1',
        outboundId: 'out1',
        result: { outcome: 'succeeded', providerRef: 'lab.ob1' },
      })
      expect(out.tappable).toEqual({ buttons: [{ id: 'confirm', title: 'Confirmar' }], list: null })
      const reply = out.messages.find((m) => m.id === 'm_out')!
      expect(reply.options?.buttons).toEqual([{ id: 'confirm', title: 'Confirmar' }])
    } finally {
      close()
    }
  })

  it('botão de URL «Abrir agenda»: devolve o URL lido antes do settle; ignora o já removido', async () => {
    const { db, hooks, close, clock } = setup()
    try {
      const url = 'https://staging.example.test/c/tok_lab_123'
      hooks.runAutoDrafts = vi.fn().mockImplementation(async () => {
        const conv = db.get<{ id: string }>('SELECT id FROM conversations WHERE tenant_id = ?', DEMO_CLINIC_TENANT_ID)!
        db.run(
          `INSERT INTO messages (id, tenant_id, conversation_id, direction, body, delivery_state, created_at)
           VALUES ('m_cta', ?, ?, 'outbound', 'Olá! Para agendar…', 'pending', ?)`,
          DEMO_CLINIC_TENANT_ID,
          conv.id,
          clock.nowMs(),
        )
        db.run(
          `INSERT INTO outbox_events (id, tenant_id, type, aggregate_type, aggregate_id, processing_state, payload_json, idempotency_key, occurred_at)
           VALUES ('ob_cta', ?, 'channel.send', 'outbound_message', 'out_cta', 'pending', ?, 'k_cta', ?)`,
          DEMO_CLINIC_TENANT_ID,
          JSON.stringify({
            outboundId: 'out_cta',
            messageId: 'm_cta',
            conversationId: conv.id,
            interactiveCtaUrl: { displayText: 'Abrir agenda', url },
          }),
          clock.nowMs(),
        )
        db.run(
          `INSERT INTO outbox_events (id, tenant_id, type, aggregate_type, aggregate_id, processing_state, payload_json, idempotency_key, occurred_at)
           VALUES ('ob_old', ?, 'channel.send', 'outbound_message', 'out_old', 'acknowledged', ?, 'k_old', ?)`,
          DEMO_CLINIC_TENANT_ID,
          JSON.stringify({
            outboundId: 'out_old',
            messageId: 'm_old',
            interactiveCtaUrl: { displayText: 'Abrir agenda', url: '[removido]' },
          }),
          clock.nowMs() - 1,
        )
        return [{ status: 'sent', conversationId: conv.id }]
      })
      // O settle real apaga o URL do outbox (ADR-0018 §7a): o turno tem de o ler antes.
      hooks.settleOutbound = vi.fn().mockImplementation(async (row: { outboxEventId: string }) => {
        db.run(
          `UPDATE outbox_events SET payload_json = ? WHERE id = ?`,
          JSON.stringify({ outboundId: 'out_cta', messageId: 'm_cta', interactiveCtaUrl: { displayText: 'Abrir agenda', url: '[removido]' } }),
          row.outboxEventId,
        )
      })
      const out = await runLabTurn(db, DEMO_CLINIC_TENANT_ID, { waId: WA, text: 'Oi' }, hooks, budget())
      expect(out.ctaUrl).toEqual({ displayText: 'Abrir agenda', url })
      expect(out.tappable).toBeNull()
      expect(out.messages.find((m) => m.id === 'm_cta')!.ctaUrl).toEqual({ displayText: 'Abrir agenda', url })
      expect(hooks.settleOutbound).toHaveBeenCalledWith({
        outboxEventId: 'ob_cta',
        idempotencyKey: 'k_cta',
        outboundId: 'out_cta',
        result: { outcome: 'succeeded', providerRef: 'lab.ob_cta' },
      })
    } finally {
      close()
    }
  })

  it('marca também os envios anteriores por resolver (painel), sem os devolver no turno', async () => {
    const { db, hooks, close, clock } = setup()
    try {
      const insertSend = (id: string, state: string, at: number, payload: Record<string, unknown>) =>
        db.run(
          `INSERT INTO outbox_events (id, tenant_id, type, aggregate_type, aggregate_id, processing_state, payload_json, idempotency_key, occurred_at)
           VALUES (?, ?, 'channel.send', 'outbound_message', ?, ?, ?, ?, ?)`,
          id,
          DEMO_CLINIC_TENANT_ID,
          `out_${id}`,
          state,
          JSON.stringify({ outboundId: `out_${id}`, messageId: `m_${id}`, ...payload }),
          `k_${id}`,
          at,
        )
      const cta = { interactiveCtaUrl: { displayText: 'Abrir agenda', url: 'https://staging.example.test/c/tok' } }
      const t0 = clock.nowMs()
      // Aviso de troca de mãos e envio manual do painel: publicados na fila, que ignora a demo.
      insertSend('notice', 'published', t0 - 5_000, {
        interactiveButtons: [{ id: 'human', title: 'Falar com a equipe' }],
      })
      insertSend('manual', 'pending', t0 - 2_000, {})
      // «Abrir agenda» de outro turno ainda à espera da IA: não se rouba o URL.
      insertSend('cta_recent', 'published', t0 - 10_000, cta)
      // «Abrir agenda» enviado pela equipe há mais de um minuto: já se pode marcar.
      insertSend('cta_old', 'published', t0 - 61_000, cta)
      insertSend('done', 'acknowledged', t0 - 3_000, {})

      const out = await runLabTurn(db, DEMO_CLINIC_TENANT_ID, { waId: WA, text: 'oi' }, hooks, budget())

      const settled = vi.mocked(hooks.settleOutbound).mock.calls.map(([r]) => r.outboxEventId)
      expect(settled.sort()).toEqual(['cta_old', 'manual', 'notice'])
      expect(out.tappable).toBeNull()
      expect(out.ctaUrl).toBeNull()
    } finally {
      close()
    }
  })

  it('entrega os envios pendentes antes da mensagem: o que essa entrega dispara fica fora do turno', async () => {
    const { db, hooks, close, clock } = setup()
    try {
      // A cliente já tem conversa e um «Agendado» feito pela página, ainda por entregar na demo.
      const first = ingestContactMessage(
        db,
        workerCaller(DEMO_CLINIC_TENANT_ID, 'user_lab_test'),
        { providerEventKey: 'pre', channel: 'whatsapp', address: WA, body: 'Quero marcar' },
        clock,
      )
      const conversationId = first.conversation!.id
      const t0 = clock.nowMs()
      const insertSend = (id: string, payload: Record<string, unknown>) =>
        db.run(
          `INSERT INTO outbox_events (id, tenant_id, type, aggregate_type, aggregate_id, processing_state, payload_json, idempotency_key, occurred_at)
           VALUES (?, ?, 'channel.send', 'outbound_message', ?, 'pending', ?, ?, ?)`,
          id,
          DEMO_CLINIC_TENANT_ID,
          `out_${id}`,
          JSON.stringify({ outboundId: `out_${id}`, messageId: `m_${id}`, conversationId, ...payload }),
          `k_${id}`,
          t0,
        )
      insertSend('agendado', {})
      const order: string[] = []
      // Entregar o «Agendado» dispara o seguimento (DEC-086), no mesmo milissegundo.
      hooks.settleOutbound = vi.fn().mockImplementation(async (row: { outboxEventId: string }) => {
        order.push(`settle:${row.outboxEventId}`)
        if (row.outboxEventId !== 'agendado') return
        db.run(
          `INSERT INTO messages (id, tenant_id, conversation_id, direction, body, delivery_state, created_at)
           VALUES ('m_seguimento', ?, ?, 'outbound', 'Posso ajudar em algo mais?', 'pending', ?)`,
          DEMO_CLINIC_TENANT_ID,
          conversationId,
          clock.nowMs(),
        )
        insertSend('seguimento', {
          interactiveCtaUrl: { displayText: 'Abrir agenda', url: 'https://staging.example.test/c/seg' },
        })
      })
      const ingest = hooks.ingest
      hooks.ingest = async (i) => {
        order.push('ingest')
        return ingest(i)
      }

      const out = await runLabTurn(db, DEMO_CLINIC_TENANT_ID, { waId: WA, text: 'desisti, não vou mais' }, hooks, budget())

      expect(order).toEqual(['settle:agendado', 'ingest'])
      expect(out.messages.map((m) => m.body)).toEqual(['desisti, não vou mais'])
      expect(out.ctaUrl).toBeNull()
      expect(out.cursor).toBeDefined()
    } finally {
      close()
    }
  })

  it('o botão de URL e as opções do turno são só da conversa do turno', async () => {
    const { db, hooks, close, clock } = setup()
    try {
      const insertSend = (id: string, conversationId: string, payload: Record<string, unknown>, at = clock.nowMs()) =>
        db.run(
          `INSERT INTO outbox_events (id, tenant_id, type, aggregate_type, aggregate_id, processing_state, payload_json, idempotency_key, occurred_at)
           VALUES (?, ?, 'channel.send', 'outbound_message', ?, 'published', ?, ?, ?)`,
          id,
          DEMO_CLINIC_TENANT_ID,
          `out_${id}`,
          JSON.stringify({ outboundId: `out_${id}`, messageId: `m_${id}`, conversationId, ...payload }),
          `k_${id}`,
          at,
        )
      // Envio antigo de outra conversa: marcá-lo dispara um follow-up com «Abrir agenda» nessa
      // conversa, já dentro do turno (caso de 12/12/2026, 20:27 UTC).
      insertSend('old_other', 'cnv_outra', {}, clock.nowMs() - 120_000)
      hooks.settleOutbound = vi.fn().mockImplementation(async (row: { outboxEventId: string }) => {
        if (row.outboxEventId === 'old_other') {
          insertSend('followup_other', 'cnv_outra', {
            interactiveCtaUrl: { displayText: 'Abrir agenda', url: 'https://staging.example.test/c/tok_outra' },
          })
        }
      })
      hooks.runAutoDrafts = vi.fn().mockImplementation(async () => {
        const conv = db.get<{ id: string }>('SELECT id FROM conversations WHERE tenant_id = ?', DEMO_CLINIC_TENANT_ID)!
        insertSend('buttons_other', 'cnv_outra', { interactiveButtons: [{ id: 'x', title: 'Outra' }] })
        insertSend('reply', conv.id, {})
        return [{ status: 'sent', conversationId: conv.id }]
      })

      const out = await runLabTurn(db, DEMO_CLINIC_TENANT_ID, { waId: WA, text: 'Certo, obrigada!' }, hooks, budget())

      expect(out.ctaUrl).toBeNull()
      expect(out.tappable).toBeNull()
      const settled = vi.mocked(hooks.settleOutbound).mock.calls.map(([r]) => r.outboxEventId)
      expect(settled.sort()).toEqual(['buttons_other', 'old_other', 'reply'])
    } finally {
      close()
    }
  })

  it('teto diário esgotado: recusa antes de qualquer efeito', async () => {
    const { db, hooks, close } = setup()
    try {
      await expect(
        runLabTurn(db, DEMO_CLINIC_TENANT_ID, { waId: WA, text: 'oi' }, hooks, budget(5, 5)),
      ).rejects.toBeInstanceOf(LabBudgetError)
      expect(db.get('SELECT 1 AS x FROM contacts WHERE tenant_id = ?', DEMO_CLINIC_TENANT_ID)).toBeUndefined()
    } finally {
      close()
    }
  })

  it('exige exatamente um de text ou tap', async () => {
    const { db, hooks, close } = setup()
    try {
      await expect(runLabTurn(db, DEMO_CLINIC_TENANT_ID, { waId: WA }, hooks, budget())).rejects.toThrow()
      await expect(
        runLabTurn(
          db,
          DEMO_CLINIC_TENANT_ID,
          { waId: WA, text: 'oi', tap: { buttonId: 'a', title: 'b', kind: 'button' } },
          hooks,
          budget(),
        ),
      ).rejects.toThrow()
    } finally {
      close()
    }
  })

  it('estado: contato, conversa e mensagens da cliente; vazio para cliente desconhecida', async () => {
    const { db, hooks, close } = setup()
    try {
      await runLabTurn(db, DEMO_CLINIC_TENANT_ID, { waId: WA, text: 'oi' }, hooks, budget())
      const s = readLabState(db, DEMO_CLINIC_TENANT_ID, { waId: WA }, { used: 1, cap: 5 })
      expect(s.contact?.wa_id).toBe(WA)
      expect(s.conversations).toHaveLength(1)
      expect(s.messages.map((m) => m.body)).toEqual(['oi'])
      const none = readLabState(db, DEMO_CLINIC_TENANT_ID, { waId: '550000000099' }, { used: 1, cap: 5 })
      expect(none.contact).toBeNull()
      expect(none.messages).toEqual([])
    } finally {
      close()
    }
  })
})
