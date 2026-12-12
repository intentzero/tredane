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

function makeApi(opts: { emptyFirstDay?: boolean; service?: Record<string, unknown>; windowOpen?: boolean } = {}) {
  const firstDay = { value: '' }
  const api = {
    getClinicConfig: vi.fn(async () => ({
      settings: { tenantId: 't1', timezone: TZ, updatedAt: 0 },
      services: [service(opts.service), service({ id: 'svc_av', name: 'Avaliação', durationMinutes: 30, priceCents: 12000 })],
      resources: [
        { id: 'pro_ana', kind: 'professional', name: 'Dra. Ana', active: true },
        { id: 'pro_bia', kind: 'professional', name: 'Dra. Bia', active: true },
      ],
      weeklyWindows: [],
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
      contact: { id: 'c1', waId: '5511987654321', displayName: 'Marina Souza', createdAt: 0 },
      messagingWindow: { open: opts.windowOpen ?? true, lastInboundAt: 0, closesAt: 0, remainingMs: 1 },
    })),
    getInboxContact: vi.fn(),
    queryAvailability: vi.fn(async (_t: string, q: { date: string }) => {
      if (!firstDay.value) firstDay.value = q.date
      if (opts.emptyFirstDay && q.date === firstDay.value) {
        return { date: q.date, slots: [] }
      }
      return { date: q.date, slots: [slot(q.date, 9), slot(q.date, 14, 15)] }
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

async function pickTime(label = '14:15') {
  const btn = await screen.findByRole('button', { name: label })
  fireEvent.click(btn)
  return btn
}

describe('AgendarScreen (TEL-05 redesenho)', () => {

  it('mostra o contato real, cartões de serviço e «Qualquer» primeiro', async () => {
    const api = makeApi()
    renderScreen(api)
    expect(await screen.findByRole('heading', { name: 'Agendar · Marina Souza' })).toBeTruthy()
    expect(screen.getByText(/\+55 11 9••••-4321 · da conversa/)).toBeTruthy()
    const cliente = screen.getByRole('region', { name: 'Cliente' })
    expect(within(cliente).getByText('Marina Souza')).toBeTruthy()
    expect(within(cliente).queryByRole('button')).toBeNull()
    expect(screen.queryByRole('button', { name: /Escolha a cliente/ })).toBeNull()
    expect(screen.queryByRole('searchbox', { name: 'Buscar pelo nome' })).toBeNull()
    expect(screen.queryByText(/Contato sintético/)).toBeNull()
    const svc = screen.getByRole('button', { name: /Limpeza/ })
    expect(svc.getAttribute('aria-pressed')).toBe('true')
    const pros = within(screen.getByRole('group', { name: 'Profissional' })).getAllByRole('button')
    expect(pros[0]!.textContent).toBe('Qualquer')
    expect(pros[0]!.getAttribute('aria-pressed')).toBe('true')
  })

  it('separa horários em Manhã e Tarde e só libera o rodapé com horário', async () => {
    renderScreen(makeApi())
    const manha = await screen.findByRole('group', { name: 'Manhã' })
    expect(within(manha).getByRole('button', { name: '09:00' })).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Tarde' })).getByRole('button', { name: '14:15' })).toBeTruthy()
    const cta = screen.getByRole('button', { name: 'Revisar' })
    expect(cta.hasAttribute('disabled') || cta.getAttribute('data-disabled') === 'true').toBe(true)
    const t = await pickTime()
    expect(t.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Revisar' }).hasAttribute('disabled')).toBe(false)
  })

  it('DEC-202: com conversa envia o link da página e não confirma o horário', async () => {
    const api = makeApi()
    renderScreen(api)
    await screen.findByRole('heading', { name: /Marina/ })
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Revisar' })).toBeTruthy()
    expect(within(dialog).getByText('Marina Souza')).toBeTruthy()
    expect(within(dialog).getByText(/botão «Abrir agenda» \(página inicial/)).toBeTruthy()
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    expect(within(dialog).queryByRole('textbox')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar link de agenda' }))
    expect(await screen.findByRole('heading', { name: 'Link enviado' })).toBeTruthy()
    expect(api.sendClientWebLink).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({
        conversationId: 'conv_1',
        purpose: 'home',
        serviceId: null,
      }),
      expect.anything(),
    )
    expect(api.confirmAppointment).not.toHaveBeenCalled()
    expect(api.sendInboxMessage).not.toHaveBeenCalled()
    expect(screen.getByText('Aguarda a cliente na página')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Voltar à conversa' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ver na agenda' })).toBeNull()
  })

  it('janela de 24 h fechada: o link não sai e a equipe vê o motivo', async () => {
    const api = makeApi({ windowOpen: false })
    api.sendClientWebLink.mockResolvedValueOnce({ status: 'window_closed' })
    renderScreen(api)
    await screen.findByRole('heading', { name: /Marina/ })
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/janela de 24 h está fechada/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar link de agenda' }))
    expect((await screen.findByRole('alert')).textContent).toContain('janela de 24 h')
    expect(api.confirmAppointment).not.toHaveBeenCalled()
  })

  it('DEC-076: não há controle de duração, mesmo com o campo antigo no serviço', async () => {
    renderScreen(makeApi({ service: { durationAdjustable: true, durationMinMinutes: 30, durationMaxMinutes: 90 } }))
    await screen.findByRole('heading', { name: /Marina/ })
    await pickTime()
    expect(screen.queryByRole('button', { name: 'Aumentar 15 min' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Diminuir 15 min' })).toBeNull()
  })

  it('conflito: «Nada foi reservado», mantém serviço e profissional', async () => {
    const api = makeApi()
    api.checkAvailabilitySlot.mockResolvedValueOnce({ available: false, reasons: [] })
    renderScreen(api)
    await screen.findByRole('heading', { name: /Marina/ })
    fireEvent.click(screen.getByRole('button', { name: 'Dra. Ana' }))
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: /Marcar já/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar e enviar' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Nada foi reservado')
    expect(alert.textContent).toContain('Suas escolhas foram mantidas')
    await waitFor(() => expect(document.activeElement).toBe(alert))
    expect(screen.getByRole('button', { name: /Limpeza/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Dra. Ana' }).getAttribute('aria-pressed')).toBe('true')
    expect(api.confirmAppointment).not.toHaveBeenCalled()
    expect(api.sendClientWebLink).not.toHaveBeenCalled()
  })

  it('dia sem horários oferece «Próximo livre»', async () => {
    const api = makeApi({ emptyFirstDay: true })
    renderScreen(api)
    expect(await screen.findByText('Sem horários livres neste dia.')).toBeTruthy()
    const next = await screen.findByRole('button', { name: /Próximo livre: .*09:00/ })
    fireEvent.click(next)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Revisar' }).hasAttribute('disabled')).toBe(false),
    )
  })

  it('sinal Pix com conversa: proposta inclui o sinal (sem marcar)', async () => {
    const api = makeApi({ service: { requiresSignal: true, signalKind: 'fixed', signalFixedCents: 9000 } })
    renderScreen(api)
    await screen.findByRole('heading', { name: /Marina/ })
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Revisar' })).toBeTruthy()
    expect(within(dialog).getByText(/Sinal Pix de/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar link de agenda' }))
    expect(await screen.findByRole('heading', { name: 'Link enviado' })).toBeTruthy()
    expect(api.sendClientWebLink).toHaveBeenCalled()
    expect(api.createPixCharge).not.toHaveBeenCalled()
    expect(api.confirmWithoutSignal).not.toHaveBeenCalled()
  })

  it('Voltar regressa à conversa de origem', async () => {
    renderScreen(makeApi())
    await screen.findByRole('heading', { name: /Marina/ })
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(navigatePanel).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'conversas', section: 'thread', conversationId: 'conv_1' }),
    )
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
    expect(await screen.findByRole('heading', { name: 'Agendar · Marina Souza' })).toBeTruthy()
    expect(api.getInboxConversation).toHaveBeenCalledWith('t1', 'conv_1', expect.anything(), expect.anything())
    fireEvent.click(screen.getByRole('button', { name: 'Fechar Agendar' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(navigatePanel).not.toHaveBeenCalled()
  })

  it('depois de enviar o link, «Voltar à conversa» fecha o painel sem trocar de área', async () => {
    const onClose = vi.fn()
    const api = makeApi()
    renderEmbedded(api, onClose)
    await screen.findByRole('heading', { name: /Marina/ })
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar link de agenda' }))
    await screen.findByRole('heading', { name: 'Link enviado' })
    expect(api.sendClientWebLink).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ conversationId: 'conv_1' }),
      expect.anything(),
    )
    expect(api.confirmAppointment).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Voltar à conversa' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(navigatePanel).not.toHaveBeenCalled()
  })
})


describe('AgendarScreen — «Para quem» e variantes sem «Ambos»', () => {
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

  it('pede a linha antes das zonas e filtra sem rótulo de gênero', async () => {
    renderScreen(makeApi({ service: depil }))
    expect(await screen.findByRole('radiogroup', { name: 'Para quem' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Buço/ })).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Feminino' }))
    expect(screen.getByRole('button', { name: /Buço/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Sobrancelha/ })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Axila/ })).toHaveLength(1)
    expect(screen.queryByText(/Ambos/)).toBeNull()
    expect(screen.queryByText(/· Feminino ·/)).toBeNull()
  })

  it('o cartão do serviço conta opções pelo nome, como a lista de Serviços', async () => {
    renderScreen(makeApi({ service: depil }))
    // Quatro variantes gravadas, três nomes (Axila feminino e masculino é uma só).
    expect(await screen.findByText('3 zonas')).toBeTruthy()
    expect(screen.queryByText('4 zonas')).toBeNull()
  })

  it('trocar a linha tira só as da outra linha e permite desfazer', async () => {
    renderScreen(makeApi({ service: depil }))
    fireEvent.click(await screen.findByRole('radio', { name: 'Feminino' }))
    fireEvent.click(screen.getByRole('button', { name: /Buço/ }))
    fireEvent.click(screen.getByRole('button', { name: /Sobrancelha/ }))
    fireEvent.click(screen.getByRole('radio', { name: 'Masculino' }))
    expect(screen.getByText(/Tiramos Buço \(feminino\)/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Sobrancelha/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(screen.getByRole('button', { name: /Buço/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('serviço só unissex não mostra «Para quem»', async () => {
    renderScreen(makeApi({ service: { ...depil, zones: [z('a', 'Ventosaterapia', 'ambos', 0)] } }))
    expect(await screen.findByRole('button', { name: /Ventosaterapia/ })).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'Para quem' })).toBeNull()
    expect(screen.queryByText(/Ambos/)).toBeNull()
  })

  it('revisão usa a linha do Agendar mesmo com variantes só «ambos»', async () => {
    renderScreen(
      makeApi({
        service: {
          ...depil,
          name: 'Depilação',
          zones: [
            z('axm', 'Axila', 'masculino', 0),
            z('axf', 'Axila', 'feminino', 1),
            z('sob', 'Sobrancelha', 'ambos', 2),
          ],
        },
      }),
    )
    fireEvent.click(await screen.findByRole('radio', { name: 'Feminino' }))
    fireEvent.click(screen.getByRole('button', { name: /Sobrancelha/ }))
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Depilação · Feminino ·/)).toBeTruthy()
  })
})

describe('AgendarScreen — painel único', () => {
  it('não mostra o alternador Horário exato | Por período no topo', async () => {
    renderScreen(makeApi())
    await screen.findByRole('heading', { name: /Marina/ })
    expect(screen.queryByRole('radiogroup', { name: 'Como escolher o horário' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Reservar bloco' })).toBeTruthy()
  })

  it('«Marcar já» confirma direto, avisa pelo WhatsApp e não envia o link', async () => {
    const api = makeApi()
    renderScreen(api)
    await screen.findByRole('heading', { name: /Marina/ })
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: /Marcar já/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar e enviar' }))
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
    await screen.findByRole('heading', { name: /Marina/ })
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: /Marcar já/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar e enviar' }))
    await waitFor(() => expect(api.sendInboxMessage).toHaveBeenCalled())
    // Grade recarregada pelo evento da própria marcação enquanto o aviso está pendente.
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(/acabou de ficar indisponível/)).toBeNull()
    expect(screen.queryByText(/Nada foi reservado/)).toBeNull()
    releaseNotice()
    await screen.findByText('Horário agendado')
  })

  it('serviço com sinal Pix não oferece «Marcar já» (só o link)', async () => {
    const api = makeApi({ service: { requiresSignal: true, signalKind: 'fixed', signalFixedCents: 9000 } })
    renderScreen(api)
    await screen.findByRole('heading', { name: /Marina/ })
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('radio', { name: /Marcar já/ })).toBeNull()
    expect(within(dialog).queryByRole('radiogroup', { name: 'Como concluir' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Enviar link de agenda' })).toBeTruthy()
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
    await screen.findByRole('button', { name: /Axila/ })
    expect(screen.queryByRole('button', { name: 'Reservar bloco' })).toBeNull()
  })
})

describe('AgendarScreen — Combos atalho opção C (DEC-080)', () => {
  const zones = [
    { id: 'z-ax', name: 'Axilas', audience: 'ambos', sortOrder: 0, active: true, durationMinutes: 15, priceCents: 8000 },
    { id: 'z-mp', name: 'Meia perna', audience: 'ambos', sortOrder: 1, active: true, durationMinutes: 30, priceCents: 14000 },
    { id: 'z-bu', name: 'Buço', audience: 'ambos', sortOrder: 2, active: true, durationMinutes: 10, priceCents: 4000 },
  ]
  const combo = {
    id: 'c-ax-mp',
    name: 'Axilas + meia perna',
    priceCents: 18000,
    zoneIds: ['z-ax', 'z-mp'],
    active: true,
    sortOrder: 0,
  }
  const depilWithCombo = {
    name: 'Depilação',
    variantKind: 'Zona',
    variantKindPlural: 'Zonas',
    variantSelection: 'varias',
    zones,
    combos: [combo],
  }

  it('mostra pill-atalho sob Zonas e marca/desmarca o conjunto', async () => {
    renderScreen(makeApi({ service: depilWithCombo }))
    expect(await screen.findByText('Atalho de pacote')).toBeTruthy()
    const shortcut = screen.getByRole('button', { name: 'Pacote Axilas + meia perna' })
    expect(shortcut.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(shortcut)
    expect(shortcut.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /Axilas ·/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /Meia perna ·/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /Buço ·/ }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(shortcut)
    expect(shortcut.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: /Axilas ·/ }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: /Meia perna ·/ }).getAttribute('aria-pressed')).toBe('false')
  })

  it('callout verde quando o combo aplica (DEC-080)', async () => {
    renderScreen(makeApi({ service: depilWithCombo }))
    fireEvent.click(await screen.findByRole('button', { name: 'Pacote Axilas + meia perna' }))
    expect(await screen.findByText(/Combo aplicado · Axilas \+ meia perna/)).toBeTruthy()
    expect(screen.getByText(/45 min · R\$ 180,00/)).toBeTruthy()
    expect(screen.getByText(/\(economia R\$ 40,00\)/)).toBeTruthy()
    expect(screen.queryByText(/combo Axilas \+ meia perna, economia de/)).toBeNull()
  })

  it('sem combos activos não mostra o atalho', async () => {
    renderScreen(
      makeApi({
        service: {
          ...depilWithCombo,
          combos: [{ ...combo, active: false }],
        },
      }),
    )
    await screen.findByRole('button', { name: /Axilas ·/ })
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
        const contacts = q
          ? directory.filter((c) => (c.displayName ?? '').toLowerCase().includes(q))
          : directory
        return { contacts, nextBefore: null }
      }),
    })
  }

  function ctaDisabled() {
    const cta = screen.getByRole('button', { name: 'Revisar e confirmar', hidden: true })
    return cta.hasAttribute('disabled') || cta.getAttribute('data-disabled') === 'true' || cta.getAttribute('aria-disabled') === 'true'
  }

  beforeEach(() => {
    window.history.replaceState(null, '', '/t/t1/agenda/agendar')
  })

  it('sem cliente escolhida, «Revisar e confirmar» fica desativado mesmo com horário', async () => {
    renderScreen(withDirectory(makeApi()))
    expect(await screen.findByRole('heading', { name: 'Agendar horário' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Escolha a cliente/ })).toBeTruthy()
    expect(screen.queryByRole('searchbox', { name: 'Buscar pelo nome' })).toBeNull()
    await pickTime()
    expect(ctaDisabled()).toBe(true)
    expect(screen.getByText(/escolha a cliente/)).toBeTruthy()
  })

  it('texto digitado na busca não conta como cliente e não há criar cliente', async () => {
    const api = withDirectory(makeApi())
    renderScreen(api)
    await screen.findByRole('heading', { name: 'Agendar horário' })
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: /Escolha a cliente/ }))
    const search = await screen.findByRole('searchbox', { name: 'Buscar pelo nome' })
    fireEvent.change(search, { target: { value: 'Pessoa inventada' } })
    expect(await screen.findByText('Nenhum cliente com esse nome.')).toBeTruthy()
    expect(screen.queryByRole('option')).toBeNull()
    expect(screen.queryByRole('button', { name: /Nova cliente|Criar cliente/ })).toBeNull()
    expect(api.listInboxContacts).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ q: 'Pessoa inventada' }),
      expect.anything(),
    )
    expect(ctaDisabled()).toBe(true)
    expect(api.confirmAppointment).not.toHaveBeenCalled()
  })

  it('escolhe da lista, mostra o nome no rodapé e confirma com esse contactId', async () => {
    const api = withDirectory(makeApi())
    renderScreen(api)
    await screen.findByRole('heading', { name: 'Agendar horário' })
    await pickTime()
    fireEvent.click(screen.getByRole('button', { name: /Escolha a cliente/ }))
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Buscar pelo nome' }), {
      target: { value: 'Marina' },
    })
    await waitFor(() => expect(screen.queryByRole('option', { name: /Lia Costa/ })).toBeNull())
    const option = (await screen.findByRole('option', { name: /Marina Souza/ }))
    expect(api.listInboxContacts).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ q: 'Marina' }),
      expect.anything(),
    )
    fireEvent.click(option)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Agendar · Marina Souza' })).toBeTruthy()
    const summary = document.querySelector('.agd-summary')
    expect(summary?.textContent).toContain('Limpeza')
    expect(summary?.textContent).toContain('Marina Souza')
    expect(ctaDisabled()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Revisar e confirmar' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Marina Souza')).toBeTruthy()
    expect(within(dialog).queryByText('Sem contato vinculado')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar agendamento' }))
    await waitFor(() => expect(api.confirmAppointment).toHaveBeenCalled())
    expect(api.confirmAppointment).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({
        contactId: 'c_marina',
        contactLabel: 'Marina Souza',
        conversationId: undefined,
      }),
      expect.anything(),
    )
    expect(api.sendClientWebLink).not.toHaveBeenCalled()
  })

  it('com contactId e sem conversa mostra a cliente já associada e não pede outra', async () => {
    window.history.replaceState(null, '', '/t/t1/agenda/agendar?contactId=c1')
    const api = makeApi()
    api.getInboxContact.mockResolvedValue({
      contact: { id: 'c1', waId: '5511987654321', displayName: 'Marina Souza', createdAt: 0 },
      conversations: [],
    })
    renderScreen(api)
    expect(await screen.findByRole('heading', { name: 'Agendar · Marina Souza' })).toBeTruthy()
    expect(screen.getByText(/da agenda/)).toBeTruthy()
    const cliente = screen.getByRole('region', { name: 'Cliente' })
    expect(within(cliente).getByText('Marina Souza')).toBeTruthy()
    expect(within(cliente).queryByRole('button')).toBeNull()
    expect(screen.queryByRole('button', { name: /Escolha a cliente/ })).toBeNull()
    await pickTime()
    const cta = screen.getByRole('button', { name: 'Revisar e confirmar' })
    expect(cta.hasAttribute('disabled') || cta.getAttribute('aria-disabled') === 'true').toBe(false)
    fireEvent.click(cta)
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirmar agendamento' }))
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

  it('avisa e só libera o Revisar depois de «Marcar mesmo assim»; nada é reservado', async () => {
    const api = withPendingPix()
    renderScreen(api)
    await pickTime('14:15')
    const warn = await screen.findByRole('alert')
    expect(warn.textContent).toContain(
      'Bruna Teste tem um Pix pendente às 14:30 com Dra. Ana (vence às 11:00). Se pagar depois, fica paga sem horário.',
    )
    expect(screen.getByRole('button', { name: 'Revisar' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(within(warn).getByRole('button', { name: 'Marcar mesmo assim' }))
    expect(screen.getByRole('button', { name: 'Revisar' }).hasAttribute('disabled')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Marcar mesmo assim' })).toBeNull()
    expect(api.createPixCharge).not.toHaveBeenCalled()
  })

  it('«Escolher outro» limpa o horário; horário sem sobreposição não avisa', async () => {
    renderScreen(withPendingPix())
    await pickTime('14:15')
    fireEvent.click(await screen.findByRole('button', { name: 'Escolher outro' }))
    expect(screen.getByRole('button', { name: '14:15' }).getAttribute('aria-pressed')).toBe('false')
    await pickTime('09:00')
    expect(screen.queryByText(/Pix pendente/)).toBeNull()
  })

  it('o Pix da própria conversa não avisa', async () => {
    renderScreen(withPendingPix('conv_1'))
    await pickTime('14:15')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Revisar' }).hasAttribute('disabled')).toBe(false))
    expect(screen.queryByText(/Pix pendente/)).toBeNull()
  })
})
