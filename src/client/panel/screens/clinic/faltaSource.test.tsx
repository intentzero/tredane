// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, PanelApi } from '../../api'
import { AssistantHub } from './AssistantHub'

vi.mock('./AiAssistCard', () => ({ AiAssistCard: () => null }))
vi.mock('./OnlineAgendaCard', () => ({ OnlineAgendaCard: () => null }))
vi.mock('./PresenceAskCard', () => ({ PresenceAskCard: () => null }))
vi.mock('./ClientFeedbackScreen', () => ({
  useClientFeedback: () => ({ value: null }),
  clientFeedbackSummary: () => '',
}))

afterEach(cleanup)

/**
 * Revisão do desktop (17/12/2026): o hub da Clínica dizia «Pronta para atender» e o Assistente
 * mostrava «Respostas da clínica · Falta», porque o Assistente tinha a sua própria regra (sem
 * link de localização = falta). Classe: uma tela acusa falta por uma regra local, fora da
 * prontidão do servidor. Camada: as linhas da Clínica que escolhem o selo «Falta».
 *
 * Duas provas. (1) Cerca: na Clínica, só os ficheiros que leem os passos da configuração
 * (`setupSteps.ts`, `readiness.missing`) podem pôr o selo «Falta»; uma tela nova que o queira
 * tem de passar por lá. (2) O Assistente, com ou sem link, nunca diz «Falta».
 */
const DIR = __dirname
/** Os únicos que podem escolher «Falta», e todos o leem da prontidão. */
const ALLOWED = new Set(['ClinicHub.tsx', 'ClinicContext.tsx', 'NavRow.tsx'])
/** O selo «Falta», a linha em `todo` ou o valor `warn('Falta')`; não «Faltou» nem «Faltas». */
const FALTA = /(?:>\s*Falta\s*<|['"]Falta['"]|(?<![\w-])state=\{?[^}\n]*['"]todo['"])/

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(join(dir, e.name)).map((f) => join(e.name, f))
      : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)
        ? [e.name]
        : [],
  )
}

describe('«Falta» na Clínica vem só da prontidão', () => {
  it('nenhuma tela fora dos passos da configuração escolhe o selo «Falta»', () => {
    const offenders = sources(DIR).filter(
      (f) => !ALLOWED.has(f) && FALTA.test(readFileSync(join(DIR, f), 'utf8')),
    )
    expect(offenders).toEqual([])
  })

  it('a cerca apanha a forma antiga do Assistente e deixa «Faltou» em paz', () => {
    expect(FALTA.test(`state={hasLink ? 'neutral' : 'todo'}`)).toBe(true)
    expect(FALTA.test(`<Badge tone="wait">Falta</Badge>`)).toBe(true)
    expect(FALTA.test(`warn('Falta')`)).toBe(true)
    expect(FALTA.test(`'Faltou'`)).toBe(false)
    expect(FALTA.test(`state="neutral"`)).toBe(false)
    // O passo da barra da configuração (`data-state`) não é o selo.
    expect(FALTA.test(`data-state={s.ok ? 'done' : 'todo'}`)).toBe(false)
  })

  it.each([
    ['com link de localização', 'https://maps.example/clinica', 'Localização preenchida'],
    ['sem link de localização', '', 'Sem link de localização'],
  ])('Assistente %s: diz o que tem e não acusa falta', (_label, url, detail) => {
    const snap = { settings: { googleBusinessUrl: url, aiAssistEnabled: true } } as unknown as ClinicConfigSnapshot
    render(<AssistantHub tenantId="t" api={{} as PanelApi} generation={0} snap={snap} isOwner />)
    expect(screen.getByText(new RegExp(detail))).toBeTruthy()
    expect(screen.queryByText('Falta')).toBeNull()
  })
})
