import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ClinicConfigSnapshot } from '../../api'
import { pageMeta } from './ClinicArea'
import { CLINIC_AREAS, ClinicContext, contextValues } from './ClinicContext'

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
    expect(screen.getByRole('button', { name: 'Recebimento de sinais' })).toBeTruthy()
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
