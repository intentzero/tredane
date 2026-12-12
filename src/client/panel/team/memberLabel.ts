import type { TeamMemberLite } from '../api'

/**
 * Como o painel nomeia uma pessoa da equipe (DEC-175): o nome do cadastro e, sem nome,
 * o e-mail. Nunca o papel: dois atendentes sem nome ficavam os dois «Atendente» na
 * transferência (12/12/2026). Só para o painel — o que vai ao WhatsApp é o nome
 * resolvido no servidor (`resolveHumanOutboundDisplayName`), nunca o e-mail.
 */
export function memberLabel(
  m: Pick<TeamMemberLite, 'displayName' | 'email'> | null | undefined,
  fallback = 'Sem nome',
): string {
  return m?.displayName?.trim() || m?.email?.trim() || fallback
}
