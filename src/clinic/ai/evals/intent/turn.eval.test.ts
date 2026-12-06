/**
 * Medição da ordem completa do turno sobre o corpus (ADR-0019 passo 1, DEC-243).
 *
 * Cada amostra corre na ordem real de `runDueAutoDrafts` numa clínica de teste, com o modelo fora
 * do DO (`llmOutOfDo`) e sem fila: se nenhuma camada por palavras decidir, o turno fica
 * `awaiting_llm` e conta como `modelo`. Nada é enviado nem chamado fora do processo.
 *
 * **Não é gate** (passo 3 do ADR). Imprime, por resultado esperado, quantas amostras o léxico
 * decidiu bem, decidiu mal ou deixou para o modelo, e a precisão de cada resultado que o léxico
 * produz. As asserções só protegem a integridade do corpus e da medição.
 */
import { describe, expect, it } from 'vitest'
import { enqueueAutoDraft, runDueAutoDrafts } from '../../index'
import { AI_TRANSPARENCY_TEXT } from '../../human-handoff'
import { zonedCivilToUtc } from '../../../scheduling'
import { createClientWebHarness } from '../dialogs/clientweb-driver'
import { GU_TZ, seedFutureAppointment } from '../dialogs/gu-cases'
import { bootDialogScenario } from '../dialogs/scenario'
import { INTENT_CORPUS } from './corpus'
import { OVERRIDES, TURN_CORPUS, type TurnOutcome, type TurnSample } from './turn-corpus'

/** `info_agenda`: resposta do cadastro e «Abrir agenda» na mesma bolha (P6, turno misto). */
type Measured = { sample: TurnSample; outcome: TurnOutcome | 'info_agenda' | `outro:${string}`; reply: string }

/** O resultado cumpre o esperado? `info_agenda` serve a quem pediu informação e a quem pediu agenda. */
function isRight(r: Measured): boolean {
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

async function measure(sample: TurnSample): Promise<Measured> {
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
    })
    const reply = s.outboundBodies().slice(before).join('\n')
    const first = out[0]
    return { sample, outcome: first ? outcomeOf(first.status, first.reason, reply) : 'outro:sem_resultado', reply }
  } finally {
    s.close()
  }
}

function pct(n: number, d: number): string {
  return d === 0 ? '—' : `${Math.round((100 * n) / d)} %`
}

function report(rows: Measured[]): string {
  const lines: string[] = []
  const lexical = rows.filter((r) => r.outcome !== 'modelo')
  const right = lexical.filter(isRight)
  lines.push(
    `Ordem completa do turno — ${rows.length} amostras; o léxico decidiu ${lexical.length} ` +
      `(${right.length} certas, ${lexical.length - right.length} erradas, precisão ${pct(right.length, lexical.length)}); ` +
      `${rows.length - lexical.length} foram ao modelo.`,
  )
  lines.push('', 'Por resultado esperado: n | léxico certo | léxico errado | modelo')
  const expected = [...new Set(rows.map((r) => r.sample.expected))].sort()
  for (const e of expected) {
    const g = rows.filter((r) => r.sample.expected === e)
    const toModel = g.filter((r) => r.outcome === 'modelo').length
    const ok = g.filter((r) => r.outcome !== 'modelo' && isRight(r)).length
    lines.push(`  ${e.padEnd(10)} ${String(g.length).padStart(4)} | ${String(ok).padStart(4)} | ${String(g.length - ok - toModel).padStart(4)} | ${String(toModel).padStart(4)}`)
  }
  lines.push('', 'Precisão de cada resultado que o léxico produz (certas / decididas):')
  const produced = [...new Set(lexical.map((r) => r.outcome))].sort()
  for (const o of produced) {
    const g = lexical.filter((r) => r.outcome === o)
    const ok = g.filter(isRight).length
    lines.push(`  ${String(o).padEnd(10)} ${pct(ok, g.length).padStart(6)}  (${ok}/${g.length})`)
  }
  const wrong = lexical.filter((r) => !isRight(r))
  if (wrong.length > 0) {
    lines.push('', 'Decisões erradas do léxico (esperado → obtido):')
    const byPair = new Map<string, Measured[]>()
    for (const r of wrong) {
      const k = `${r.sample.expected} → ${r.outcome}`
      byPair.set(k, [...(byPair.get(k) ?? []), r])
    }
    for (const [k, g] of [...byPair.entries()].sort((a, b) => b[1].length - a[1].length)) {
      lines.push(`  ${k} (${g.length})`)
      for (const r of g) lines.push(`    «${r.sample.text}» → «${r.reply.replace(/\s+/g, ' ').slice(0, 90)}»`)
    }
  }
  return lines.join('\n')
}

describe('corpus da ordem completa do turno (medição, ADR-0019 passo 1)', () => {
  it('o corpus é válido', () => {
    expect(TURN_CORPUS.length).toBeGreaterThanOrEqual(200)
    const keys = TURN_CORPUS.map((s) => `${s.text}|${s.upcoming}`)
    expect(new Set(keys).size).toBe(keys.length)
    const texts = new Set(INTENT_CORPUS.map((s) => s.text))
    expect(Object.keys(OVERRIDES).filter((t) => !texts.has(t))).toEqual([])
  })

  it('relatório: o que o léxico decide antes do modelo', async () => {
    const rows: Measured[] = []
    for (const sample of TURN_CORPUS) rows.push(await measure(sample))
    console.log(report(rows))
    // Integridade: todo turno tem um resultado conhecido.
    expect(rows.filter((r) => r.outcome.startsWith('outro:')).map((r) => `${r.outcome} «${r.sample.text}»`)).toEqual([])
  }, 600_000)
})
