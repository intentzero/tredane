/**
 * DEC-256: o prazo do sinal acaba antes do horário. Propriedade sobre toda a grade de
 * «agora × início × prazo», não um caso solto: nenhum prazo aceite passa do início menos a margem.
 */
import { describe, expect, it } from 'vitest'
import {
  SIGNAL_MIN_LEAD_MINUTES,
  SIGNAL_MIN_PAY_WINDOW_MINUTES,
  SIGNAL_START_MARGIN_MINUTES,
  bookingLeadForService,
  signalPaymentDeadline,
} from './signal-deadline'

const MIN = 60_000
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0)

describe('signalPaymentDeadline (DEC-256)', () => {
  it('em toda a grade, o prazo aceite acaba antes do início e deixa a janela mínima', () => {
    for (const deadlineSeconds of [900, 1800]) {
      for (let offset = -60; offset <= 240; offset++) {
        const startsAt = NOW + offset * MIN
        const r = signalPaymentDeadline(NOW, startsAt, deadlineSeconds)
        const expected = Math.min(NOW + deadlineSeconds * 1000, startsAt - SIGNAL_START_MARGIN_MINUTES * MIN)
        if (r.ok) {
          expect(r.expiresAt).toBe(expected)
          expect(r.expiresAt).toBeLessThanOrEqual(startsAt - SIGNAL_START_MARGIN_MINUTES * MIN)
          expect(r.expiresAt).toBeLessThanOrEqual(NOW + deadlineSeconds * 1000)
          expect(r.expiresAt - NOW).toBeGreaterThanOrEqual(SIGNAL_MIN_PAY_WINDOW_MINUTES * MIN)
          expect(r.cappedByStart).toBe(expected < NOW + deadlineSeconds * 1000)
        } else {
          expect(expected - NOW).toBeLessThan(SIGNAL_MIN_PAY_WINDOW_MINUTES * MIN)
        }
      }
    }
  })

  it('aceita exactamente a partir da antecedência mínima do sinal', () => {
    expect(signalPaymentDeadline(NOW, NOW + SIGNAL_MIN_LEAD_MINUTES * MIN, 1800).ok).toBe(true)
    expect(signalPaymentDeadline(NOW, NOW + (SIGNAL_MIN_LEAD_MINUTES * MIN - 1), 1800).ok).toBe(false)
  })

  it('horário já começado ou a começar nunca recebe prazo', () => {
    for (const offset of [-30, -1, 0, 1, 10, 14]) {
      expect(signalPaymentDeadline(NOW, NOW + offset * MIN, 1800)).toEqual({ ok: false, reason: 'slot_too_soon' })
    }
  })

  it('horário longe mantém o prazo configurado inteiro', () => {
    const r = signalPaymentDeadline(NOW, NOW + 5 * 60 * MIN, 1800)
    expect(r).toEqual({ ok: true, expiresAt: NOW + 30 * MIN, cappedByStart: false })
  })
})

describe('bookingLeadForService (DEC-256)', () => {
  it('com sinal, a antecedência é a maior entre a da clínica e a do sinal', () => {
    for (const clinic of [0, 15, 30, 60, 120]) {
      expect(bookingLeadForService(clinic, true)).toBe(Math.max(clinic, SIGNAL_MIN_LEAD_MINUTES))
      expect(bookingLeadForService(clinic, false)).toBe(clinic)
    }
  })
})
