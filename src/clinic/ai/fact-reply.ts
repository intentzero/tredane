/**
 * ADR-0020 §5.15: resposta escrita pelo código a partir dos factos da clínica que o redator diz
 * responderem à pergunta (`fatos_usados`). O redator decide quais; o texto é do cadastro.
 */
import { NO_SIGNAL_FACT, type AiContextPayload } from '../../ai'
import type { Clock } from '../../db/clock'
import { ensureClinicSettings } from '../config/settings'
import { clinicCivilDateFromUtc } from '../scheduling/timezone'
import type { ClinicDb } from '../store'
import { sayAct } from './dialogue-acts'
import { isClinicOpenForHandoff, nextClinicOpening } from './human-handoff'
import { locationMapOfferBody } from './location-map-offer'
import { joinPolicyParts } from './policy-join'
import { listProfessionalOpeningWindows } from './opening-source'
import { catalogPlan, type CatalogReplyPlan } from './reply-plan'
import { formatOpeningHours } from './schedule-context'
import { weekdayOfCivil } from './slot-offer'

/** Factos que o código sabe escrever, na ordem em que saem. */
export const WRITABLE_CLINIC_FACTS = ['nome', 'agora', 'expediente', 'remarcacao', 'cancelamento', 'sinal', 'localizacao'] as const
type WritableFact = (typeof WRITABLE_CLINIC_FACTS)[number]

export function isWritableClinicFact(key: string): key is WritableFact {
  return (WRITABLE_CLINIC_FACTS as readonly string[]).includes(key)
}

function nowSentence(db: ClinicDb, tenantId: string, clock: Clock): string | null {
  const windows = listProfessionalOpeningWindows(db, tenantId, clock)
  if (windows.length === 0) return null
  if (isClinicOpenForHandoff(db, tenantId, clock)) {
    const tz = ensureClinicSettings(db, tenantId, clock).timezone || 'America/Sao_Paulo'
    const today = clinicCivilDateFromUtc(tz, clock.nowMs())
    const line = formatOpeningHours(windows)[weekdayOfCivil(today) - 1]
    const hours = line ? line.slice(line.indexOf(':') + 1).trim() : ''
    return hours ? `Estamos abertos agora. Hoje: ${hours}.` : 'Estamos abertos agora.'
  }
  const opening = nextClinicOpening(db, tenantId, clock)
  return opening ? `Agora estamos fechados. Abrimos ${opening.dayLabel} às ${opening.time}.` : null
}

/**
 * Plano com o texto dos factos pedidos, ou `null` se algum deles não está no cadastro (o redator
 * citou um facto vazio: a falta é honesta). Com `localizacao`, o plano leva o botão do mapa.
 */
export function clinicFactsPlan(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  conversationId: string,
  context: AiContextPayload,
  keys: readonly string[],
): CatalogReplyPlan | null {
  const wanted = new Set(keys.filter(isWritableClinicFact))
  if (wanted.size === 0) return null
  const clinic = context.clinic
  const parts: string[] = []
  let map = false
  for (const key of WRITABLE_CLINIC_FACTS) {
    if (!wanted.has(key)) continue
    let part: string | null = null
    if (key === 'nome') part = clinic?.name ? `A clínica se chama ${clinic.name}.` : null
    else if (key === 'agora') part = nowSentence(db, tenantId, clock)
    else if (key === 'expediente') {
      const lines = clinic?.openingHours ?? []
      part = lines.length > 0 ? sayAct('informar_expediente', conversationId, { lista: lines.join('\n') }, `Funcionamos assim:\n${lines.join('\n')}`) : null
    } else if (key === 'remarcacao') {
      // O texto das regras é da clínica, escrito para a cliente: sai como está, sem o rótulo interno
      // do facto (laboratório 12/12/2026, «Cancelamento: Para reservar…»). Com os dois factos, a
      // mesma junção da resposta de `politica`, para as duas etiquetas dizerem o mesmo.
      const resched = clinic?.reschedulePolicy?.trim() ?? ''
      if (wanted.has('cancelamento')) {
        const cancel = clinic?.cancellationPolicy?.trim() ?? ''
        part = resched && cancel ? joinPolicyParts(cancel, resched) : null
      } else part = resched || null
    } else if (key === 'cancelamento') {
      if (wanted.has('remarcacao')) continue
      part = clinic?.cancellationPolicy?.trim() || null
    }
    else if (key === 'sinal') part = clinic?.signalEnabled === false ? NO_SIGNAL_FACT : null
    else {
      const url = ensureClinicSettings(db, tenantId, clock).googleBusinessUrl.trim()
      part = url ? locationMapOfferBody(conversationId, url) : null
      map = Boolean(part)
    }
    if (!part) return null
    parts.push(part)
  }
  return catalogPlan(parts.join('\n\n'), map ? { kind: 'mapa' } : {})
}
