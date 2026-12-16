// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClinicSwitcher } from './ClinicSwitcher'

const navigatePanel = vi.fn()

vi.mock('../routes', async (orig) => ({
  ...(await orig<typeof import('../routes')>()),
  navigatePanel: (...a: unknown[]) => navigatePanel(...a),
}))

const tenants = [
  { tenantId: 'clinic-a', name: 'Clínica Bella Pele', role: 'owner' as const, status: 'active' as const },
  { tenantId: 'clinic-b', name: 'Espaço Vita', role: 'attendant' as const, status: 'active' as const },
]

function stubPhone(phone: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({
      matches: phone && query.includes('max-width'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  )
}

describe('ClinicSwitcher (DEC-017: troca explícita)', () => {
  beforeEach(() => {
    navigatePanel.mockReset()
    stubPhone(false)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('com uma só clínica o nome é texto, sem botão', () => {
    render(
      <ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="conversas" tenants={[tenants[0]!]} />,
    )
    expect(screen.getByText('Clínica Bella Pele')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('celular (DEC-308): cápsula com iniciais e nome; com uma clínica não há botão, com várias abre a folha', async () => {
    stubPhone(true)
    const user = userEvent.setup()
    const { unmount } = render(
      <ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="conversas" tenants={[tenants[0]!]} />,
    )
    expect(screen.getByText('CB').getAttribute('aria-hidden')).toBe('true')
    expect(screen.getByText('Clínica Bella Pele').closest('.panel-clinic-pill')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    unmount()

    render(<ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="conversas" tenants={tenants} />)
    const trigger = screen.getByRole('button', { name: 'Clínica ativa: Clínica Bella Pele. Trocar de clínica.' })
    expect(trigger.className).toContain('panel-clinic-pill')
    expect(within(trigger).getByText('CB')).toBeTruthy()
    await user.click(trigger)
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('menu lateral (nav): cápsula com iniciais, nome inteiro sem title, papel e o mesmo nome acessível', async () => {
    const user = userEvent.setup()
    const long = 'Instituto de Fisioterapia e Pilates Vila Mariana'
    render(
      <ClinicSwitcher
        tenantId="clinic-a"
        name={long}
        area="agenda"
        tenants={tenants}
        variant="nav"
        roleLabel="Responsável"
      />,
    )
    const trigger = screen.getByRole('button', { name: `Clínica ativa: ${long}. Trocar de clínica.` })
    expect(trigger.className).toContain('panel-clinic-switch--nav')
    expect(within(trigger).getByText('IF').getAttribute('aria-hidden')).toBe('true')
    expect(within(trigger).getByText(long).getAttribute('title')).toBeNull()
    expect(within(trigger).getByText('Responsável')).toBeTruthy()
    await user.click(trigger)
    expect(await screen.findByRole('menu')).toBeTruthy()
  })

  it('clínica de teste: a etiqueta «Teste» vem do campo, na cápsula e no menu; sem o campo não há etiqueta', async () => {
    const user = userEvent.setup()
    const withTest = [{ ...tenants[0]!, test: true }, tenants[1]!]
    render(
      <ClinicSwitcher
        tenantId="clinic-a"
        name="Clínica Bella Pele (demo)"
        area="inicio"
        tenants={withTest}
        variant="nav"
        roleLabel="Responsável"
      />,
    )
    const trigger = screen.getByRole('button', { name: /Trocar de clínica/ })
    expect(within(trigger).getByText('Teste')).toBeTruthy()
    await user.click(trigger)
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByText('Teste')).toHaveLength(1)
    cleanup()
    render(<ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele (demo)" area="inicio" tenants={tenants} variant="nav" />)
    expect(screen.queryByText('Teste')).toBeNull()
  })

  it('DEC-340: com logotipo, o logotipo no lugar das iniciais (selo claro); sem logotipo, as iniciais', async () => {
    const withLogo = [{ ...tenants[0]!, logoUrl: '/marca/abcdefghijklmnop.png' }, tenants[1]!]
    const { container } = render(
      <ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="conversas" tenants={withLogo} variant="nav" roleLabel="Responsável" />,
    )
    const mark = container.querySelector('.clinic-initials')!
    expect(mark.classList.contains('clinic-initials--logo')).toBe(true)
    expect(mark.getAttribute('data-theme')).toBe('light')
    expect(mark.querySelector('img')?.getAttribute('src')).toBe('/marca/abcdefghijklmnop.png')
    // O painel não recebe acento: nada de data-accent.
    expect(container.querySelector('[data-accent]')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Trocar de clínica/ }))
    const vita = (await screen.findByText('Espaço Vita')).closest('.clinic-pick')!
    expect(vita.querySelector('img')).toBeNull()
    expect(vita.querySelector('.clinic-initials')?.textContent).toBeTruthy()
  })

  it('menu lateral (nav) com uma só clínica: o mesmo bloco, sem botão', () => {
    render(
      <ClinicSwitcher
        tenantId="clinic-a"
        name="Clínica Bella Pele"
        area="inicio"
        tenants={[tenants[0]!]}
        variant="nav"
        roleLabel="Atendente"
      />,
    )
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Clínica Bella Pele')).toBeTruthy()
    expect(screen.getByText('Atendente')).toBeTruthy()
  })

  it('desktop: o menu lista as clínicas com o papel, marca a atual e troca na mesma área', async () => {
    const user = userEvent.setup()
    render(
      <ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="agenda" tenants={tenants} />,
    )
    await user.click(screen.getByRole('button', { name: /Trocar de clínica/ }))
    const menu = await screen.findByRole('menu')
    const items = (await within(menu).findAllByRole('menuitemradio'))
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('Responsável'),
      expect.stringContaining('Atendente'),
    ])
    expect(items[0]?.getAttribute('aria-checked')).toBe('true')
    expect(items[1]?.getAttribute('aria-checked')).toBe('false')

    await user.click(items[1]!)
    // Só navega: o PanelRouter faz o selectTenant da rota nova (chamá-lo daqui desfaz a troca).
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'area', area: 'agenda', tenantId: 'clinic-b' }),
      ),
    )
  })

  it('de Clínica para uma clínica onde é atendente, abre o Início (a configuração é só do responsável; DEC-240)', async () => {
    const user = userEvent.setup()
    render(
      <ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="clinica" tenants={tenants} />,
    )
    await user.click(screen.getByRole('button', { name: /Trocar de clínica/ }))
    await user.click(await screen.findByRole('menuitemradio', { name: /Espaço Vita/ }))
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith(
        expect.objectContaining({ area: 'inicio', tenantId: 'clinic-b' }),
      ),
    )
  })

  it('tocar na clínica atual não troca', async () => {
    const user = userEvent.setup()
    render(
      <ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="conversas" tenants={tenants} />,
    )
    await user.click(screen.getByRole('button', { name: /Trocar de clínica/ }))
    await user.click(await screen.findByRole('menuitemradio', { name: /Bella Pele/ }))
    expect(navigatePanel).not.toHaveBeenCalled()
  })

  it('desktop com seis ou mais clínicas: busca filtra só as clínicas e «Ver todas» fica', async () => {
    const user = userEvent.setup()
    const many = ['Bella Pele', 'Espaço Vita', 'Fisio Movimento', 'Nutri Vida', 'Podologia Centro', 'Renova'].map(
      (n, i) => ({ tenantId: `c-${i}`, name: n, role: 'owner' as const, status: 'active' as const }),
    )
    render(<ClinicSwitcher tenantId="c-0" name="Bella Pele" area="inicio" tenants={many} />)
    await user.click(screen.getByRole('button', { name: /Trocar de clínica/ }))
    const search = await screen.findByRole('searchbox', { name: 'Buscar clínica' })
    expect(await screen.findAllByRole('menuitemradio')).toHaveLength(6)
    await user.type(search, 'vida')
    await waitFor(() => expect(screen.queryAllByRole('menuitemradio')).toHaveLength(1))
    expect(await screen.findByRole('menuitemradio', { name: /Nutri Vida/ })).toBeTruthy()
    expect(await screen.findByRole('menuitem', { name: /Ver todas as clínicas/ })).toBeTruthy()
  })

  it('desktop com menos de seis clínicas não mostra busca', async () => {
    const user = userEvent.setup()
    render(<ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="inicio" tenants={tenants} />)
    await user.click(screen.getByRole('button', { name: /Trocar de clínica/ }))
    await screen.findByRole('menu')
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('a profissional aparece como Profissional, não como Atendente', async () => {
    const user = userEvent.setup()
    const withPro = [tenants[0]!, { ...tenants[1]!, role: 'professional' as const }]
    render(<ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="inicio" tenants={withPro} />)
    await user.click(screen.getByRole('button', { name: /Trocar de clínica/ }))
    expect(await screen.findByRole('menuitemradio', { name: /Espaço Vita/ })).toHaveProperty(
      'textContent',
      expect.stringContaining('Profissional'),
    )
  })

  it('celular: abre uma folha de baixo com as clínicas e troca ao escolher', async () => {
    stubPhone(true)
    const user = userEvent.setup()
    render(
      <ClinicSwitcher tenantId="clinic-a" name="Clínica Bella Pele" area="conversas" tenants={tenants} />,
    )
    await user.click(screen.getByRole('button', { name: /Trocar de clínica/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Trocar de clínica' })
    const radios = within(dialog).getAllByRole('radio')
    expect(radios).toHaveLength(2)
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true')
    await user.click(radios[1]!)
    await waitFor(() =>
      expect(navigatePanel).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'clinic-b' })),
    )
  })
})
