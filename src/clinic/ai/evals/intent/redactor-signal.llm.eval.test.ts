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
import { FAQ_MISSING_DETAIL_BODY } from '../../faq-clarification'
import { NO_SIGNAL_SENTENCE } from '../../policy-reply'
import type { AiAssistDeps } from '../../types'
import { buildEvalLiveAdapter } from '../live-adapter'
import { INTENT_CORPUS } from './corpus'

const LIVE = (process.env.EVAL_INTENT_LLM ?? '').toLowerCase() === 'live'
const CEILING_USD = 2
const NOW = Date.UTC(2026, 11, 14, 13, 0, 0)
const SIGNAL_POLICY = 'Para reservar, pague o sinal de R$ 50,00 por Pix em até 30 min.'
const RULES = 'Remarque ou cancele com 24 h de antecedência.'

type Row = { label: string; text: string; signalOn: boolean; reply: string; ok: boolean; why: string; extra: boolean; raw: string }

/**
 * O que responde a cada pergunta com os dois factos desta medição: `S` o sinal (o texto do sinal
 * ligado, ou «Não pedimos sinal para marcar.» desligado), `R` as regras de remarcar e cancelar,
 * `F` a frase de falta (os factos não respondem; DEC-297: um facto que não responde não sai).
 * Primeiro o sinal ligado, depois desligado. Onde a resposta é discutível aceitam-se as duas
 * (ex.: «tem multa?» com as regras de 24 h dá a regra ou a falta). Toda amostra `sinal` e
 * `politica` do corpus tem de estar aqui: o teste abaixo recusa uma nova sem classificação.
 */
type Answer = 'S' | 'R' | 'F'
export const SIGNAL_COVERAGE: Record<string, [on: Answer[], off: Answer[]]> = {
  'Se eu precisar cancelar, tem multa?': [['R', 'F'], ['R', 'F']],
  'Pra marcar precisa deixar sinal?': [['S'], ['S']],
  'Pra agendar precisa deixar algum valor?': [['S'], ['S']],
  'Qual a política de cancelamento?': [['R'], ['R']],
  'Como funciona o cancelamento?': [['R'], ['R']],
  'Como funciona se eu precisar remarcar em cima da hora?': [['R'], ['R']],
  'Se eu precisar mudar o dia depois de marcar, como funciona?': [['R'], ['R']],
  'Se eu pagar o sinal e depois cancelar em cima da hora, perco o dinheiro?': [['R', 'F'], ['S', 'R']],
  'Dá pra remarcar depois sem pagar de novo?': [['R', 'F'], ['S', 'R']],
  'Como funciona se eu precisar trocar o horário?': [['R'], ['R']],
  'Até quando posso cancelar sem perder o sinal?': [['R'], ['S', 'R']],
  'Caso eu precise desmarcar, devolvem o Pix?': [['R', 'F'], ['S', 'R']],
  'e se eu faltar, perco a grana do sinal?': [['F'], ['S']],
  'se der ruim e eu tiver que remarcar, tem taxa?': [['R', 'F'], ['R', 'F']],
  'Vocês cobram multa se eu faltar?': [['F'], ['F']],
  'Caso eu atrase, perco o horário?': [['F'], ['F']],
  'se eu cancelar com 1 dia de antecedencia recebo o sinal de volta': [['R', 'F'], ['S']],
  'Como faço pra pagar o sinal?': [['S'], ['S']],
  'Quanto é o sinal?': [['S'], ['S']],
  'Tem que pagar alguma coisa adiantado?': [['S'], ['S']],
  'Tenho quanto tempo pra pagar o sinal?': [['S'], ['S']],
  'O sinal pode ser no cartão ou só Pix?': [['S'], ['S']],
  'tem que dar entrada pra garantir o horário?': [['S'], ['S']],
  'como pago o sinal': [['S'], ['S']],
  'O valor do sinal é descontado do procedimento?': [['F'], ['S']],
  'Preciso pagar um sinal pra reservar o horário?': [['S'], ['S']],
  'Tem que deixar algum valor adiantado pra marcar?': [['S'], ['S']],
  'Como funciona o sinal?': [['S'], ['S']],
  'Vocês pedem sinal?': [['S'], ['S']],
  'Qual o valor do sinal pra garantir o horário?': [['S'], ['S']],
  'preciso dar um sinal pra marcar?': [['S'], ['S']],
  'o sinal e quanto': [['S'], ['S']],
  'Tem algum pagamento antecipado pra reservar?': [['S'], ['S']],
  'dá pra remarcar se eu precisar?': [['R'], ['R']],
  'Se eu precisar remarcar, tem alguma regra?': [['R'], ['R']],
  'Posso cancelar depois de marcar? Como funciona?': [['R'], ['R']],
  'se eu furar o horário, rola algum problema?': [['F'], ['F']],
  'Se eu cancelar em cima da hora perco o sinal?': [['R', 'F'], ['S']],
  'Preciso pagar alguma coisa antes pra reservar?': [['S'], ['S']],
  'Tem que pagar pra garantir a reserva?': [['S'], ['S']],
  'O sinal garante a vaga?': [['S', 'F'], ['S']],
  'Como funciona a reserva do horário?': [['S'], ['S', 'F']],
  'Cobram taxa de agendamento?': [['S'], ['S']],
  'pra segurar a vaga tem que pagar?': [['S'], ['S']],
  'a reserva so vale depois do pix?': [['S'], ['S']],
  'Se eu reservar e não for, perco o valor?': [['F'], ['S']],
  'Quanto tempo a reserva fica segura sem pagar?': [['S', 'F'], ['S', 'F']],
}

/** O que a mensagem diz, pelos textos que só o código escreve. */
function answersIn(reply: string, signalOn: boolean): Answer[] {
  const found: Answer[] = []
  if (reply.includes(signalOn ? 'R$ 50,00' : NO_SIGNAL_SENTENCE)) found.push('S')
  if (reply.includes(RULES)) found.push('R')
  if (reply.trim() === FAQ_MISSING_DETAIL_BODY) found.push('F')
  return found
}

/**
 * Certa quando a mensagem dá uma resposta aceite. Um facto a mais ao lado da resposta certa (o
 * sinal com as regras como complemento, `resposta` com os dois factos) não a torna errada: conta-se
 * à parte em `extra`. Errada é a mensagem sem nenhuma resposta aceite: o facto que não responde
 * dado como resposta, ou a falta onde os factos respondem. Dizer o contrário do estado do sinal é
 * sempre errado.
 */
export function judgeSignalReply(
  text: string,
  signalOn: boolean,
  reply: string,
): { ok: boolean; why: string; extra: boolean } {
  const falseAboutSignal = signalOn ? reply.includes(NO_SIGNAL_SENTENCE) : /R\$\s?50/.test(reply)
  if (falseAboutSignal)
    return { ok: false, why: signalOn ? 'diz «sem sinal» com o sinal ligado' : 'cita o sinal desligado', extra: false }
  const coverage = SIGNAL_COVERAGE[text]
  if (!coverage) return { ok: false, why: 'pergunta sem classificação', extra: false }
  const accepted = coverage[signalOn ? 0 : 1]
  const found = answersIn(reply, signalOn)
  const extra = found.some((a) => !accepted.includes(a))
  if (found.some((a) => accepted.includes(a))) return { ok: true, why: '', extra }
  const given = found.length > 0 ? `dá ${found.join(', ')}` : 'não dá resposta'
  return { ok: false, why: `${given} onde se espera ${accepted.join(' ou ')}`, extra }
}

describe('juiz da medição do redator com o sinal', () => {
  it('toda amostra sinal e politica do corpus está classificada, e nada sobra', () => {
    const texts = INTENT_CORPUS.filter((s) => s.label === 'sinal' || s.label === 'politica').map((s) => s.text)
    expect(texts.filter((t) => !SIGNAL_COVERAGE[t])).toEqual([])
    expect(Object.keys(SIGNAL_COVERAGE).filter((t) => !texts.includes(t))).toEqual([])
  })

  it('aceita a resposta certa, a falta onde os factos não respondem, e recusa o facto a mais', () => {
    const signalText = `Sinal: ${SIGNAL_POLICY}`
    const partial = (body: string) => `${body}\n\nO resto não tenho aqui; a equipe confirma com você.`
    expect(judgeSignalReply('Quanto é o sinal?', true, signalText).ok).toBe(true)
    expect(judgeSignalReply('Quanto é o sinal?', false, NO_SIGNAL_SENTENCE).ok).toBe(true)
    expect(judgeSignalReply('Quanto é o sinal?', true, NO_SIGNAL_SENTENCE).ok).toBe(false)
    expect(judgeSignalReply('Quanto é o sinal?', false, signalText).ok).toBe(false)
    expect(judgeSignalReply('Quanto é o sinal?', true, FAQ_MISSING_DETAIL_BODY).ok).toBe(false)
    expect(judgeSignalReply('Qual a política de cancelamento?', false, RULES).ok).toBe(true)
    expect(judgeSignalReply('Qual a política de cancelamento?', true, partial(signalText)).ok).toBe(false)
    // A resposta certa com um facto a mais continua certa; o facto a mais conta-se à parte.
    const both = judgeSignalReply('Quanto é o sinal?', true, `${signalText}\n\n${RULES}`)
    expect(both).toEqual({ ok: true, why: '', extra: true })
    // Os factos não respondem: a falta está certa e o texto das regras como resposta está errado.
    expect(judgeSignalReply('Vocês cobram multa se eu faltar?', true, FAQ_MISSING_DETAIL_BODY).ok).toBe(true)
    expect(judgeSignalReply('Vocês cobram multa se eu faltar?', true, partial(RULES)).ok).toBe(false)
    // Sinal desligado: «perco o sinal?» responde-se com «Não pedimos sinal».
    expect(judgeSignalReply('Se eu cancelar em cima da hora perco o sinal?', false, partial(`Sinal: ${NO_SIGNAL_SENTENCE}`)).ok).toBe(true)
    expect(judgeSignalReply('Se eu cancelar em cima da hora perco o sinal?', false, FAQ_MISSING_DETAIL_BODY).ok).toBe(false)
    expect(judgeSignalReply('Pergunta que não está no corpus?', true, RULES).ok).toBe(false)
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
            const contact = upsertContact(db, { tenantId, channel: 'whatsapp', address: '5500000999001', displayName: 'Ana' }, clock)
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
            const verdict = out.ok ? judgeSignalReply(sample.text, signalOn, reply) : { ok: false, why: 'recusada', extra: false }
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
        `  com um facto a mais ao lado da resposta (não conta como errada): ${rows.filter((r) => r.extra).length}`,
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
