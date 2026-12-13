/**
 * A ordem real do turno sobre uma amostra (ADR-0019 passo 1, DEC-243), partilhada pelas medições.
 *
 * Cada amostra corre em `runDueAutoDrafts` numa clínica de teste, com o modelo fora do DO
 * (`llmOutOfDo`) e sem fila: se nenhuma camada por palavras decidir, o turno fica `awaiting_llm`
 * e conta como `modelo`. Nada é enviado nem chamado fora do processo.
 *
 * Usada pelo gate `turn.eval.test.ts` e pela medição live do classificador
 * (`intent.llm.eval.test.ts`): o classificador só é chamado nas frases que esta ordem lhe entrega.
 */
import { enqueueAutoDraft, runDueAutoDrafts } from '../../index'
import { AI_TRANSPARENCY_TEXT } from '../../human-handoff'
import { zonedCivilToUtc } from '../../../scheduling'
import { createClientWebHarness } from '../dialogs/clientweb-driver'
import { GU_TZ, seedFutureAppointment } from '../dialogs/gu-cases'
import { bootDialogScenario } from '../dialogs/scenario'
import type { TurnOutcome, TurnSample } from './turn-corpus'

/** `modelo←<id>`: a regra reconheceu, mas é pista e cedeu ao classificador. */
export const DEFERRED_PREFIX = 'modelo←'

/** `info_agenda`: resposta do cadastro e «Abrir agenda» na mesma bolha (P6, turno misto). */
export type Measured = {
  sample: TurnSample
  outcome: TurnOutcome | 'info_agenda' | `outro:${string}`
  reply: string
  /** Ponto de decisão que fechou o turno (ADR-0019 passo 2), ou `modelo`. */
  point: string
}

/** O resultado cumpre o esperado? `info_agenda` serve a quem pediu informação e a quem pediu agenda. */
export function isRight(r: Measured): boolean {
  if (r.outcome === r.sample.expected) return true
  return r.outcome === 'info_agenda' && (r.sample.expected === 'info' || r.sample.expected === 'agenda')
}

const ECHO_RE = /Não entendi/i
/** P6: preço ou duração de um serviço com «Abrir agenda» é resposta de informação (mesma regra de `handleCatalogInfo`). */
const SERVICE_FACT_RE = /R\$\s*\d|\b\d+\s*min\b/i

function outcomeOf(status: string, reason: string | undefined, reply: string): Measured['outcome'] {
  if (status === 'awaiting_llm') return 'modelo'
  switch (reason) {
    case 'web_agendar_link':
      return SERVICE_FACT_RE.test(reply) ? 'info_agenda' : 'agenda'
    case 'web_home_link':
    case 'hub_opening':
    case 'hub_meus':
      return 'agenda'
    case 'web_remarcar_link':
      return 'remarcar'
    case 'web_cancelar_link':
      return 'cancelar'
    case 'catalog_reply':
    case 'catalog_consult':
      if (reply.includes(AI_TRANSPARENCY_TEXT)) return 'ia'
      if (ECHO_RE.test(reply)) return 'eco'
      return 'info'
    case 'human_team_offer':
    case 'health_safety_notice':
      return 'team'
    case 'human_handoff':
    case 'human_only':
    case 'customer_requested':
      return 'pausa'
    case 'post_booking_farewell':
    case 'how_to_end':
      return 'despedida'
    case 'off_topic_redirect':
      return 'conversa'
    default:
      return `outro:${reason ?? status}`
  }
}

export async function measure(sample: TurnSample, opts: { classifier?: boolean } = {}): Promise<Measured> {
  const s = bootDialogScenario()
  try {
    const clientWeb = createClientWebHarness()
    s.prepareClientWebOffer = clientWeb.prepareOffer
    if (sample.upcoming) {
      seedFutureAppointment(s, {
        id: 'apt_turn_corpus',
        serviceId: s.ids.peeling,
        professionalId: s.ids.bia,
        startsAt: zonedCivilToUtc(GU_TZ, 2026, 11, 25, 10, 0),
      })
    }
    const before = s.outboundBodies().length
    const messageId = s.sayInbound(sample.text)
    enqueueAutoDraft(s.db, s.tenantId, { conversationId: s.conversationId, messageId }, s.clock)
    s.clock.advance(7_000)
    const out = await runDueAutoDrafts(s.db, s.caller, s.clock, {
      mode: 'synthetic',
      adapter: s.adapter,
      prepareClientWebOffer: clientWeb.prepareOffer,
      clinicName: 'Clínica Teste Paulo',
      // Sem fila: o turno que chega ao modelo fica `awaiting_llm` e não chama o adaptador.
      llmOutOfDo: true,
      // Classificador ligado (staging): as pistas de `decision-points.ts` cedem-lhe o turno.
      // Sem classificador (`classifier: false`, produção de hoje): as pistas decidem sozinhas.
      intentLlmEnabled: opts.classifier ?? true,
    })
    const reply = s.outboundBodies().slice(before).join('\n')
    const first = out[0]
    return {
      sample,
      outcome: first ? outcomeOf(first.status, first.reason, reply) : 'outro:sem_resultado',
      reply,
      point: first?.decisionPoint ?? 'sem_ponto',
    }
  } finally {
    s.close()
  }
}
