/**
 * O canal da clínica como o painel o mostra (ADR-0024 F5, DEC-335 (5)): o identificador e o nome
 * que a equipe lê, os dois declarados pelo adaptador. Com um só canal é o WhatsApp para todas as
 * clínicas; quando houver um segundo, esta função passa a ler o canal ligado em cada clínica.
 */
import { WHATSAPP_CHANNEL_ID, WHATSAPP_CHANNEL_NAME } from '../clinic/whatsapp/channel-id'

export type ClinicChannelInfo = { id: string; name: string }

const NAMES: Readonly<Record<string, string>> = {
  [WHATSAPP_CHANNEL_ID]: WHATSAPP_CHANNEL_NAME,
}

/** Nome que a equipe lê para um canal; `null` para um canal que nenhum adaptador declarou. */
export function channelDisplayName(channelId: string): string | null {
  return NAMES[channelId] ?? null
}

/** O canal por onde a clínica atende. */
export function clinicChannelInfo(): ClinicChannelInfo {
  return { id: WHATSAPP_CHANNEL_ID, name: WHATSAPP_CHANNEL_NAME }
}
