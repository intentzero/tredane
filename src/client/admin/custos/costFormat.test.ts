import { describe, expect, it } from 'vitest'
import {
  formatMinutes,
  onboardingSentence,
  stepOn,
  supportSentence,
  formatBrl,
  formatMetricValue,
  formatModelPrice,
  formatTokens,
  missingLabels,
  metricInputValue,
  metricValueFromInput,
  modelLabel,
  monthLabel,
  parseDecimal,
  platformValueError,
  recentMonths,
  shiftMonth,
  toCsv,
} from './costFormat'

describe('formatação de custos (DEC-269)', () => {
  it('reais: centavos, e até quatro casas abaixo de um centavo', () => {
    expect(formatBrl(61.58)).toBe('R$ 61,58')
    expect(formatBrl(0.0024)).toBe('R$ 0,0024')
    expect(formatBrl(0)).toBe('R$ 0,00')
  })

  it('preços e tokens como no mock', () => {
    expect(formatModelPrice(0.1)).toBe('0,10')
    expect(formatModelPrice(0.125)).toBe('0,125')
    expect(formatModelPrice(0.01)).toBe('0,01')
    expect(formatTokens(980)).toBe('980')
    expect(formatTokens(10_999)).toBe('11 mil')
    expect(formatTokens(33_659)).toBe('33,7 mil')
    expect(formatTokens(1_250_000)).toBe('1,25 M')
  })

  it('nome do modelo', () => {
    expect(modelLabel('claude-haiku-5-5')).toBe('Haiku 5.5')
    expect(modelLabel('claude-opus-5')).toBe('Opus 5')
    expect(modelLabel('outro-modelo')).toBe('outro-modelo')
  })

  it('valores da plataforma: a percentagem é fração no servidor e pontos no campo', () => {
    expect(formatMetricValue('remittance_tax', 0.0638)).toBe('6,38 %')
    expect(formatMetricValue('fx_usd_brl', 5.7344)).toBe('R$ 5,7344')
    expect(formatMetricValue('onboarding_dilution_months', 12)).toBe('12 meses')
    expect(formatMetricValue('ai_input', 0.1)).toBe('US$ 0,10')
    expect(metricInputValue('remittance_tax', 0.0638)).toBe('6,38')
    expect(metricValueFromInput('remittance_tax', '6,38')).toBe(0.0638)
    expect(metricValueFromInput('fx_usd_brl', '5,48')).toBe(5.48)
  })

  it('lê números à brasileira e recusa o resto', () => {
    expect(parseDecimal('1.234,5')).toBe(1234.5)
    expect(parseDecimal('0.5')).toBe(0.5)
    expect(parseDecimal('abc')).toBeNull()
    expect(parseDecimal('')).toBeNull()
  })

  it('intervalos iguais aos do servidor', () => {
    expect(platformValueError('fx_usd_brl', 0)).not.toBeNull()
    expect(platformValueError('remittance_tax', 1.2)).not.toBeNull()
    expect(platformValueError('onboarding_dilution_months', 2.5)).not.toBeNull()
    expect(platformValueError('onboarding_dilution_months', 12)).toBeNull()
  })

  it('o que falta: um modelo conta uma vez, com o dia mais antigo', () => {
    expect(
      missingLabels([
        { metric: 'ai_output', model: 'claude-opus-5-5', firstDay: '2026-12-09' },
        { metric: 'ai_input', model: 'claude-opus-5-5', firstDay: '2026-12-03' },
        { metric: 'remittance_tax', model: null, firstDay: '2026-12-01' },
      ]),
    ).toEqual(['Opus 5.5 desde 03/12', 'Tributos da remessa desde 01/12'])
  })

  it('meses', () => {
    expect(monthLabel('2026-12')).toBe('Dezembro de 2026')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(recentMonths('2026-12-11', 3)).toEqual(['2026-12', '2026-11', '2026-10'])
  })

  it('CSV com ponto e vírgula e vírgula decimal', () => {
    expect(toCsv([['clinica', 'custo'], ['Aurora; centro', 1.5]])).toBe('clinica;custo\n"Aurora; centro";1,5')
  })

  it('minutos em horas e minutos', () => {
    expect(formatMinutes(25)).toBe('25 min')
    expect(formatMinutes(60)).toBe('1 h')
    expect(formatMinutes(95)).toBe('1 h 35')
    expect(formatMinutes(605)).toBe('10 h 05')
  })

  it('valor em vigor num dia pelos degraus da tabela', () => {
    const steps = [
      { validFrom: '2026-10-01', value: 80 },
      { validFrom: '2026-12-01', value: 100 },
    ]
    expect(stepOn(steps, '2026-09-30')).toBeNull()
    expect(stepOn(steps, '2026-11-30')).toBe(80)
    expect(stepOn(steps, '2026-12-01')).toBe(100)
  })

  it('frases do suporte e do onboarding', () => {
    expect(supportSentence({ minutes: 95, sessions: 2, chatEntries: 3 })).toBe('1 h 35 · 2 sessões de suporte e 3 lançamentos')
    expect(supportSentence({ minutes: 0, sessions: 0, chatEntries: 0 })).toBe('Nenhum suporte neste mês')
    expect(onboardingSentence([{ month: '2026-10', minutes: 240, months: 12 }])).toBe('4 h em outubro, diluído em 12 meses')
  })
})
