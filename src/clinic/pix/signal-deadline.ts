/**
 * DEC-256 (Confirmado, Paulo, 10/12/2026: 10 min de margem e 5 min de janela): o prazo do sinal acaba antes do horário.
 *
 * O prazo configurado (15 ou 30 min, DEC-182) conta da cobrança, mas nunca passa de
 * `startsAt − SIGNAL_START_MARGIN_MINUTES`. Se a janela que sobra for menor que
 * SIGNAL_MIN_PAY_WINDOW_MINUTES, o horário não se cobra nem se oferece com sinal.
 * Funções puras: a oferta (scheduling) e a cobrança (pix) usam a mesma regra.
 */

/** O prazo para pagar acaba pelo menos estes minutos antes do início do horário. */
export const SIGNAL_START_MARGIN_MINUTES = 10
/** Janela mínima para a pessoa pagar; abaixo disto o horário não se oferece com sinal. */
export const SIGNAL_MIN_PAY_WINDOW_MINUTES = 5
/** Antecedência mínima de um horário com sinal (margem + janela mínima). */
export const SIGNAL_MIN_LEAD_MINUTES = SIGNAL_START_MARGIN_MINUTES + SIGNAL_MIN_PAY_WINDOW_MINUTES

export type SignalDeadline =
  | {
      ok: true
      /** Fim do prazo (ms UTC): o menor entre o prazo configurado e o início menos a margem. */
      expiresAt: number
      /** O início do horário encurtou o prazo configurado. */
      cappedByStart: boolean
    }
  | { ok: false; reason: 'slot_too_soon' }

export function signalPaymentDeadline(
  nowMs: number,
  startsAt: number,
  deadlineSeconds: number,
): SignalDeadline {
  const configured = nowMs + deadlineSeconds * 1000
  const latest = startsAt - SIGNAL_START_MARGIN_MINUTES * 60_000
  const expiresAt = Math.min(configured, latest)
  if (expiresAt - nowMs < SIGNAL_MIN_PAY_WINDOW_MINUTES * 60_000) {
    return { ok: false, reason: 'slot_too_soon' }
  }
  return { ok: true, expiresAt, cappedByStart: latest < configured }
}

/** Antecedência que a oferta aplica a um serviço: a da clínica, ou a do sinal se for maior. */
export function bookingLeadForService(clinicLeadMinutes: number, serviceRequiresSignal: boolean): number {
  const lead = Number.isFinite(clinicLeadMinutes) ? Math.max(0, Math.trunc(clinicLeadMinutes)) : 0
  return serviceRequiresSignal ? Math.max(lead, SIGNAL_MIN_LEAD_MINUTES) : lead
}
