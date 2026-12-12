import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContactProfile } from '../../api'
import { ContactProfileSection, ContactSexField } from './ContactProfileSection'

afterEach(cleanup)

function profile(over: Partial<ContactProfile> = {}): ContactProfile {
  return {
    booked: 6,
    attended: 2,
    noShows: 2,
    unrecorded: 1,
    cancelled: 1,
    cancelledByClient: 1,
    rescheduled: 0,
    rescheduledByClient: 0,
    spentCents: 15_500,
    attendedWithoutPrice: 0,
    lastAttendedAt: 1,
    procedures: [{ serviceId: 's1', name: 'Limpeza de pele', count: 2, lastAt: 1 }],
    labels: [{ id: 'falta', text: 'Falta com frequência', reason: 'Faltou a 2 de 4 horários' }],
    sex: { value: 'feminino', source: 'bookings', setByDisplayName: null, setAt: null },
    ...over,
  }
}

describe('ContactProfileSection (DEC-281)', () => {
  it('mostra os fatos, a etiqueta com os números e o que ficou fora da conta', () => {
    render(<ContactProfileSection profile={profile()} />)
    expect(screen.getByRole('heading', { name: 'Histórico' })).toBeTruthy()
    expect(screen.getByText('Falta com frequência')).toBeTruthy()
    expect(screen.getByText('Faltou a 2 de 4 horários')).toBeTruthy()
    expect(screen.getByText(/R\$\s*155,00/)).toBeTruthy()
    expect(screen.getByText(/1 pela página/)).toBeTruthy()
    expect(screen.getByText('Limpeza de pele')).toBeTruthy()
    expect(screen.getByText(/1 horário passado sem registro de presença/)).toBeTruthy()
  })

  it('sem horários diz que ainda não há nada', () => {
    render(<ContactProfileSection profile={profile({ booked: 0, labels: [], procedures: [] })} />)
    expect(screen.getByText('Ainda sem horários marcados.')).toBeTruthy()
    expect(screen.queryByText('Compareceu')).toBeNull()
  })

  it('sexo: diz a origem, e sem evidência diz «Sem escolha»', () => {
    const { rerender } = render(<ContactSexField sex={profile().sex} canEdit onSetSex={vi.fn()} />)
    expect(screen.getByText(/Sugerido pelas marcações anteriores/)).toBeTruthy()
    rerender(
      <ContactSexField sex={{ value: null, source: null, setByDisplayName: null, setAt: null }} canEdit onSetSex={vi.fn()} />,
    )
    expect(screen.getByText(/Sem escolha/)).toBeTruthy()
  })

  it('a equipe troca a sugestão e limpa a própria escolha', async () => {
    const user = userEvent.setup()
    const onSetSex = vi.fn(async () => {})
    const { rerender } = render(<ContactSexField sex={profile().sex} canEdit onSetSex={onSetSex} />)
    await user.click(screen.getByRole('radio', { name: 'Masculino' }))
    expect(onSetSex).toHaveBeenLastCalledWith('masculino')

    rerender(
      <ContactSexField
        sex={{ value: 'masculino', source: 'team', setByDisplayName: 'Ana', setAt: 1 }}
        canEdit
        onSetSex={onSetSex}
      />,
    )
    expect(screen.getByText(/Escolhido por Ana/)).toBeTruthy()
    rerender(
      <ContactSexField
        sex={{ value: 'masculino', source: 'team', setByDisplayName: 'Responsável', setAt: 1 }}
        canEdit
        onSetSex={onSetSex}
      />,
    )
    // O papel nunca aparece como se fosse o nome de quem escolheu.
    expect(screen.queryByText(/por Responsável/)).toBeNull()
    expect(screen.getByText(/Escolhido pela equipe/)).toBeTruthy()
    rerender(
      <ContactSexField
        sex={{ value: 'masculino', source: 'team', setByDisplayName: 'Ana', setAt: 1 }}
        canEdit
        onSetSex={onSetSex}
      />,
    )
    await user.click(screen.getByRole('radio', { name: 'Masculino' }))
    expect(onSetSex).toHaveBeenLastCalledWith(null)
  })
})
