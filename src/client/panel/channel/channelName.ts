/**
 * O nome do canal no painel (ADR-0024 F5, DEC-335 (5)): o servidor manda-o no contexto da
 * clínica, declarado pelo adaptador, e as telas leem-no por `useChannelName`. Este valor só vale
 * fora da clínica aberta (testes de tela) e com um servidor antigo que ainda não o manda.
 */
export const CHANNEL_NAME_FALLBACK = 'WhatsApp'

/** O nome do canal no contexto da clínica, ou o de reserva quando o servidor não o mandou. */
export function channelNameOf(context: { channel?: { name?: string | null } } | null | undefined): string {
  const name = context?.channel?.name?.trim()
  return name ? name : CHANNEL_NAME_FALLBACK
}
