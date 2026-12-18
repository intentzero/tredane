/**
 * WhatsApp por conectar (DEC-365): o que ter à mão, os passos, o botão sempre à vista que diz
 * «Conectando…» enquanto a janela da Meta está aberta, e a linha da agenda já pronta.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi, WhatsappConnection } from '../../../api'
import { PanelApiError } from '../../../api'
import { WhatsappScreen } from './WhatsappScreen'

afterEach(cleanup)

const disconnected = {
  status: 'disconnected',
  phoneNumberId: null,
  wabaId: null,
  displayPhone: null,
  displayName: null,
  connectedAt: null,
  connectedByClerkUserId: null,
  interruptedAt: null,
  interruptReason: null,
  lastInboundAt: null,
  messageTemplates: [],
  history: [],
  metaMode: 'live',
} as unknown as WhatsappConnection

function mockApi() {
  let fail: (err: unknown) => void = () => {}
  const startWhatsappSession = vi.fn(
    () =>
      new Promise((_, reject) => {
        fail = reject
      }),
  )
  const api = {
    getMe: vi.fn(async () => ({ clerkUserId: 'user_ficticio' })),
    getWhatsappConnection: vi.fn(async () => disconnected),
    startWhatsappSession,
  } as unknown as PanelApi
  return { api, startWhatsappSession, fail: (err: unknown) => fail(err) }
}

const view = (api: PanelApi, agendaReady = false) => (
  <WhatsappScreen
    tenantId="t"
    api={api}
    generation={1}
    mode="main"
    clinicName="Clínica fictícia"
    agendaReady={agendaReady}
  />
)

describe('WhatsApp por conectar (DEC-365)', () => {
  it('mostra o que ter à mão e os três passos antes do botão', async () => {
    const { api } = mockApi()
    render(view(api))
    expect(await screen.findByRole('heading', { name: 'Conecte o WhatsApp da clínica' })).toBeTruthy()
    const have = screen.getByRole('region', { name: 'Tenha à mão' })
    expect(have.textContent).toContain('Sua conta do Facebook')
    expect(have.textContent).toContain('O aparelho com o número da clínica')
    expect(screen.getAllByRole('listitem').map((li) => li.textContent).slice(0, 3)).toEqual([
      'Entre com o seu Facebook',
      'Escolha o número da clínica ou cadastre um',
      'Digite o código e volte para cá',
    ])
    expect(screen.getByText('Abre uma janela da Meta. Você volta para cá no fim.')).toBeTruthy()
    // Sem a agenda pronta não se diz que a equipe já marca.
    expect(screen.queryByText(/A agenda já aceita marcações/)).toBeNull()
  })

  it('com a agenda pronta diz que a equipe já pode marcar', async () => {
    const { api } = mockApi()
    render(view(api, true))
    expect(await screen.findByText('A agenda já aceita marcações feitas pela equipe.')).toBeTruthy()
  })

  it('enquanto liga, o botão diz «Conectando…»; se falha, volta com o erro', async () => {
    const m = mockApi()
    render(view(m.api))
    fireEvent.click(await screen.findByRole('button', { name: 'Conectar WhatsApp' }))
    const busy = (await screen.findByRole('button', { name: 'Conectando…' })) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    expect(screen.getByText(/Termine na janela da Meta/)).toBeTruthy()
    m.fail(new PanelApiError(400, 'unknown', 'A janela da Meta foi fechada antes do fim.'))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Conectar WhatsApp' })).toBeTruthy()
  })
})
