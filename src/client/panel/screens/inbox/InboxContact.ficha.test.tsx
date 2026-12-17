/**
 * DEC-358 — prova da classe «a ficha abre em cima o que se edita raramente e as suas explicações».
 *
 * Não testa uma frase: percorre a ficha inteira, com todos os assuntos preenchidos e nas duas
 * personas (responsável e atendente), e recusa qualquer controlo de edição ou texto de ajuda
 * fora das folhas. Um assunto novo que traga o seu interruptor, a sua escolha ou a sua nota para
 * a ficha falha aqui; o lugar dele é uma linha que abre uma folha (`FichaSheet`).
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContactProfile, PanelApi } from '../../api'
import { InboxContactScreen } from './InboxContact'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const NOW = Date.now()
const DAY = 86_400_000

const contact = {
  id: 'ctc_ficticio',
  waId: '5511987654821',
  displayName: 'Mariana Fictícia',
  createdAt: NOW - 200 * DAY,
  blockedAt: null,
  blockedByDisplayName: null,
  blockedReason: null,
  signalWaived: true,
  signalWaivedAt: NOW - 3 * DAY,
  signalWaivedByDisplayName: 'Bia',
}

const profile: ContactProfile = {
  booked: 6,
  attended: 4,
  noShows: 1,
  unrecorded: 1,
  cancelled: 1,
  cancelledByClient: 1,
  rescheduled: 1,
  rescheduledByClient: 0,
  spentCents: 48_000,
  attendedWithoutPrice: 0,
  lastAttendedAt: NOW - 30 * DAY,
  procedures: [{ serviceId: 's1', name: 'Limpeza de pele', count: 4, lastAt: NOW - 30 * DAY }],
  labels: [{ id: 'frequente', text: 'Cliente frequente', reason: 'Veio 4 vezes' }],
  sex: { value: 'feminino', source: 'team', setByDisplayName: 'Bia', setAt: NOW - DAY },
}

const conv = (id: string, status: 'open' | 'closed') => ({
  id,
  tenantId: 't',
  contactId: contact.id,
  status,
  assigneeClerkUserId: null,
  assigneeDisplayName: null,
  assignmentVersion: 1,
  lastMessageAt: NOW,
  lastMessagePreview: 'Olá',
  lastMessageDirection: 'inbound' as const,
  unreadCount: 0,
  createdAt: NOW,
  updatedAt: NOW,
  contact,
})

const appt = (id: string, startsAt: number, attendance: 'arrived' | 'no_show' | null) => ({
  id,
  serviceId: 's1',
  serviceName: 'Limpeza de pele',
  professionalId: 'p1',
  professionalName: 'Gi',
  roomResourceId: null,
  roomResourceName: 'Sala 1',
  startsAt,
  endsAt: startsAt + 3_600_000,
  occupiesUntil: startsAt + 3_600_000,
  status: 'confirmed' as const,
  contactLabel: null,
  contactId: contact.id,
  conversationId: 'c0',
  opportunityId: null,
  version: 1,
  changeReason: null,
  attendance,
})

function renderFicha(isOwner: boolean) {
  const api = {
    getInboxContact: vi.fn(async () => ({
      contact,
      conversations: [conv('c1', 'open'), conv('c0', 'closed')],
      appointments: {
        upcoming: [appt('a1', NOW + 2 * DAY, null)],
        past: [appt('a0', NOW - 30 * DAY, 'arrived'), appt('a9', NOW - 60 * DAY, 'no_show')],
      },
      profile,
      details: {
        preferredName: 'Mari',
        birthday: { day: 14, month: 3, year: null, source: 'team', setAt: NOW - DAY },
        offers: { accepted: true, at: NOW - 10 * DAY },
        photo: null,
        dataDeletionRequestedAt: null,
      },
      hasPendingPix: false,
    })),
  } as unknown as PanelApi
  render(
    <InboxContactScreen
      tenantId="t"
      contactId={contact.id}
      conversationId="c1"
      api={api}
      generation={1}
      isOwner={isOwner}
    />,
  )
}

/** Controlos que mudam um valor: na ficha só há linhas e botões que abrem algo. */
const EDIT_ROLES = ['switch', 'radio', 'checkbox', 'textbox', 'combobox', 'spinbutton', 'slider'] as const

describe('Ficha do contato (DEC-358): o que se edita e se explica vive numa folha', () => {
  for (const isOwner of [true, false]) {
    it(`${isOwner ? 'responsável' : 'atendente'}: nenhum controlo de edição nem nota de ajuda na ficha`, async () => {
      renderFicha(isOwner)
      await screen.findByRole('heading', { name: 'Mariana Fictícia' })
      const ficha = document.querySelector<HTMLElement>('.inbox-contact')!

      for (const role of EDIT_ROLES) {
        expect(within(ficha).queryAllByRole(role), `papel ${role} na ficha`).toEqual([])
      }
      // Notas de ajuda e rótulos de formulário só dentro das folhas.
      expect(ficha.querySelectorAll('.ic-profile-note, .clinic-deadline-label, .ic-note')).toHaveLength(0)
      // Nenhum parágrafo explicativo: o texto corrido da ficha é só aviso (alerta ou estado).
      const prose = [...ficha.querySelectorAll('p')].filter(
        (p) => !p.closest('[role="alert"], [role="status"]') && p.getAttribute('role') == null,
      )
      expect(prose.map((p) => p.textContent)).toEqual([])
      // Nada de uma folha fica montado com ela fechada.
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  }

  it('cada assunto da ficha abre a sua folha, onde estão a edição e a explicação', async () => {
    renderFicha(true)
    await screen.findByRole('heading', { name: 'Mariana Fictícia' })
    const user = userEvent.setup()

    const cases: Array<{ row: RegExp; sheet: string; control?: (typeof EDIT_ROLES)[number] }> = [
      { row: /^Aniversário/, sheet: 'Aniversário' },
      { row: /^Sexo/, sheet: 'Sexo', control: 'radio' },
      { row: /^Sinal Pix/, sheet: 'Sinal Pix', control: 'switch' },
      { row: /^Outras conversas/, sheet: 'Outras conversas' },
      { row: /Ver horários e procedimentos/, sheet: 'Horários e procedimentos', control: 'radio' },
    ]
    for (const c of cases) {
      await user.click(screen.getByRole('button', { name: c.row }))
      const dialog = await screen.findByRole('dialog', { name: c.sheet })
      if (c.control) expect(within(dialog).getAllByRole(c.control).length).toBeGreaterThan(0)
      await user.click(within(dialog).getByRole('button', { name: 'Fechar' }))
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
  })
})
