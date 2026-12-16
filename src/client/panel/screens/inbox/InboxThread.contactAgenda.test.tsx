import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InboxConversationDetail, PanelApi } from '../../api'
import { AGENDA_CHANGED_EVENT } from '../../agendaNovelties'
import { InboxThread } from './InboxThread'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const NOW = Date.now()

function detail(over: Partial<Record<string, unknown>> = {}): InboxConversationDetail {
  return {
    id: 'cnv_ficticia',
    tenantId: 'clinic-demo-a',
    contactId: 'ctc_ficticio',
    status: 'open',
    assigneeClerkUserId: 'u1',
    assigneeDisplayName: 'Ana',
    assignmentVersion: 0,
    lastMessageAt: NOW,
    lastMessagePreview: 'Posso trocar para sexta?',
    lastMessageDirection: 'inbound',
    unreadCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    contact: { id: 'ctc_ficticio', waId: '5511999000111', displayName: 'Cliente Fictícia', createdAt: NOW, blockedAt: null },
    messages: [],
    messagesHasMore: false,
    messagesNextBefore: null,
    messagingWindow: { open: true, lastInboundAt: NOW, closesAt: NOW + 3_600_000, remainingMs: 3_600_000 },
    ...over,
  } as unknown as InboxConversationDetail
}

function appt(id: string, startsAt: number, status: 'confirmed' | 'cancelled' = 'confirmed', serviceName = 'Depilação') {
  return { id, serviceId: 's1', serviceName, professionalId: 'p1', professionalName: 'Gi', roomResourceName: 'Sala 2', startsAt, endsAt: startsAt + 3_600_000, status, version: 3 }
}

const ALL_APPROVED = { reschedule_request: true, talk: true, cancelled: true, moved: true }

function mockApi(
  upcoming: unknown[],
  over: Partial<Record<string, unknown>> = {},
  noticeTemplates: Record<string, boolean> | null = ALL_APPROVED,
) {
  return {
    getInboxConversation: vi.fn(async () => detail(over)),
    getInboxContact: vi.fn(async () => ({
      contact: detail().contact,
      conversations: [],
      appointments: { upcoming, past: [] },
      noticeTemplates,
    })),
    listConversationPixCharges: vi.fn(async () => []),
    listPixPaymentAlerts: vi.fn(async () => []),
    listWhatsappTemplates: vi.fn(async () => ({ items: [] })),
    markInboxRead: vi.fn(async () => ({ conversation: detail() })),
    getTeamMembers: vi.fn(async () => ({ members: [] })),
    listAppointmentReasons: vi.fn(async () => [{ code: 'contato_desistiu', label: 'Contato desistiu' }]),
    getAppointmentPaidSignal: vi.fn(async () => null),
    cancelAppointment: vi.fn(async () => ({ idempotentReplay: false, cancelNotice: 'skipped' })),
    sendClientWebLink: vi.fn(async () => ({ status: 'sent' })),
    sendAppointmentNotice: vi.fn(async () => ({ status: 'sent', channel: 'template', noticeId: 'ntc_1' })),
  } as unknown as PanelApi & Record<string, ReturnType<typeof vi.fn>>
}

function renderThread(api: PanelApi, onReschedule = vi.fn(), onToggle = vi.fn()) {
  render(
    <InboxThread
      tenantId="clinic-demo-a"
      conversationId="cnv_ficticia"
      api={api}
      generation={1}
      viewerClerkUserId="u1"
      isOwner={false}
      agendarPanel={{ open: false, controlsId: 'x', onToggle, onReschedule }}
    />,
  )
  return { onReschedule, onToggle }
}

const SOON = appt('apt_proximo', NOW + 86_400_000)
const LATER = appt('apt_depois', NOW + 2 * 86_400_000, 'confirmed', 'Limpeza de pele')

describe('InboxThread — agenda do contato (DEC-274)', () => {
  it('sem «Remarcar por ela»: a faixa «Próximo» abre a agenda e cada horário tem Remarcar', async () => {
    const { onReschedule } = renderThread(
      mockApi([LATER, appt('apt_cancelado', NOW + 3_600_000, 'cancelled'), SOON]),
    )
    const strip = await screen.findByRole('button', { name: /^Agenda de Cliente\. Próximo: Depilação.*e mais 1$/ })
    expect(screen.queryByText(/Remarcar por ela/)).toBeNull()
    fireEvent.click(strip)
    const sheet = await screen.findByRole('dialog', { name: 'Agenda de Cliente' })
    const remarcar = within(sheet).getAllByRole('button', { name: 'Remarcar' })
    expect(remarcar).toHaveLength(2)
    fireEvent.click(remarcar[1]!)
    expect(onReschedule).toHaveBeenCalledWith('apt_depois')
  })

  it('se os horários não carregam, diz que não carregou (não «sem horários») e deixa tentar de novo', async () => {
    const api = mockApi([SOON])
    vi.mocked(api.getInboxContact).mockRejectedValueOnce(new Error('too many SQL variables'))
    renderThread(api)
    const pill = await screen.findByRole('button', { name: /não carregou/ })
    expect(screen.queryByText('Sem horários marcados')).toBeNull()
    fireEvent.click(pill)
    const sheet = await screen.findByRole('dialog', { name: 'Agenda de Cliente' })
    expect(within(sheet).queryByText('Nenhum horário marcado.')).toBeNull()
    expect(within(sheet).getByRole('alert').textContent).toMatch(/Não deu para carregar/)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Tentar de novo' }))
    await waitFor(() => expect(within(sheet).getAllByRole('button', { name: 'Remarcar' })).toHaveLength(1))
  })

  it('a faixa relê os horários quando a agenda muda noutro sítio', async () => {
    const api = mockApi([SOON])
    renderThread(api)
    await screen.findByRole('button', { name: /^Agenda de Cliente\. Próximo/ })
    vi.mocked(api.getInboxContact).mockResolvedValue({
      contact: detail().contact, conversations: [], appointments: { upcoming: [], past: [] },
    } as never)
    act(() => {
      window.dispatchEvent(new Event(AGENDA_CHANGED_EVENT))
    })
    await screen.findByRole('button', { name: /sem horários marcados/ })
  })

  it('«Agendar» fica no cabeçalho com texto, também com a conversa encerrada', async () => {
    renderThread(mockApi([], { status: 'closed' }))
    const btn = await screen.findByRole('button', { name: 'Agendar horário' })
    expect(btn.textContent).toContain('Agendar')
  })

  it('«Marcar novo horário» abre o Agendar', async () => {
    const { onToggle } = renderThread(mockApi([SOON]))
    fireEvent.click(await screen.findByRole('button', { name: /^Agenda de Cliente/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Marcar novo horário' }))
    expect(onToggle).toHaveBeenCalled()
  })

  it('cancelar pela equipe: avisa por defeito e manda notifyContact=false se desmarcado', async () => {
    const api = mockApi([SOON])
    renderThread(api)
    fireEvent.click(await screen.findByRole('button', { name: /^Agenda de Cliente/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar horário' }))
    const sheet = await screen.findByRole('dialog', { name: 'Cancelar este horário?' })
    const check = within(sheet).getByRole('checkbox', { name: 'Avisar Cliente pelo WhatsApp' })
    expect((check as HTMLInputElement).checked).toBe(true)
    fireEvent.click(check)
    await screen.findByText(/Nenhuma mensagem sai/)
    // Motivo obrigatório: o botão só liga depois de escolher.
    expect(within(sheet).getByRole('button', { name: 'Sim, cancelar' }).hasAttribute('disabled')).toBe(true)
  })

  it('enviar «Abrir agenda» para remarcar um horário escolhido', async () => {
    const api = mockApi([SOON, LATER])
    renderThread(api)
    fireEvent.click(await screen.findByRole('button', { name: /^Agenda de Cliente/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar «Abrir agenda» para Cliente' }))
    const sheet = await screen.findByRole('dialog', { name: 'Enviar «Abrir agenda»' })
    fireEvent.click(within(sheet).getByRole('radio', { name: /Limpeza de pele/ }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Enviar para Cliente' }))
    await waitFor(() =>
      expect(api.sendClientWebLink).toHaveBeenCalledWith(
        'clinic-demo-a',
        { conversationId: 'cnv_ficticia', purpose: 'remarcar', appointmentId: 'apt_depois' },
        expect.anything(),
      ),
    )
  })

  it('DEC-345 (A): «Enviar agenda» no compositor abre direto o envio do link', async () => {
    const api = mockApi([])
    renderThread(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar «Abrir agenda» para Cliente' }))
    const sheet = await screen.findByRole('dialog', { name: 'Enviar «Abrir agenda»' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Enviar para Cliente' }))
    await waitFor(() =>
      expect(api.sendClientWebLink).toHaveBeenCalledWith(
        'clinic-demo-a',
        expect.objectContaining({ conversationId: 'cnv_ficticia', purpose: 'agendar' }),
        expect.anything(),
      ),
    )
  })

  it('DEC-345 (A): com a janela de 24 h fechada não há «Enviar agenda» (o link não sairia)', async () => {
    renderThread(
      mockApi([], { messagingWindow: { open: false, lastInboundAt: NOW - 90_000_000, closesAt: NOW - 3_600_000, remainingMs: 0 } }),
    )
    await screen.findByRole('button', { name: 'Agendar horário' })
    expect(screen.queryByRole('button', { name: /^Enviar «Abrir agenda»/ })).toBeNull()
  })

  it('DEC-345 (C): Agendar recolhido mostra a barra com o rascunho; continuar e descartar', async () => {
    const onResume = vi.fn()
    const onDiscard = vi.fn()
    render(
      <InboxThread
        tenantId="clinic-demo-a"
        conversationId="cnv_ficticia"
        api={mockApi([])}
        generation={1}
        viewerClerkUserId="u1"
        isOwner={false}
        agendarPanel={{
          open: false,
          controlsId: 'x',
          onToggle: vi.fn(),
          minimized: {
            draft: { service: 'Massagem', when: 'Quinta 17, 14:30', who: 'com Gi' },
            onResume,
            onDiscard,
          },
        }}
      />,
    )
    const bar = await screen.findByRole('button', {
      name: 'Continuar a marcar: Massagem, Quinta 17, 14:30, com Gi',
    })
    expect(bar.textContent).toContain('A marcar: Quinta 17, 14:30')
    fireEvent.click(bar)
    expect(onResume).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Descartar o agendamento em andamento' }))
    expect(onDiscard).toHaveBeenCalledTimes(1)
  })

  it('DEC-345 (C): com o Agendar recolhido a faixa «Sem horários marcados» sai; «Enviar agenda» fica', async () => {
    const api = mockApi([])
    const thread = (minimized: boolean) => (
      <InboxThread
        tenantId="clinic-demo-a"
        conversationId="cnv_ficticia"
        api={api}
        generation={1}
        viewerClerkUserId="u1"
        isOwner={false}
        agendarPanel={{
          open: false,
          controlsId: 'x',
          onToggle: vi.fn(),
          minimized: minimized
            ? { draft: { service: 'Massagem', when: null, who: null }, onResume: vi.fn(), onDiscard: vi.fn() }
            : undefined,
        }}
      />
    )
    const { rerender } = render(thread(false))
    expect(await screen.findByRole('button', { name: 'Agenda de Cliente: sem horários marcados' })).toBeTruthy()
    rerender(thread(true))
    expect(await screen.findByRole('button', { name: /^Continuar a marcar/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Agenda de Cliente: sem horários marcados' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Enviar «Abrir agenda» para Cliente' })).toBeTruthy()
  })

  it('sem horário futuro, «Abrir agenda» só serve para marcar: sem Remarcar nem Cancelar', async () => {
    const api = mockApi([])
    renderThread(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Agenda de Cliente: sem horários marcados' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar «Abrir agenda» para Cliente' }))
    const sheet = await screen.findByRole('dialog', { name: 'Enviar «Abrir agenda»' })
    expect(within(sheet).queryByRole('radio', { name: 'Remarcar' })).toBeNull()
    expect(within(sheet).queryByRole('radio', { name: 'Cancelar' })).toBeNull()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Enviar para Cliente' }))
    await waitFor(() =>
      expect(api.sendClientWebLink).toHaveBeenCalledWith(
        'clinic-demo-a',
        expect.objectContaining({ conversationId: 'cnv_ficticia', purpose: 'agendar' }),
        expect.anything(),
      ),
    )
  })

  it('o aviso de uma ação na agenda não oferece «Assumir mesmo assim» na conversa da IA', async () => {
    const api = mockApi([], { assigneeClerkUserId: 'system:ai-autodraft', assigneeDisplayName: 'IA' })
    renderThread(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Agenda de Cliente: sem horários marcados' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar «Abrir agenda» para Cliente' }))
    const sheet = await screen.findByRole('dialog', { name: 'Enviar «Abrir agenda»' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Enviar para Cliente' }))
    await screen.findByText(/enviado para Cliente/)
    expect(screen.queryByRole('button', { name: 'Assumir mesmo assim' })).toBeNull()
  })

  it('sem horário futuro: «Sem horários marcados · Marcar» abre a mesma agenda', async () => {
    renderThread(mockApi([]))
    const strip = await screen.findByRole('button', { name: 'Agenda de Cliente: sem horários marcados' })
    expect(screen.queryByRole('button', { name: /Próximo/ })).toBeNull()
    fireEvent.click(strip)
    expect(await screen.findByText('Nenhum horário marcado.')).toBeTruthy()
  })

  describe('avisar sobre um horário (DEC-304)', () => {
    const CLOSED_WINDOW = {
      messagingWindow: { open: false, lastInboundAt: NOW - 2 * 86_400_000, closesAt: NOW - 86_400_000, remainingMs: 0 },
    }

    it('conversa encerrada fora das 24 h: «Avisar sobre um horário» abre a folha e envia o motivo', async () => {
      const api = mockApi([SOON], { status: 'closed', ...CLOSED_WINDOW })
      renderThread(api)
      await screen.findByText(/Para falar de um horário, a clínica avisa por uma mensagem pronta/)
      fireEvent.click(await screen.findByRole('button', { name: 'Avisar sobre um horário' }))
      const sheet = await screen.findByRole('dialog', { name: 'Avisar sobre este horário' })
      within(sheet).getByText(/mensagem pronta, aprovada pela Meta/)
      fireEvent.click(within(sheet).getByRole('radio', { name: /Precisamos falar com você/ }))
      within(sheet).getByText(/precisa falar com você sobre o seu horário/)
      fireEvent.click(within(sheet).getByRole('button', { name: 'Enviar para Cliente' }))
      await waitFor(() =>
        expect(api.sendAppointmentNotice).toHaveBeenCalledWith(
          'clinic-demo-a',
          'apt_proximo',
          { clientRequestId: expect.any(String), kind: 'talk' },
          expect.anything(),
        ),
      )
    })

    it('conversa encerrada dentro das 24 h: o compositor aparece e diz que ela reabre', async () => {
      renderThread(mockApi([], { status: 'closed' }))
      await screen.findByText('Conversa encerrada. Ao enviar, ela reabre e fica com você.')
      expect(screen.getByRole('textbox', { name: 'Mensagem' })).toBeTruthy()
    })

    it('fora das 24 h o cancelamento ainda avisa, pela mensagem pronta', async () => {
      const api = mockApi([SOON], CLOSED_WINDOW)
      renderThread(api)
      fireEvent.click(await screen.findByRole('button', { name: /^Agenda de Cliente/ }))
      fireEvent.click(await screen.findByRole('button', { name: 'Cancelar horário' }))
      const sheet = await screen.findByRole('dialog', { name: 'Cancelar este horário?' })
      const check = within(sheet).getByRole('checkbox', { name: 'Avisar Cliente pelo WhatsApp' })
      expect((check as HTMLInputElement).checked).toBe(true)
      expect(check.hasAttribute('disabled')).toBe(false)
      within(sheet).getByText(/sai uma mensagem pronta, aprovada pela Meta/)
    })

    describe('DEC-310: só com o modelo aprovado na Meta', () => {
      const NONE = { reschedule_request: false, talk: false, cancelled: false, moved: false }
      const WAIT = 'O aviso fora das 24 h ainda espera a aprovação da Meta.'

      it('fora das 24 h, sem modelo aprovado: nota de espera e nenhum botão de aviso', async () => {
        renderThread(mockApi([SOON], { status: 'closed', ...CLOSED_WINDOW }, NONE))
        await screen.findByText(WAIT)
        expect(screen.queryByRole('button', { name: 'Avisar sobre um horário' })).toBeNull()
        expect(screen.queryByText(/a clínica avisa por uma mensagem pronta/)).toBeNull()
      })

      it('resposta antiga sem o estado dos modelos conta como não aprovado', async () => {
        renderThread(mockApi([SOON], { status: 'closed', ...CLOSED_WINDOW }, null))
        await screen.findByText(WAIT)
        expect(screen.queryByRole('button', { name: 'Avisar sobre um horário' })).toBeNull()
      })

      it('só o tipo aprovado se escolhe; o outro diz que espera a Meta', async () => {
        const api = mockApi([SOON], { status: 'closed', ...CLOSED_WINDOW }, { ...NONE, talk: true })
        renderThread(api)
        fireEvent.click(await screen.findByRole('button', { name: 'Avisar sobre um horário' }))
        const sheet = await screen.findByRole('dialog', { name: 'Avisar sobre este horário' })
        const resched = within(sheet).getByRole('radio', { name: /Precisamos remarcar/ })
        expect(resched.hasAttribute('disabled')).toBe(true)
        within(sheet).getByText('Espera a aprovação da Meta')
        expect((within(sheet).getByRole('radio', { name: /Precisamos falar com você/ }) as HTMLInputElement).checked).toBe(true)
        fireEvent.click(within(sheet).getByRole('button', { name: 'Enviar para Cliente' }))
        await waitFor(() =>
          expect(api.sendAppointmentNotice).toHaveBeenCalledWith(
            'clinic-demo-a',
            'apt_proximo',
            { clientRequestId: expect.any(String), kind: 'talk' },
            expect.anything(),
          ),
        )
      })

      it('cancelar fora das 24 h sem o modelo aprovado: o aviso fica desligado e diz porquê', async () => {
        const api = mockApi([SOON], CLOSED_WINDOW, NONE)
        renderThread(api)
        fireEvent.click(await screen.findByRole('button', { name: /^Agenda de Cliente/ }))
        fireEvent.click(await screen.findByRole('button', { name: 'Cancelar horário' }))
        const sheet = await screen.findByRole('dialog', { name: 'Cancelar este horário?' })
        const check = within(sheet).getByRole('checkbox', { name: 'Avisar Cliente pelo WhatsApp' })
        expect((check as HTMLInputElement).checked).toBe(false)
        expect(check.hasAttribute('disabled')).toBe(true)
        within(sheet).getByText(`${WAIT} Nenhuma mensagem sai.`)
      })

      it('dentro das 24 h nada muda: o aviso sai mesmo sem modelo aprovado', async () => {
        const api = mockApi([SOON], {}, NONE)
        renderThread(api)
        fireEvent.click(await screen.findByRole('button', { name: /^Agenda de Cliente/ }))
        fireEvent.click(await screen.findByRole('button', { name: 'Cancelar horário' }))
        const sheet = await screen.findByRole('dialog', { name: 'Cancelar este horário?' })
        const check = within(sheet).getByRole('checkbox', { name: 'Avisar Cliente pelo WhatsApp' })
        expect((check as HTMLInputElement).checked).toBe(true)
        expect(check.hasAttribute('disabled')).toBe(false)
      })
    })
  })
})

describe('InboxThread — pedidos da página do cliente (DEC-323 (3))', () => {
  it('mostra o pedido na agenda do contato e «Fechar pedido» chama a rota com o contato', async () => {
    const api = mockApi([SOON])
    vi.mocked(api.getInboxContact).mockResolvedValue({
      contact: detail().contact,
      conversations: [],
      appointments: { upcoming: [SOON], past: [] },
      noticeTemplates: ALL_APPROVED,
      clientWebRequests: [
        {
          id: 'cwr_1',
          kind: 'book',
          serviceName: 'Depilação',
          zoneNames: ['Axila', 'Pernas'],
          startsAt: NOW + 3 * 86_400_000,
          endsAt: NOW + 3 * 86_400_000 + 2_700_000,
          professionalName: 'Gi',
          appointmentId: null,
          createdAt: NOW,
        },
      ],
    } as never)
    ;(api as unknown as Record<string, unknown>).closeClientWebRequest = vi.fn(async () => ({ status: 'closed' }))
    renderThread(api)
    fireEvent.click(await screen.findByRole('button', { name: /^Agenda de Cliente\. Próximo/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Agenda de Cliente' })
    expect(within(sheet).getByText(/^Pedido pela página/)).toBeTruthy()
    expect(within(sheet).getByText('Depilação (Axila, Pernas)')).toBeTruthy()
    expect(within(sheet).getByText(/Nada marcado: combine o sinal e marque/)).toBeTruthy()
    await act(async () => {
      fireEvent.click(within(sheet).getByRole('button', { name: 'Fechar pedido' }))
    })
    expect((api as unknown as Record<string, ReturnType<typeof vi.fn>>).closeClientWebRequest).toHaveBeenCalledWith(
      'clinic-demo-a',
      'ctc_ficticio',
      'cwr_1',
      expect.anything(),
    )
  })
})
