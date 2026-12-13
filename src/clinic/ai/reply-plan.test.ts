/**
 * ADR-0020 passo 1: o handler da resposta de catálogo decide botões e alertas pelo plano tipado.
 * Guarda de estrutura: quem voltar a decidir relendo o corpo falha aqui.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogPlan } from './reply-plan'

const source = readFileSync(new URL('./turn-handlers.ts', import.meta.url), 'utf8')
const start = source.indexOf('export async function handleCatalogInfo(')
const end = source.indexOf('\nexport ', start + 1)
const handler = source.slice(start, end)

describe('handleCatalogInfo não relê o corpo (ADR-0020 §3.1)', () => {
  it('o handler foi encontrado', () => {
    expect(start).toBeGreaterThan(0)
    expect(handler.length).toBeGreaterThan(500)
  })

  it('nenhuma expressão regular nem busca de texto dentro do handler', () => {
    const code = handler.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toMatch(/\.test\(|\.match\(|\.includes\(|\.startsWith\(|\.endsWith\(|\.indexOf\(|\.search\(/)
  })

  it('o módulo não importa os leitores de prosa', () => {
    for (const reader of ['textPromisesTeamFollowUp', 'isLocationMapOfferReply', 'isFaqWhichServiceBody']) {
      expect(source, reader).not.toContain(reader)
    }
  })

  it('plano sem traços: informação comum, sem alerta', () => {
    // Texto da owner que por acaso diz «a equipe confirma» ou «No total, ficam» não muda o efeito.
    const plan = catalogPlan('Pagamento no dia. No total, ficam duas parcelas; a equipe confirma.')
    expect(plan).toEqual({ text: plan.text, kind: 'outro', missing: false, severalPrices: false, exit: null, redactorFact: null, redactorFactWhole: false, descriptionText: null, faqEntry: null })
  })
})
