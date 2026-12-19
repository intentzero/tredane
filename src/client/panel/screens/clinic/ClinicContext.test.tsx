import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { ClinicConfigSnapshot } from '../../api'
import { pageMeta } from './ClinicArea'
import { CLINIC_AREAS, CLINIC_MORE_IDS, ClinicContext, contextValues } from './ClinicContext'

afterEach(cleanup)

const snap = {
  settings: { timezone: 'America/Sao_Paulo', aiAssistEnabled: true },
  readiness: {
    missing: [],
    timezone: 'America/Sao_Paulo',
    counts: {
      servicesActive: 2,
      professionalsActive: 1,
      roomsActive: 1,
      resourcesWithWeekly: 1,
    },
  },
  resources: [
    { id: 'p1', kind: 'professional', name: 'Ana Fictícia', active: true },
    { id: 'r1', kind: 'room', name: 'Sala Fictícia', active: true },
  ],
  services: [
    {
      id: 's1',
      name: 'massagem',
      active: true,
      professionalIds: ['p1'],
      roomRequirement: { mode: 'none' },
    },
    {
      id: 's2',
      name: 'bronzeamento',
      active: true,
      professionalIds: [],
      roomRequirement: { mode: 'none' },
    },
  ],
  weeklyWindows: [
    {
      resourceId: '__clinic__',
      dayOfWeek: 1,
      startMinute: 540,
      endMinute: 1080,
    },
    { resourceId: 'p1', dayOfWeek: 1, startMinute: 540, endMinute: 1080 },
  ],
  blocks: [],
} as unknown as ClinicConfigSnapshot

describe('ClinicContext — valor de cada área (DEC-275(c))', () => {
  it('lê os valores do snapshot; âmbar só no que pede ação', () => {
    const v = contextValues(snap, 0)
    expect(v.conferir).toEqual({ text: '1 a corrigir', tone: 'warn' })
    expect(v.servicos).toEqual({ text: '1 sem profissional', tone: 'warn' })
    expect(v.horarios).toEqual({ text: '9 h/sem', tone: 'plain' })
    expect(v.pro).toEqual({ text: '1', tone: 'plain' })
    expect(v.salas).toEqual({ text: '1', tone: 'plain' })
    expect(v.whatsapp).toEqual({ text: 'Conectado', tone: 'ok' })
    expect(v.assistente).toEqual({ text: 'Ligado', tone: 'ok' })
    // Recebimento e Equipe não estão no snapshot: sem valor, sem pedido novo.
    expect(v.recebimento).toBeUndefined()
    expect(v.equipe).toBeUndefined()
  })

  it('mostra o valor ao lado do nome da área', () => {
    render(<ClinicContext tenantId="clinic-demo-a" section="hub" snap={snap} />)
    expect(screen.getByRole('button', { name: 'Serviços 1 sem profissional' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'WhatsApp Conectado' })).toBeTruthy()
    // DEC-383: as áreas raras ficam em «Mais» até serem a aberta.
    expect(screen.queryByRole('button', { name: 'Recebimento de sinais' })).toBeNull()
    expect(screen.getByRole('button', { name: /^Mais/ })).toBeTruthy()
  })

  it('DEC-383: a área aberta fica à vista mesmo sendo de «Mais»; «Mais» lista as outras', async () => {
    render(<ClinicContext tenantId="clinic-demo-a" section="recebimento" snap={snap} />)
    const open = screen.getByRole('button', { name: 'Recebimento de sinais' })
    expect(open.getAttribute('aria-current')).toBe('page')
    // O que pede ação dentro de «Mais» marca o botão.
    expect(screen.getByRole('button', { name: /^Mais.*com algo a corrigir/ })).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: /^Mais/ }))
    const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent)
    expect(items).toEqual(['Conferir 1 a corrigir', 'Identidade da clínica', 'Equipe'])
  })

  it('DEC-383: cada área está à vista ou em «Mais», nunca nas duas nem em nenhuma', async () => {
    for (const group of CLINIC_AREAS) {
      for (const item of group.items) {
        const { unmount } = render(<ClinicContext tenantId="t" section="hub" snap={snap} />)
        const visible = screen.queryAllByRole('button', { name: new RegExp(`^${item.label}`) }).length
        if (visible === 0) {
          await userEvent.setup().click(screen.getByRole('button', { name: /^Mais/ }))
          expect((await screen.findAllByRole('menuitem')).some((m) => m.textContent?.startsWith(item.label)), item.id).toBe(true)
        } else {
          expect(CLINIC_MORE_IDS.has(item.id), item.id).toBe(false)
        }
        unmount()
      }
    }
  })

  it('DEC-372 (3): cada rótulo é o título da tela que abre; o início é «Visão geral»', () => {
    const items = CLINIC_AREAS.flatMap((g) => g.items)
    expect(items[0]?.label).toBe('Visão geral')
    for (const item of items.slice(1)) {
      const entity = item.entity === 'profissionais' ? undefined : item.entity
      expect(item.label, item.id).toBe(pageMeta(item.go, entity).title)
    }
  })
})
