/**
 * Motivos de dispensar o sinal no Contato (DEC-180, DEC-358): uma só lista para o servidor
 * e para o painel. Módulo puro (sem banco), importado por `contact-signal-waive.ts` e por
 * `src/client/panel/screens/inbox/InboxContact.tsx`.
 *
 * O servidor grava o texto do motivo em `contacts.signal_waive_reason`. Motivos já gravados
 * com um rótulo antigo não se migram: `displaySignalWaiveReason` lê-os com o rótulo atual.
 */
export const CONTACT_SIGNAL_WAIVE_REASONS = [
  'Cliente frequente',
  'Indicação da responsável',
  'Pacote / cortesia',
  'Outro',
] as const

export type ContactSignalWaiveReason = (typeof CONTACT_SIGNAL_WAIVE_REASONS)[number]

/** Rótulos antigos gravados antes da troca → rótulo atual. */
const LEGACY_SIGNAL_WAIVE_REASONS: Readonly<Record<string, ContactSignalWaiveReason>> = {
  'Indicação da owner': 'Indicação da responsável',
}

/** O motivo gravado como a equipe o lê hoje (rótulo antigo → atual; o resto passa igual). */
export function displaySignalWaiveReason(reason: string): string
export function displaySignalWaiveReason(reason: string | null | undefined): string | null
export function displaySignalWaiveReason(reason: string | null | undefined): string | null {
  if (reason == null) return null
  return LEGACY_SIGNAL_WAIVE_REASONS[reason.trim()] ?? reason
}
