import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { OUTBOUND_PURPOSES } from '../channel/intent'
import { canSpeak } from '../inbox/operations'
import { ingestContactMessage, workerCaller } from '../index'
import { bootClinicDb } from '../test-db'
import { syncWhatsappChannel } from './channel'
import { WHATSAPP_PRE_APPROVED } from './render'
import { seedSyntheticWhatsappTemplates } from './templates'
import { WHATSAPP_MESSAGING_WINDOW_MS, whatsappCanSpeak } from './window'

/*
 * Política de entrega (ADR-0024 §3.4, F3). O domínio pergunta «posso falar com este propósito?»;
 * a janela de 24 h (DEC-040) e as mensagens pré-aprovadas (DEC-208, DEC-310) são a resposta do
 * adaptador. Prova da classe (DEC-244): a matriz propósito × janela × mensagem aprovada, não um
 * caso por envio.
 */

const TENANT = 'clinic-demo-a'
const T0 = Date.UTC(2026, 11, 15, 13, 0)

function boot(opts: { approved: boolean }) {
  const clock = createControllableClock(T0)
  const { db, close } = bootClinicDb({ clock })
  syncWhatsappChannel(
    db,
    TENANT,
    {
      status: 'connected',
      bindingId: 'b1',
      phoneNumberId: 'pn1',
      wabaId: 'w1',
      displayPhone: '+1555',
      action: 'channel_connected',
    },
    clock,
  )
  if (opts.approved) seedSyntheticWhatsappTemplates(db, TENANT, clock)
  const ingested = ingestContactMessage(
    db,
    workerCaller(TENANT, 'user_synth_owner_a'),
    { providerEventKey: 'wa:speak:1', channel: 'whatsapp', address: '5511987001999', body: 'oi' },
    clock,
  )
  return { db, clock, close, conversationId: ingested.conversation!.id }
}

describe('canSpeak: propósito × janela × mensagem pré-aprovada', () => {
  for (const approved of [true, false]) {
    for (const open of [true, false]) {
      it(`janela ${open ? 'aberta' : 'fechada'}, modelos ${approved ? 'aprovados' : 'ausentes'}`, () => {
        const s = boot({ approved })
        try {
          if (!open) s.clock.advance(WHATSAPP_MESSAGING_WINDOW_MS + 1)
          const now = s.clock.nowMs()
          for (const purpose of OUTBOUND_PURPOSES) {
            const verdict = whatsappCanSpeak(s.db, TENANT, s.conversationId, purpose, now)
            const expected = open
              ? 'free'
              : approved && WHATSAPP_PRE_APPROVED[purpose]
                ? 'pre_approved_only'
                : 'none'
            expect(verdict.mode, purpose).toBe(expected)
            expect(verdict.reason, purpose).toBe(expected === 'none' ? 'no_pre_approved' : null)
            expect(verdict.freeUntil, purpose).toBe(open ? T0 + WHATSAPP_MESSAGING_WINDOW_MS : null)
            // O domínio recebe a mesma resposta pela junção do envio.
            expect(canSpeak(s.db, TENANT, s.conversationId, purpose, now), purpose).toEqual(verdict)
          }
        } finally {
          s.close()
        }
      })
    }
  }

  it('sem nenhuma mensagem do contato, nada é livre', () => {
    const s = boot({ approved: false })
    try {
      expect(whatsappCanSpeak(s.db, TENANT, 'cnv_inexistente', 'resposta', s.clock.nowMs())).toEqual({
        mode: 'none',
        reason: 'no_pre_approved',
        freeUntil: null,
      })
    } finally {
      s.close()
    }
  })
})
