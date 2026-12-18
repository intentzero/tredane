// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ShellSlotProvider } from '../../shell/ShellSlot'
import { ClinicListHeader } from './ClinicListHeader'
import { ClinicHeadingStateProvider, ClinicPageHeader } from './ClinicPageHeader'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function viewport(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide && query.includes('1280px'),
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function Shell({ children }: { children: ReactNode }) {
  // O cabeçalho do shell: o espaço livre que a Clínica usa (DEC-183, DEC-372 (3)).
  const slot = document.createElement('div')
  slot.setAttribute('data-testid', 'slot')
  document.body.appendChild(slot)
  return <ShellSlotProvider value={slot}>{children}</ShellSlotProvider>
}

/** Como ClinicArea: a lista dá a contagem curta ao título. */
function Page({ title, children }: { title: string; children: ReactNode }) {
  const [state, setState] = useState<string | null>(null)
  return (
    <>
      <ClinicPageHeader tenantId="t1" title={title} description="O que a clínica oferece." state={state} />
      <ClinicHeadingStateProvider value={setState}>{children}</ClinicHeadingStateProvider>
    </>
  )
}

const list = (search?: ReactNode) => (
  <ClinicListHeader
    count="9 serviços ativos"
    state="9 ativos"
    switchLabel="Mostrar inativos"
    showInactive={false}
    onShowInactive={() => {}}
    addLabel="Adicionar serviço"
    onAdd={() => {}}
    search={search}
  />
)

describe('Clínica: cabeçalho da sub-tela (DEC-372 (3), quadro 5)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('desktop: o nome da sub-tela é o título, com «Clínica» por cima como caminho de volta', () => {
    viewport(true)
    render(
      <Shell>
        <ClinicPageHeader
          tenantId="t1"
          title="Proteções"
          description="Limites."
          back={{ label: 'Assistente', onPress: () => {} }}
        />
      </Shell>,
    )
    const slot = screen.getByTestId('slot')
    expect(within(slot).getByRole('heading', { name: 'Proteções', level: 1 })).toBeTruthy()
    const crumbs = within(slot).getByRole('navigation', { name: 'Caminho' })
    expect(within(crumbs).getAllByRole('button').map((b) => b.textContent)).toEqual(['Clínica', 'Assistente'])
    expect(screen.getByText('Limites.').closest('[data-testid="slot"]')).toBeNull()
  })

  it('desktop: a ação principal fica junto do conteúdo, não no cabeçalho', () => {
    viewport(true)
    render(
      <Shell>
        <ClinicPageHeader
          tenantId="t1"
          title="Equipe"
          state="3 pessoas"
          description="Quem entra no painel."
          action={<button type="button">Convidar pessoa</button>}
        />
      </Shell>,
    )
    const slot = screen.getByTestId('slot')
    expect(within(slot).getByText('3 pessoas')).toBeTruthy()
    expect(within(slot).queryByRole('button', { name: 'Convidar pessoa' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Convidar pessoa' })).toBeTruthy()
  })

  it('celular: cabeçalho de página como antes (título e ação no corpo)', () => {
    viewport(false)
    render(
      <Shell>
        <ClinicPageHeader tenantId="t1" title="Equipe" description="Quem entra no painel." action={<button type="button">Convidar pessoa</button>} />
      </Shell>,
    )
    expect(screen.getByRole('heading', { name: 'Equipe', level: 1 })).toBeTruthy()
    expect(within(screen.getByTestId('slot')).queryByRole('heading')).toBeNull()
  })

  it('desktop: a contagem curta da lista vai para o lado do título; busca, chave e Adicionar ficam por cima da lista', () => {
    viewport(true)
    render(
      <Shell>
        <Page title="Serviços">{list(<input aria-label="Buscar serviço" />)}</Page>
      </Shell>,
    )
    const slot = screen.getByTestId('slot')
    expect(within(slot).getByRole('heading', { name: 'Serviços', level: 1 })).toBeTruthy()
    expect(within(slot).getByText('9 ativos')).toBeTruthy()
    expect(within(slot).queryByLabelText('Buscar serviço')).toBeNull()
    expect(within(slot).queryByRole('button', { name: 'Adicionar serviço' })).toBeNull()
    const search = screen.getByLabelText('Buscar serviço')
    const add = screen.getByRole('button', { name: 'Adicionar serviço' })
    expect(search.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText('9 serviços ativos')).toBeNull()
  })

  it('celular: a lista mantém o seu cabeçalho no corpo, sem a busca (ela fica na linha própria)', () => {
    viewport(false)
    render(
      <Shell>
        <Page title="Serviços">{list(<input aria-label="Buscar serviço" />)}</Page>
      </Shell>,
    )
    expect(within(screen.getByTestId('slot')).queryByText('9 serviços ativos')).toBeNull()
    expect(screen.getByText('9 serviços ativos')).toBeTruthy()
    expect(screen.queryByText('9 ativos')).toBeNull()
    expect(screen.queryByLabelText('Buscar serviço')).toBeNull()
  })

  /**
   * Revisão do desktop (17/12/2026): em 1440 px a busca passava por cima de «9 serviços ativos».
   * O cabeçalho mede o lugar que tem; sem lugar para a busca, ela desce para a linha própria.
   */
  it.each([
    [234, false],
    [394, false],
    [579, false],
    [580, true],
    [874, true],
  ])('desktop com %ipx no cabeçalho: busca no cabeçalho = %s', (width, inHeader) => {
    viewport(true)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return { width: this.classList.contains('clinic-list-header') ? width : 0 } as DOMRect
      })
    render(
      <Shell>
        <ClinicListHeader count="9 serviços ativos" switchLabel="Mostrar inativos" showInactive={false} onShowInactive={() => {}} addLabel="Adicionar serviço" onAdd={() => {}} search={<input aria-label="Buscar serviço" />} />
      </Shell>,
    )
    const slot = screen.getByTestId('slot')
    // Sempre uma só busca à vista, no cabeçalho ou fora dele.
    expect(screen.getAllByLabelText('Buscar serviço')).toHaveLength(1)
    expect(within(slot).queryByLabelText('Buscar serviço') !== null).toBe(inHeader)
    // A ação mantém o nome mesmo quando, estreita, fica só com o «+».
    expect(within(slot).getByRole('button', { name: 'Adicionar serviço' })).toBeTruthy()
    rect.mockRestore()
  })
})

