/**
 * DEC-327 (5)(c): a regra do campo rápido do valor cobrado acompanha a gravação da presença, e
 * não um lugar da Agenda. Todo lugar que grava «Chegou», «Não veio» ou «Desfazer» chama
 * `afterAttendance` com o horário como estava antes do toque e mostra `<ChargedPrompt>` com
 * `target`. Antes vivia só dentro de `AgendaDayWeek`, e o tablet (`TabletCompromisso`) gravava a
 * presença sem o campo.
 *
 * Regra: só a responsável; só depois de «Chegou»; só se o horário ainda não tem valor. Outra
 * presença no mesmo horário (ou a gravação falhada) fecha o campo desse horário.
 */
import { useCallback, useState } from 'react'
import type { AttendanceValue } from './AttendanceBar'
import type { ChargedPromptTarget } from './ChargedPrompt'

/** O horário como estava antes do toque (o que a regra precisa de saber). */
export type AttendanceBefore = { chargedCents?: number | null; contactLabel?: string | null }

export function chargePromptAfter(
  isOwner: boolean,
  id: string,
  attendance: AttendanceValue | null,
  before: AttendanceBefore | undefined,
): { open: ChargedPromptTarget } | { close: true } | null {
  if (isOwner && attendance === 'arrived') {
    return before?.chargedCents == null
      ? { open: { appointmentId: id, contactLabel: before?.contactLabel ?? null } }
      : null
  }
  return { close: true }
}

export function useChargePrompt(isOwner: boolean) {
  const [target, setTarget] = useState<ChargedPromptTarget | null>(null)

  const afterAttendance = useCallback(
    (id: string, attendance: AttendanceValue | null, before: AttendanceBefore | undefined) => {
      const next = chargePromptAfter(isOwner, id, attendance, before)
      if (!next) return
      if ('open' in next) setTarget(next.open)
      else setTarget((cur) => (cur?.appointmentId === id ? null : cur))
    },
    [isOwner],
  )

  /** A gravação da presença falhou: o campo desse horário sai. */
  const attendanceFailed = useCallback((id: string) => {
    setTarget((cur) => (cur?.appointmentId === id ? null : cur))
  }, [])

  const close = useCallback(() => setTarget(null), [])

  return { target, afterAttendance, attendanceFailed, close }
}
