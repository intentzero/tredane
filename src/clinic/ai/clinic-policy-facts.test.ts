/**
 * Matriz das políticas como factos (12/12/2026): cada tipo de política do sinal × regras gerais
 * com ou sem texto. Cada facto leva o rótulo do que diz e só o texto da sua parte, no pedido ao
 * redator e na resposta escrita pelo código (mesma fonte). `desligado_depois` = sinal ligado e
 * depois desligado, com o texto antigo ainda guardado: o texto antigo não chega, o facto `sinal`
 * diz «Não pedimos sinal para marcar.» (DEC-288), e a resposta «Remarcar e cancelar» (DEC-210)
 * diz o mesmo que os factos (`signalPolicyInForce`).
 */
import { describe, expect, it } from 'vitest'
import { buildExceptionClinicFacts, exceptionFactKeys } from '../../ai/exception-prompt'
import { NO_SIGNAL_FACT, clinicPolicyFacts, type ClinicPolicyFact } from '../../ai/clinic-policy-facts'
import type { AiContextPayload } from '../../ai'
import { bootClinicDb } from '../test-db'
import { setClinicAiProfile } from '../config/settings'
import { effectiveSignalCancellationPolicy, updatePixSignalSettings } from '../pix/signal-settings'
import { buildCancellationPolicyReply } from './policy-reply'
import { buildClinicAiContext } from './schedule-context'
import { clinicFactsPlan } from './fact-reply'

const T = 'tenant_policy_facts'

type Kind = 'off' | 'desligado_depois' | 'credit_next' | 'keep' | 'custom'

function boot(kind: Kind, general: string) {
  const { db, clock, close } = bootClinicDb()
  if (kind !== 'off') {
    updatePixSignalSettings(
      db,
      T,
      kind === 'custom'
        ? { enabled: true, amountKind: 'fixed', fixedCents: 5000, policyKind: 'custom', customPolicyText: 'Sinal de R$ 50 por Pix; não devolvemos.' }
        : {
            enabled: true,
            amountKind: 'fixed',
            fixedCents: 5000,
            policyKind: kind === 'desligado_depois' ? 'credit_next' : kind,
            creditWindowMinutes: 24 * 60,
          },
      clock,
    )
  }
  if (kind === 'desligado_depois') {
    updatePixSignalSettings(db, T, { enabled: false }, clock)
    // Pré-condição do caso: o texto antigo continua guardado.
    expect(effectiveSignalCancellationPolicy(db, T, clock)).toMatch(/pague o sinal/)
  }
  if (general) setClinicAiProfile(db, T, { reschedulePolicy: general }, clock)
  return { db, clock, close }
}

const GENERAL = 'Em caso de atraso, o atendimento termina no horário marcado.'

describe('políticas da clínica como factos rotulados', () => {
  for (const kind of ['off', 'desligado_depois', 'credit_next', 'keep', 'custom'] as const) {
    for (const general of ['', GENERAL]) {
      it(`sinal ${kind}, regras gerais ${general ? 'sim' : 'não'}`, async () => {
        const { db, clock, close } = boot(kind, general)
        try {
          const built = await buildClinicAiContext(db, T, clock, { contactId: 'ctc_x', recentTexts: [], agendaMode: 'hours' })
          const ctx = { clinic: built.clinic } as AiContextPayload
          const facts = clinicPolicyFacts(ctx.clinic!)
          const fact = (k: ClinicPolicyFact['key']): ClinicPolicyFact => {
            const f = facts.find((x) => x.key === k)
            if (!f) throw new Error(`facto «${k}» em falta`)
            return f
          }

          const off = kind === 'off' || kind === 'desligado_depois'
          const expectedKeys = off || kind === 'custom' ? ['sinal'] : ['sinal', 'remarcacao', 'cancelamento']
          expect(facts.map((f) => f.key)).toEqual(general ? [...expectedKeys, 'regras'] : expectedKeys)
          // As chaves enviadas ao redator incluem exactamente estas.
          for (const k of expectedKeys) expect(exceptionFactKeys(ctx)).toContain(k)

          if (kind === 'credit_next' || kind === 'keep') {
            expect(fact('sinal').label).toBe('Sinal')
            expect(fact('sinal').text).toMatch(/^Para reservar, pague o sinal/)
            expect(fact('sinal').text).not.toMatch(/remarcar|[Cc]ancelamento/)
            expect(fact('remarcacao').text).toMatch(/^Se remarcar/)
            expect(fact('remarcacao').text).not.toMatch(/Para reservar|[Cc]ancelamento/)
            expect(fact('cancelamento').text).toMatch(/[Cc]ancelamento/)
            expect(fact('cancelamento').text).not.toMatch(/Para reservar|Se remarcar/)
          }
          if (off) expect(fact('sinal')).toEqual({ key: 'sinal', label: 'Sinal', text: NO_SIGNAL_FACT })
          if (kind === 'custom') {
            expect(fact('sinal').label).toBe('Política do sinal')
            expect(fact('sinal').text).toBe('Sinal de R$ 50 por Pix; não devolvemos.')
          }
          if (general) expect(facts.find((f) => f.key === 'regras')).toEqual({ key: 'regras', label: 'Regras gerais da clínica', text: GENERAL })

          // Nunca «Cancelamento:» à frente de outra coisa que não a regra de cancelar.
          const block = buildExceptionClinicFacts(ctx)
          for (const line of block.split('\n').filter((l) => l.includes('Cancelamento:'))) {
            expect(line.startsWith('[cancelamento] Cancelamento: ')).toBe(true)
          }

          // A resposta «Remarcar e cancelar» e os factos da IA dizem o mesmo sobre o sinal.
          const reply = buildCancellationPolicyReply(db, T, clock)
          expect(/pague o sinal|Sinal de R\$ 50/.test(reply)).toBe(!off)
          if (off) {
            // DEC-288: a mesma frase nos dois caminhos; o texto antigo não chega a nenhum.
            expect(reply.startsWith(NO_SIGNAL_FACT)).toBe(true)
            expect(block).not.toMatch(/pague o sinal|R\$ ?50/)
            for (const k of ['remarcacao', 'cancelamento']) expect(exceptionFactKeys(ctx)).not.toContain(k)
          }

          // A resposta escrita pelo código usa o mesmo rótulo e só a parte citada.
          for (const f of facts) {
            const plan = clinicFactsPlan(db, T, clock, 'cnv_x', ctx, [f.key])
            expect(plan?.text).toBe(`${f.label}: ${f.text}`)
          }
        } finally {
          close()
        }
      })
    }
  }

  it('contexto antigo (snapshot da fila) sem as partes: o texto inteiro vai como «Política do sinal»', () => {
    const facts = clinicPolicyFacts({
      reschedulePolicy: null,
      cancellationPolicy: 'Para reservar, pague o sinal.\n\nSe remarcar…\n\nCancelamento…',
    })
    expect(facts).toEqual([
      { key: 'sinal', label: 'Política do sinal', text: 'Para reservar, pague o sinal.\n\nSe remarcar…\n\nCancelamento…' },
    ])
  })
})
