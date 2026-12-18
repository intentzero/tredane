// @vitest-environment jsdom
/**
 * DEC-281 (vii): o horário mostra o Histórico do contato, só leitura, com uma etiqueta pela ordem
 * da ficha. Classe coberta: toda etiqueta tem lugar na ordem (`profileLabel.ts` não compila sem
 * isso) e a escolhida é sempre a primeira da ordem entre as que o contato tem.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContactProfile, PanelApi } from '../../api'
import { PROFILE_LABEL_ORDER, primaryProfileLabel } from '../inbox/profileLabel'
import { AppointmentHistory } from './AppointmentHistory'

afterEach(cleanup)

type Label = ContactProfile['labels'][number]
const label = (id: Label['id']): Label => ({ id, text: `t-${id}`, reason: `r-${id}` })

function profile(over: Partial<ContactProfile> = {}): ContactProfile {
  return {
    booked: 5,
    attended: 3,
    noShows: 2,
    unrecorded: 0,
    cancelled: 0,
    cancelledByClient: 0,
    rescheduled: 1,
    rescheduledByClient: 0,
    spentCents: null,
    attendedWithoutPrice: null,
    lastAttendedAt: null,
    procedures: [],
    labels: [],
    sex: { value: null, source: null, setByDisplayName: null, setAt: null },
    ...over,
  }
}

function api(result: Promise<unknown>): PanelApi {
  return { getInboxContact: vi.fn(() => result) } as unknown as PanelApi
}

describe('primaryProfileLabel', () => {
  it('escolhe sempre a primeira da ordem, em qualquer combinação', () => {
    const ids = [...PROFILE_LABEL_ORDER]
    for (let mask = 1; mask < 1 << ids.length; mask++) {
      const have = ids.filter((_, i) => mask & (1 << i))
      const shuffled = [...have].reverse().map(label)
      expect(primaryProfileLabel(shuffled)?.id).toBe(have[0])
    }
    expect(primaryProfileLabel([])).toBeNull()
  })
})

describe('AppointmentHistory', () => {
  it('mostra compareceu, faltou de N e remarcou, com a etiqueta de falta à frente da de frequente', async () => {
    render(
      <AppointmentHistory
        api={api(Promise.resolve({ profile: profile({ labels: [label('frequente'), label('falta')] }) }))}
        tenantId="t1"
        contactId="c1"
        generation={1}
      />,
    )
    const section = await screen.findByRole('region', { name: 'Histórico' })
    expect(section.textContent).toContain('t-falta')
    expect(section.textContent).not.toContain('t-frequente')
    expect(section.textContent).toMatch(/compareceu\s*3/)
    expect(section.textContent).toMatch(/faltou\s*2 de 5/)
    expect(section.textContent).toMatch(/remarcou\s*1/)
    expect(section.querySelector('button, a')).toBeNull()
  })

  it('sem horário com presença registrada, não aparece', async () => {
    const a = api(Promise.resolve({ profile: profile({ attended: 0, noShows: 0 }) }))
    render(<AppointmentHistory api={a} tenantId="t1" contactId="c1" generation={1} />)
    await waitFor(() => expect(a.getInboxContact).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: 'Histórico' })).toBeNull()
  })

  it('sem acesso à ficha, não aparece e não mostra erro', async () => {
    const a = api(Promise.reject(new Error('forbidden')))
    render(<AppointmentHistory api={a} tenantId="t1" contactId="c1" generation={1} />)
    await waitFor(() => expect(a.getInboxContact).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: 'Histórico' })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
