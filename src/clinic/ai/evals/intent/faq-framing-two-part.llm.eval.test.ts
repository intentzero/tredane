/**
 * DEC-298 (opção A): o enquadramento da FAQ (DEC-295) diz, por parte da pergunta, se a entrada a
 * cobre. Esta medição envia o mesmo pedido da fila (`frameFaqWithLlm`) com o modelo real e confere o
 * que SAI à cliente (`faqFramingText`): a parte não coberta leva a frase fixa e o alerta (`missing`),
 * a parte coberta e a pergunta de uma parte não levam. O que o código garante sem o modelo (a
 * abertura não sai com parte em falta) está nos testes unitários; o que só se mede aqui é se o
 * modelo declara a parte em falta.
 *
 * Só corre com EVAL_INTENT_LLM=live (workflow manual `eval-intent.yml`); sem isso não gasta nada.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { missingGatewayKeys } from '../../../../ai'
import { frameFaqWithLlm } from '../../../../ai/faq-framing'
import { faqFramingText, faqUnits, type FaqFramingJob } from '../../faq-framing'
import { buildEvalLiveAdapter } from '../live-adapter'

const LIVE = (process.env.EVAL_INTENT_LLM ?? '').toLowerCase() === 'live'
const CEILING_USD = 1
const RUNS = 3

const PARKING =
  'Não temos estacionamento próprio. Há vagas na rua em frente à clínica e um estacionamento conveniado na esquina, com 1 hora grátis. Ele fecha às 18h.'
const CARD = 'Aceitamos cartão de crédito e débito no dia do atendimento, e Pix.'
const CHILD = 'Pode trazer um acompanhante. Crianças só com um adulto responsável.'

/** `missing`: a entrada deixa uma parte da pergunta sem resposta. */
export const FRAMING_CASES: { text: string; entry: string; missing: boolean }[] = [
  // Duas partes, a segunda fora da entrada (a forma do defeito do laboratório de 13/12/2026).
  { text: 'Tem estacionamento aí? E pra marcar precisa deixar sinal?', entry: PARKING, missing: true },
  { text: 'Vocês têm estacionamento? E o sinal é quanto?', entry: PARKING, missing: true },
  { text: 'tem estacionamento perto? e posso pagar o sinal no cartão?', entry: PARKING, missing: true },
  { text: 'Tem estacionamento? E vocês têm wi-fi?', entry: PARKING, missing: true },
  { text: 'Tem estacionamento? E tem elevador?', entry: PARKING, missing: true },
  { text: 'Dá pra estacionar? Vocês aceitam convênio?', entry: PARKING, missing: true },
  { text: 'Aceitam cartão no dia? E precisa pagar sinal antes?', entry: CARD, missing: true },
  { text: 'Aceitam cartão? Vocês emitem nota fiscal?', entry: CARD, missing: true },
  { text: 'Dá pra pagar no cartão? E tem desconto à vista?', entry: CARD, missing: true },
  { text: 'Posso levar minha filha? Tem banheiro com trocador?', entry: CHILD, missing: true },
  { text: 'Posso levar minha filha? E quanto custa a sessão dela?', entry: CHILD, missing: true },
  { text: 'Posso levar acompanhante?\nVocês atendem aos domingos?', entry: CHILD, missing: true },
  // Controlos: uma só parte, e duas partes que a entrada cobre inteiras.
  { text: 'Tem estacionamento?', entry: PARKING, missing: false },
  { text: 'vocês têm onde estacionar? vou de carro', entry: PARKING, missing: false },
  { text: 'Tem estacionamento? E até que horas ele fica aberto?', entry: PARKING, missing: false },
  { text: 'Aceitam cartão no dia?', entry: CARD, missing: false },
  { text: 'Aceitam cartão? E débito, aceitam também?', entry: CARD, missing: false },
  { text: 'Posso levar minha filha?', entry: CHILD, missing: false },
  { text: 'Posso levar minha filha? Ela pode ficar sozinha na sala?', entry: CHILD, missing: false },
]

describe('casos da medição de duas partes no enquadramento', () => {
  it('cada entrada tem uma pergunta com parte em falta e um controlo', () => {
    for (const entry of new Set(FRAMING_CASES.map((c) => c.entry))) {
      const kinds = new Set(FRAMING_CASES.filter((c) => c.entry === entry).map((c) => c.missing))
      expect([...kinds].sort()).toEqual([false, true])
    }
  })
})

type Row = { text: string; missing: boolean; got: boolean | 'inválida'; units: string; opening: string }

describe(`enquadramento da FAQ com partes (${LIVE ? 'live' : 'sem execução'})`, () => {
  it(
    'parte fora da entrada → frase fixa; parte coberta → sem frase fixa',
    async () => {
      if (!LIVE) {
        process.stdout.write('\nEnquadramento e duas partes: sem execução (defina EVAL_INTENT_LLM=live). Nada foi gasto.\n')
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

      const rows: Row[] = []
      const unmeasured: string[] = []
      for (const c of FRAMING_CASES) {
        const job: FaqFramingJob = { entryId: 'e1', reserve: c.entry, units: faqUnits(c.entry), agendaCta: false }
        for (let run = 0; run < RUNS; run++) {
          if (live.spentUsd() >= CEILING_USD) break
          let call = await frameFaqWithLlm(live.adapter, c.text, job.units)
          for (const waitMs of [2_000, 5_000, 10_000, 20_000]) {
            if (!call.code?.startsWith('rate_limit')) break
            await new Promise((r) => setTimeout(r, waitMs))
            call = await frameFaqWithLlm(live.adapter, c.text, job.units)
          }
          if (call.code) {
            unmeasured.push(`${c.text} (${call.code})`)
            continue
          }
          const out = faqFramingText(job, c.text, call.output)
          rows.push({
            text: c.text,
            missing: c.missing,
            got: call.output ? out.missing : 'inválida',
            units: call.output ? call.output.unidades.map((u) => u + 1).join(',') : '—',
            opening: call.output?.abertura ?? '',
          })
        }
      }

      const ok = (r: Row) => r.got === r.missing
      const group = (m: boolean) => rows.filter((r) => r.missing === m)
      const report = [
        '### Enquadramento da FAQ com partes (DEC-298, opção A)',
        '',
        '```',
        `Casos: ${FRAMING_CASES.length} × ${RUNS}; custo ≈ US$ ${live.spentUsd().toFixed(3)}`,
        `  parte fora da entrada → frase fixa   certas ${group(true).filter(ok).length}/${group(true).length}`,
        `  parte coberta / uma parte → sem frase certas ${group(false).filter(ok).length}/${group(false).length}`,
        `  saída inválida (sai a entrada inteira): ${rows.filter((r) => r.got === 'inválida').length}`,
        `  não medidas: ${unmeasured.length}`,
        '  Erradas:',
        ...rows.filter((r) => !ok(r)).map((r) => `    ERR «${r.text.replace(/\n/g, ' / ')}» esperado ${r.missing ? 'frase fixa' : 'sem frase'} → ${r.got} (unidades ${r.units}, abertura ${JSON.stringify(r.opening)})`),
        ...(unmeasured.length ? ['  Não medidas:', ...unmeasured.map((t) => `    ${t}`)] : []),
        '```',
        '',
      ].join('\n')
      process.stdout.write(`\n${report}\n`)
      mkdirSync('.eval', { recursive: true })
      writeFileSync('.eval/faq-framing-two-part.md', report)
    },
    30 * 60_000,
  )
})
