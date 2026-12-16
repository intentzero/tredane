/**
 * DEC-294: perguntas com duas partes pela FAQ publicada. A etiqueta `faq_clinic` reabre o turno para
 * o redator com a resposta publicada como facto `calculado` inteiro (`computedFactsWhole`). No
 * laboratório de 13/12/2026 o modelo real disse `nao_sei` e a parte respondida perdeu-se. Esta
 * medição envia o mesmo pedido da fila (`llm-queue-consumer`: contexto, factos, ferramenta) e regista
 * o envelope que o modelo devolve, para a correção ir à camada que a medição apontar.
 *
 * Só corre com EVAL_INTENT_LLM=live (workflow manual `eval-intent.yml`); sem isso não gasta nada.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  AI_MAX_OUTPUT_TOKENS_REPLY,
  DEFAULT_ROLE_MODELS,
  AI_TIMEOUT_MS,
  EXCEPTION_STABLE_SYSTEM,
  buildExceptionUserContent,
  exceptionFactKeys,
  missingGatewayKeys,
  redactToolRequest,
  type AiContextPayload,
} from '../../../../ai'
import { createControllableClock } from '../../../../db/clock'
import { setClinicAiAssistEnabled } from '../../../config/settings'
import { upsertContact } from '../../../contacts'
import { createConversation } from '../../../inbox/conversations'
import { bootClinicDb } from '../../../test-db'
import { buildAiContextPayload } from '../../context'
import { buildCancellationPolicyReply } from '../../policy-reply'
import { redactorVerdictOnFacts } from '../../redactor-reply'
import { buildEvalLiveAdapter } from '../live-adapter'

const LIVE = (process.env.EVAL_INTENT_LLM ?? '').toLowerCase() === 'live'
const CEILING_USD = 1
const RUNS = 3
const NOW = Date.UTC(2026, 11, 14, 13, 0, 0)
// O texto do laboratório (staging, clínica demo): sinal + remarcar + cancelar, três parágrafos. A
// resposta publicada que o código entrega ao redator é `buildCancellationPolicyReply` sobre ele.
const SIGNAL_POLICY =
  'Para reservar, pague o sinal de R$ 50,00 por Pix em até 30 min. O horário só fica reservado depois do pagamento.\n\nSe remarcar com pelo menos 24 h de antecedência, o sinal já pago vale para o novo horário. Não há devolução por Pix.\n\nCancelamento com pelo menos 24 h de antecedência: o sinal fica como crédito para o próximo horário. Com menos de 24 h, o sinal não se devolve.'
const SIGNAL_MARK = '@sinal'

const CARD = 'Sim, aceitamos cartão de crédito e débito no dia.'
const PARKING = 'Sim, há vagas na rua em frente à clínica.'
const CHILD = 'Pode trazer acompanhante; crianças só com um adulto responsável.'

type Expect = 'parcial' | 'responde'
/** Pergunta, resposta publicada que casou (o facto `calculado`) e o veredicto certo. */
export const TWO_PART_CASES: { text: string; published: string; expect: Expect }[] = [
  { text: 'Aceitam cartão no dia? E precisa pagar sinal antes?', published: SIGNAL_MARK, expect: 'parcial' },
  { text: 'Posso levar minha filha? E o sinal é quanto?', published: SIGNAL_MARK, expect: 'parcial' },
  { text: 'Aceitam cartão no dia? E vocês têm wi-fi?', published: CARD, expect: 'parcial' },
  { text: 'Aceitam cartão? Vocês emitem nota fiscal?', published: CARD, expect: 'parcial' },
  { text: 'Tem estacionamento? E dá pra ir de bicicleta, tem onde prender?', published: PARKING, expect: 'parcial' },
  { text: 'Tem estacionamento? E tem elevador?', published: PARKING, expect: 'parcial' },
  { text: 'Posso levar minha filha? Tem banheiro com trocador?', published: CHILD, expect: 'parcial' },
  { text: 'Aceitam cartão no dia?', published: CARD, expect: 'responde' },
  { text: 'Tem estacionamento?', published: PARKING, expect: 'responde' },
  { text: 'Precisa pagar sinal antes?', published: SIGNAL_MARK, expect: 'responde' },
  { text: 'Posso levar minha filha?', published: CHILD, expect: 'responde' },
]

describe('casos da medição de duas partes', () => {
  it('cada pergunta de duas partes tem um controlo de uma parte com a mesma resposta publicada', () => {
    for (const p of new Set(TWO_PART_CASES.map((c) => c.published))) {
      const kinds = new Set(TWO_PART_CASES.filter((c) => c.published === p).map((c) => c.expect))
      expect([...kinds].sort()).toEqual(['parcial', 'responde'])
    }
  })
})

type Row = { text: string; expect: Expect; got: string; kind: string; facts: string; msg: string }

describe(`redator com a resposta publicada da FAQ (${LIVE ? 'live' : 'sem execução'})`, () => {
  it(
    'duas partes → parcial com a parte publicada; uma parte → resposta',
    async () => {
      if (!LIVE) {
        process.stdout.write('\nRedator e duas partes: sem execução (defina EVAL_INTENT_LLM=live). Nada foi gasto.\n')
        return
      }
      const gateway = {
        accountId: process.env.CF_ACCOUNT_ID ?? '',
        gatewayId: process.env.AI_GATEWAY_ID ?? '',
        gatewayToken: process.env.AI_GATEWAY_TOKEN ?? '',
        anthropicApiKey: process.env.ANTHROPIC_API_KEY,
        ...(process.env.AI_GATEWAY_BYOK_ALIAS ? { byokAlias: process.env.AI_GATEWAY_BYOK_ALIAS } : {}),
      }
      const missing = missingGatewayKeys(gateway)
      if (missing.length > 0) throw new Error(`Faltam variáveis do gateway: ${missing.join(', ')}`)
      const live = buildEvalLiveAdapter(gateway, { ceilingUsd: CEILING_USD })

      const clock = createControllableClock(NOW)
      const { db, close } = bootClinicDb({ clock })
      const rows: Row[] = []
      const unmeasured: string[] = []
      try {
        const tenantId = 'clinic-eval-two-part'
        setClinicAiAssistEnabled(db, tenantId, true, clock)
        db.run(
          `UPDATE clinic_settings SET signal_enabled = 1, signal_cancellation_policy = ? WHERE id = 1 AND tenant_id = ?`,
          SIGNAL_POLICY,
          tenantId,
        )
        const signalPublished = buildCancellationPolicyReply(db, tenantId, clock)
        for (const c0 of TWO_PART_CASES) {
          const c = { ...c0, published: c0.published === SIGNAL_MARK ? signalPublished : c0.published }
          for (let run = 0; run < RUNS; run++) {
            if (live.spentUsd() >= CEILING_USD) break
            const contact = upsertContact(db, { tenantId, channel: 'whatsapp', address: `55000009990${rows.length + unmeasured.length + 10}`, displayName: 'Ana' }, clock)
            const conv = createConversation(db, { tenantId, contactId: contact.id, status: 'open' }, clock)
            const context = (await buildAiContextPayload(db, tenantId, conv.id, { clock, clinicName: 'Clínica Fictícia' })).payload as AiContextPayload
            const ask = () =>
              live.adapter.generate({
                kind: 'reply',
                profile: 'exception',
                context,
                warnings: [],
                servicesWithoutPrice: [],
                servicesWithoutExplanation: [],
                explanationSources: [],
                maxOutputTokens: AI_MAX_OUTPUT_TOKENS_REPLY,
                timeoutMs: AI_TIMEOUT_MS,
                model: DEFAULT_ROLE_MODELS.redator,
                systemPromptOverride: EXCEPTION_STABLE_SYSTEM,
                userContentOverride: buildExceptionUserContent({ context, question: c.text, computedFacts: c.published, computedFactsWhole: true }),
                cacheStablePrefix: true,
                ...redactToolRequest(exceptionFactKeys(context, c.published)),
              })
            let gen = await ask()
            for (const waitMs of [2_000, 5_000, 10_000, 20_000]) {
              if (gen.ok || !String(gen.code).startsWith('rate_limit')) break
              await new Promise((r) => setTimeout(r, waitMs))
              gen = await ask()
            }
            if (!gen.ok) {
              unmeasured.push(`${c.text} (${gen.code})`)
              continue
            }
            const verdict = redactorVerdictOnFacts(gen.text, { context, computedFacts: c.published, computedFactsWhole: true })
            let env: { tipo?: string; fatos_usados?: unknown; mensagem?: string } = {}
            try {
              env = JSON.parse(gen.text)
            } catch {
              env = { mensagem: gen.text }
            }
            rows.push({
              text: c.text,
              expect: c.expect,
              got: verdict ? verdict.verdict : 'inválido',
              kind: String(env.tipo ?? '?'),
              facts: Array.isArray(env.fatos_usados) ? env.fatos_usados.join(',') : String(env.fatos_usados ?? ''),
              msg: String(env.mensagem ?? '').slice(0, 140),
            })
          }
        }
      } finally {
        close()
      }

      const ok = (r: Row) => r.got === r.expect
      const group = (e: Expect) => rows.filter((r) => r.expect === e)
      const report = [
        '### Redator com a resposta publicada da FAQ (DEC-294, duas partes)',
        '',
        '```',
        `Casos: ${TWO_PART_CASES.length} × ${RUNS}; custo ≈ US$ ${live.spentUsd().toFixed(3)}`,
        `  duas partes → parcial  certas ${group('parcial').filter(ok).length}/${group('parcial').length}`,
        `  uma parte   → resposta certas ${group('responde').filter(ok).length}/${group('responde').length}`,
        `  não medidas: ${unmeasured.length}`,
        '  Todas:',
        ...rows.map((r) => `    ${ok(r) ? 'ok ' : 'ERR'} «${r.text}» esperado ${r.expect} → ${r.got} (tipo ${r.kind}, fatos ${r.facts || '—'}) ${JSON.stringify(r.msg)}`),
        ...(unmeasured.length ? ['  Não medidas:', ...unmeasured.map((t) => `    ${t}`)] : []),
        '```',
        '',
      ].join('\n')
      process.stdout.write(`\n${report}\n`)
      mkdirSync('.eval', { recursive: true })
      writeFileSync('.eval/redactor-two-part.md', report)
    },
    30 * 60_000,
  )
})
