import type { TeamInvitation } from '../../api'

/**
 * Regras do reenvio de um convite (DEC-023/024: 10 min entre reenvios, 5 em 24 h),
 * as mesmas na Equipe e na ficha da profissional (DEC-371).
 */
export function cooldownLeftMs(inv: TeamInvitation, nowMs: number): number {
  if (inv.lastResentAt != null) {
    return Math.max(0, inv.resend.cooldownMs - (nowMs - inv.lastResentAt))
  }
  return Math.max(0, inv.resend.cooldownRemainingMs)
}

export function resendButtonLabel(inv: TeamInvitation, nowMs: number, ready = 'Reenviar'): string {
  const left = cooldownLeftMs(inv, nowMs)
  if (left > 0) {
    const mins = Math.max(1, Math.ceil(left / 60_000))
    return mins === 1 ? 'Reenviar em 1 min' : `Reenviar em ${mins} min`
  }
  if (inv.resend.remainingInWindow <= 0) return 'Limite de reenvios'
  return ready
}

export function canResendNow(inv: TeamInvitation, nowMs: number): boolean {
  if (!inv.manageActions.canCancel) return false
  if (inv.resend.remainingInWindow <= 0) return false
  return cooldownLeftMs(inv, nowMs) === 0
}

/** O convite pendente desta clínica para o e-mail, venha da ficha ou da Equipe. */
export function pendingInvitationFor(
  invitations: readonly TeamInvitation[],
  email: string,
): TeamInvitation | null {
  const want = email.trim().toLowerCase()
  if (!want) return null
  return (
    invitations.find((i) => i.status === 'pending' && i.email.trim().toLowerCase() === want) ?? null
  )
}
