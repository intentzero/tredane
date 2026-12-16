import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BIRTHDAY_ASK_MAX, BirthdayAsk, SeusDados, shouldAskBirthday } from './SeusDados'

const base = {
  displayName: 'Marina Fictícia',
  preferredName: null,
  birthday: null,
  offers: false,
  offersAt: null,
  photoVersion: null,
  dataDeletionRequested: false,
}

type Call = { url: string; method: string; body: unknown }
let calls: Call[]

function mockFetch(reply: (c: Call) => Response) {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body ?? null
      const call = { url: String(input), method: init?.method ?? 'GET', body }
      calls.push(call)
      return reply(call)
    }),
  )
}

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => window.localStorage.clear())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('«Seus dados» (DEC-349, C-57)', () => {
  it('nenhum pedido leva clínica nem contato: tudo vem da sessão (ADR-0018)', async () => {
    mockFetch((c) => (c.method === 'PATCH' ? json({ ...base, preferredName: 'Mari' }) : json(base)))
    render(<SeusDados onBack={() => {}} onSessionLost={() => {}} />)
    const field = await screen.findByLabelText('Como prefere que a equipe chame você?')
    fireEvent.change(field, { target: { value: 'Mari' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await screen.findByText('Nome guardado.')
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /api/c/me', 'PATCH /api/c/me'])
    expect(calls[1]!.body).toEqual({ preferredName: 'Mari' })
    for (const c of calls) expect(JSON.stringify(c)).not.toMatch(/tenant|contact/i)
  })

  it('as ofertas mudam só pelo interruptor e mostram a data', async () => {
    const at = Date.UTC(2026, 11, 16, 12)
    mockFetch((c) => (c.method === 'PATCH' ? json({ ...base, offers: true, offersAt: at }) : json(base)))
    render(<SeusDados onBack={() => {}} onSessionLost={() => {}} />)
    const sw = await screen.findByRole('switch', { name: 'Ofertas pelo WhatsApp' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Ofertas pelo WhatsApp' }).getAttribute('aria-checked')).toBe('true'))
    expect(calls[1]!.body).toEqual({ offers: true })
    expect(screen.getByText(/Ligado desde 16\/12\/2026/)).toBeTruthy()
  })

  it('pedir para apagar só avisa a equipe, depois de confirmar', async () => {
    mockFetch((c) => (c.url.endsWith('/delete-request') ? json({ status: 'requested' }) : json(base)))
    render(<SeusDados onBack={() => {}} onSessionLost={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Pedir para apagar meus dados' }))
    expect(calls).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Enviar pedido' }))
    await screen.findByText(/A clínica confirma com você/)
    expect(calls[1]!.method).toBe('POST')
  })

  it('a foto passa pelo recorte antes de ir ao servidor, e «Cancelar» não envia nada', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:teste', revokeObjectURL: () => {} }))
    mockFetch((c) => (c.method === 'PUT' ? json({ ...base, photoVersion: 'v1' }) : json(base)))
    render(<SeusDados onBack={() => {}} onSessionLost={() => {}} />)
    await screen.findByRole('button', { name: /Pôr foto/ })
    const input = screen.getByTestId('cw-photo-input') as HTMLInputElement
    const file = new File(['x'], 'rosto.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(screen.getByRole('dialog', { name: 'Sua foto' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Posição da foto no círculo' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(calls.map((c) => c.method)).toEqual(['GET'])
    fireEvent.change(input, { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: 'Usar foto' }))
    await screen.findByText('Foto guardada.')
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /api/c/me', 'PUT /api/c/me/photo'])
  })

  it('sessão perdida leva à tela de link indisponível', async () => {
    mockFetch(() => json({ error: 'unauthorized' }, 401))
    const lost = vi.fn()
    render(<SeusDados onBack={() => {}} onSessionLost={lost} />)
    await waitFor(() => expect(lost).toHaveBeenCalled())
  })
})

describe('cartão do aniversário depois de marcar (C-54)', () => {
  it('dar a data não liga as ofertas; a caixa começa desmarcada', async () => {
    mockFetch(() => json({ ...base, birthday: { day: 14, month: 3, year: null } }))
    render(<BirthdayAsk onSessionLost={() => {}} />)
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Escolher dia e mês' }))
    fireEvent.click(screen.getByRole('button', { name: 'março' }))
    fireEvent.click(screen.getByRole('button', { name: '14 de março' }))
    fireEvent.click(screen.getByRole('button', { name: 'Escolher' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await screen.findByText(/Guardado/)
    expect(calls[0]!.body).toEqual({ birthday: { day: 14, month: 3, year: null } })
  })

  it('«Agora não» conta e o cartão deixa de aparecer depois do limite', () => {
    expect(shouldAskBirthday(false)).toBe(true)
    expect(shouldAskBirthday(true)).toBe(false)
    expect(shouldAskBirthday(undefined)).toBe(false)
    for (let i = 0; i < BIRTHDAY_ASK_MAX; i++) {
      const { unmount } = render(<BirthdayAsk onSessionLost={() => {}} />)
      fireEvent.click(screen.getByRole('button', { name: 'Agora não' }))
      unmount()
    }
    expect(shouldAskBirthday(false)).toBe(false)
  })
})
