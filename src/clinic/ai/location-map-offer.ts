/**
 * Oferta de localização no WhatsApp (DEC-211; revisão um toque, Paulo 20/11/2026).
 *
 * Com URL https do Maps: corpo sem URL + só `cta_url` «Abrir mapa» (um toque abre o mapa).
 * A Meta não mistura `cta_url` com reply — Abrir agenda / Equipe não vão nesta bolha
 * (mesmo padrão do fecho #998; Paulo prioriza um toque para o mapa).
 * Sem URL https: replies Abrir mapa · Abrir agenda · Equipe (legado / lab; toque Abrir mapa → cta).
 */
import type { Clock } from '../../db/clock'
import { toActions, type OutboundChoices, type OutboundLink } from '../channel/intent'
import type { ClinicDb } from '../store'
import { HUMAN_HANDOFF_BUTTON_ID, HUMAN_HANDOFF_BUTTON_TITLE } from './human-handoff'
import { sayAct } from './dialogue-acts'

/** Texto do reply e do `cta_url` (≤ 20 caracteres da Meta). */
export const OPEN_MAP_CTA_TEXT = 'Abrir mapa'

export const OPEN_MAP_REPLY_BUTTON_ID = 'cw:abrir-mapa'

/**
 * Pedido de localização / mapa (DEC-211).
 * Inclui paráfrases («Onde atendem?», «onde é?», «onde vocês ficam?») e o caminho até à clínica
 * («como faço pra chegar aí de metrô?», «tem metrô perto?»; lab 05/12/2026: ia ao catálogo).
 * Não casa FAQ de expediente («vocês atendem domingo?» / «até que horas atendem?»).
 * `\b` do JS falha após «é»/acentos — fronteira ASCII à esquerda + lookahead à direita.
 */
export const LOCATION_ASK_RE =
  /(?:^|[^a-z0-9à-ü])(?:onde\s+(?:fica|ficam|[eé]|eh|atendem)|onde\s+voc[eê]s\s+(?:ficam|atendem)|endere[cç]o|localiza[cç][aã]o|como\s+(?:(?:eu|que\s+eu|a\s+gente)\s+)?(?:(?:fa[cç]o|fa[cç]a|fazer|vou|devo)\s+)?(?:pra\s+|para\s+)?cheg(?:ar|o)|chegar\s+a[ií]|metr[oô]|esta[cç][aã]o|[oô]nibus|maps?|google)(?![a-z0-9])/i

export function isLocationAsk(text: string): boolean {
  return LOCATION_ASK_RE.test(text.trim())
}

/** Corpos Confirmados da 1.ª bolha (sem URL). Alinhados a `DIALOGUE_ACTS.informar_local_link`. */
export const LOCATION_MAP_OFFER_BODIES = [
  'Estamos aqui — abra o mapa para ver o caminho.',
  'Para chegar, abra o mapa e veja o caminho.',
] as const

/** Corpo da bolha com `cta_url` após toque legado no reply (espelha DEC-216 do Abrir agenda). */
export const LOCATION_MAP_CTA_BODY = 'Para ver o caminho, toque em «Abrir mapa».'

export function openMapReplyButton(): { id: string; title: string } {
  return { id: OPEN_MAP_REPLY_BUTTON_ID, title: OPEN_MAP_CTA_TEXT }
}

export function parseOpenMapReplyButton(raw: string): boolean {
  return raw.trim() === OPEN_MAP_REPLY_BUTTON_ID
}

/** Resposta determinística de localização (opção B) — sem URL no texto. */
export function isLocationMapOfferReply(body: string): boolean {
  const t = body.trim().toLocaleLowerCase('pt-BR')
  return LOCATION_MAP_OFFER_BODIES.some((b) => b.toLocaleLowerCase('pt-BR') === t)
}

/**
 * Corpo fixo da oferta de mapa (opção B, sem URL no texto). DEC-239: o redator nunca recebe nem
 * escreve o link; quando diz `tipo: localizacao`, o código envia este corpo e o botão.
 */
export function locationMapOfferBody(conversationId: string, mapsUrl: string): string {
  return sayAct(
    'informar_local_link',
    conversationId,
    { link: mapsUrl.trim() },
    LOCATION_MAP_OFFER_BODIES[0],
  )
}

/**
 * Reply buttons sem URL https (legado / lab): Abrir mapa · Falar com a equipe.
 * Sem «Abrir agenda» reply (preferência Paulo 21/11/2026). Com URL, preferir
 * `locationMapOfferChoices` (link Abrir mapa).
 */
export function locationMapOfferButtons(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  opts?: { serviceId?: string | null },
): Array<{ id: string; title: string }> {
  void db
  void tenantId
  void clock
  void opts
  return [
    openMapReplyButton(),
    { id: HUMAN_HANDOFF_BUTTON_ID, title: HUMAN_HANDOFF_BUTTON_TITLE },
  ]
}

/** «Abrir mapa» como link (ADR-0024 F2): o canal decide a forma. */
export function locationMapLink(url: string): OutboundLink {
  return { label: OPEN_MAP_CTA_TEXT, url }
}

/**
 * Escolhas da 1.ª bolha de localização.
 * URL https → só o link «Abrir mapa» (um toque).
 * Sem URL → respostas Abrir mapa · Equipe (o toque em Abrir mapa manda o link).
 */
export function locationMapOfferChoices(
  mapsUrl: string,
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  opts?: { serviceId?: string | null },
): OutboundChoices {
  const url = mapsUrl.trim()
  if (/^https:\/\//i.test(url)) {
    return { link: locationMapLink(url) }
  }
  return { actions: toActions(locationMapOfferButtons(db, tenantId, clock, opts)) }
}
