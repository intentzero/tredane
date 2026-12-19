/**
 * Início da página do cliente (DEC-321 a DEC-323): pedido guardado com Mudar e Desistir, Pix com
 * hora-limite, cancelamento pedido, Início vazio com «Repetir», serviços mais marcados e morada.
 * Dados fictícios.
 */
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientWebApp, relativeDay } from './ClientWebApp'
import { resetExchangesForTest } from './api'

const TZ = 'America/Sao_Paulo'
const NOW = Date.UTC(2026, 10, 17, 13, 0) // ter 17/11, 10:00 em São Paulo

const APT = {
  id: 'apt-1',
  serviceName: 'Limpeza de pele',
  startsAt: Date.UTC(2026, 10, 19, 17, 15),
  endsAt: Date.UTC(2026, 10, 19, 18, 0),
  serviceId: 'svc-limpeza',
  professionalId: 'pro-gi',
  professionalName: 'Gi',
  hasPaidSignal: true,
  zoneNames: [] as string[],
  comboName: null,
  priceCents: 12_000,
  cancelRequested: false,
}

const CATALOG = {
  timezone: TZ,
  horizonDays: 30,
  today: '2026-11-17',
  services: [
    {
      id: 'svc-limpeza',
      name: 'Limpeza de pele',
      synonyms: [],
      durationMinutes: 45,
      priceCents: 12_000,
      audience: 'qualquer',
      variantKind: null,
      variantKindPlural: null,
      variantSelection: 'varias',
      signal: 'none',
      zones: [],
      professionals: [
        { id: 'pro-gi', name: 'Gi' },
        { id: 'pro-paula', name: 'Paula' },
      ],
    },
    {
      id: 'svc-avaliacao',
      name: 'Avaliação',
      synonyms: [],
      durationMinutes: 30,
      priceCents: 0,
      audience: 'qualquer',
      variantKind: null,
      variantKindPlural: null,
      variantSelection: 'varias',
      signal: 'none',
      zones: [],
      professionals: [{ id: 'pro-gi', name: 'Gi' }],
    },
  ],
}

type Calls = Array<{ url: string; body: Record<string, unknown> | null }>

function mockApi(state: Record<string, unknown>) {
  const calls: Calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      calls.push({ url, body })
      const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
      if (url.endsWith('/api/c/exchange')) return json({ ok: true, purpose: 'home', appointmentId: null })
      if (url.endsWith('/api/c/state')) {
        return json({ clinicName: 'Clínica Aurora', firstName: 'Marina', timezone: TZ, appointments: [], sessionExpiresAt: 1, ...state })
      }
      if (url.endsWith('/api/c/catalog')) return json(CATALOG)
      if (url.endsWith('/api/c/requests/withdraw')) return json({ status: 'withdrawn' })
      if (url.endsWith('/api/c/availability')) {
        return json({ date: '2026-11-18', slots: [], rail: [], ask: null, earliestPossible: null, emptyReason: null, nextAvailable: null })
      }
      return json({}, 404)
    }),
  )
  return calls
}

async function home() {
  render(<ClientWebApp />)
  await screen.findByRole('heading', { name: 'Olá, Marina' })
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) })
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW })
  resetExchangesForTest()
  window.history.replaceState(null, '', '/c/cw1_exemplo')
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Início (DEC-321 a DEC-323)', () => {
  it('relativeDay conta dias de calendário no fuso da clínica', () => {
    expect(relativeDay(Date.UTC(2026, 10, 17, 22, 0), TZ, NOW)).toBe('hoje')
    expect(relativeDay(Date.UTC(2026, 10, 18, 2, 0), TZ, NOW)).toBe('hoje') // 23:00 em São Paulo
    expect(relativeDay(Date.UTC(2026, 10, 18, 12, 0), TZ, NOW)).toBe('amanhã')
    expect(relativeDay(APT.startsAt, TZ, NOW)).toBe('em 2 dias')
  })

  it('pedido guardado (DEC-323 (3)): mostra o pedido, «Desistir» fecha-o e «Mudar o pedido» abre o fluxo nele', async () => {
    const calls = mockApi({
      requests: [
        {
          id: 'cwr_1',
          kind: 'book',
          serviceId: 'svc-limpeza',
          serviceName: 'Limpeza de pele',
          zoneIds: [],
          zoneNames: [],
          line: null,
          startsAt: APT.startsAt,
          endsAt: APT.endsAt,
          professionalId: 'pro-gi',
          professionalName: 'Gi',
          appointmentId: null,
          createdAt: NOW,
        },
      ],
    })
    const user = await home()
    expect(screen.getByText('Pedido à equipe')).toBeTruthy()
    expect(screen.getByText(/Nada foi marcado ainda/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Desistir do pedido de Limpeza de pele' }))
    await screen.findByRole('heading', { name: 'Olá, Marina' })
    expect(calls.find((c) => c.url.endsWith('/api/c/requests/withdraw'))?.body).toEqual({ requestId: 'cwr_1' })
    await user.click(await screen.findByRole('button', { name: 'Mudar o pedido de Limpeza de pele' }))
    expect(await screen.findByRole('heading', { name: 'Quando prefere?' })).toBeTruthy()
  })

  it('cancelamento pedido (DEC-323 (2)): o cartão diz isso e já não oferece pedir outra vez', async () => {
    mockApi({ appointments: [{ ...APT, cancelRequested: true }] })
    await home()
    expect(screen.getByText('Cancelamento pedido')).toBeTruthy()
    expect(screen.getByText(/Até lá, a marcação continua/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Pedir cancelamento de Limpeza de pele' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Remarcar Limpeza de pele' })).toBeTruthy()
  })

  it('o próximo horário diz quando é em palavras (C-37)', async () => {
    mockApi({ appointments: [APT] })
    await home()
    expect(screen.getByText('em 2 dias')).toBeTruthy()
    expect(screen.getByText(/^Confirmado/)).toBeTruthy()
  })

  it('Pix à espera (DEC-323 (1)): «Pague até 10h30» e, quando passa, o horário voltou a ficar livre', async () => {
    const expiresAt = NOW + 30 * 60_000
    mockApi({
      pendingSignals: [
        {
          id: 'pix_1',
          serviceName: 'Limpeza de pele',
          startsAt: APT.startsAt,
          endsAt: APT.endsAt,
          professionalName: 'Gi',
          amountCents: 3_000,
          expiresAt,
        },
      ],
    })
    await home()
    expect(screen.getByText('Falta só o sinal')).toBeTruthy()
    const note = screen.getByRole('note')
    expect(within(note).getByText('10h30')).toBeTruthy()
    await act(async () => {
      vi.advanceTimersByTime(31 * 60_000)
    })
    expect(await screen.findByText(/O prazo do sinal passou; o horário voltou a ficar livre/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Escolher outro horário' })).toBeTruthy()
  })

  it('Início vazio (DEC-322 (1)): «Repetir» a última comparecida, mais marcados com «sem custo» e a morada', async () => {
    mockApi({
      lastVisit: {
        serviceId: 'svc-limpeza',
        serviceName: 'Limpeza de pele',
        zoneIds: [],
        professionalId: 'pro-paula',
        professionalName: 'Paula',
        startsAt: NOW - 40 * 86_400_000,
        priceCents: 12_000,
      },
      popularServiceIds: ['svc-limpeza', 'svc-avaliacao', 'svc-inativo'],
      address: 'Rua Exemplo 100, São Paulo',
      locationUrl: 'https://www.google.com/maps/place/Rua+Exemplo+100',
    })
    const user = await home()
    expect(screen.getByText('Da última vez')).toBeTruthy()
    expect(screen.getByText('Rua Exemplo 100, São Paulo')).toBeTruthy()
    // Só serviços que o catálogo da página ainda serve, sem repetir o da última vez.
    const popular = await screen.findByRole('heading', { name: 'Mais marcados aqui' })
    const list = popular.parentElement!
    expect(within(list).getByRole('button', { name: /^Avaliação/ })).toBeTruthy()
    expect(within(list).queryByRole('button', { name: 'Limpeza de pele' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Repetir' }))
    expect(await screen.findByRole('heading', { name: 'Quando prefere?' })).toBeTruthy()
    // Abre com a profissional da última vez escolhida.
    expect(screen.getByRole('radio', { name: /Paula/ }).getAttribute('aria-checked')).toBe('true')
  })

  it('«sem custo» no preço zero (DEC-322 (4))', async () => {
    mockApi({})
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Agendar novo horário' }))
    expect(await screen.findByText('30 min · Sem custo')).toBeTruthy()
  })
})
