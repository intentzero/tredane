import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../ui/panel.css'
import { ClientWebApp } from './ClientWebApp'
import { resetExchangesForTest } from './api'

const APT = {
  id: 'apt-1',
  serviceName: 'Limpeza de pele',
  startsAt: Date.UTC(2026, 10, 25, 17, 15),
  endsAt: Date.UTC(2026, 10, 25, 18, 0),
  serviceId: 'svc-limpeza',
  professionalId: 'pro-gi',
  professionalName: 'Gi',
  hasPaidSignal: false,
  zoneNames: [] as string[],
  comboName: null as string | null,
  priceCents: 12_000 as number | null,
}

const CATALOG = {
  timezone: 'America/Sao_Paulo',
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
  ],
}
const SLOTS = [
  { id: '2026-11-18T09:00', date: '2026-11-18', time: '09:00' },
  { id: '2026-11-18T14:15', date: '2026-11-18', time: '14:15' },
]

type Calls = Array<{ url: string; method: string; body: Record<string, unknown> | null }>

function mockApi(opts: { signal?: boolean; reschedule?: unknown; cancel?: unknown; ask?: unknown; exchange?: unknown } = {}) {
  const calls: Calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      calls.push({ url, method: init?.method ?? 'GET', body })
      const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
      if (url.endsWith('/api/c/exchange')) return json(opts.exchange ?? { ok: true, purpose: 'home', appointmentId: null })
      if (url.endsWith('/api/c/state')) {
        return json({ clinicName: 'Clínica Aurora', firstName: 'Marina', timezone: 'America/Sao_Paulo', appointments: [{ ...APT, hasPaidSignal: opts.signal === true }], sessionExpiresAt: 1 })
      }
      if (url.endsWith('/api/c/catalog')) return json(CATALOG)
      if (url.endsWith('/api/c/availability')) {
        // DEC-227: remarcar usa «Quando prefere?» como agendar; o dia é o de hoje (17/11) ou o pedido.
        if (body && 'when' in body) {
          const when = body.when as string | { date: string }
          const date = typeof when === 'object' ? when.date : when === 'amanha' ? '2026-11-18' : '2026-11-17'
          return json({
            date,
            slots: ['09:00', '14:15'].map((t) => ({ id: `${date}T${t}`, date, time: t })),
            rail: [],
            ask: null,
            earliestPossible: null,
            emptyReason: null,
            nextAvailable: null,
          })
        }
        return json({ slots: SLOTS })
      }
      if (url.endsWith('/api/c/reschedule')) {
        return json(
          opts.reschedule ?? {
            status: 'booked',
            appointment: {
              id: 'apt-1',
              startsAt: 1,
              endsAt: 2,
              serviceName: 'Limpeza de pele',
              professionalName: 'Gi',
            },
          },
        )
      }
      if (url.endsWith('/api/c/cancel')) return json(opts.cancel ?? { status: 'cancelled', serviceName: 'Limpeza de pele', startsAt: 1 })
      if (url.endsWith('/api/c/ask-team')) return json(opts.ask ?? { status: 'asked' })
      return json({}, 404)
    }),
  )
  return calls
}

beforeEach(() => {
  resetExchangesForTest()
  window.history.replaceState(null, '', '/c/cw1_exemplo')
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function home() {
  const user = userEvent.setup()
  render(<ClientWebApp />)
  await screen.findByRole('heading', { name: 'Olá, Marina' })
  return user
}

describe('remarcar pela página (C-07; DEC-232 num passo)', () => {
  it('pede as horas da marcação, escolhe, confirma e mostra o recibo', async () => {
    const calls = mockApi()
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Remarcar Limpeza de pele' }))
    expect(await screen.findByRole('heading', { name: 'Mudar para quando?' })).toBeTruthy()
    expect(await screen.findByText('Quem prefere?')).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Gi' }).getAttribute('aria-checked')).toBe('true')
    // C-43: por baixo das horas, mesmo serviço e quem continua.
    expect(screen.getByText('Mesmo serviço, sem custo para mudar. Continua com Gi.')).toBeTruthy()
    // Antes de escolher, só há «Manter …»: nada se remarca sem uma hora tocada.
    expect(screen.queryByRole('button', { name: /^Remarcar para/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Manter qua 25/11 às 14h15' })).toBeTruthy()
    const hour = await screen.findByRole('button', { name: '14:15' })
    expect(hour.getAttribute('aria-pressed')).toBe('false')
    await user.click(hour)
    // Mesmo ecrã: a hora fica marcada e o botão diz a hora nova por extenso; nada foi enviado ainda.
    expect(screen.getByRole('heading', { name: 'Mudar para quando?' })).toBeTruthy()
    expect(hour.getAttribute('aria-pressed')).toBe('true')
    expect(calls.some((c) => c.url.endsWith('/api/c/reschedule'))).toBe(false)
    await user.click(screen.getByRole('button', { name: /^Remarcar para \S+ 17\/11 às 14h15$/ }))
    expect(await screen.findByRole('heading', { name: 'Horário mudado' })).toBeTruthy()
    // C-44: a hora de antes fica à vista.
    expect(screen.getByText('antes: qua 25/11 às 14h15')).toBeTruthy()

    const avail = calls.find((c) => c.url.endsWith('/api/c/availability') && c.body && 'when' in c.body)!
    expect(avail.body).toEqual({
      appointmentId: 'apt-1',
      when: 'agora',
      requestedTime: null,
      professionalId: 'pro-gi',
    })
    expect(calls.find((c) => c.url.endsWith('/api/c/reschedule'))!.body).toEqual({
      appointmentId: 'apt-1',
      slotId: '2026-11-17T14:15',
      professionalId: 'pro-gi',
    })
    expect(calls.some((c) => JSON.stringify(c.body ?? {}).match(/tenant|contact/i))).toBe(false)
  })

  it('hora ocupada ao confirmar volta às horas com aviso; nunca diz «remarcada»', async () => {
    mockApi({ reschedule: { status: 'slot_taken' } })
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Remarcar Limpeza de pele' }))
    await user.click(await screen.findByRole('button', { name: '14:15' }))
    await user.click(await screen.findByRole('button', { name: /^Remarcar para/ }))
    expect((await screen.findByRole('alert')).textContent).toBe('Esse horário acabou de ser ocupado. Escolha outro.')
    expect(screen.queryByRole('heading', { name: 'Horário mudado' })).toBeNull()
    // A escolha caiu: volta a só haver «Manter …».
    expect(screen.queryByRole('button', { name: /^Remarcar para/ })).toBeNull()
  })

  it('«Manter …» sai sem remarcar, mesmo com uma hora escolhida', async () => {
    const calls = mockApi()
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Remarcar Limpeza de pele' }))
    await user.click(await screen.findByRole('button', { name: '14:15' }))
    await user.click(screen.getByRole('button', { name: 'Manter qua 25/11 às 14h15' }))
    expect(await screen.findByRole('heading', { name: 'Olá, Marina' })).toBeTruthy()
    expect(calls.some((c) => c.url.endsWith('/api/c/reschedule'))).toBe(false)
  })

  it('a hora escolhida vem para a vista acima do rodapé, que cresce com «Remarcar para…»', async () => {
    mockApi()
    const scrolled: Element[] = []
    const scrollIntoView = vi.fn<(this: Element, arg?: ScrollIntoViewOptions | boolean) => void>(function (this: Element) {
      scrolled.push(this)
    })
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      const user = await home()
      await user.click(screen.getByRole('button', { name: 'Remarcar Limpeza de pele' }))
      const hour = await screen.findByRole('button', { name: '14:15' })
      expect(scrollIntoView).not.toHaveBeenCalled()
      await user.click(hour)
      expect(scrolled).toEqual([hour])
      expect(scrollIntoView.mock.calls[0]![0]).toMatchObject({ block: 'nearest' })
      expect((hour as HTMLElement).style.scrollMarginBottom).toMatch(/^\d+px$/)
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('Voltar sai para as marcações sem alterar nada', async () => {
    const calls = mockApi()
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Remarcar Limpeza de pele' }))
    await screen.findByRole('heading', { name: 'Mudar para quando?' })
    await user.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(await screen.findByRole('heading', { name: 'Olá, Marina' })).toBeTruthy()
    expect(calls.some((c) => c.url.endsWith('/api/c/reschedule'))).toBe(false)
  })
})

describe('cancelar pela página (C-08)', () => {
  it('sem sinal: confirma e cancela uma vez, mesmo com cliques repetidos', async () => {
    const calls = mockApi()
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Cancelar Limpeza de pele' }))
    expect(await screen.findByRole('heading', { name: 'Cancelar este horário?' })).toBeTruthy()
    await user.dblClick(screen.getByRole('button', { name: 'Cancelar horário' }))
    expect(await screen.findByRole('heading', { name: 'Horário cancelado' })).toBeTruthy()
    expect(calls.filter((c) => c.url.endsWith('/api/c/cancel'))).toHaveLength(1)
    expect(calls.find((c) => c.url.endsWith('/api/c/cancel'))!.body).toEqual({ appointmentId: 'apt-1' })
  })

  it('«Manter horário» não cancela', async () => {
    const calls = mockApi()
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Cancelar Limpeza de pele' }))
    await user.click(await screen.findByRole('button', { name: 'Manter horário' }))
    expect(await screen.findByRole('heading', { name: 'Olá, Marina' })).toBeTruthy()
    expect(calls.some((c) => c.url.endsWith('/api/c/cancel'))).toBe(false)
  })

  it('com sinal pago nunca chama cancelar: pede à equipe (DEC-232)', async () => {
    const calls = mockApi({ signal: true })
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Pedir cancelamento de Limpeza de pele' }))
    expect(await screen.findByRole('heading', { name: 'Pedir cancelamento' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cancelar horário' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Prefere mudar o dia?' })).toBeTruthy()
    expect(screen.getByText('O horário só é liberado quando a equipe cancelar.')).toBeTruthy()
    // Nunca afirma perda nem devolução do sinal: isso é a equipe que diz.
    expect(document.body.textContent).not.toMatch(/perde|devolvid|reembols/i)
    await user.click(screen.getByRole('button', { name: 'Pedir cancelamento à equipe' }))
    // DEC-323 (2), C-53: fim próprio; a marcação continua até a equipe cancelar.
    expect(await screen.findByRole('heading', { name: 'Pedido enviado' })).toBeTruthy()
    expect(screen.getByText('Horário cancelado')).toBeTruthy()
    expect(screen.getByText('Até lá, a marcação continua.')).toBeTruthy()
    expect(calls.some((c) => c.url.endsWith('/api/c/cancel'))).toBe(false)
    const asks = calls.filter((c) => c.url.endsWith('/api/c/ask-team'))
    expect(asks).toHaveLength(1)
    // DEC-323 (3): o pedido leva a marcação, para ficar guardado.
    expect(asks[0]!.body).toEqual({ appointmentId: 'apt-1' })
  })

  it('com sinal pago, «Remarcar em vez de cancelar» abre o remarcar da mesma marcação', async () => {
    const calls = mockApi({ signal: true })
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Pedir cancelamento de Limpeza de pele' }))
    await user.click(await screen.findByRole('button', { name: 'Remarcar em vez de cancelar' }))
    expect(await screen.findByRole('heading', { name: 'Mudar para quando?' })).toBeTruthy()
    await screen.findByRole('button', { name: '14:15' })
    expect(calls.find((c) => c.url.endsWith('/api/c/availability'))!.body).toMatchObject({ appointmentId: 'apt-1' })
    expect(calls.some((c) => c.url.endsWith('/api/c/ask-team') || c.url.endsWith('/api/c/cancel'))).toBe(false)
  })

  it('fora do expediente diz isso; marcação inexistente e erro têm aviso próprio', async () => {
    for (const [setup, click, title] of [
      [{ signal: true, ask: { status: 'after_hours' } }, 'Pedir cancelamento à equipe', 'Pedido enviado'],
      [{ cancel: { status: 'not_found' } }, 'Cancelar horário', 'Esta marcação já não existe'],
    ] as const) {
      cleanup()
      resetExchangesForTest()
      window.history.replaceState(null, '', '/c/cw1_exemplo')
      mockApi(setup)
      const user = await home()
      await user.click(screen.getAllByRole('button').find((b) => /Cancelar|Pedir cancelamento/.test(b.getAttribute('aria-label') ?? ''))!)
      await user.click(await screen.findByRole('button', { name: click }))
      expect(await screen.findByRole('heading', { name: title })).toBeTruthy()
    }
  })

  it('sem violações de acessibilidade nos ecrãs de remarcar e cancelar (axe)', async () => {
    mockApi()
    const user = await home()
    const check = async () => {
      const res = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
      expect(res.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
    }
    await check()
    await user.click(screen.getByRole('button', { name: 'Cancelar Limpeza de pele' }))
    await screen.findByRole('heading', { name: 'Cancelar este horário?' })
    await check()
    await user.click(screen.getByRole('button', { name: 'Manter horário' }))
    await screen.findByRole('heading', { name: 'Olá, Marina' })
    await user.click(screen.getByRole('button', { name: 'Remarcar Limpeza de pele' }))
    await screen.findByRole('button', { name: '14:15' })
    await check()
    await user.click(screen.getByRole('button', { name: '14:15' }))
    await screen.findByRole('button', { name: /^Remarcar para/ })
    await check()
  })
})

describe('link de remarcar e cancelar abre direto na marcação (Fase 5)', () => {
  it('finalidade cancelar com a marcação alvo abre o ecrã de cancelar', async () => {
    mockApi({ exchange: { ok: true, purpose: 'cancelar', appointmentId: 'apt-1' } })
    render(<ClientWebApp />)
    expect(await screen.findByRole('heading', { name: 'Cancelar este horário?' })).toBeTruthy()
    expect(screen.getByText(/· Limpeza de pele$/)).toBeTruthy()
  })

  it('finalidade remarcar abre as horas da marcação', async () => {
    const calls = mockApi({ exchange: { ok: true, purpose: 'remarcar', appointmentId: 'apt-1' } })
    render(<ClientWebApp />)
    expect(await screen.findByRole('heading', { name: 'Mudar para quando?' })).toBeTruthy()
    await screen.findByRole('button', { name: '14:15' })
    expect(calls.find((c) => c.url.endsWith('/api/c/availability'))!.body).toMatchObject({ appointmentId: 'apt-1' })
  })

  it('marcação alvo que já não existe, ou link sem alvo, mostra as marcações', async () => {
    mockApi({ exchange: { ok: true, purpose: 'cancelar', appointmentId: 'apt-que-ja-nao-existe' } })
    render(<ClientWebApp />)
    expect(await screen.findByRole('heading', { name: 'Olá, Marina' })).toBeTruthy()
    cleanup()
    resetExchangesForTest()
    window.history.replaceState(null, '', '/c/cw1_outro')
    mockApi({ exchange: { ok: true, purpose: 'remarcar', appointmentId: null } })
    render(<ClientWebApp />)
    expect(await screen.findByRole('heading', { name: 'Olá, Marina' })).toBeTruthy()
  })

  it('depois de cancelar por este link, «Ver minha agenda» volta ao início', async () => {
    mockApi({ exchange: { ok: true, purpose: 'cancelar', appointmentId: 'apt-1' } })
    const user = userEvent.setup()
    render(<ClientWebApp />)
    await user.click(await screen.findByRole('button', { name: 'Cancelar horário' }))
    await user.click(await screen.findByRole('button', { name: 'Ver minha agenda' }))
    expect(await screen.findByRole('heading', { name: 'Olá, Marina' })).toBeTruthy()
  })
})

describe('Detalhes da marcação (DEC-232, C-21)', () => {
  it('mostra serviço, profissional, duração, preço e sinal pago, e leva a remarcar ou pedir cancelamento', async () => {
    mockApi({ signal: true })
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Detalhes de Limpeza de pele' }))
    expect(await screen.findByRole('heading', { name: 'qua 25/11 · 14:15' })).toBeTruthy()
    const text = document.body.textContent ?? ''
    for (const t of ['Limpeza de pele', 'Gi', '45 min', 'Sinal pago', 'Pôr no calendário']) expect(text).toContain(t)
    expect(text).toMatch(/R\$\s120/)
    await user.click(screen.getByRole('button', { name: 'Pedir cancelamento de Limpeza de pele' }))
    expect(await screen.findByRole('heading', { name: 'Pedir cancelamento' })).toBeTruthy()
  })

  it('Voltar regressa às marcações sem pedir nada ao servidor', async () => {
    const calls = mockApi()
    const user = await home()
    const before = calls.length
    await user.click(screen.getByRole('button', { name: 'Detalhes de Limpeza de pele' }))
    expect(screen.queryByText('Sinal')).toBeNull()
    await user.click(await screen.findByRole('button', { name: 'Voltar' }))
    expect(await screen.findByRole('heading', { name: 'Olá, Marina' })).toBeTruthy()
    expect(calls.length).toBe(before)
  })

  it('sem violações de acessibilidade (axe)', async () => {
    mockApi({ signal: true })
    const user = await home()
    await user.click(screen.getByRole('button', { name: 'Detalhes de Limpeza de pele' }))
    await screen.findByRole('heading', { name: 'qua 25/11 · 14:15' })
    const res = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
    expect(res.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
  })
})
