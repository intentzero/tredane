// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, PanelApi } from '../../api'

vi.mock('../../routes', async (orig) => ({
  ...(await orig<typeof import('../../routes')>()),
  navigatePanel: vi.fn(),
}))
vi.mock('../../ui/useMediaQuery', () => ({ useMediaQuery: () => false }))

import { ClinicHoursScreen } from './ClinicHoursScreen'
import { ClinicHub } from './ClinicHub'
import { coverageNote, hoursCoverage } from './hoursCoverage'

/*
 * DEC-163: a tela do Horário dizia «ninguém consegue agendar» e «Fechada agora» sempre que a
 * clínica não tinha semana própria, enquanto o hub dizia «Pronta para atender» e a agenda
 * marcava com as profissionais de horário próprio. Classe: dois factos («a clínica tem semana»
 * e «alguém pode ser marcado») lidos como um só. A matriz cobre todas as combinações de semana
 * da clínica e de modo e horário de cada profissional, e confere as frases contra a regra do
 * servidor (`computeConfigReadiness`, reproduzida em `serverBookable`).
 */

afterEach(cleanup)

type Pro = { name: string; mode: 'clinic' | 'own'; hasOwn: boolean }

const win = (resourceId: string, dayOfWeek: number) => ({
  id: `${resourceId}-${dayOfWeek}`, resourceId, dayOfWeek, startMinute: 540, endMinute: 1080,
})

/** A regra do servidor: uma profissional ativa com janelas, próprias ou da clínica. */
function serverBookable(clinicWeek: boolean, pros: Pro[]): boolean {
  return pros.some((p) => (p.mode === 'clinic' ? clinicWeek : p.hasOwn))
}

function snapOf(clinicWeek: boolean, pros: Pro[]): ClinicConfigSnapshot {
  return {
    settings: { timezone: 'America/Sao_Paulo' },
    services: [],
    resources: pros.map((p, i) => ({
      id: `p${i}`, kind: 'professional', name: p.name, category: null, active: true, hoursMode: p.mode,
      futureAppointmentCount: 0, hasAppointmentHistory: false,
    })),
    weeklyWindows: [
      ...(clinicWeek ? [1, 2, 3, 4, 5].map((d) => win('__clinic__', d)) : []),
      ...pros.flatMap((p, i) => (p.hasOwn ? [win(`p${i}`, 2)] : [])),
    ],
    blocks: [],
    readiness: { missing: serverBookable(clinicWeek, pros) ? [] : ['weekly_availability'], counts: {} },
  } as unknown as ClinicConfigSnapshot
}

const api = {} as PanelApi

/** Cada profissional pode seguir a clínica ou ter horário próprio, com ou sem janelas. */
const KINDS: Pro[] = [
  { name: 'Ana', mode: 'clinic', hasOwn: false },
  { name: 'Bia', mode: 'own', hasOwn: true },
  { name: 'Caio', mode: 'own', hasOwn: false },
]
const teams: Pro[][] = [[]]
for (const a of KINDS) {
  teams.push([a])
  for (const b of KINDS) if (b.name !== a.name) teams.push([a, b])
}

describe('quem pode ser marcado, dito igual em todas as telas (DEC-163)', () => {
  for (const clinicWeek of [false, true]) {
    for (const team of teams) {
      const label = `${clinicWeek ? 'com' : 'sem'} semana da clínica; ${team.map((p) => `${p.name} (${p.mode}${p.mode === 'own' ? (p.hasOwn ? ', com horário' : ', vazio') : ''})`).join(' e ') || 'sem profissionais'}`
      it(label, () => {
        const snap = snapOf(clinicWeek, team)
        const c = hoursCoverage(snap)
        const note = coverageNote(c)
        const bookable = serverBookable(clinicWeek, team)

        // «Ninguém consegue agendar» só quando o servidor também diz que falta horário.
        expect(note?.detail === 'Ninguém consegue agendar').toBe(!clinicWeek && !bookable)
        // Os nomes sem marcações são exatamente quem não tem janelas.
        const expected = team.filter((p) => (p.mode === 'clinic' ? !clinicWeek : !p.hasOwn)).map((p) => p.name)
        expect(c.blocked).toEqual(expected)
        if (note && bookable) for (const n of expected) expect(note.detail).toContain(n)

        render(<ClinicHoursScreen tenantId="t" snap={snap} api={api} generation={1} onSaved={async () => undefined} />)
        const text = document.body.textContent ?? ''
        // Sem semana da clínica nunca se diz «Fechada agora».
        if (!clinicWeek) {
          expect(text).not.toContain('Fechada agora')
          // DEC-385: durante o passo, o estado não se repete por cima da pergunta, e o aviso geral
          // «ninguém consegue agendar» fica no Início; o que diz nomes continua no passo.
          expect(document.querySelector('.hours-status')).toBeNull()
          if (note!.kind === 'nobody') expect(text).not.toContain(note!.detail)
          else expect(screen.getByText(note!.detail)).toBeTruthy()
        } else {
          expect(text).not.toContain('Sem horário da clínica')
          expect(text).not.toContain('Ninguém consegue agendar')
        }
      })
    }
  }
})

/** Quantas vezes `needle` aparece no texto visível. */
function count(text: string, needle: string): number {
  return text.split(needle).length - 1
}

/*
 * O estado sem semana da clínica saía duas vezes seguidas: a etiqueta («Sem horário da clínica»)
 * e, logo abaixo, a frase da cobertura que começava pelas mesmas palavras. Classe: a frase da
 * consequência carregava também o estado, e cada tela já mostra o estado à parte. Camada:
 * `coverageNote`, que agora devolve `status` e `detail` separados. A matriz confere, em todas as
 * combinações e nas duas telas que o dizem (Horário e resumo da Clínica), que o estado aparece
 * uma só vez e a consequência também.
 */
describe('o estado sem semana da clínica aparece uma vez por tela', () => {
  for (const team of teams) {
    const label = team.map((p) => `${p.name} (${p.mode}${p.hasOwn ? ', com horário' : ''})`).join(' e ') || 'sem profissionais'
    it(label, () => {
      const snap = snapOf(false, team)
      const note = coverageNote(hoursCoverage(snap))!
      for (const ui of [
        <ClinicHoursScreen key="h" tenantId="t" snap={snap} api={api} generation={1} onSaved={async () => undefined} />,
        <ClinicHub key="c" tenantId="t" snap={snap} />,
      ]) {
        const { container, unmount } = render(ui)
        const text = container.textContent ?? ''
        expect(count(text, note.status)).toBeLessThanOrEqual(1)
        expect(count(text, note.detail)).toBeLessThanOrEqual(1)
        expect(count(text, `${note.status}: `)).toBe(0)
        // Independente da forma de `coverageNote`: nenhum estado escrito duas vezes.
        for (const phrase of ['Sem horário da clínica', 'Ainda sem horário']) {
          expect(count(text, phrase)).toBeLessThanOrEqual(1)
        }
        unmount()
      }
    })
  }
})
