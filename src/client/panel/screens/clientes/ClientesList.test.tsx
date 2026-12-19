import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import { birthdayLine, ClientesList, FILTER_GROUPS, LABEL_FILTERS, labelRowLine, visitLine } from './ClientesList'

const TZ_SP = 'America/Sao_Paulo'
const TZ_MANAUS = 'America/Manaus'

function mockApi(
  contacts: Array<{ id: string; waId: string; displayName: string | null; photoId?: string | null }>,
): PanelApi {
  return {
    fetchContactPhoto: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
    listInboxContacts: vi.fn(async () => ({
      contacts: contacts.map((c) => ({
        ...c,
        createdAt: 1,
        blockedAt: null,
        blockedByDisplayName: null,
        blockedReason: null,
      })),
      nextBefore: null,
    })),
  } as unknown as PanelApi
}

/** DEC-386: abre a folha «Filtrar clientes» e escolhe (ou tira) um filtro. */
async function pickFilter(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole('button', { name: /^Filtrar clientes/ }))
  await user.click(await screen.findByRole('option', { name: label }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}

describe('ClientesList (fase 1)', () => {
  afterEach(() => cleanup())

  it('DEC-349: a linha mostra a foto quando o contato tem uma, senão as iniciais', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:foto')
    const api = mockApi([
      { id: 'ctc_com_foto', waId: '5511999000001', displayName: 'Marina Fictícia', photoId: 'ph_1' },
      { id: 'ctc_sem_foto', waId: '5511999000002', displayName: 'Bruno Fictício', photoId: null },
    ])
    const { container } = render(<ClientesList tenantId="t1" api={api} generation={1} />)
    await waitFor(() => expect(container.querySelectorAll('img.contact-photo').length).toBe(1))
    expect(api.fetchContactPhoto).toHaveBeenCalledWith('t1', 'ctc_com_foto', 'ph_1')
  })

  it('mostra contactos e filtra pela busca', async () => {
    const user = userEvent.setup()
    const api = mockApi([
      { id: 'ctc_marina', waId: '5511999999102', displayName: 'Marina Alves' },
      { id: 'ctc_carla', waId: '5511999993340', displayName: 'Carla Santos' },
    ])

    render(<ClientesList tenantId="clinic-demo-a" api={api} generation={1} />)

    expect(await screen.findByText('Marina Alves')).toBeTruthy()
    expect(screen.getByText('Carla Santos')).toBeTruthy()
    expect(screen.getByRole('searchbox', { name: 'Buscar nome ou telefone' })).toBeTruthy()

    await pickFilter(user, 'Bloqueadas')
    expect(api.listInboxContacts).toHaveBeenCalledWith(
      'clinic-demo-a',
      expect.objectContaining({ filter: 'blocked' }),
      expect.any(Object),
    )
  })

  it('abre em «Concluídos» quando o endereço o pede e mostra a etiqueta do filtro (DEC-251, DEC-386)', async () => {
    const api = mockApi([{ id: 'ctc_ana', waId: '5511999990001', displayName: 'Ana Concluída' }])

    render(<ClientesList tenantId="clinic-demo-a" api={api} generation={1} initialFilter="concluded" />)

    expect(await screen.findByText('Ana Concluída')).toBeTruthy()
    expect(api.listInboxContacts).toHaveBeenCalledWith(
      'clinic-demo-a',
      expect.objectContaining({ filter: 'concluded' }),
      expect.any(Object),
    )
    expect(screen.getByRole('button', { name: 'Tirar o filtro Concluídos' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Filtrar clientes, filtro escolhido: Concluídos' })).toBeTruthy()
  })

  it('DEC-357 e DEC-386: sem escolha «Todas»; a folha tem os filtros em grupos e escolher de novo o escolhido volta à lista inteira', async () => {
    const user = userEvent.setup()
    const api = mockApi([{ id: 'ctc_marina', waId: '5511999999102', displayName: 'Marina Alves' }])

    render(<ClientesList tenantId="clinic-demo-a" api={api} generation={1} />)
    await screen.findByText('Marina Alves')

    // Sem filtro: nenhuma etiqueta na lista, só o botão.
    expect(screen.queryByRole('button', { name: /^Tirar o filtro/ })).toBeNull()
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(api.listInboxContacts).toHaveBeenLastCalledWith(
      'clinic-demo-a',
      expect.objectContaining({ filter: 'all' }),
      expect.any(Object),
    )

    await user.click(screen.getByRole('button', { name: 'Filtrar clientes' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Filtrar clientes' }))
    // Todos os filtros, na ordem dos grupos.
    expect((await sheet.findAllByRole('option')).map((o) => o.textContent)).toEqual(
      FILTER_GROUPS.flatMap((g) => g.filters.map((f) => f.label)),
    )
    expect(sheet.queryByRole('option', { name: 'Todas' })).toBeNull()
    expect(sheet.queryByRole('button', { name: 'Limpar' })).toBeNull()
    for (const g of FILTER_GROUPS) expect(sheet.getByRole('group', { name: g.title })).toBeTruthy()
    await user.click(await sheet.findByRole('option', { name: 'Com horário' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Tirar o filtro Com horário' })).toBeTruthy()
    expect(api.listInboxContacts).toHaveBeenLastCalledWith(
      'clinic-demo-a',
      expect.objectContaining({ filter: 'with_appointment' }),
      expect.any(Object),
    )

    // Escolher de novo o escolhido tira o filtro.
    await pickFilter(user, 'Com horário')
    expect(screen.queryByRole('button', { name: /^Tirar o filtro/ })).toBeNull()
    await waitFor(() =>
      expect(api.listInboxContacts).toHaveBeenLastCalledWith(
        'clinic-demo-a',
        expect.objectContaining({ filter: 'all' }),
        expect.any(Object),
      ),
    )
  })

  it('DEC-386: a etiqueta do filtro e o «Limpar» da folha voltam à lista inteira', async () => {
    const user = userEvent.setup()
    const api = mockApi([{ id: 'ctc_marina', waId: '5511999999102', displayName: 'Marina Alves' }])
    render(<ClientesList tenantId="clinic-demo-a" api={api} generation={1} />)
    await screen.findByText('Marina Alves')

    for (const group of FILTER_GROUPS) {
      for (const f of group.filters) {
        await pickFilter(user, f.label)
        await waitFor(() =>
          expect(api.listInboxContacts).toHaveBeenLastCalledWith(
            'clinic-demo-a',
            expect.objectContaining({ filter: f.id }),
            expect.any(Object),
          ),
        )
        await user.click(screen.getByRole('button', { name: `Tirar o filtro ${f.label}` }))
        await waitFor(() =>
          expect(api.listInboxContacts).toHaveBeenLastCalledWith(
            'clinic-demo-a',
            expect.objectContaining({ filter: 'all' }),
            expect.any(Object),
          ),
        )
      }
    }

    await pickFilter(user, 'Bloqueadas')
    await user.click(screen.getByRole('button', { name: /^Filtrar clientes/ }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Limpar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('button', { name: /^Tirar o filtro/ })).toBeNull()
  })

  it('carrega o fuso da clínica activa ao abrir Clientes', async () => {
    const getClinicConfig = vi.fn(async () => ({
      settings: { timezone: TZ_MANAUS },
    }))
    const api = {
      ...mockApi([{ id: 'ctc_a', waId: '5511999990001', displayName: 'Ana' }]),
      getClinicConfig,
    } as unknown as PanelApi

    render(<ClientesList tenantId="clinic-manaus" api={api} generation={2} />)

    expect(await screen.findByText('Ana')).toBeTruthy()
    expect(getClinicConfig).toHaveBeenCalledWith(
      'clinic-manaus',
      expect.objectContaining({ generation: 2 }),
    )
  })
})

describe('visitLine (DEC-165)', () => {
  const base = { id: 'k', waId: '5511999990000', displayName: 'Fictícia', createdAt: 0 }
  // Relógio fixo antes dos horários do teste: «Próximo» só vale para o que ainda não começou.
  const NOW = Date.UTC(2026, 10, 1, 12)

  it('prefere o próximo horário, depois a última visita, senão «Sem horários»', () => {
    const next = visitLine(
      {
        ...base,
        nextVisit: { startsAt: Date.UTC(2026, 10, 13, 12, 30), serviceName: 'Limpeza' },
        lastVisit: { startsAt: Date.UTC(2026, 9, 27, 12), serviceName: 'Peeling' },
      },
      TZ_SP,
      NOW,
    )
    expect(next.next).toBe(true)
    expect(next.text).toMatch(/^Próximo: .+ · Limpeza$/)
    const last = visitLine(
      {
        ...base,
        nextVisit: null,
        lastVisit: { startsAt: Date.UTC(2026, 9, 27, 12), serviceName: 'Peeling' },
      },
      TZ_SP,
    )
    expect(last).toEqual({ text: 'Última visita ter. 27/10 · Peeling', next: false })
    expect(visitLine({ ...base, nextVisit: null, lastVisit: null }, TZ_SP).text).toBe(
      'Sem horários',
    )
  })

  it('formata nextVisit no fuso passado, não no global implícito', () => {
    // 12:30 UTC → 09:30 em São Paulo (UTC−3), 08:30 em Manaus (UTC−4).
    const startsAt = Date.UTC(2026, 10, 13, 12, 30)
    const contact = {
      ...base,
      nextVisit: { startsAt, serviceName: 'Limpeza' },
      lastVisit: null,
    }
    expect(visitLine(contact, TZ_SP, NOW).text).toContain('09:30')
    expect(visitLine(contact, TZ_MANAUS, NOW).text).toContain('08:30')
  })

  it('DEC-349: «Aniversariantes do mês» pede o filtro e a linha diz o dia e as ofertas, sem o ano', async () => {
    const user = userEvent.setup()
    const api = {
      listInboxContacts: vi.fn(async () => ({
        contacts: [
          {
            id: 'ctc_bia',
            waId: '5511999990001',
            displayName: 'Bia Fictícia',
            createdAt: 1,
            blockedAt: null,
            blockedByDisplayName: null,
            blockedReason: null,
            nextVisit: null,
            lastVisit: null,
            birthday: { day: 3, month: 1 },
            offersAccepted: true,
          },
        ],
        nextBefore: null,
      })),
    } as unknown as PanelApi
    render(<ClientesList tenantId="clinic-demo-a" api={api} generation={1} />)
    await screen.findByText('Bia Fictícia')
    await pickFilter(user, 'Aniversariantes do mês')
    expect(api.listInboxContacts).toHaveBeenLastCalledWith(
      'clinic-demo-a',
      expect.objectContaining({ filter: 'birthday_month' }),
      expect.any(Object),
    )
    expect(await screen.findByText(/Aniversário (hoje|03\/01) · aceita ofertas/)).toBeTruthy()
  })

  it('DEC-281 (M-121): cada etiqueta é um filtro que pede o seu valor, com a regra e a ordem por baixo', async () => {
    const user = userEvent.setup()
    const DAY = 86_400_000
    const api = {
      listInboxContacts: vi.fn(async () => ({
        contacts: [
          {
            id: 'ctc_bia',
            waId: '5511999990001',
            displayName: 'Bia Fictícia',
            createdAt: 1,
            blockedAt: null,
            blockedByDisplayName: null,
            blockedReason: null,
            nextVisit: null,
            lastVisit: { startsAt: Date.now() - 75 * DAY, serviceName: 'Massagem' },
            attended: 6,
            spentCents: 123450,
          },
        ],
        nextBefore: null,
      })),
    } as unknown as PanelApi
    render(<ClientesList tenantId="clinic-demo-a" api={api} generation={1} />)
    await screen.findByText('Bia Fictícia')
    // As etiquetas são o primeiro grupo da folha.
    expect(FILTER_GROUPS[0]!.filters.map((f) => f.label)).toEqual(LABEL_FILTERS.map((l) => l.label))
    for (const f of LABEL_FILTERS) {
      await pickFilter(user, f.label)
      expect(api.listInboxContacts).toHaveBeenLastCalledWith(
        'clinic-demo-a',
        expect.objectContaining({ filter: f.id }),
        expect.any(Object),
      )
      expect((await screen.findByRole('status')).textContent).toBe(
        `${f.summary(1)} Ordem: atendimento mais antigo primeiro.`,
      )
      expect(screen.getByText('Compareceu 6 · última vez há 75 dias')).toBeTruthy()
      // O gasto chega só à responsável (a rota tira-o à equipe); aqui chega e aparece.
      expect(screen.getByText('R$ 1.234,50')).toBeTruthy()
      await user.click(screen.getByRole('button', { name: `Tirar o filtro ${f.label}` }))
    }
    expect(LABEL_FILTERS[0]!.summary(12)).toBe('12 clientes compareceram 5 vezes ou mais.')
    // Sem filtro por etiqueta, a lista nunca mostra o gasto.
    expect(screen.queryByText('R$ 1.234,50')).toBeNull()
  })

  it('enquanto o filtro novo carrega, a lista anterior fica com o formato dela (nada de «Compareceu 0»)', async () => {
    const user = userEvent.setup()
    const DAY = 86_400_000
    const row = (over: Record<string, unknown>) => ({
      id: 'ctc_bia',
      waId: '5511999990001',
      displayName: 'Bia Fictícia',
      createdAt: 1,
      blockedAt: null,
      blockedByDisplayName: null,
      blockedReason: null,
      nextVisit: null,
      lastVisit: { startsAt: Date.now() - 75 * DAY, serviceName: 'Massagem' },
      ...over,
    })
    let release: (v: unknown) => void = () => {}
    const api = {
      listInboxContacts: vi.fn(async (_t: string, query: { filter?: string }) => {
        if (query.filter === 'falta') {
          await new Promise((r) => {
            release = r
          })
          return { contacts: [row({ attended: 4, spentCents: 5000 })], nextBefore: null }
        }
        return { contacts: [row({})], nextBefore: null }
      }),
    } as unknown as PanelApi
    render(<ClientesList tenantId="clinic-demo-a" api={api} generation={1} />)
    await screen.findByText('Bia Fictícia')
    await pickFilter(user, 'Falta')
    // Escolhido, mas ainda sem resposta: a lista anterior, com a linha dela e sem resumo.
    expect(screen.getByRole('button', { name: 'Tirar o filtro Falta' })).toBeTruthy()
    expect(screen.queryByText(/Compareceu/)).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText(/Última visita .* · Massagem/)).toBeTruthy()
    release(undefined)
    expect(await screen.findByText('Compareceu 4 · última vez há 75 dias')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('1 cliente faltou')
  })

  it('labelRowLine: o próximo horário à frente da última vez', () => {
    const NOW = Date.UTC(2026, 11, 18, 15)
    const base = {
      id: 'c',
      waId: '5511',
      displayName: 'X',
      createdAt: 1,
      blockedAt: null,
      blockedByDisplayName: null,
      blockedReason: null,
      attended: 5,
    }
    expect(
      labelRowLine({ ...base, nextVisit: { startsAt: NOW + 3_600_000, serviceName: 'S' }, lastVisit: null }, TZ_SP, NOW),
    ).toMatch(/^Compareceu 5 · próximo: /)
    expect(
      labelRowLine({ ...base, nextVisit: null, lastVisit: { startsAt: NOW - 86_400_000, serviceName: 'S' } }, TZ_SP, NOW),
    ).toBe('Compareceu 5 · última vez há 1 dia')
    expect(labelRowLine({ ...base, nextVisit: null, lastVisit: null }, TZ_SP, NOW)).toBe('Compareceu 5')
  })

  it('birthdayLine: hoje, data e ofertas', () => {
    expect(birthdayLine({ day: 14, month: 3 }, false, 14)).toBe('Aniversário hoje · sem ofertas')
    expect(birthdayLine({ day: 4, month: 3 }, true, 14)).toBe('Aniversário 04/03 · aceita ofertas')
  })
})
