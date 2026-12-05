// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgendaAppointmentItem, AppointmentPresence, PanelApi } from '../../api'
import { AgendaDayList } from './AgendaDayList'
import { buildDayEntries } from './dayList'
import { presenceMark } from './presence'
import { PresenceSection } from './PresenceSection'

const H = 3_600_000
const TZ = 'America/Sao_Paulo'
/** 10/12/2026 09:00 em São Paulo. */
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0)

function presence(over: Partial<AppointmentPresence>): AppointmentPresence {
  return {
    state: 'scheduled',
    skipReason: null,
    bookedAt: NOW - 72 * H,
    askAt: null,
    deadlineAt: null,
    askedAt: null,
    answeredAt: null,
    confirmedBy: null,
    delivery: null,
    ...over,
  }
}

function apt(id: string, p: AppointmentPresence | null, over: Partial<AgendaAppointmentItem> = {}) {
  return {
    id,
    serviceId: 's',
    serviceName: 'Limpeza de pele',
    professionalId: 'p',
    professionalName: 'Gi',
    roomResourceId: null,
    roomResourceName: null,
    startsAt: NOW + 30 * H,
    endsAt: NOW + 31 * H,
    occupiesUntil: NOW + 31 * H,
    status: 'confirmed',
    contactLabel: `Cliente ${id}`,
    contactId: null,
    conversationId: 'c1',
    opportunityId: null,
    version: 1,
    changeReason: null,
    attendance: null,
    presence: p,
    ...over,
  } as AgendaAppointmentItem
}

afterEach(cleanup)

describe('presenceMark (DEC-231)', () => {
  const opts = { startsAt: NOW + 30 * H, timezone: TZ, now: NOW }

  it('sem presença ou com a função desligada não mostra nada', () => {
    expect(presenceMark(null, opts)).toBeNull()
    expect(presenceMark(presence({ state: 'skipped', skipReason: 'disabled' }), opts)).toBeNull()
  })

  it('pergunta agendada diz quando sai', () => {
    const mark = presenceMark(presence({ askAt: NOW + 3 * H }), opts)
    expect(mark).toEqual({ tone: 'muted', label: 'Pergunta sai hoje às 12:00', detail: null })
  })

  it('aguardando resposta mostra o recibo e o prazo', () => {
    const mark = presenceMark(
      presence({ state: 'asked', askedAt: NOW - H, delivery: 'read', deadlineAt: NOW + 5 * H }),
      opts,
    )
    expect(mark?.label).toBe('Aguardando resposta')
    expect(mark?.detail).toBe('lida · até hoje às 14:00')
  })

  it('confirmada, sem resposta e não entregue têm cada uma o seu tom', () => {
    expect(presenceMark(presence({ state: 'confirmed', confirmedBy: 'client' }), opts)).toMatchObject({
      tone: 'ok',
      label: 'Presença confirmada',
      detail: null,
    })
    expect(presenceMark(presence({ state: 'confirmed', confirmedBy: 'team' }), opts)?.detail).toBe(
      'registrada pela equipe',
    )
    expect(presenceMark(presence({ state: 'no_reply' }), opts)).toMatchObject({
      tone: 'warn',
      label: 'Sem resposta',
    })
    expect(presenceMark(presence({ state: 'undelivered', delivery: 'failed' }), opts)).toMatchObject({
      tone: 'danger',
      label: 'Não foi entregue',
    })
  })

  it('quem marcou há pouco não é perguntada', () => {
    const mark = presenceMark(
      presence({ state: 'skipped', skipReason: 'recent', bookedAt: NOW - 2 * H }),
      opts,
    )
    expect(mark?.label).toBe('Marcou hoje às 07:00 · não perguntamos')
  })

  it('horário que já passou só guarda a resposta', () => {
    const past = { startsAt: NOW - H, timezone: TZ, now: NOW }
    expect(presenceMark(presence({ state: 'asked', askedAt: NOW - 20 * H }), past)).toBeNull()
    expect(presenceMark(presence({ askAt: NOW - 20 * H }), past)).toBeNull()
    expect(presenceMark(presence({ state: 'confirmed', confirmedBy: 'client' }), past)?.label).toBe(
      'Presença confirmada',
    )
  })
})

describe('agenda do dia (TEL-04)', () => {
  it('mostra a presença no cartão e esconde-a quando a chegada foi marcada', () => {
    const items = [
      apt('a', presence({ state: 'confirmed', confirmedBy: 'client' })),
      apt('b', presence({ state: 'no_reply' }), { startsAt: NOW + 32 * H, endsAt: NOW + 33 * H }),
      apt('c', presence({ state: 'confirmed', confirmedBy: 'client' }), {
        startsAt: NOW + 34 * H,
        endsAt: NOW + 35 * H,
        attendance: 'arrived',
      }),
    ]
    render(
      <AgendaDayList
        entries={buildDayEntries(items, new Map(), NOW)}
        holds={[]}
        professionals={[{ id: 'p', name: 'Gi' }]}
        timezone={TZ}
        now={NOW}
        onOpen={() => {}}
        onOpenHold={() => {}}
      />,
    )
    expect(screen.getAllByText('Presença confirmada')).toHaveLength(1)
    expect(screen.getByText('Sem resposta')).toBeTruthy()
  })
})

describe('secção Presença do compromisso (TEL-06)', () => {
  function setup(p: AppointmentPresence, hasConversation = true) {
    const setAppointmentPresence = vi.fn(async (_t: string, _a: string, action: 'confirm' | 'reask') => ({
      appointmentId: 'a1',
      presence:
        action === 'confirm'
          ? presence({ state: 'confirmed', confirmedBy: 'team', answeredAt: Date.now() })
          : presence({ state: 'asked', askedAt: Date.now(), delivery: 'sent' }),
    }))
    const onChanged = vi.fn()
    render(
      <PresenceSection
        tenantId="t1"
        appointmentId="a1"
        api={{ setAppointmentPresence } as unknown as PanelApi}
        generation={1}
        presence={p}
        startsAt={Date.now() + 30 * H}
        hasConversation={hasConversation}
        timezone={TZ}
        canAct
        onChanged={onChanged}
      />,
    )
    return { setAppointmentPresence, onChanged }
  }

  it('sem resposta: avisa que o horário continua e oferece as duas ações', async () => {
    const { setAppointmentPresence, onChanged } = setup(
      presence({ state: 'no_reply', askedAt: Date.now() - 20 * H, deadlineAt: Date.now() - H }),
    )
    expect(screen.getByText(/O horário continua marcado/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ela confirmou por outro meio' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(setAppointmentPresence).toHaveBeenCalledWith('t1', 'a1', 'confirm', expect.anything())
    expect(onChanged.mock.calls[0]![0].state).toBe('confirmed')
    expect(screen.getByRole('button', { name: 'Perguntar de novo' })).toBeTruthy()
  })

  it('confirmada não oferece ações; sem conversa não pergunta de novo', () => {
    setup(presence({ state: 'confirmed', confirmedBy: 'client', answeredAt: Date.now() - H }))
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    setup(presence({ state: 'no_reply' }), false)
    expect(screen.queryByRole('button', { name: 'Perguntar de novo' })).toBeNull()
  })

  it('função desligada: a secção não aparece', () => {
    const { container } = render(
      <PresenceSection
        tenantId="t1"
        appointmentId="a1"
        api={{} as PanelApi}
        generation={1}
        presence={presence({ state: 'skipped', skipReason: 'disabled' })}
        startsAt={Date.now() + 30 * H}
        hasConversation
        timezone={TZ}
        canAct
        onChanged={() => {}}
      />,
    )
    expect(container.firstChild).toBeNull()
  })
})
