// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'

const navigatePanel = vi.fn()
vi.mock('../../routes', () => ({ navigatePanel: (...a: unknown[]) => navigatePanel(...a) }))

/** Último handler de tempo real registado pela tela (para simular `appointment.*`). */
const realtime = vi.hoisted(() => ({ handler: null as null | ((signals: unknown[]) => void) }))
vi.mock('../../realtime/InboxRealtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../realtime/InboxRealtime')>()
  return {
    ...actual,
    useInboxRealtime: (handler: (signals: unknown[]) => void, debounceMs?: number) => {
      realtime.handler = handler
      return actual.useInboxRealtime(handler as never, debounceMs)
    },
  }
})

import { AgendarScreen } from './AgendarScreen'
import { AgendarMinimizeContext } from './AgendarSteps'

const TZ = 'America/Sao_Paulo'

function at(date: string, hour: number, minute = 0): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y!, m! - 1, d!, hour + 3, minute)
}

function slot(date: string, hour: number, minute = 0) {
  const startsAt = at(date, hour, minute)
  return {
    startsAt,
    endsAt: startsAt + 45 * 60_000,
    occupiesUntil: startsAt + 45 * 60_000,
    professionalId: 'pro_ana',
    professionalName: 'Dra. Ana',
    roomResourceId: 'room_1',
    roomResourceName: 'Sala 1',
  }
}

const service = (over: Record<string, unknown> = {}) => ({
  id: 'svc_limpeza',
  name: 'Limpeza',
  durationMinutes: 45,
  bufferMinutes: 0,
  occupiedMinutes: 45,
  priceCents: 18000,
  active: true,
  // Ligadas às profissionais do snapshot; lista vazia = ninguém (não «qualquer»).
  professionalIds: ['pro_ana', 'pro_bia'],
  requiresSignal: false,
  signalKind: null,
  signalFixedCents: null,
  signalPercent: null,
  ...over,
})

function makeApi(
  opts: {
    emptyFirstDay?: boolean
    emptyAll?: boolean
    service?: Record<string, unknown>
    windowOpen?: boolean
    /** DEC-372: horário sem sala. */
    noRoom?: boolean
    /** DEC-372: número do contato (vazio = sem telefone). */
    waId?: string
    weeklyWindows?: Array<{ id: string; resourceId: string; dayOfWeek: number; startMinute: number; endMinute: number }>
  } = {},
) {
  const roomless = <T extends { roomResourceId: string | null; roomResourceName: string | null }>(x: T): T =>
    opts.noRoom ? { ...x, roomResourceId: null, roomResourceName: null } : x
  const firstDay = { value: '' }
  const api = {
    getClinicConfig: vi.fn(async () => ({
      settings: { tenantId: 't1', timezone: TZ, updatedAt: 0 },
      services: [service(opts.service), service({ id: 'svc_av', name: 'Avaliação', durationMinutes: 30, priceCents: 12000 })],
      resources: [
        { id: 'pro_ana', kind: 'professional', name: 'Dra. Ana', active: true },
        { id: 'pro_bia', kind: 'professional', name: 'Dra. Bia', active: true },
      ],
      weeklyWindows: opts.weeklyWindows ?? [],
      blocks: [],
      readiness: { schedulingAllowed: true },
    })),
    getPix: vi.fn(async () => ({
      account: { canCreateCharge: true },
      signalSettings: {
        enabled: true,
        amountKind: 'fixed',
        fixedCents: 9000,
        percent: null,
        deadlineSeconds: 1800,
        policyKind: 'credit_next',
        creditWindowMinutes: 24 * 60,
        creditWindowHours: 24,
        bookingLeadMinutes: 0,
        customPolicyText: '',
        cancellationPolicy: '',
        preview: {
          booking: '',
          reschedule: '',
          cancel: '',
          combined: '',
          generated: true,
        },
        updatedAt: 0,
      },
    })),
    getInboxConversation: vi.fn(async () => ({
      contact: { id: 'c1', waId: opts.waId ?? '5511987654321', displayName: 'Marina Souza', createdAt: 0 },
      messagingWindow: { open: opts.windowOpen ?? true, lastInboundAt: 0, closesAt: 0, remainingMs: 1 },
    })),
    getInboxContact: vi.fn(),
    queryAvailability: vi.fn(async (_t: string, q: { date: string }) => {
      if (!firstDay.value) firstDay.value = q.date
      if (opts.emptyAll || (opts.emptyFirstDay && q.date === firstDay.value)) {
        return { date: q.date, slots: [] }
      }
      return { date: q.date, slots: [roomless(slot(q.date, 9)), roomless(slot(q.date, 14, 15))] }
    }),
    checkAvailabilitySlot: vi.fn(async () => ({ available: true, reasons: [] })),
    confirmAppointment: vi.fn(async () => ({ id: 'apt_1' })),
    confirmWithoutSignal: vi.fn(async () => ({ appointmentId: 'apt_2' })),
    createPixCharge: vi.fn(async () => ({ charge: { amountCents: 9000 }, whatsappSendError: null })),
    sendClientWebLink: vi.fn(
      async (): Promise<{ status: 'sent' | 'window_closed' | 'unavailable' | 'not_found' }> => ({ status: 'sent' }),
    ),
    confirmPixAlertSlot: vi.fn(),
    sendInboxMessage: vi.fn(async () => ({})),
  }
  return api
}

function renderScreen(api: ReturnType<typeof makeApi>) {
  return render(<AgendarScreen tenantId="t1" api={api as unknown as PanelApi} generation={1} />)
}

beforeEach(() => {
  window.history.replaceState(null, '', '/t/t1/agenda/agendar?conversationId=conv_1&contactId=c1')
  navigatePanel.mockReset()
})
afterEach(cleanup)

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** DEC-320: «Qual serviço?» é uma lista com busca; tocar num serviço segue para a próxima pergunta. */
async function chooseService(name = 'Limpeza') {
  const list = await screen.findAllByRole('button', { name: new RegExp(`^${escapeRe(name)}`) })
  fireEvent.click(list[list.length - 1]!)
}

/** Cada hora diz quem atende: o nome acessível começa pela hora. */
async function pickTime(label = '14:15') {
  const btn = await screen.findByRole('button', { name: new RegExp(`^${escapeRe(label)}`) })
  fireEvent.click(btn)
  return btn
}

function cta(name = 'Continuar') {
  return screen.getByRole('button', { name })
}

function isDisabled(el: HTMLElement) {
  return el.hasAttribute('disabled') || el.getAttribute('data-disabled') === 'true' || el.getAttribute('aria-disabled') === 'true'
}

/** Escolhe a hora, «Continuar» e devolve o passo «Tudo certo?». */
async function openReview(label = '14:15') {
  await pickTime(label)
  fireEvent.click(cta())
  return screen.findByRole('region', { name: /^Revisar/ })
}

describe('AgendarScreen — uma pergunta por tela (DEC-320)', () => {
  it('vindo da conversa a cliente vem preenchida com «Alterar» e o fluxo começa em «Qual serviço?»', async () => {
    const api = makeApi()
    renderScreen(api)
    expect(await screen.findByRole('heading', { name: 'Qual serviço?' })).toBeTruthy()
    const cliente = await screen.findByRole('group', { name: 'Cliente' })
    expect(within(cliente).getByText('Marina Souza')).toBeTruthy()
    expect(within(cliente).getByRole('button', { name: 'Alterar cliente' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Passo 2 de 4' })).toBeTruthy()
    expect(screen.queryByText(/Contato sintético/)).toBeNull()
    // Nada pré-escolhido: o serviço é a pergunta.
    expect(api.queryAvailability).not.toHaveBeenCalled()
  })

  it('DEC-352: sem ficha de entrada; as respostas ficam em cima e «Voltar» vai à pergunta anterior', async () => {
    renderScreen(makeApi())
    await chooseService()
    expect(await screen.findByRole('heading', { name: 'Quando?' })).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Ficha do agendamento' })).toBeNull()
    expect(screen.getByRole('img', { name: 'Passo 3 de 4' })).toBeTruthy()
    const answers = screen.getByRole('group', { name: 'Respostas dadas' })
    expect(within(answers).getByRole('button', { name: 'Alterar cliente: Marina Souza' })).toBeTruthy()
    const svc = within(answers).getByRole('button', { name: /^Alterar serviço: Limpeza · 45 min/ })
    fireEvent.click(svc)
    expect(await screen.findByRole('heading', { name: 'Qual serviço?' })).toBeTruthy()
    await chooseService()
    expect(await screen.findByRole('heading', { name: 'Quando?' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(await screen.findByRole('heading', { name: 'Qual serviço?' })).toBeTruthy()
    // O primeiro passo (vindo da conversa, o serviço) fecha em vez de voltar.
    expect(screen.queryByRole('button', { name: 'Voltar' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeTruthy()
  })

  it('DEC-352: o «Revisar» é a ficha preenchida e volta a cada pergunta', async () => {
    renderScreen(makeApi())
    await chooseService()
    const review = await openReview()
    expect(within(review).getByText('Marina Souza')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(await screen.findByRole('heading', { name: 'Quando?' })).toBeTruthy()
  })

  it('serviço: só busca e «Já fez antes», sem filtros por categoria', async () => {
    const api = makeApi()
    api.getInboxContact.mockResolvedValue({
      contact: { id: 'c1', waId: '5511987654321', displayName: 'Marina Souza', createdAt: 0 },
      conversations: [],
      profile: { procedures: [{ serviceId: 'svc_av', name: 'Avaliação', count: 2, lastAt: 10 }] },
    })
    renderScreen(api)
    const done = await screen.findByRole('region', { name: 'Já fez antes' })
    expect(within(done).getByRole('button', { name: /^Avaliação/ })).toBeTruthy()
    expect(within(done).queryByRole('button', { name: /^Limpeza/ })).toBeNull()
    expect(screen.queryByRole('group', { name: /Filtrar/ })).toBeNull()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar serviço' }), { target: { value: 'limp' } })
    expect(screen.queryByRole('region', { name: 'Já fez antes' })).toBeNull()
    expect(screen.getByRole('button', { name: /^Limpeza/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Avaliação/ })).toBeNull()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar serviço' }), { target: { value: 'xyz' } })
    expect(screen.getByText('Nenhum serviço com esse nome.')).toBeTruthy()
  })

  it('sem histórico na ficha do contato, «Já fez antes» não aparece', async () => {
    renderScreen(makeApi())
    await screen.findByRole('heading', { name: 'Qual serviço?' })
    expect(screen.queryByRole('region', { name: 'Já fez antes' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Todos · A–Z' })).toBeTruthy()
  })

  it('a profissional é filtro dentro de «Quando» (padrão Qualquer) e cada horário diz quem atende', async () => {
    const api = makeApi()
    api.queryAvailability.mockImplementation(async (_t: string, q: { date: string; professionalId?: string }) => ({
      date: q.date,
      slots: q.professionalId
        ? [slot(q.date, 9)]
        : [slot(q.date, 9), { ...slot(q.date, 9), professionalId: 'pro_bia', professionalName: 'Dra. Bia' }, slot(q.date, 14, 15)],
    }))
    renderScreen(api)
    await chooseService()
    const filter = await screen.findByRole('button', { name: /Profissional/ })
    expect(filter.textContent).toContain('Qualquer profissional')
    expect((await screen.findByRole('button', { name: /^09:00/ })).textContent).toContain('Ana, Bia')
    expect(screen.getByRole('button', { name: /^14:15/ }).textContent).toContain('Ana')
    fireEvent.click(filter)
    fireEvent.click(await screen.findByRole('option', { name: /Dra\. Bia/ }))
    await waitFor(() =>
      expect(api.queryAvailability).toHaveBeenCalledWith('t1', expect.objectContaining({ professionalId: 'pro_bia' }), expect.anything()),
    )
    expect(screen.getByRole('button', { name: /Profissional/ }).textContent).toContain('Dra. Bia')
  })

  it('«Mais cedo livre» procura de hoje até 14 dias e usa o primeiro', async () => {
    const api = makeApi({ emptyFirstDay: true })
    renderScreen(api)
    await chooseService()
    expect(await screen.findByText('Sem horários livres neste dia.')).toBeTruthy()
    const earliest = await screen.findByRole('button', { name: /Mais cedo livre: amanhã 09:00/ })
    fireEvent.click(earliest)
    await waitFor(() => expect(screen.getByRole('button', { name: /^09:00/ }).getAttribute('aria-pressed')).toBe('true'))
    expect(isDisabled(cta())).toBe(false)
  })

  it('«Mais cedo livre» para nos 14 dias e diz que não há', async () => {
    const api = makeApi({ emptyAll: true })
    renderScreen(api)
    await chooseService()
    expect(await screen.findByText('Nenhum horário livre nos próximos 14 dias.')).toBeTruthy()
    const searched = new Set(api.queryAvailability.mock.calls.map((c) => (c[1] as { date: string }).date))
    expect(searched.size).toBe(14)
  })

  it('Manhã e Tarde; o rodapé só aparece com um horário escolhido', async () => {
    renderScreen(makeApi())
    await chooseService()
    const manha = await screen.findByRole('group', { name: 'Manhã' })
    expect(within(manha).getByRole('button', { name: /^09:00/ })).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Tarde' })).getByRole('button', { name: /^14:15/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull()
    const t = await pickTime()
    expect(t.getAttribute('aria-pressed')).toBe('true')
    expect(isDisabled(cta())).toBe(false)
  })

  it('DEC-202: com conversa envia o link da página e não confirma o horário', async () => {
    const api = makeApi()
    renderScreen(api)
    await chooseService()
    const review = await openReview()
    expect(screen.getByRole('heading', { name: 'Tudo certo?' })).toBeTruthy()
    expect(within(review).getByText('Marina Souza')).toBeTruthy()
    expect(within(review).getByText(/botão «Abrir agenda» \(página inicial/)).toBeTruthy()
    expect(within(review).queryByRole('checkbox')).toBeNull()
    expect(within(review).queryByRole('textbox')).toBeNull()
    fireEvent.click(within(review).getByRole('button', { name: 'Enviar link de agenda' }))
    expect(await screen.findByRole('heading', { name: 'Link enviado' })).toBeTruthy()
    expect(api.sendClientWebLink).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ conversationId: 'conv_1', purpose: 'home', serviceId: null }),
      expect.anything(),
    )
    expect(api.confirmAppointment).not.toHaveBeenCalled()
    expect(api.sendInboxMessage).not.toHaveBeenCalled()
    expect(screen.getByText('Aguarda o cliente na página')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Voltar à conversa' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ver na agenda' })).toBeNull()
  })

  it('«Alterar» na revisão volta à pergunta e regressa preenchida', async () => {
    renderScreen(makeApi())
    await chooseService()
    const review = await openReview()
    fireEvent.click(within(review).getByRole('button', { name: 'Alterar quando' }))
    expect(await screen.findByRole('heading', { name: 'Quando?' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^14:15/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(cta())
    expect(await screen.findByRole('heading', { name: 'Tudo certo?' })).toBeTruthy()
  })

  it('janela de 24 h fechada: o link não sai e a equipe vê o motivo', async () => {
    const api = makeApi({ windowOpen: false })
    api.sendClientWebLink.mockResolvedValueOnce({ status: 'window_closed' })
    renderScreen(api)
    await chooseService()
    const review = await openReview()
    expect(within(review).getByText('Marina Souza não tem conversa aberta: avise por outro meio.')).toBeTruthy()
    fireEvent.click(within(review).getByRole('button', { name: 'Enviar link de agenda' }))
    expect((await screen.findByRole('alert')).textContent).toContain('janela de 24 h')
    expect(api.confirmAppointment).not.toHaveBeenCalled()
  })

  it('DEC-076: não há controle de duração, mesmo com o campo antigo no serviço', async () => {
    renderScreen(makeApi({ service: { durationAdjustable: true, durationMinMinutes: 30, durationMaxMinutes: 90 } }))
    await chooseService()
    await pickTime()
    expect(screen.queryByRole('button', { name: 'Aumentar 15 min' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Diminuir 15 min' })).toBeNull()
  })

  it('conflito: «Nada foi reservado», volta a «Quando» e mantém serviço e profissional', async () => {
    const api = makeApi()
    api.checkAvailabilitySlot.mockResolvedValueOnce({ available: false, reasons: [] })
    renderScreen(api)
    await chooseService()
    fireEvent.click(await screen.findByRole('button', { name: /Profissional/ }))
    fireEvent.click(await screen.findByRole('option', { name: /Dra\. Ana/ }))
    const review = await openReview()
    fireEvent.click(within(review).getByRole('radio', { name: /Marcar já/ }))
    fireEvent.click(within(review).getByRole('button', { name: 'Confirmar e enviar' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Nada foi reservado')
    expect(alert.textContent).toContain('Suas escolhas foram mantidas')
    await waitFor(() => expect(document.activeElement).toBe(alert))
    expect(screen.getByRole('heading', { name: 'Quando?' })).toBeTruthy()
    expect(screen.getByText(/^Limpeza · 45 min/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Profissional/ }).textContent).toContain('Dra. Ana')
    expect(api.confirmAppointment).not.toHaveBeenCalled()
    expect(api.sendClientWebLink).not.toHaveBeenCalled()
  })

  it('sinal Pix com conversa: proposta inclui o sinal (sem marcar)', async () => {
    const api = makeApi({ service: { requiresSignal: true, signalKind: 'fixed', signalFixedCents: 9000 } })
    renderScreen(api)
    await chooseService()
    const review = await openReview()
    expect(within(review).getByText(/Sinal Pix de/)).toBeTruthy()
    fireEvent.click(within(review).getByRole('button', { name: 'Enviar link de agenda' }))
    expect(await screen.findByRole('heading', { name: 'Link enviado' })).toBeTruthy()
    expect(api.sendClientWebLink).toHaveBeenCalled()
    expect(api.createPixCharge).not.toHaveBeenCalled()
    expect(api.confirmWithoutSignal).not.toHaveBeenCalled()
  })

  it('fechar no primeiro passo regressa à conversa de origem', async () => {
    renderScreen(makeApi())
    await screen.findByRole('heading', { name: 'Qual serviço?' })
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }))
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'conversas', section: 'thread', conversationId: 'conv_1' }),
    )
  })

  it('trocar a cliente vinda da conversa desliga a conversa: marca para a cliente escolhida, sem link', async () => {
    const api = Object.assign(makeApi(), {
      listInboxContacts: vi.fn(async () => ({
        contacts: [{ id: 'c_lia', waId: '5511977770000', displayName: 'Lia Costa', createdAt: 0, blockedAt: null }],
        nextBefore: null,
      })),
    })
    renderScreen(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Alterar cliente' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Lia Costa/ }))
    await chooseService()
    const review = await openReview()
    expect(within(review).getByText('Lia Costa')).toBeTruthy()
    expect(within(review).queryByRole('radio', { name: /Marcar já/ })).toBeNull()
    fireEvent.click(within(review).getByRole('button', { name: 'Confirmar horário' }))
    await waitFor(() => expect(api.confirmAppointment).toHaveBeenCalled())
    expect(api.confirmAppointment).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ contactId: 'c_lia', conversationId: undefined }),
      expect.anything(),
    )
    expect(api.sendClientWebLink).not.toHaveBeenCalled()
  })
})

describe('AgendarScreen embutido nas Conversas (DEC-074)', () => {
  function renderEmbedded(api: ReturnType<typeof makeApi>, onClose: () => void) {
    // A URL não traz contexto: tudo vem da conversa aberta.
    window.history.replaceState(null, '', '/t/t1/conversas/conv_9')
    return render(
      <AgendarScreen
        tenantId="t1"
        api={api as unknown as PanelApi}
        generation={1}
        embedded={{ conversationId: 'conv_1', contactId: 'c1', onClose }}
      />,
    )
  }

  it('usa a conversa recebida, não a URL, e «Fechar Agendar» só fecha o painel', async () => {
    const onClose = vi.fn()
    const api = makeApi()
    renderEmbedded(api, onClose)
    expect(await screen.findByText('Marina Souza')).toBeTruthy()
    expect(api.getInboxConversation).toHaveBeenCalledWith('t1', 'conv_1', expect.anything(), expect.anything())
    fireEvent.click(screen.getByRole('button', { name: 'Fechar Agendar' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(navigatePanel).not.toHaveBeenCalled()
  })

  it('depois de enviar o link, «Voltar à conversa» fecha o painel sem trocar de área', async () => {
    const onClose = vi.fn()
    const api = makeApi()
    renderEmbedded(api, onClose)
    await chooseService()
    const review = await openReview()
    fireEvent.click(within(review).getByRole('button', { name: 'Enviar link de agenda' }))
    await screen.findByRole('heading', { name: 'Link enviado' })
    expect(api.sendClientWebLink).toHaveBeenCalledWith('t1', expect.objectContaining({ conversationId: 'conv_1' }), expect.anything())
    expect(api.confirmAppointment).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Voltar à conversa' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(navigatePanel).not.toHaveBeenCalled()
  })
})

describe('AgendarScreen recolhido na conversa do celular (DEC-345 C)', () => {
  it('com quem recolhe, cada passo tem «Recolher»; o rascunho diz serviço, dia e hora', async () => {
    const minimize = vi.fn()
    const onDraftChange = vi.fn()
    const api = makeApi()
    window.history.replaceState(null, '', '/t/t1/conversas/conv_9')
    render(
      <AgendarMinimizeContext.Provider value={minimize}>
        <AgendarScreen
          tenantId="t1"
          api={api as unknown as PanelApi}
          generation={1}
          embedded={{ conversationId: 'conv_1', contactId: 'c1', onClose: vi.fn(), onDraftChange }}
        />
      </AgendarMinimizeContext.Provider>,
    )
    await chooseService()
    await waitFor(() =>
      expect(onDraftChange).toHaveBeenLastCalledWith({ service: 'Limpeza', when: null, who: null }),
    )
    await pickTime('14:15')
    await waitFor(() =>
      expect(onDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ service: 'Limpeza', when: expect.stringMatching(/, 14:15$/), who: 'com Ana' }),
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Recolher Agendar e voltar à conversa' }))
    expect(minimize).toHaveBeenCalledTimes(1)
  })

  it('sem quem recolha (desktop, Agenda), não há «Recolher»', async () => {
    const api = makeApi()
    window.history.replaceState(null, '', '/t/t1/conversas/conv_9')
    render(
      <AgendarScreen
        tenantId="t1"
        api={api as unknown as PanelApi}
        generation={1}
        embedded={{ conversationId: 'conv_1', contactId: 'c1', onClose: vi.fn() }}
      />,
    )
    await chooseService()
    expect(screen.queryByRole('button', { name: /^Recolher/ })).toBeNull()
  })
})

describe('AgendarScreen — «Para quem» e variantes sem «Ambos» (DEC-079)', () => {
  const z = (id: string, name: string, audience: string, sortOrder: number) => ({
    id, name, audience, sortOrder, active: true, durationMinutes: 10, priceCents: 5000,
  })
  const depil = {
    variantKind: 'Zona',
    variantKindPlural: 'Zonas',
    variantSelection: 'varias',
    zones: [
      z('axm', 'Axila', 'masculino', 0),
      z('axf', 'Axila', 'feminino', 1),
      z('buc', 'Buço', 'feminino', 2),
      z('sob', 'Sobrancelha', 'ambos', 3),
    ],
  }

  it('o serviço com variantes segue para «Quais zonas?», que pede a linha antes das zonas', async () => {
    renderScreen(makeApi({ service: depil }))
    await chooseService()
    expect(await screen.findByRole('heading', { name: 'Quais zonas?' })).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: 'Para quem' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Buço/ })).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Feminino' }))
    expect(screen.getByRole('button', { name: /Buço/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Sobrancelha/ })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Axila/ })).toHaveLength(1)
    expect(screen.queryByText(/Ambos/)).toBeNull()
  })

  it('a linha do serviço conta opções pelo nome, como a lista de Serviços', async () => {
    renderScreen(makeApi({ service: depil }))
    // Quatro variantes gravadas, três nomes (Axila feminino e masculino é uma só).
    expect(await screen.findByText('3 zonas')).toBeTruthy()
    expect(screen.queryByText('4 zonas')).toBeNull()
  })

  it('trocar a linha tira só as da outra linha e permite desfazer', async () => {
    renderScreen(makeApi({ service: depil }))
    await chooseService()
    fireEvent.click(await screen.findByRole('radio', { name: 'Feminino' }))
    fireEvent.click(screen.getByRole('button', { name: /Buço/ }))
    fireEvent.click(screen.getByRole('button', { name: /Sobrancelha/ }))
    fireEvent.click(screen.getByRole('radio', { name: 'Masculino' }))
    expect(screen.getByText(/Tiramos Buço \(feminino\)/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Sobrancelha/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(screen.getByRole('button', { name: /Buço/ }).getAttribute('aria-pressed')).toBe('true')
  })

  describe('DEC-281 (iii): «Para quem» abre no sexo da ficha do contato', () => {
    const contactWith = (sex: 'feminino' | 'masculino' | null, source: 'team' | 'bookings' | null) => ({
      contact: { id: 'c1', waId: '5511987654321', displayName: 'Marina Souza', createdAt: 0 },
      conversations: [],
      profile: { procedures: [], sex: { value: sex, source, setByDisplayName: null, setAt: null } },
    })

    for (const [sex, source] of [
      ['feminino', 'team'],
      ['masculino', 'team'],
      ['feminino', 'bookings'],
      ['masculino', 'bookings'],
    ] as const) {
      it(`${sex} (${source}) vem escolhido e as zonas já aparecem`, async () => {
        const api = makeApi({ service: depil })
        api.getInboxContact.mockResolvedValue(contactWith(sex, source))
        renderScreen(api)
        await chooseService()
        const own = sex === 'feminino' ? 'Feminino' : 'Masculino'
        const other = sex === 'feminino' ? 'Masculino' : 'Feminino'
        await waitFor(() => expect(screen.getByRole('radio', { name: own }).getAttribute('aria-checked')).toBe('true'))
        expect(screen.getByRole('radio', { name: other }).getAttribute('aria-checked')).toBe('false')
        expect(screen.queryByText('Escolha para quem para ver as opções.')).toBeNull()
        expect(screen.getByRole('button', { name: /Sobrancelha/ })).toBeTruthy()
        if (sex === 'feminino') expect(screen.getByRole('button', { name: /Buço/ })).toBeTruthy()
        else expect(screen.queryByRole('button', { name: /Buço/ })).toBeNull()
      })
    }

    it('a ficha que chega depois do serviço também pré-escolhe', async () => {
      const api = makeApi({ service: depil })
      let resolve: (v: unknown) => void = () => {}
      api.getInboxContact.mockReturnValue(new Promise((r) => (resolve = r)))
      renderScreen(api)
      await chooseService()
      expect(screen.getByRole('radio', { name: 'Feminino' }).getAttribute('aria-checked')).toBe('false')
      resolve(contactWith('feminino', 'bookings'))
      await waitFor(() => expect(screen.getByRole('radio', { name: 'Feminino' }).getAttribute('aria-checked')).toBe('true'))
    })

    it('a troca da equipe vale e não volta ao da ficha', async () => {
      const api = makeApi({ service: depil })
      api.getInboxContact.mockResolvedValue(contactWith('feminino', 'team'))
      renderScreen(api)
      await chooseService()
      await waitFor(() => expect(screen.getByRole('radio', { name: 'Feminino' }).getAttribute('aria-checked')).toBe('true'))
      fireEvent.click(screen.getByRole('radio', { name: 'Masculino' }))
      expect(screen.getByRole('radio', { name: 'Masculino' }).getAttribute('aria-checked')).toBe('true')
      expect(screen.queryByRole('button', { name: /Buço/ })).toBeNull()
    })

    it('sem sexo na ficha, nada vem escolhido', async () => {
      const api = makeApi({ service: depil })
      api.getInboxContact.mockResolvedValue(contactWith(null, null))
      renderScreen(api)
      await chooseService()
      expect(await screen.findByText('Escolha para quem para ver as opções.')).toBeTruthy()
      expect(screen.getByRole('radio', { name: 'Feminino' }).getAttribute('aria-checked')).toBe('false')
      expect(screen.getByRole('radio', { name: 'Masculino' }).getAttribute('aria-checked')).toBe('false')
    })
  })

  it('serviço só unissex não mostra «Para quem»', async () => {
    renderScreen(makeApi({ service: { ...depil, zones: [z('a', 'Ventosaterapia', 'ambos', 0)] } }))
    await chooseService()
    expect(await screen.findByRole('button', { name: /Ventosaterapia/ })).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'Para quem' })).toBeNull()
    expect(screen.queryByText(/Ambos/)).toBeNull()
  })

  it('DEC-078: zonas somam tempo e preço num só horário; «Continuar» leva a «Quando»', async () => {
    const api = makeApi({ service: depil })
    renderScreen(api)
    await chooseService()
    fireEvent.click(await screen.findByRole('radio', { name: 'Feminino' }))
    expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Buço/ }))
    fireEvent.click(screen.getByRole('button', { name: /Sobrancelha/ }))
    expect(screen.getByText('20 min num só horário')).toBeTruthy()
    fireEvent.click(cta())
    expect(await screen.findByRole('heading', { name: 'Quando?' })).toBeTruthy()
    await waitFor(() =>
      expect(api.queryAvailability).toHaveBeenCalledWith('t1', expect.objectContaining({ durationMinutes: 20 }), expect.anything()),
    )
  })

  it('revisão usa a linha do Agendar mesmo com variantes só «ambos»', async () => {
    renderScreen(
      makeApi({
        service: {
          ...depil,
          name: 'Depilação',
          zones: [z('axm', 'Axila', 'masculino', 0), z('axf', 'Axila', 'feminino', 1), z('sob', 'Sobrancelha', 'ambos', 2)],
        },
      }),
    )
    await chooseService('Depilação')
    fireEvent.click(await screen.findByRole('radio', { name: 'Feminino' }))
    fireEvent.click(screen.getByRole('button', { name: /Sobrancelha/ }))
    fireEvent.click(cta())
    const review = await openReview()
    expect(within(review).getByText('Depilação · Feminino')).toBeTruthy()
  })
})

describe('AgendarScreen — conclusão', () => {
  it('não mostra o alternador Horário exato | Por período; «Reservar bloco» fica em «Quando»', async () => {
    renderScreen(makeApi())
    await chooseService()
    await screen.findByRole('heading', { name: 'Quando?' })
    expect(screen.queryByRole('radiogroup', { name: 'Como escolher o horário' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Reservar bloco' })).toBeTruthy()
  })

  it('«Marcar já» confirma direto, avisa pelo WhatsApp e não envia o link', async () => {
    const api = makeApi()
    renderScreen(api)
    await chooseService()
    const review = await openReview()
    fireEvent.click(within(review).getByRole('radio', { name: /Marcar já/ }))
    fireEvent.click(within(review).getByRole('button', { name: 'Confirmar e enviar' }))
    await waitFor(() => expect(api.confirmAppointment).toHaveBeenCalled())
    await waitFor(() => expect(api.sendInboxMessage).toHaveBeenCalled())
    expect(api.sendClientWebLink).not.toHaveBeenCalled()
  })

  it('o evento da própria marcação não vira conflito enquanto o aviso ao contato sai', async () => {
    const api = makeApi()
    let booked = false
    api.queryAvailability.mockImplementation(async (_t: string, q: { date: string }) => ({
      date: q.date,
      slots: booked ? [slot(q.date, 9)] : [slot(q.date, 9), slot(q.date, 14, 15)],
    }))
    api.confirmAppointment.mockImplementation(async () => {
      booked = true
      return { id: 'apt_1' }
    })
    // O aviso ao contato demora (no staging, segundos): a tela não pode dizer «Nada foi reservado» entretanto.
    let releaseNotice: () => void = () => {}
    api.sendInboxMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseNotice = () => resolve({})
          realtime.handler?.([{ kind: 'appointment' }])
        }),
    )
    renderScreen(api)
    await chooseService()
    const review = await openReview()
    fireEvent.click(within(review).getByRole('radio', { name: /Marcar já/ }))
    fireEvent.click(within(review).getByRole('button', { name: 'Confirmar e enviar' }))
    await waitFor(() => expect(api.sendInboxMessage).toHaveBeenCalled())
    // Grade recarregada pelo evento da própria marcação enquanto o aviso está pendente.
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(/acabou de ficar indisponível/)).toBeNull()
    expect(screen.queryByText(/Nada foi reservado/)).toBeNull()
    releaseNotice()
    await screen.findByText('Horário marcado')
  })

  it('serviço com sinal Pix não oferece «Marcar já» (só o link)', async () => {
    const api = makeApi({ service: { requiresSignal: true, signalKind: 'fixed', signalFixedCents: 9000 } })
    renderScreen(api)
    await chooseService()
    const review = await openReview()
    expect(within(review).queryByRole('radio', { name: /Marcar já/ })).toBeNull()
    expect(within(review).queryByRole('radiogroup', { name: 'Como concluir' })).toBeNull()
    expect(within(review).getByRole('button', { name: 'Enviar link de agenda' })).toBeTruthy()
  })

  it('serviço com variantes não oferece o bloco (DEC-150)', async () => {
    renderScreen(
      makeApi({
        service: {
          variantKind: 'Zona',
          variantKindPlural: 'Zonas',
          zones: [{ id: 'a', name: 'Axila', audience: 'ambos', sortOrder: 0, active: true, durationMinutes: 10, priceCents: 5000 }],
        },
      }),
    )
    await chooseService()
    fireEvent.click(await screen.findByRole('button', { name: /Axila/ }))
    fireEvent.click(cta())
    await screen.findByRole('heading', { name: 'Quando?' })
    expect(screen.queryByRole('button', { name: 'Reservar bloco' })).toBeNull()
  })
})

describe('AgendarScreen — Combos atalho opção C (DEC-080)', () => {
  const zones = [
    { id: 'z-ax', name: 'Axilas', audience: 'ambos', sortOrder: 0, active: true, durationMinutes: 15, priceCents: 8000 },
    { id: 'z-mp', name: 'Meia perna', audience: 'ambos', sortOrder: 1, active: true, durationMinutes: 30, priceCents: 14000 },
    { id: 'z-bu', name: 'Buço', audience: 'ambos', sortOrder: 2, active: true, durationMinutes: 10, priceCents: 4000 },
  ]
  const combo = { id: 'c-ax-mp', name: 'Axilas + meia perna', priceCents: 18000, zoneIds: ['z-ax', 'z-mp'], active: true, sortOrder: 0 }
  const depilWithCombo = {
    name: 'Depilação',
    variantKind: 'Zona',
    variantKindPlural: 'Zonas',
    variantSelection: 'varias',
    zones,
    combos: [combo],
  }

  it('mostra o atalho de pacote e marca/desmarca o conjunto', async () => {
    renderScreen(makeApi({ service: depilWithCombo }))
    await chooseService('Depilação')
    expect(await screen.findByText('Atalho de pacote')).toBeTruthy()
    const shortcut = screen.getByRole('button', { name: 'Pacote Axilas + meia perna' })
    expect(shortcut.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(shortcut)
    expect(shortcut.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /^Axilas ·/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /^Meia perna ·/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /^Buço ·/ }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(shortcut)
    expect(shortcut.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: /^Axilas ·/ }).getAttribute('aria-pressed')).toBe('false')
  })

  it('callout verde quando o combo aplica (DEC-080)', async () => {
    renderScreen(makeApi({ service: depilWithCombo }))
    await chooseService('Depilação')
    fireEvent.click(await screen.findByRole('button', { name: 'Pacote Axilas + meia perna' }))
    expect(await screen.findByText(/Combo aplicado · Axilas \+ meia perna/)).toBeTruthy()
    expect(screen.getByText(/^45 min · R\$ 180,00/)).toBeTruthy()
    expect(screen.getByText(/\(economia R\$ 40,00\)/)).toBeTruthy()
  })

  it('sem combos activos não mostra o atalho', async () => {
    renderScreen(makeApi({ service: { ...depilWithCombo, combos: [{ ...combo, active: false }] } }))
    await chooseService('Depilação')
    await screen.findByRole('button', { name: /^Axilas ·/ })
    expect(screen.queryByText('Atalho de pacote')).toBeNull()
    expect(screen.queryByRole('button', { name: /Pacote/ })).toBeNull()
  })
})

describe('Agendar pela Agenda sem cliente (DEC-203)', () => {
  const directory = [
    { id: 'c_marina', waId: '5511987654321', displayName: 'Marina Souza', createdAt: 0, blockedAt: null },
    { id: 'c_lia', waId: '5511977770000', displayName: 'Lia Costa', createdAt: 0, blockedAt: null },
  ]

  function withDirectory(api: ReturnType<typeof makeApi>) {
    return Object.assign(api, {
      listInboxContacts: vi.fn(async (_t: string, query?: { q?: string }) => {
        const q = (query?.q ?? '').trim().toLowerCase()
        const contacts = q ? directory.filter((c) => (c.displayName ?? '').toLowerCase().includes(q)) : directory
        return { contacts, nextBefore: null }
      }),
    })
  }

  beforeEach(() => {
    window.history.replaceState(null, '', '/t/t1/agenda/agendar')
  })

  it('DEC-352: abre já em «Para quem é?», passo 1 de 4, e o topo fecha', async () => {
    renderScreen(withDirectory(makeApi()))
    expect(await screen.findByRole('heading', { name: 'Para quem é?' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Passo 1 de 4' })).toBeTruthy()
    expect(screen.getByRole('searchbox', { name: 'Buscar cliente' })).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Ficha do agendamento' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeTruthy()
  })

  it('texto digitado na busca não conta como cliente e não há criar cliente', async () => {
    const api = withDirectory(makeApi())
    renderScreen(api)
    const search = await screen.findByRole('searchbox', { name: 'Buscar cliente' })
    fireEvent.change(search, { target: { value: 'Pessoa inventada' } })
    expect(await screen.findByText('Nenhum cliente com esse nome.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Nova cliente|Criar cliente/ })).toBeNull()
    await waitFor(() =>
      expect(api.listInboxContacts).toHaveBeenCalledWith('t1', expect.objectContaining({ q: 'Pessoa inventada' }), expect.anything()),
    )
    expect(screen.getByRole('heading', { name: 'Para quem é?' })).toBeTruthy()
    expect(api.confirmAppointment).not.toHaveBeenCalled()
  })

  it('escolhe da lista, segue para o serviço e confirma com esse contactId', async () => {
    const api = withDirectory(makeApi())
    renderScreen(api)
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Buscar cliente' }), { target: { value: 'Marina' } })
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Lia Costa/ })).toBeNull())
    fireEvent.click(await screen.findByRole('button', { name: /^Marina Souza/ }))
    expect(await screen.findByRole('heading', { name: 'Qual serviço?' })).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Cliente' })).getByText('Marina Souza')).toBeTruthy()
    await chooseService()
    const review = await openReview()
    expect(within(review).getByText('Marina Souza')).toBeTruthy()
    expect(within(review).queryByText('Sem contato vinculado')).toBeNull()
    fireEvent.click(within(review).getByRole('button', { name: 'Confirmar horário' }))
    await waitFor(() => expect(api.confirmAppointment).toHaveBeenCalled())
    expect(api.confirmAppointment).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ contactId: 'c_marina', contactLabel: 'Marina Souza', conversationId: undefined }),
      expect.anything(),
    )
    expect(api.sendClientWebLink).not.toHaveBeenCalled()
  })

  it('com contactId e sem conversa a cliente vem preenchida e o fluxo começa no serviço', async () => {
    window.history.replaceState(null, '', '/t/t1/agenda/agendar?contactId=c1')
    const api = makeApi()
    api.getInboxContact.mockResolvedValue({
      contact: { id: 'c1', waId: '5511987654321', displayName: 'Marina Souza', createdAt: 0 },
      conversations: [],
    })
    renderScreen(api)
    expect(await screen.findByRole('heading', { name: 'Qual serviço?' })).toBeTruthy()
    expect(within(await screen.findByRole('group', { name: 'Cliente' })).getByText('Marina Souza')).toBeTruthy()
    await chooseService()
    const review = await openReview()
    fireEvent.click(within(review).getByRole('button', { name: 'Confirmar horário' }))
    await waitFor(() => expect(api.confirmAppointment).toHaveBeenCalled())
    expect(api.confirmAppointment).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ contactId: 'c1', conversationId: undefined }),
      expect.anything(),
    )
    expect('listInboxContacts' in api).toBe(false)
  })
})

describe('DEC-236 — Pix pendente no horário escolhido', () => {
  function withPendingPix(conversationId = 'conv_outra') {
    const api = makeApi() as ReturnType<typeof makeApi> & { queryAgenda: ReturnType<typeof vi.fn> }
    api.queryAgenda = vi.fn(async (_t: string, q: { date: string }) => ({
      appointments: [],
      pendingPix: [
        {
          id: 'chg_1',
          contactLabel: 'Bruna Teste',
          conversationId,
          professionalId: 'pro_ana',
          roomResourceId: null,
          startsAt: at(q.date, 14, 30),
          endsAt: at(q.date, 15, 30),
          expiresAt: at(q.date, 11),
        },
      ],
    }))
    return api
  }

  it('avisa em «Quando», junto ao horário, e só libera depois de «Marcar mesmo assim»', async () => {
    const api = withPendingPix()
    renderScreen(api)
    await chooseService()
    await pickTime('14:15')
    const warn = await screen.findByRole('alert')
    expect(warn.textContent).toContain(
      'Bruna Teste tem um Pix pendente às 14:30 com Dra. Ana (vence às 11:00). Se pagar depois, fica paga sem horário.',
    )
    expect(isDisabled(cta())).toBe(true)
    fireEvent.click(within(warn).getByRole('button', { name: 'Marcar mesmo assim' }))
    expect(isDisabled(cta())).toBe(false)
    expect(screen.queryByRole('button', { name: 'Marcar mesmo assim' })).toBeNull()
    expect(api.createPixCharge).not.toHaveBeenCalled()
  })

  it('«Escolher outro» limpa o horário; horário sem sobreposição não avisa', async () => {
    renderScreen(withPendingPix())
    await chooseService()
    await pickTime('14:15')
    fireEvent.click(await screen.findByRole('button', { name: 'Escolher outro' }))
    expect(screen.getByRole('button', { name: /^14:15/ }).getAttribute('aria-pressed')).toBe('false')
    await pickTime('09:00')
    expect(screen.queryByText(/Pix pendente/)).toBeNull()
  })

  it('o Pix da própria conversa não avisa', async () => {
    renderScreen(withPendingPix('conv_1'))
    await chooseService()
    await pickTime('14:15')
    await waitFor(() => expect(isDisabled(cta())).toBe(false))
    expect(screen.queryByText(/Pix pendente/)).toBeNull()
  })
})

describe('Desktop: painel ao lado da agenda (DEC-320 (4)–(6))', () => {
  it('em acordeão: o passo aberto, os feitos numa linha com «Alterar», os seguintes apagados', async () => {
    const onSelection = vi.fn()
    const api = makeApi()
    const { rerender } = render(
      <AgendarScreen
        tenantId="t1"
        api={api as unknown as PanelApi}
        generation={1}
        panel={{ onClose: vi.fn(), onSelection, pick: null }}
      />,
    )
    expect(await screen.findByRole('heading', { name: 'Qual serviço?' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Alterar cliente' })).toBeTruthy()
    await chooseService()
    expect(await screen.findByRole('heading', { name: 'Quando?' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Alterar serviço' })).toBeTruthy()
    expect(screen.getByText('Ou clique num espaço livre da agenda ao lado.')).toBeTruthy()
    await pickTime('14:15')
    // O horário escolhido vai para a agenda (o bloco tracejado).
    await waitFor(() =>
      expect(onSelection).toHaveBeenLastCalledWith(
        expect.objectContaining({ serviceName: 'Limpeza', slot: expect.objectContaining({ professionalId: 'pro_ana' }) }),
      ),
    )
    // Um livre tocado na agenda preenche «Quando».
    const date = (api.queryAvailability.mock.calls[0]![1] as { date: string }).date
    rerender(
      <AgendarScreen
        tenantId="t1"
        api={api as unknown as PanelApi}
        generation={1}
        panel={{ onClose: vi.fn(), onSelection, pick: { date, time: '09:00', professionalId: 'pro_ana', nonce: 1 } }}
      />,
    )
    await waitFor(() => expect(screen.getByRole('button', { name: /^09:00/ }).getAttribute('aria-pressed')).toBe('true'))
    await waitFor(() =>
      expect(onSelection).toHaveBeenLastCalledWith(expect.objectContaining({ slot: expect.objectContaining({ startsAt: at(date, 9) }) })),
    )
    // A profissional da linha tocada passa a ser o filtro de «Quando».
    expect(screen.getByRole('button', { name: /Profissional/ }).textContent).toContain('Dra. Ana')
    expect(api.queryAvailability).toHaveBeenLastCalledWith('t1', expect.objectContaining({ date, professionalId: 'pro_ana' }), expect.anything())
  })
})

describe('DEC-372 (2): o «Tudo certo?» tem um só resumo e o aviso diz porquê', () => {
  /** Conta o que a classe do defeito produzia: dois resumos e seis «Alterar». */
  function summaries() {
    return document.querySelectorAll('.agd-review-rows').length
  }
  function alterButtons() {
    return screen.queryAllByRole('button', { name: /^Alterar (cliente|serviço|quando)$/ })
  }

  for (const mode of ['celular', 'desktop'] as const) {
    for (const withPhone of [true, false]) {
      for (const withPrice of [true, false]) {
        for (const withRoom of [true, false]) {
          it(`${mode}: um só resumo (telefone ${withPhone}, preço ${withPrice}, sala ${withRoom})`, async () => {
            const api = makeApi({
              waId: withPhone ? '5511987654321' : '',
              service: withPrice ? {} : { priceCents: null },
              noRoom: !withRoom,
            })
            if (mode === 'desktop') {
              render(
                <AgendarScreen
                  tenantId="t1"
                  api={api as unknown as PanelApi}
                  generation={1}
                  panel={{ onClose: vi.fn(), onSelection: vi.fn(), pick: null }}
                />,
              )
            } else renderScreen(api)
            await chooseService()
            const review = await openReview()
            expect(summaries()).toBe(1)
            expect(document.querySelectorAll('.agd-done').length).toBe(0)
            expect(alterButtons()).toHaveLength(3)
            const rows = review.querySelector('.agd-review-rows')!
            const cliente = rows.querySelector('.agd-review-row')!
            expect(cliente.textContent).toContain('Marina Souza')
            if (withPhone) expect(cliente.textContent).toContain("-4321")
            else expect(cliente.textContent).not.toContain("-4321")
            expect(rows.textContent).toContain('Limpeza')
            expect(rows.textContent).toContain('45 min')
            expect(rows.textContent).toMatch(/\d{2}\/\d{2} · 14:15 – 15:00/)
            expect(rows.textContent).toContain(withRoom ? 'com Dra. Ana · Sala 1' : 'com Dra. Ana')
            if (!withRoom) expect(rows.textContent).not.toContain('Sala 1')
            const total = rows.querySelector('.agd-review-total')
            if (withPrice) expect(total?.textContent).toBe('TotalR$ 180,00')
            else expect(total).toBeNull()
            expect(review.textContent).not.toMatch(/vinculad|Sem contato/)
          })
        }
      }
    }
  }

  it('janela aberta: o link e o aviso dizem que a cliente recebe pelo canal', async () => {
    renderScreen(makeApi())
    await chooseService()
    const review = await openReview()
    expect(within(review).getByText('Marina Souza recebe o link pelo WhatsApp.')).toBeTruthy()
    fireEvent.click(within(review).getByRole('radio', { name: /Marcar já/ }))
    expect(within(review).getByText('Marina Souza recebe o aviso pelo WhatsApp.')).toBeTruthy()
    expect(within(review).getByText(/menos de 24 h/)).toBeTruthy()
    fireEvent.click(within(review).getByRole('checkbox'))
    expect(within(review).getByText('Marina Souza não recebe aviso: o envio está desligado.')).toBeTruthy()
  })

  it('janela fechada: avise por outro meio, porque passou das 24 h', async () => {
    renderScreen(makeApi({ windowOpen: false }))
    await chooseService()
    const review = await openReview()
    fireEvent.click(within(review).getByRole('radio', { name: /Marcar já/ }))
    expect(within(review).getByText('Marina Souza não tem conversa aberta: avise por outro meio.')).toBeTruthy()
    expect(within(review).getByText(/mais de 24 h/)).toBeTruthy()
    expect(within(review).queryByRole('checkbox')).toBeNull()
  })

  it('sem conversa: avise por outro meio, porque o horário não está ligado a uma conversa', async () => {
    window.history.replaceState(null, '', '/t/t1/agenda/agendar?contactId=c1')
    const api = makeApi()
    api.getInboxContact.mockResolvedValue({
      contact: { id: 'c1', waId: '5511987654321', displayName: 'Marina Souza', createdAt: 0 },
      conversations: [],
    })
    renderScreen(api)
    await chooseService()
    const review = await openReview()
    expect(within(review).getByText('Marina Souza não tem conversa aberta: avise por outro meio.')).toBeTruthy()
    expect(within(review).getByText(/não está ligado a uma conversa/)).toBeTruthy()
    fireEvent.click(within(review).getByRole('button', { name: 'Confirmar horário' }))
    expect(await screen.findByRole('heading', { name: 'Horário marcado' })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/agendamento|Compromisso|compromisso|Reagend|reagend/)
  })

  it('o título é «Novo horário» e nada diz «agendamento»', async () => {
    render(
      <AgendarScreen
        tenantId="t1"
        api={makeApi() as unknown as PanelApi}
        generation={1}
        panel={{ onClose: vi.fn(), onSelection: vi.fn(), pick: null }}
      />,
    )
    expect(await screen.findByRole('heading', { name: 'Novo horário' })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/agendamento/i)
  })
})

describe('DEC-372 (2): no «Quando?» o primeiro dia com vagas vem escolhido', () => {
  function checkedDay() {
    const group = screen.getByRole('radiogroup', { name: 'Dia' })
    return within(group).getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true')
  }
  function dayRadios() {
    return within(screen.getByRole('radiogroup', { name: 'Dia' })).getAllByRole('radio')
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('hoje cheio: amanhã vem escolhido, com os horários, e hoje não fica escolhido calado', async () => {
    renderScreen(makeApi({ emptyFirstDay: true }))
    await chooseService()
    await waitFor(() => expect(checkedDay()).toBe(dayRadios()[1]))
    expect(await screen.findByRole('button', { name: /^09:00/ })).toBeTruthy()
    expect(screen.queryByText('Sem horários livres neste dia.')).toBeNull()
    // Voltar a hoje à mão: o dia fica e diz porquê.
    fireEvent.click(dayRadios()[0]!)
    expect(await screen.findByText('Sem horários livres neste dia.')).toBeTruthy()
    expect(checkedDay()).toBe(dayRadios()[0])
  })

  it('hoje já fechou: amanhã vem escolhido; hoje, escolhido à mão, diz que já fechou', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // 21:00 em São Paulo; o expediente de todos os dias acaba às 18:00.
    const now = new Date()
    vi.setSystemTime(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 21 + 3))
    const windows = [1, 2, 3, 4, 5, 6, 7].flatMap((dow) =>
      ['pro_ana', 'pro_bia'].map((pro) => ({ id: `${pro}_${dow}`, resourceId: pro, dayOfWeek: dow, startMinute: 480, endMinute: 1080 })),
    )
    renderScreen(makeApi({ emptyFirstDay: true, weeklyWindows: windows }))
    await chooseService()
    await waitFor(() => expect(checkedDay()).toBe(dayRadios()[1]))
    fireEvent.click(dayRadios()[0]!)
    expect(await screen.findByText('Hoje já fechou: o expediente acabou.')).toBeTruthy()
  })

  it('tudo vazio: hoje fica, diz porquê, e diz que não há nos 14 dias', async () => {
    renderScreen(makeApi({ emptyAll: true }))
    await chooseService()
    expect(await screen.findByText('Nenhum horário livre nos próximos 14 dias.')).toBeTruthy()
    expect(await screen.findByText('Sem horários livres neste dia.')).toBeTruthy()
    expect(checkedDay()).toBe(dayRadios()[0])
  })

  it('hoje com vagas: hoje vem escolhido', async () => {
    renderScreen(makeApi())
    await chooseService()
    expect(await screen.findByRole('button', { name: /^09:00/ })).toBeTruthy()
    expect(checkedDay()).toBe(dayRadios()[0])
  })
})

describe('DEC-372 (2): depois de confirmar, a agenda ao lado destaca a marcação', () => {
  it('avisa a agenda da marcação feita e mantém o tracejado até ela chegar', async () => {
    const onSelection = vi.fn()
    const onBooked = vi.fn()
    const api = makeApi()
    render(
      <AgendarScreen
        tenantId="t1"
        api={api as unknown as PanelApi}
        generation={1}
        panel={{ onClose: vi.fn(), onSelection, pick: null, onBooked }}
      />,
    )
    await chooseService()
    const review = await openReview()
    fireEvent.click(within(review).getByRole('radio', { name: /Marcar já/ }))
    fireEvent.click(within(review).getByRole('button', { name: 'Confirmar e enviar' }))
    expect(await screen.findByRole('heading', { name: 'Horário marcado' })).toBeTruthy()
    expect(onBooked).toHaveBeenCalledWith('apt_1')
    // O fim do Agendar escreve a data como o resto do painel (format/dates.ts): «qua. 16/12 · 14:00».
    const when = screen.getByText('Quando', { selector: 'dt' }).nextElementSibling?.textContent ?? ''
    expect(when).toMatch(/^(dom|seg|ter|qua|qui|sex|sáb)\. \d{2}\/\d{2} · \d{2}:\d{2}$/)
    expect(onSelection).toHaveBeenLastCalledWith(expect.objectContaining({ serviceName: 'Limpeza' }))
  })

  it('um link enviado não marca: o tracejado sai e a agenda não destaca nada', async () => {
    const onSelection = vi.fn()
    const onBooked = vi.fn()
    render(
      <AgendarScreen
        tenantId="t1"
        api={makeApi() as unknown as PanelApi}
        generation={1}
        panel={{ onClose: vi.fn(), onSelection, pick: null, onBooked }}
      />,
    )
    await chooseService()
    const review = await openReview()
    fireEvent.click(within(review).getByRole('button', { name: 'Enviar link de agenda' }))
    expect(await screen.findByRole('heading', { name: 'Link enviado' })).toBeTruthy()
    expect(onBooked).not.toHaveBeenCalled()
    await waitFor(() => expect(onSelection).toHaveBeenLastCalledWith(null))
  })
})
