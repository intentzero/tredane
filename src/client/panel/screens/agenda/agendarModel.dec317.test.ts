import { describe, expect, it, vi } from 'vitest'
import {
  EARLIEST_FREE_HORIZON_DAYS,
  findEarliestFree,
  nextStep,
  rowDone,
  rowEnabled,
  searchServices,
  servicesDoneBefore,
  timeOptions,
  whoLabel,
  type AgendarProgress,
} from './agendarModel'

const s = (startsAt: number, professionalId: string, professionalName = professionalId) => ({
  startsAt,
  endsAt: startsAt + 1,
  occupiesUntil: startsAt + 1,
  professionalId,
  professionalName,
  roomResourceId: null,
  roomResourceName: null,
})

const none: AgendarProgress = { hasClient: false, hasService: false, zoned: false, zonesReady: false, hasSlot: false }

describe('DEC-317 — a ficha e a próxima pergunta', () => {
  it('a próxima pergunta é a primeira sem resposta; tudo respondido leva a «Revisar»', () => {
    expect(nextStep(none)).toBe('cliente')
    expect(nextStep({ ...none, hasClient: true })).toBe('servico')
    expect(nextStep({ ...none, hasClient: true, hasService: true, zoned: true })).toBe('zonas')
    expect(nextStep({ ...none, hasClient: true, hasService: true, zoned: true, zonesReady: true })).toBe('quando')
    expect(nextStep({ ...none, hasClient: true, hasService: true })).toBe('quando')
    expect(nextStep({ hasClient: true, hasService: true, zoned: false, zonesReady: false, hasSlot: true })).toBe('revisar')
  })

  it('só se abre uma linha cujas anteriores estão respondidas', () => {
    const p = { ...none, hasClient: true }
    expect(rowEnabled('cliente', p)).toBe(true)
    expect(rowEnabled('servico', p)).toBe(true)
    expect(rowEnabled('quando', p)).toBe(false)
    expect(rowEnabled('revisar', { ...p, hasService: true })).toBe(false)
    expect(rowEnabled('revisar', { ...p, hasService: true, hasSlot: true })).toBe(true)
    // Serviço com variantes sem nenhuma escolhida não conta como respondido.
    expect(rowDone('servico', { ...p, hasService: true, zoned: true })).toBe(false)
  })
})

describe('DEC-317 — listas com busca', () => {
  const services = [
    { id: 'b', name: 'Depilação a laser', active: true },
    { id: 'a', name: 'Bronzeamento', active: true },
    { id: 'c', name: 'Massagem', active: false },
  ]
  it('busca sem acentos e por ordem alfabética, só serviços ativos', () => {
    expect(searchServices(services, '').map((x) => x.id)).toEqual(['a', 'b'])
    expect(searchServices(services, 'depilacao').map((x) => x.id)).toEqual(['b'])
    expect(searchServices(services, 'massagem')).toEqual([])
  })
  it('«Já fez antes» vem do histórico, do mais recente, sem inativos nem repetidos', () => {
    const procs = [
      { serviceId: 'b', lastAt: 10 },
      { serviceId: 'a', lastAt: 20 },
      { serviceId: 'c', lastAt: 30 },
      { serviceId: 'x', lastAt: 40 },
    ]
    expect(servicesDoneBefore(services, procs).map((x) => x.id)).toEqual(['a', 'b'])
    expect(servicesDoneBefore(services, null)).toEqual([])
  })
})

describe('DEC-317 — cada horário diz quem atende', () => {
  it('um botão por hora com as profissionais livres; três ou mais viram «N pessoas»', () => {
    const opts = timeOptions([s(2, 'p1', 'Dra. Ana'), s(1, 'p1', 'Dra. Ana'), s(1, 'p2', 'Bia Lima'), s(3, 'p1', 'Dra. Ana'), s(3, 'p2', 'Bia'), s(3, 'p3', 'Gi')])
    expect(opts.map((o) => [o.startsAt, o.who])).toEqual([
      [1, 'Ana, Bia'],
      [2, 'Ana'],
      [3, '3 pessoas'],
    ])
    expect(opts[0]!.slot.professionalId).toBe('p1')
    expect(whoLabel(['Dra. Ana', 'Dra. Ana'])).toBe('Ana')
  })
})

describe('DEC-317 (3) — «Mais cedo livre» nos próximos 14 dias', () => {
  const days = Array.from({ length: 30 }, (_, i) => `d${i}`)
  it('para no primeiro dia com horário', async () => {
    const fetchDay = vi.fn(async (d: string) => (d === 'd3' ? [s(9, 'p'), s(5, 'p')] : []))
    expect(await findEarliestFree(days, fetchDay)).toEqual({ date: 'd3', slot: s(5, 'p') })
    expect(fetchDay).toHaveBeenCalledTimes(4)
  })
  it('não passa dos 14 dias', async () => {
    const fetchDay = vi.fn(async (d: string) => (d === 'd14' ? [s(1, 'p')] : []))
    expect(await findEarliestFree(days, fetchDay)).toBeNull()
    expect(fetchDay).toHaveBeenCalledTimes(EARLIEST_FREE_HORIZON_DAYS)
    expect(EARLIEST_FREE_HORIZON_DAYS).toBe(14)
  })
  it('um erro de leitura encerra sem resultado', async () => {
    expect(await findEarliestFree(days, async () => Promise.reject(new Error('x')))).toBeNull()
  })
})
