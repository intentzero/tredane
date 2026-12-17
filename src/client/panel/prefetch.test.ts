import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPanelApi, PREFETCH_TTL_MS } from './api'
import { prefetchAreas, type PrefetchInput } from './shell/prefetchAreas'
import type { PanelArea } from './routes'

type Call = { url: string; method: string }

function stubFetch(status = 200) {
  const calls: Call[] = []
  let n = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET' })
      n += 1
      return new Response(JSON.stringify({ n, conversations: [], counts: {} }), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    }),
  )
  return calls
}

const gen = { generation: 1, expectGeneration: () => 1 }

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('pré-busca no cliente da API', () => {
  it('o primeiro pedido igual leva a resposta pré-buscada; o seguinte vai à rede', async () => {
    const calls = stubFetch()
    const api = createPanelApi(async () => 'tok')
    await api.getHomeSummary('t1', { ...gen, prefetch: true })
    expect(calls).toHaveLength(1)

    const first = (await api.getHomeSummary('t1', gen)) as unknown as { n: number }
    expect(first.n).toBe(1)
    expect(calls).toHaveLength(1)

    const second = (await api.getHomeSummary('t1', gen)) as unknown as { n: number }
    expect(second.n).toBe(2)
    expect(calls).toHaveLength(2)
  })

  it('a tela que abre com a pré-busca a caminho espera por ela, sem segundo pedido', async () => {
    const calls = stubFetch()
    const api = createPanelApi(async () => 'tok')
    const pre = api.getHomeSummary('t1', { ...gen, prefetch: true })
    const screen = api.getHomeSummary('t1', gen)
    await Promise.all([pre, screen])
    expect(calls).toHaveLength(1)
  })

  it('uma escrita apaga o que foi pré-buscado', async () => {
    const calls = stubFetch()
    const api = createPanelApi(async () => 'tok')
    await api.getHomeSummary('t1', { ...gen, prefetch: true })
    await api.setMemberPreference('t1', 'agenda.groupBy', 'rooms')
    await api.getHomeSummary('t1', gen)
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET'])
  })

  it('dropPrefetched (evento de tempo real) apaga o que foi pré-buscado', async () => {
    const calls = stubFetch()
    const api = createPanelApi(async () => 'tok')
    await api.getHomeSummary('t1', { ...gen, prefetch: true })
    api.dropPrefetched()
    await api.getHomeSummary('t1', gen)
    expect(calls).toHaveLength(2)
  })

  it('passado o prazo, a tela pede de novo', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const calls = stubFetch()
    const api = createPanelApi(async () => 'tok')
    await api.getHomeSummary('t1', { ...gen, prefetch: true })
    vi.setSystemTime(Date.now() + PREFETCH_TTL_MS + 1)
    await api.getHomeSummary('t1', gen)
    expect(calls).toHaveLength(2)
  })

  it('outra geração da clínica (DEC-017) não usa a resposta pré-buscada', async () => {
    const calls = stubFetch()
    const api = createPanelApi(async () => 'tok')
    await api.getHomeSummary('t1', { ...gen, prefetch: true })
    await api.getHomeSummary('t1', { generation: 2, expectGeneration: () => 2 })
    expect(calls).toHaveLength(2)
  })

  it('outra clínica nunca recebe a resposta pré-buscada', async () => {
    const calls = stubFetch()
    const api = createPanelApi(async () => 'tok')
    await api.getHomeSummary('t1', { ...gen, prefetch: true })
    await api.getHomeSummary('t2', gen)
    expect(calls.map((c) => c.url)).toEqual(['/api/tenants/t1/home', '/api/tenants/t2/home'])
  })

  it('uma pré-busca com erro não é servida: a tela vai à rede', async () => {
    const calls = stubFetch(500)
    const api = createPanelApi(async () => 'tok')
    await api.getHomeSummary('t1', { ...gen, prefetch: true }).catch(() => undefined)
    await api.getHomeSummary('t1', gen).catch(() => undefined)
    expect(calls).toHaveLength(2)
  })
})

describe('prefetchAreas', () => {
  // 15/12/2026 às 15:00 em São Paulo.
  const NOW = Date.UTC(2026, 11, 15, 18, 0)

  async function urlsFor(partial: Partial<PrefetchInput>): Promise<string[]> {
    const calls = stubFetch()
    const api = createPanelApi(async () => 'tok')
    prefetchAreas({
      api,
      tenantId: 't1',
      generation: 1,
      role: 'owner',
      skip: new Set<PanelArea>(['inicio']),
      narrow: true,
      wide: false,
      now: NOW,
      ...partial,
    })
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 0))
    return calls.map((c) => c.url).sort()
  }

  it('celular, a abrir no Início: os pedidos com que as outras áreas abrem', async () => {
    expect(await urlsFor({})).toEqual(
      [
        '/api/tenants/t1/agenda?date=2026-12-12&view=week&weekStart=date',
        '/api/tenants/t1/config',
        '/api/tenants/t1/inbox/contacts',
        '/api/tenants/t1/inbox/conversations?limit=50',
        '/api/tenants/t1/me/preferences',
        // DEC-357: a lista estreita abre com as três etapas em andamento.
        '/api/tenants/t1/pipeline/opportunities?stage=agendado&limit=100',
        '/api/tenants/t1/pipeline/opportunities?stage=em_atendimento&limit=100',
        '/api/tenants/t1/pipeline/opportunities?stage=novo_contato&limit=100',
      ].sort(),
    )
  })

  it('desktop: o mês pequeno e as cinco colunas do quadro', async () => {
    const urls = await urlsFor({ narrow: false, wide: true })
    expect(urls).toContain('/api/tenants/t1/agenda?date=2026-12-15&view=week')
    expect(urls).toContain('/api/tenants/t1/agenda?date=2026-12-01&view=month')
    expect(urls.filter((u) => u.includes('/pipeline/opportunities?stage='))).toHaveLength(5)
  })

  it('a profissional só pré-busca a Agenda, e nada se já está nela', async () => {
    const urls = await urlsFor({ role: 'professional', skip: new Set<PanelArea>() })
    expect(urls).toEqual(
      [
        '/api/tenants/t1/agenda?date=2026-12-12&view=week&weekStart=date',
        '/api/tenants/t1/config',
        '/api/tenants/t1/me/preferences',
      ].sort(),
    )

    const calls = stubFetch()
    prefetchAreas({
      api: createPanelApi(async () => 'tok'),
      tenantId: 't1',
      generation: 1,
      role: 'professional',
      skip: new Set<PanelArea>(['agenda']),
      narrow: true,
      wide: false,
      now: NOW,
    })
    await new Promise((r) => setTimeout(r, 10))
    expect(calls).toHaveLength(0)
  })
})

describe('POST que só lê', () => {
  it('o bilhete do tempo real não apaga a pré-busca', async () => {
    const calls = stubFetch()
    const api = createPanelApi(async () => 'tok')
    await api.getHomeSummary('t1', { ...gen, prefetch: true })
    await api.getRealtimeTicket('t1', gen)
    await api.getHomeSummary('t1', gen)
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST'])
  })
})
