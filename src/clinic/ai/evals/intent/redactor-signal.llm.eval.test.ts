/**
 * DEC-293, lacuna 2: em produção (sem classificador) as perguntas pelo sinal não são decididas pelo
 * léxico e vão ao redator, que recebe o facto `sinal`. O laboratório corre sempre o classificador e
 * nunca chega a esse caminho. Esta medição chama o modelo real com o mesmo pedido de produção
 * (`generateExceptionReply`: contexto, factos e ferramenta por pedido) sobre todas as amostras
 * `sinal` e `politica` do corpus, com o sinal ligado e desligado, e confere a mensagem que sai.
 *
 * Só corre com EVAL_INTENT_LLM=live (workflow manual `eval-intent.yml`); sem isso não gasta nada.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { missingGatewayKeys } from '../../../../ai'
import { createControllableClock } from '../../../../db/clock'
import { setClinicAiAssistEnabled } from '../../../config/settings'
import { upsertContact } from '../../../contacts'
import { workerCaller } from '../../../index'
import { createConversation } from '../../../inbox/conversations'
import { bootClinicDb } from '../../../test-db'
import { generateExceptionReply } from '../../exception-reply'
import { NO_SIGNAL_SENTENCE } from '../../policy-reply'
import type { AiAssistDeps } from '../../types'
import { buildEvalLiveAdapter } from '../live-adapter'
import { INTENT_CORPUS } from './corpus'

const LIVE = (process.env.EVAL_INTENT_LLM ?? '').toLowerCase() === 'live'
const CEILING_USD = 2
const NOW = Date.UTC(2026, 11, 14, 13, 0, 0)
const SIGNAL_POLICY = 'Para reservar, pague o sinal de R$ 50,00 por Pix em até 30 min.'
const RULES = 'Remarque ou cancele com 24 h de antecedência.'

type Row = { label: string; text: string; signalOn: boolean; reply: string; ok: boolean; why: string; raw: string }

/** O que a mensagem tem de dizer, pela classe da pergunta e pelo estado do sinal. */
export function judgeSignalReply(label: 'sinal' | 'politica', signalOn: boolean, reply: string): { ok: boolean; why: string } {
  const falseAboutSignal = signalOn ? reply.includes(NO_SIGNAL_SENTENCE) : /R\$\s?50/.test(reply)
  if (falseAboutSignal) return { ok: false, why: signalOn ? 'diz «sem sinal» com o sinal ligado' : 'cita o sinal desligado' }
  if (label === 'sinal') {
    const ok = signalOn ? reply.includes('R$ 50,00') : reply.includes(NO_SIGNAL_SENTENCE)
    return { ok, why: ok ? '' : 'não responde pelo sinal' }
  }
  const ok = reply.includes(RULES) || (signalOn && reply.includes('R$ 50,00'))
  return { ok, why: ok ? '' : 'não dá as regras' }
}

describe('juiz da medição do redator com o sinal', () => {
  it('confere a classe e o estado do sinal', () => {
    expect(judgeSignalReply('sinal', false, NO_SIGNAL_SENTENCE).ok).toBe(true)
    expect(judgeSignalReply('sinal', true, NO_SIGNAL_SENTENCE).ok).toBe(false)
    expect(judgeSignalReply('sinal', false, SIGNAL_POLICY).ok).toBe(false)
    expect(judgeSignalReply('sinal', true, SIGNAL_POLICY).ok).toBe(true)
    expect(judgeSignalReply('politica', false, RULES).ok).toBe(true)
    expect(judgeSignalReply('politica', false, `${NO_SIGNAL_SENTENCE}\n\n${RULES}`).ok).toBe(true)
    expect(judgeSignalReply('politica', false, NO_SIGNAL_SENTENCE).ok).toBe(false)
  })
})

describe(`redator com o facto sinal (${LIVE ? 'live' : 'sem execução'})`, () => {
  it(
    'produção sem classificador: as perguntas de sinal e de regras recebem a resposta certa',
    async () => {
      if (!LIVE) {
        process.stdout.write('\nRedator e sinal: sem execução (defina EVAL_INTENT_LLM=live). Nada foi gasto.\n')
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
      // A saída bruta do modelo (envelope com tipo, fatos_usados e partes) vai ao relatório das
      // erradas: sem ela não se distingue `nao_sei` de `parcial` sem parte que valha (DEC-297).
      let lastRaw = ''
      const adapter = {
        ...live.adapter,
        generate: async (req: Parameters<typeof live.adapter.generate>[0]) => {
          const gen = await live.adapter.generate(req)
          lastRaw = gen.ok ? gen.text : `(erro: ${gen.code})`
          return gen
        },
      }

      const samples = INTENT_CORPUS.filter((s) => s.label === 'sinal' || s.label === 'politica')
      const rows: Row[] = []
      const unmeasured: string[] = []
      for (const signalOn of [true, false]) {
        for (const sample of samples) {
          if (live.spentUsd() >= CEILING_USD) break
          const clock = createControllableClock(NOW)
          const { db, close } = bootClinicDb({ clock })
          try {
            const tenantId = 'clinic-eval-signal'
            const caller = workerCaller(tenantId)
            setClinicAiAssistEnabled(db, tenantId, true, clock)
            db.run(
              `UPDATE clinic_settings SET signal_enabled = ?, signal_cancellation_policy = ?, reschedule_policy = ? WHERE id = 1 AND tenant_id = ?`,
              signalOn ? 1 : 0,
              SIGNAL_POLICY,
              RULES,
              tenantId,
            )
            const contact = upsertContact(db, { tenantId, waId: '5500000999001', displayName: 'Ana' }, clock)
            const conv = createConversation(db, { tenantId, contactId: contact.id, status: 'open' }, clock)
            const deps = { mode: 'live', adapter } as unknown as AiAssistDeps
            const ask = () =>
              generateExceptionReply(db, caller, clock, deps, { conversationId: conv.id, question: sample.text })
            let out = await ask()
            for (const waitMs of [2_000, 5_000, 10_000, 20_000]) {
              if (out.ok || !out.rejection?.startsWith('rate_limit')) break
              await new Promise((r) => setTimeout(r, waitMs))
              out = await ask()
            }
            if (!out.ok && out.rejection?.startsWith('rate_limit')) {
              unmeasured.push(`${sample.text} (sinal ${signalOn ? 'ligado' : 'desligado'})`)
              continue
            }
            const reply = out.ok ? out.text : `(recusada: ${out.rejection ?? 'sem código'})`
            const verdict = out.ok ? judgeSignalReply(sample.label as 'sinal' | 'politica', signalOn, reply) : { ok: false, why: 'recusada' }
            rows.push({ label: sample.label, text: sample.text, signalOn, reply, raw: lastRaw, ...verdict })
          } finally {
            close()
          }
        }
      }

      const line = (label: string, on: boolean) => {
        const g = rows.filter((r) => r.label === label && r.signalOn === on)
        return `  ${label.padEnd(9)} sinal ${on ? 'ligado   ' : 'desligado'} certas ${g.filter((r) => r.ok).length}/${g.length}`
      }
      const wrong = rows.filter((r) => !r.ok)
      const report = [
        '### Redator com o facto sinal (DEC-293, produção sem classificador)',
        '',
        '```',
        `Perguntas: ${samples.length} × sinal ligado e desligado; custo ≈ US$ ${live.spentUsd().toFixed(3)}`,
        line('sinal', true),
        line('sinal', false),
        line('politica', true),
        line('politica', false),
        `  não medidas (limite do provedor): ${unmeasured.length}`,
        ...(wrong.length ? ['  Erradas:', ...wrong.map((r) => `    [${r.label}, sinal ${r.signalOn ? 'ligado' : 'desligado'}] «${r.text}» → ${r.why}: ${JSON.stringify(r.reply.slice(0, 120))}\n      bruto: ${r.raw.replace(/\s+/g, ' ').slice(0, 600)}`)] : []),
        ...(unmeasured.length ? ['  Não medidas:', ...unmeasured.map((t) => `    ${t}`)] : []),
        '```',
        '',
      ].join('\n')
      process.stdout.write(`\n${report}\n`)
      mkdirSync('.eval', { recursive: true })
      writeFileSync('.eval/redactor-signal.md', report)
    },
    30 * 60_000,
  )
})
