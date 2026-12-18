import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, ClinicService, PanelApi } from '../../api'
import { PanelApiError } from '../../api'
import { navigatePanel } from '../../routes'
import { ClinicPanel } from './ClinicPanel'
import { ServiceForm, ServicesList } from './ServicesScreen'

afterEach(cleanup)

function svc(over: Partial<ClinicService>): ClinicService {
  return {
    id: 'svc_1',
    name: 'Limpeza fictícia',
    durationMinutes: 60,
    bufferMinutes: 0,
    occupiedMinutes: 60,
    priceCents: null,
    clientExplanation: null,
    active: true,
    requiresSignal: false,
    signalKind: null,
    signalFixedCents: null,
    signalPercent: null,
    professionalIds: [],
    roomRequirement: { mode: 'none' },
    deletable: true,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }
}

function renderForm(
  service: ClinicService,
  api: Partial<PanelApi>,
  resources: ClinicConfigSnapshot['resources'] = [],
) {
  const onSaved = vi.fn(async () => {})
  const snap = {
    settings: { tenantId: 't', timezone: 'America/Sao_Paulo', updatedAt: 0 },
    resources,
    services: [service],
    weeklyWindows: [],
    blocks: [],
  } as unknown as ClinicConfigSnapshot
  render(
    <ServiceForm tenantId="t" entityId={service.id} snap={snap} api={api as PanelApi} generation={1} onSaved={onSaved} />,
  )
  return { onSaved }
}

/** DEC-377 (3): o «Salvar» só aparece com mudanças; muda o nome para o rascunho ficar sujo. */
function touchName() {
  const field = screen.getByRole('textbox', { name: 'Nome no catálogo' }) as HTMLInputElement
  fireEvent.change(field, { target: { value: `${field.value} ` } })
}

describe('ServiceForm — duração e variantes', () => {
  it('aceita um número de minutos fora da lista antiga', async () => {
    const upsertService = vi.fn(async () => svc({ durationMinutes: 7 }))
    renderForm(svc({}), { upsertService, replaceServiceZones: vi.fn() } as Partial<PanelApi>)
    const field = screen.getByRole('textbox', { name: 'Duração (min)' })
    fireEvent.change(field, { target: { value: '7' } })
    fireEvent.blur(field)
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() =>
      expect(upsertService).toHaveBeenCalledWith(
        't',
        expect.objectContaining({ durationMinutes: 7 }),
        expect.anything(),
      ),
    )
  })

  it('pede salas ou Sem espaço definido e grava as salas marcadas', async () => {
    const upsertService = vi.fn(async () => svc({}))
    const rooms: ClinicConfigSnapshot['resources'] = [
      {
        id: 'sala-b',
        kind: 'room',
        name: 'Sala B',
        category: null,
        active: true,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'sala-a',
        kind: 'room',
        name: 'Sala A',
        category: null,
        active: true,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
    ]
    renderForm(svc({ roomRequirement: { mode: 'none' } }), { upsertService }, rooms)
    const none = screen.getByRole('button', { name: 'Sem espaço definido' })
    expect(none.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Sala A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sala B' }))
    expect(screen.getByRole('button', { name: 'Sem espaço definido' }).getAttribute('aria-pressed')).toBe(
      'false',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() =>
      expect(upsertService).toHaveBeenCalledWith(
        't',
        expect.objectContaining({
          roomRequirement: { mode: 'rooms', resourceIds: ['sala-a', 'sala-b'] },
        }),
        expect.anything(),
      ),
    )

    cleanup()
    const blocked = vi.fn()
    renderForm(svc({ roomRequirement: { mode: 'none' } }), { upsertService: blocked }, rooms)
    fireEvent.click(screen.getByRole('button', { name: 'Sem espaço definido' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    expect(blocked).not.toHaveBeenCalled()
    expect(
      screen.getByText('Escolha uma ou mais salas, ou Sem espaço definido. O que você digitou continua aqui.'),
    ).toBeTruthy()
  })

  it('ao tirar as variantes, apaga-as antes de limpar o tipo', async () => {
    const order: string[] = []
    const replaceServiceZones = vi.fn(async () => {
      order.push('zones')
      return svc({})
    })
    const upsertService = vi.fn(async () => {
      order.push('service')
      return svc({})
    })
    renderForm(
      svc({
        variantKind: 'Zona',
        zones: [
          {
            id: 'z1',
            name: 'Axila',
            durationMinutes: 15,
            priceCents: 5_000,
            audience: 'ambos',
            active: true,
            sortOrder: 0,
          },
        ],
      }),
      { upsertService, replaceServiceZones } as Partial<PanelApi>,
    )
    fireEvent.click(screen.getByRole('radio', { name: /Só um/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(order).toEqual(['zones', 'service']))
    expect(replaceServiceZones).toHaveBeenCalledWith('t', 'svc_1', [], expect.anything())
  })

  it('não grava variante sem nome', async () => {
    const upsertService = vi.fn()
    const replaceServiceZones = vi.fn()
    renderForm(svc({}), { upsertService, replaceServiceZones } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('radio', { name: /Várias juntas/ }))
    fireEvent.change(screen.getByRole('textbox', { name: /nome no singular/ }), { target: { value: 'Zona' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Adicionar zona' }), { target: { value: 'Axila' } })
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
    fireEvent.click(screen.getByRole('button', { name: /Axila/ }))
    const names = screen.getAllByRole('textbox', { name: /^Nome$/ })
    fireEvent.change(names[names.length - 1]!, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    // DEC-176: a folha não aplica um nome vazio; a ficha fica como estava.
    expect(screen.getByText(/Dê um nome a esta zona/)).toBeTruthy()
    expect(upsertService).not.toHaveBeenCalled()
    expect(replaceServiceZones).not.toHaveBeenCalled()
  })

  it('se a primeira variante não grava, o tipo não fica sozinho', async () => {
    const upsertService = vi.fn(async () => svc({}))
    const replaceServiceZones = vi.fn(async () => {
      throw new Error('nome')
    })
    renderForm(svc({}), { upsertService, replaceServiceZones } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('radio', { name: /Várias juntas/ }))
    fireEvent.change(screen.getByRole('textbox', { name: /nome no singular/ }), { target: { value: 'Zona' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Adicionar zona' }), { target: { value: 'Axila' } })
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(upsertService).toHaveBeenCalledTimes(2))
    const second = (upsertService.mock.calls as unknown[][])[1]
    expect(second?.[1]).toMatchObject({ variantKind: null, variantKindPlural: null })
    expect(screen.getByRole('alert')).toBeTruthy()
  })
})

describe('ServiceForm — apagar serviço', () => {
  it('sem marcações: «Excluir serviço» abre confirmação e apaga', async () => {
    const deleteService = vi.fn(async () => ({ ok: true as const, id: 'svc_1' }))
    const { onSaved } = renderForm(svc({}), { deleteService } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Excluir serviço' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/não pode ser desfeita/)).toBeTruthy()
    expect(deleteService).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir permanentemente' }))
    await waitFor(() => expect(deleteService).toHaveBeenCalledWith('t', 'svc_1', expect.anything()))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
  })

  it('cancelar no diálogo não apaga', async () => {
    const deleteService = vi.fn()
    renderForm(svc({}), { deleteService } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Excluir serviço' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deleteService).not.toHaveBeenCalled()
  })

  it('com marcações: sem botão, explica que basta desativar', () => {
    renderForm(svc({ deletable: false }), {})
    expect(screen.queryByRole('button', { name: 'Excluir serviço' })).toBeNull()
    expect(screen.getByText(/Basta desativá-lo/)).toBeTruthy()
  })

  it('409 do servidor aparece no diálogo', async () => {
    const deleteService = vi.fn(async () => {
      throw new PanelApiError(409, 'Não é possível apagar: este serviço já teve marcações. Desative-o.' as never)
    })
    renderForm(svc({}), { deleteService } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Excluir serviço' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir permanentemente' }))
    await within(dialog).findByText(/já teve marcações/)
  })
})

describe('ServicesList — esqueleto comum e avisos', () => {
  const snap = {
    settings: { tenantId: 't', timezone: 'America/Sao_Paulo', updatedAt: 0 },
    resources: [
      { id: 'p1', kind: 'professional', name: 'Gi', category: null, active: true, futureAppointmentCount: 0, createdAt: 0, updatedAt: 0 },
    ],
    services: [
      svc({ id: 'a', name: 'Com profissional', professionalIds: ['p1'], bufferMinutes: 15, occupiedMinutes: 75 }),
      svc({ id: 'b', name: 'Sem ninguém', professionalIds: [] }),
      svc({ id: 'c', name: 'Antigo', active: false, professionalIds: ['p1'] }),
    ],
    weeklyWindows: [],
    blocks: [],
  } as unknown as ClinicConfigSnapshot

  it('mostra duração em linha, aviso só na exceção e esconde inativos até ligar a chave', () => {
    render(<ServicesList tenantId="t" snap={snap} />)
    // DEC-163: duração, profissional e sala numa linha; preço (+ badge) à direita numa coluna.
    expect(screen.getByText('60 min + 15 de intervalo · Gi')).toBeTruthy()
    expect(screen.getAllByText('Sem profissional')).toHaveLength(1)
    expect(screen.getByText('2 serviços ativos')).toBeTruthy()
    expect(screen.queryByText('Antigo')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Mostrar inativos (1)' }))
    expect(screen.getByText('Antigo')).toBeTruthy()
    expect(screen.getByText('Inativo')).toBeTruthy()
  })

  it('empilha preço e badge na coluna .clinic-service-meta', () => {
    render(<ServicesList tenantId="t" snap={snap} />)
    const badge = screen.getByText('Sem profissional')
    const meta = badge.closest('.clinic-service-meta')
    expect(meta).toBeTruthy()
    expect(meta?.querySelector('.clinic-service-price')).toBeTruthy()
  })
})

describe('ServiceForm — catálogo de variantes', () => {
  const zone = (id: string, name: string, audience: 'ambos' | 'feminino' | 'masculino') => ({
    id,
    name,
    durationMinutes: 15,
    priceCents: 5000,
    audience,
    active: true,
    sortOrder: 0,
  })

  it('grava variantSelection=uma ao escolher «Escolhe uma opção»', async () => {
    const upsertService = vi.fn(async () =>
      svc({
        variantKind: 'Tipo',
        variantKindPlural: 'Tipos',
        variantSelection: 'uma',
        zones: [zone('z1', 'Relaxante', 'ambos')],
      }),
    )
    const replaceServiceZones = vi.fn(async () =>
      svc({
        variantKind: 'Tipo',
        variantKindPlural: 'Tipos',
        variantSelection: 'uma',
        zones: [zone('z1', 'Relaxante', 'ambos')],
      }),
    )
    renderForm(
      svc({
        variantKind: 'Tipo',
        variantKindPlural: 'Tipos',
        variantSelection: 'varias',
        zones: [zone('z1', 'Relaxante', 'ambos')],
      }),
      { upsertService, replaceServiceZones } as unknown as Partial<PanelApi>,
    )
    fireEvent.click(screen.getByRole('radio', { name: /Uma opção/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(upsertService).toHaveBeenCalled())
    const body = (upsertService.mock.calls[0] as unknown[])[1] as Record<string, unknown>
    expect(body.variantSelection).toBe('uma')
  })

  it('reabre com «Escolhe uma opção» quando o serviço já está em uma', () => {
    renderForm(
      svc({
        variantKind: 'Tipo',
        variantKindPlural: 'Tipos',
        variantSelection: 'uma',
        zones: [zone('z1', 'Relaxante', 'ambos')],
      }),
      {},
    )
    // Modo uma: catálogo de variantes visível; combos (só em varias) ocultos.
    expect(screen.getByLabelText(/nome no singular/)).toBeTruthy()
    expect(screen.getByText('Relaxante')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Adicionar combo/i })).toBeNull()
    expect(screen.queryByText(/economia R\$/)).toBeNull()
  })

  it('mostra o erro DEC-149 quando a API recusa varias→uma com combos', async () => {
    const upsertService = vi.fn(async () => {
      throw new PanelApiError(
        400,
        'unknown',
        'Desative o combo «Buço + axila» antes de mudar para uma variante por atendimento.',
      )
    })
    renderForm(
      svc({
        variantKind: 'Zona',
        variantKindPlural: 'Zonas',
        variantSelection: 'varias',
        zones: [
          zone('z1', 'Axila', 'ambos'),
          zone('z2', 'Buço', 'feminino'),
        ],
        combos: [
          {
            id: 'c1',
            name: 'Buço + axila',
            priceCents: 7000,
            zoneIds: ['z1', 'z2'],
            active: true,
            sortOrder: 0,
          },
        ],
      }),
      { upsertService } as unknown as Partial<PanelApi>,
    )
    fireEvent.click(screen.getByRole('radio', { name: /Uma opção/ }))
    expect(screen.getByText(/ainda tem combo ativo/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() =>
      expect(screen.getByText(/Desative o combo «Buço \+ axila»/)).toBeTruthy(),
    )
    expect(screen.getByText(/continua aqui/)).toBeTruthy()
  })

  it('mostra singular e plural e grava o plural sugerido', async () => {
    const upsertService = vi.fn(async () => ({ id: 'svc_1' }))
    const replaceServiceZones = vi.fn(async () => [])
    renderForm(
      svc({ variantKind: 'Zona', zones: [zone('z1', 'Axila', 'ambos')] }),
      { upsertService, replaceServiceZones } as unknown as Partial<PanelApi>,
    )
    expect((screen.getByLabelText(/nome no singular/) as HTMLInputElement).value).toBe('Zona')
    expect((screen.getByLabelText(/nome no plural/) as HTMLInputElement).value).toBe('Zonas')

    fireEvent.change(screen.getByLabelText(/nome no singular/), { target: { value: 'Sessão' } })
    expect((screen.getByLabelText(/nome no plural/) as HTMLInputElement).value).toBe('Sessões')

    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(upsertService).toHaveBeenCalled())
    const body = (upsertService.mock.calls[0] as unknown[])[1] as Record<string, unknown>
    expect(body.variantKind).toBe('Sessão')
    expect(body.variantKindPlural).toBe('Sessões')
  })

  it('avisa quando o serviço é masculino e há variante só feminina', () => {
    renderForm(
      svc({
        audiencia: 'masculino',
        variantKind: 'Zona',
        zones: [zone('z1', 'Buço', 'feminino')],
      }),
      {},
    )
    expect(screen.getByText(/só para feminino/).textContent).toMatch(/só para feminino/)
  })

  it('não grava opção única quando o formato é com variantes e não há linha', () => {
    const upsertService = vi.fn()
    renderForm(svc({}), { upsertService } as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('radio', { name: /Várias juntas/ }))
    fireEvent.change(screen.getByRole('textbox', { name: /nome no singular/ }), {
      target: { value: 'Zona' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    expect(upsertService).not.toHaveBeenCalled()
    expect(screen.getByText(/Adicione ao menos uma opção/)).toBeTruthy()
  })

  it('com variantes e sinal, grava preço da linha null e preserva o espelho do sinal (DEC-180)', async () => {
    const upsertService = vi.fn(async () => ({ id: 'svc_1' }))
    const replaceServiceZones = vi.fn(async () => [])
    renderForm(
      svc({
        priceCents: 10_000,
        requiresSignal: true,
        signalKind: 'percent',
        signalPercent: 30,
        variantKind: 'Zona',
        variantKindPlural: 'Zonas',
        zones: [zone('z1', 'Axila', 'ambos')],
      }),
      { upsertService, replaceServiceZones } as unknown as Partial<PanelApi>,
    )
    // DEC-180: UI de sinal por serviço some; nota aponta para Recebimento.
    expect(screen.queryByRole('button', { name: /Sinal Pix/i })).toBeNull()
    expect(screen.getByText(/Sinal ativo nesta clínica/)).toBeTruthy()
    touchName()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(upsertService).toHaveBeenCalled())
    const body = (upsertService.mock.calls[0] as unknown[])[1] as Record<string, unknown>
    expect(body.priceCents).toBeNull()
    expect(body.requiresSignal).toBe(true)
    expect(body.signalPercent).toBe(30)
  })

  it('preço ilegível na linha recolhida aparece como sem preço', () => {
    renderForm(
      svc({ variantKind: 'Zona', zones: [zone('z1', 'Axila', 'ambos')] }),
      {},
    )
    fireEvent.click(screen.getByRole('button', { name: /Axila/ }))
    fireEvent.change(screen.getByRole('textbox', { name: /^Preço/ }), { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    expect(screen.getByText('15 min · sem preço')).toBeTruthy()
  })

  it('opção única esconde o catálogo e mostra duração e preço', () => {
    renderForm(svc({}), {})
    expect(screen.queryByLabelText(/nome no singular/)).toBeNull()
    expect(screen.getByText('Preço (opcional)')).toBeTruthy()
  })
})

describe('ServiceForm — alterações não salvas', () => {
  const here = '/c/t/clinica/servicos/svc_1'

  function atService() {
    window.history.replaceState(null, '', here)
  }

  function addZone(name: string) {
    fireEvent.click(screen.getByRole('radio', { name: /Várias juntas/ }))
    fireEvent.change(screen.getByRole('textbox', { name: /nome no singular/ }), {
      target: { value: 'Zona' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Adicionar zona' }), {
      target: { value: name },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
  }

  it('variante nova bloqueia a saída; continuar fica; sair sem salvar deixa', () => {
    atService()
    renderForm(svc({}), {})
    addZone('Axila')

    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }))
    const dialog = screen.getByRole('dialog', { name: 'Alterações não salvas' })
    expect(within(dialog).getByRole('button', { name: 'Continuar editando' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Sair sem salvar' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Gravar' })).toBeNull()
    expect(window.location.pathname).toBe(here)

    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar editando' }))
    expect(screen.queryByRole('dialog', { name: 'Alterações não salvas' })).toBeNull()
    expect(screen.getByText('Axila')).toBeTruthy()
    expect(window.location.pathname).toBe(here)

    act(() => {
      navigatePanel({ kind: 'area', area: 'agenda', tenantId: 't', section: 'dia' })
    })
    expect(screen.getByRole('dialog', { name: 'Alterações não salvas' })).toBeTruthy()
    expect(window.location.pathname).toBe(here)

    fireEvent.click(screen.getByRole('button', { name: 'Sair sem salvar' }))
    expect(screen.queryByRole('dialog', { name: 'Alterações não salvas' })).toBeNull()
    expect(window.location.pathname).toBe('/c/t/agenda')
  })

  it('variante removida e ainda não salva também bloqueia', () => {
    atService()
    renderForm(
      svc({
        variantKind: 'Zona',
        variantKindPlural: 'Zonas',
        zones: [
          {
            id: 'z1',
            name: 'Axila',
            durationMinutes: 15,
            priceCents: 5000,
            audience: 'ambos',
            active: true,
            sortOrder: 0,
          },
        ],
      }),
      {},
    )
    fireEvent.click(screen.getByRole('button', { name: /Axila/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Remover zona…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remover zona' }))
    act(() => {
      navigatePanel({
        kind: 'area',
        area: 'clinica',
        tenantId: 't',
        section: 'servico',
        entityId: 'outro',
      })
    })
    expect(screen.getByRole('dialog', { name: 'Alterações não salvas' })).toBeTruthy()
    expect(window.location.pathname).toBe(here)
    expect(screen.queryByRole('button', { name: /Axila/ })).toBeNull()
  })

  it('formulário limpo sai sem diálogo', () => {
    atService()
    renderForm(svc({}), {})
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(screen.queryByRole('dialog', { name: 'Alterações não salvas' })).toBeNull()
    expect(window.location.pathname).toBe('/c/t/clinica/servicos')

    cleanup()
    atService()
    renderForm(svc({}), {})
    act(() => {
      navigatePanel({ kind: 'area', area: 'agenda', tenantId: 't', section: 'dia' })
    })
    expect(screen.queryByRole('dialog', { name: 'Alterações não salvas' })).toBeNull()
    expect(window.location.pathname).toBe('/c/t/agenda')
  })

  it('fechar o painel com alterações pergunta e continuar mantém a ficha', () => {
    atService()
    render(
      <ClinicPanel
        title="Serviço"
        onClose={() =>
          navigatePanel({ kind: 'area', area: 'clinica', tenantId: 't', section: 'servicos' })
        }
      >
        <ServiceForm
          tenantId="t"
          entityId="svc_1"
          snap={
            {
              settings: { tenantId: 't', timezone: 'America/Sao_Paulo', updatedAt: 0 },
              resources: [],
              services: [svc({})],
              weeklyWindows: [],
              blocks: [],
            } as unknown as ClinicConfigSnapshot
          }
          api={{} as PanelApi}
          generation={1}
          onSaved={async () => {}}
        />
      </ClinicPanel>,
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome no catálogo' }), { target: { value: 'Com rascunho' } })
    fireEvent.click(screen.getByRole('button', { name: 'Fechar serviço' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    const dialog = screen.getByRole('dialog', { name: 'Alterações não salvas' })
    expect(window.location.pathname).toBe(here)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar editando' }))
    expect((screen.getByRole('textbox', { name: 'Nome no catálogo' }) as HTMLInputElement).value).toBe('Com rascunho')
    expect(window.location.pathname).toBe(here)
    fireEvent.click(screen.getByRole('button', { name: 'Fechar serviço' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sair sem salvar' }))
    expect(window.location.pathname).toBe('/c/t/clinica/servicos')
  })

  it('salvar com sucesso sai sem o diálogo', async () => {
    atService()
    const upsertService = vi.fn(async () => svc({ name: 'Novo nome' }))
    renderForm(svc({}), { upsertService, replaceServiceZones: vi.fn() } as Partial<PanelApi>)
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome no catálogo' }), { target: { value: 'Novo nome' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(upsertService).toHaveBeenCalled())
    expect(screen.queryByRole('dialog', { name: 'Alterações não salvas' })).toBeNull()
    expect(window.location.pathname).toBe('/c/t/clinica/servicos')
  })

  it('o voltar do navegador com a ficha suja pergunta e continuar fica', () => {
    atService()
    renderForm(svc({}), {})
    act(() => {
      navigatePanel({
        kind: 'area',
        area: 'clinica',
        tenantId: 't',
        section: 'servico',
        entityId: 'svc_1',
      })
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome no catálogo' }), { target: { value: 'Rascunho' } })
    act(() => {
      window.history.pushState(null, '', '/c/t/agenda')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByRole('dialog', { name: 'Alterações não salvas' })).toBeTruthy()
    expect(window.location.pathname).toBe(here)
    fireEvent.click(screen.getByRole('button', { name: 'Continuar editando' }))
    expect(window.location.pathname).toBe(here)
    expect((screen.getByRole('textbox', { name: 'Nome no catálogo' }) as HTMLInputElement).value).toBe('Rascunho')
    act(() => {
      window.history.pushState(null, '', '/c/t/agenda')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sair sem salvar' }))
    expect(window.location.pathname).toBe('/c/t/agenda')
  })

  it('pede confirmação do navegador só com a ficha suja', () => {
    atService()
    renderForm(svc({}), {})
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)

    fireEvent.change(screen.getByRole('textbox', { name: 'Nome no catálogo' }), { target: { value: 'Rascunho' } })
    const dirty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)
  })
})

describe('ServiceForm — combos de variantes (DEC-080)', () => {
  const zone = (id: string, name: string, priceCents: number, audience: 'ambos' | 'feminino' | 'masculino') => ({
    id,
    name,
    durationMinutes: 15,
    priceCents,
    audience,
    active: true,
    sortOrder: 0,
  })
  const base = () =>
    svc({
      variantKind: 'Zona',
      variantKindPlural: 'Zonas',
      zones: [
        zone('z1', 'Axila', 5000, 'ambos'),
        zone('z2', 'Buço', 3500, 'feminino'),
        zone('z3', 'Peitoral', 12000, 'masculino'),
      ],
      combos: [{ id: 'c1', name: 'Buço + axila', priceCents: 7000, zoneIds: ['z1', 'z2'], active: true, sortOrder: 0 }],
    })

  it('mostra o combo com a economia e grava o preço novo com as variantes', async () => {
    const upsertService = vi.fn(async () => ({ id: 'svc_1' }))
    const replaceServiceZones = vi.fn(async () => base())
    const replaceServiceCombos = vi.fn(async () => base())
    renderForm(base(), { upsertService, replaceServiceZones, replaceServiceCombos } as unknown as Partial<PanelApi>)

    expect(screen.getByText('Buço + axila')).toBeTruthy()
    expect(screen.getByText(/economia R\$\s?15,00/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Buço \+ axila/ }))
    // Máscara BR: dígitos = centavos → «6500» → R$ 65,00
    fireEvent.change(screen.getByRole('textbox', { name: 'Preço do combo' }), { target: { value: '6500' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))

    await waitFor(() => expect(replaceServiceCombos).toHaveBeenCalled())
    const sent = (replaceServiceCombos.mock.calls[0] as unknown[])[2] as Array<Record<string, unknown>>
    expect(sent).toMatchObject([{ id: 'c1', name: 'Buço + axila', priceCents: 6_500, zoneIds: ['z1', 'z2'] }])
  })

  it('filtra chips por «Para quem» e tira zonas incompatíveis ao trocar', () => {
    renderForm(base(), {})
    fireEvent.click(screen.getByRole('button', { name: /Buço \+ axila/ }))
    // DEC-377 (2): o «Para quem» do combo é o Segmented (radiogroup), com a nota por baixo.
    const comboField = screen.getByText('Mostra zonas femininas e «Todos». Masculino fica de fora.').closest(
      '.vc-combo-gender',
    ) as HTMLElement
    expect(comboField).toBeTruthy()
    const comboGender = within(comboField).getByRole('radiogroup', { name: 'Para quem' })
    expect(within(comboGender).getByRole('radio', { name: 'Feminino' })).toBeTruthy()
    const chips = screen.getByRole('group', { name: /O que entra no combo/ })
    expect(within(chips).queryByRole('button', { name: /^Peitoral/ })).toBeNull()
    expect(within(chips).getByRole('button', { name: /^Buço/ })).toBeTruthy()
    expect(within(chips).getByRole('button', { name: /Axila/ })).toBeTruthy()

    fireEvent.click(within(comboGender).getByRole('radio', { name: 'Masculino' }))
    expect(screen.getByText(/Saíram as zonas que não servem neste gênero/)).toBeTruthy()
    const chipsAfter = screen.getByRole('group', { name: /O que entra no combo/ })
    expect(within(chipsAfter).queryByRole('button', { name: /^Buço/ })).toBeNull()
    expect(within(chipsAfter).getByRole('button', { name: /^Peitoral/ })).toBeTruthy()
    expect(within(chipsAfter).getByRole('button', { name: /Axila/ })).toBeTruthy()
  })

  it('variante inativa não é escolha nova; a que já está no combo é nomeada e sai com um toque', () => {
    // Caso da produção: buço feminino em uso, buço masculino inativo e sem preço,
    // dentro de um combo masculino.
    const offBuco = { ...zone('z4', 'Buço', 0, 'masculino'), priceCents: null, active: false }
    renderForm(
      svc({
        variantKind: 'Zona',
        variantKindPlural: 'Zonas',
        zones: [
          zone('z1', 'Axila', 5000, 'ambos'),
          zone('z2', 'Buço', 3500, 'feminino'),
          zone('z3', 'Peitoral', 12000, 'masculino'),
          offBuco,
        ],
        combos: [
          { id: 'c1', name: 'Corpo', priceCents: 15000, zoneIds: ['z1', 'z3', 'z4'], active: true, sortOrder: 0 },
          { id: 'c2', name: 'Peito', priceCents: 15000, zoneIds: ['z1', 'z3'], active: true, sortOrder: 1 },
        ],
      }),
      {},
    )
    expect(screen.getByText(/Fora de uso: Buço \(masc\.\)/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /^Corpo/ }))
    const chips = screen.getByRole('group', { name: /O que entra no combo/ })
    const off = within(chips).getByRole('button', { name: /^Buço.*fora de uso/ })
    fireEvent.click(off)
    expect(within(chips).queryByRole('button', { name: /^Buço/ })).toBeNull()
    expect(screen.queryByText(/Fora de uso: Buço/)).toBeNull()
    expect(screen.getByText(/R\$\s?170,00/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pronto' }))

    // Noutro combo masculino o buço inativo nem aparece como escolha.
    fireEvent.click(screen.getByRole('button', { name: /^Peito/ }))
    const chipsOther = screen.getByRole('group', { name: /O que entra no combo/ })
    expect(within(chipsOther).queryByRole('button', { name: /^Buço/ })).toBeNull()
    expect(within(chipsOther).getByRole('button', { name: /^Peitoral/ })).toBeTruthy()
  })

  it('avisa quando o combo não sai mais barato que a soma', () => {
    renderForm(base(), {})
    fireEvent.click(screen.getByRole('button', { name: /Buço \+ axila/ }))
    // Soma das variantes = R$ 85,00; «8500» → R$ 85,00 (sem economia)
    fireEvent.change(screen.getByRole('textbox', { name: 'Preço do combo' }), {
      target: { value: '8500' },
    })
    expect(screen.getByText(/não sai mais barato/)).toBeTruthy()
  })

  it('combo sem preço não grava; nome vazio sugere as zonas ao salvar', async () => {
    const upsertService = vi.fn()
    renderForm(base(), { upsertService } as unknown as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: /Buço \+ axila/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Preço do combo' }), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    expect(upsertService).not.toHaveBeenCalled()
    expect(screen.getByText(/Defina o preço de cada combo/)).toBeTruthy()
  })

  it('nome vazio no Pronto/salvar usa sugestão das zonas', async () => {
    const upsertService = vi.fn(async () => ({ id: 'svc_1' }))
    const replaceServiceZones = vi.fn(async () => base())
    const replaceServiceCombos = vi.fn(async () => base())
    renderForm(base(), { upsertService, replaceServiceZones, replaceServiceCombos } as unknown as Partial<PanelApi>)

    fireEvent.click(screen.getByRole('button', { name: /Buço \+ axila/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome do combo' }), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Pronto' }))
    // zoneKeys = [Axila, Buço] → «Axila + Buço»
    expect(screen.getByRole('button', { name: /Axila \+ Buço/ })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(replaceServiceCombos).toHaveBeenCalled())
    const sent = (replaceServiceCombos.mock.calls[0] as unknown[])[2] as Array<Record<string, unknown>>
    expect(sent[0]?.name).toBe('Axila + Buço')
  })
})

describe('ServiceForm — variantes: folha, lote e prontidão', () => {
  function withTwoZones() {
    return svc({
      variantKind: 'Zona',
      variantKindPlural: 'Zonas',
      zones: [
        { id: 'z1', name: 'Axila', durationMinutes: 15, priceCents: 5_000, audience: 'ambos', active: true, sortOrder: 0 },
        { id: 'z2', name: 'Buço', durationMinutes: 15, priceCents: 5_000, audience: 'ambos', active: true, sortOrder: 1 },
      ],
    })
  }

  it('resume durações e preços iguais e aplica «Mudar todos…»', () => {
    renderForm(withTwoZones(), {})
    expect(screen.getByText(/Todas com/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mudar todos…' }))
    const all = screen.getByRole('textbox', { name: 'Duração de todas (min)' })
    fireEvent.change(all, { target: { value: '30' } })
    fireEvent.blur(all)
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar a todas' }))
    expect(screen.getAllByText(/^30 min/).length).toBeGreaterThanOrEqual(2)
  })

  it('a duração aparece uma vez na folha e só entra com «Aplicar»', () => {
    renderForm(withTwoZones(), {})
    fireEvent.click(screen.getByRole('button', { name: /Axila/ }))
    expect(screen.queryByRole('button', { name: '45 min' })).toBeNull()
    const minutes = screen.getByRole('textbox', { name: /^Minutos/ })
    fireEvent.change(minutes, { target: { value: '45' } })
    fireEvent.blur(minutes)
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByText(/^45 min/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Axila/ }))
    const again = screen.getByRole('textbox', { name: /^Minutos/ })
    fireEvent.change(again, { target: { value: '45' } })
    fireEvent.blur(again)
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    expect(screen.getByText(/^45 min/)).toBeTruthy()
    expect(screen.getByText('Alterações por salvar')).toBeTruthy()
  })

  it('«Pronto para atender» avisa opção sem preço', () => {
    const f = withTwoZones()
    f.zones![0]!.priceCents = null
    renderForm(f, {})
    expect(screen.getByText(/1 opção sem preço/)).toBeTruthy()
  })

  it('«Pronto para atender» marca preço opcional na linha sem inventar sucesso', () => {
    renderForm(svc({ priceCents: null, roomRequirement: { mode: 'none' } }), {})
    expect(screen.getByText('Preço em aberto (opcional).')).toBeTruthy()
    expect(screen.queryByText('Preço e duração definidos.')).toBeNull()
  })

  it('«Pronto para atender» avisa preço em falta com sinal percentual', () => {
    renderForm(
      svc({
        priceCents: null,
        requiresSignal: true,
        signalKind: 'percent',
        signalPercent: 30,
        roomRequirement: { mode: 'none' },
      }),
      {},
    )
    expect(screen.getByText('Falta o preço para o sinal percentual.')).toBeTruthy()
    expect(screen.queryByText('Preço e duração definidos.')).toBeNull()
    expect(screen.queryByText('Preço em aberto (opcional).')).toBeNull()
  })

  it('«Pronto para atender» confirma preço e duração quando a linha tem preço', () => {
    renderForm(svc({ priceCents: 12_000, roomRequirement: { mode: 'none' } }), {})
    expect(screen.getByText('Preço e duração definidos.')).toBeTruthy()
  })

  it('«Quem faz» não lista profissional inactiva nem chip «(inativa)»', () => {
    const mixed: ClinicConfigSnapshot['resources'] = [
      {
        id: 'p-on',
        kind: 'professional',
        name: 'Thaís',
        category: null,
        active: true,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'p-off',
        kind: 'professional',
        name: 'Gi',
        category: null,
        active: false,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'p-off-2',
        kind: 'professional',
        name: 'Samua',
        category: null,
        active: false,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
    ]
    renderForm(
      svc({
        professionalIds: ['p-on', 'p-off', 'p-off-2'],
        priceCents: 12_000,
        roomRequirement: { mode: 'none' },
      }),
      {},
      mixed,
    )
    const who = screen.getByRole('group', { name: 'Quem faz este serviço' })
    expect(within(who).getByRole('button', { name: 'Thaís' })).toBeTruthy()
    expect(within(who).queryByRole('button', { name: 'Gi' })).toBeNull()
    expect(within(who).queryByRole('button', { name: 'Samua' })).toBeNull()
    expect(within(who).queryByText(/inativa/i)).toBeNull()
    expect(screen.getByText('1 profissional')).toBeTruthy()
  })

  it('ao abrir a ficha, ids inativos saem da seleção; salvar grava só ativas', async () => {
    const upsertService = vi.fn(async () => svc({}))
    const mixed: ClinicConfigSnapshot['resources'] = [
      {
        id: 'p-on',
        kind: 'professional',
        name: 'Thaís',
        category: null,
        active: true,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'p-off',
        kind: 'professional',
        name: 'Gi',
        category: null,
        active: false,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
    ]
    renderForm(
      svc({
        professionalIds: ['p-on', 'p-off'],
        priceCents: 12_000,
        roomRequirement: { mode: 'none' },
      }),
      { upsertService },
      mixed,
    )
    // Abrir já remove inativas do rascunho (baseline = só ativas); Salvar limpa a ligação.
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() =>
      expect(upsertService).toHaveBeenCalledWith(
        't',
        expect.objectContaining({ professionalIds: ['p-on'] }),
        expect.anything(),
      ),
    )
  })

  it('só inativas ligadas: «Quem faz» vazio e aviso de ninguém escolhida', () => {
    const inactive: ClinicConfigSnapshot['resources'] = [
      {
        id: 'p-off',
        kind: 'professional',
        name: 'Gi',
        category: null,
        active: false,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
    ]
    renderForm(
      svc({
        professionalIds: ['p-off'],
        priceCents: 12_000,
        roomRequirement: { mode: 'none' },
      }),
      {},
      inactive,
    )
    const who = screen.getByRole('group', { name: 'Quem faz este serviço' })
    expect(within(who).queryByRole('button')).toBeNull()
    expect(screen.getByText('Nenhuma profissional escolhida: ninguém recebe este serviço.')).toBeTruthy()
    expect(screen.queryByText('1 profissional')).toBeNull()
  })

  it('«Pronto para atender» conta só profissionais ativas ligadas', () => {
    const mixed: ClinicConfigSnapshot['resources'] = [
      {
        id: 'p-on',
        kind: 'professional',
        name: 'Thaís',
        category: null,
        active: true,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'p-off',
        kind: 'professional',
        name: 'Gi',
        category: null,
        active: false,
        futureAppointmentCount: 0,
        createdAt: 0,
        updatedAt: 0,
      },
    ]
    renderForm(
      svc({
        professionalIds: ['p-on', 'p-off'],
        priceCents: 12_000,
        roomRequirement: { mode: 'none' },
      }),
      {},
      mixed,
    )
    expect(screen.getByText('1 profissional')).toBeTruthy()
    expect(screen.queryByText('2 profissionais')).toBeNull()
  })
})

describe('ServiceForm — layout do painel (overflow horizontal)', () => {
  it('CSS do corpo do painel/folha e dos cartões de formato evita rolagem horizontal', () => {
    const css = readFileSync(join(__dirname, '../../../ui/panel.css'), 'utf8')
    expect(css).toMatch(
      /\.clinic-panel-body\s*\{[^}]*overflow-x:\s*clip[^}]*overflow-y:\s*auto/s,
    )
    expect(css).toMatch(
      /\.clinic-sheet-body\s*\{[^}]*overflow-x:\s*clip[^}]*overflow-y:\s*auto/s,
    )
    expect(css).toMatch(/\.clinic-footer-sticky\s*\{[^}]*margin:\s*0;/s)
    expect(css).not.toMatch(
      /\.clinic-footer-sticky\s*\{[^}]*margin:\s*0\s+calc\(var\(--space-4\)\s*\*\s*-1\)/s,
    )
    // M-64 Opção A: teclado aberto (data-keyboard=open) esconde o rodapé sticky.
    expect(css).toMatch(
      /:root\[data-keyboard=['"]open['"]\]\s*\.clinic-footer-sticky\s*,\s*:root\[data-keyboard=['"]open['"]\]\s*\.kn-footer\s*\{[^}]*display:\s*none/s,
    )
    // Ficha com rolagem própria; o «Salvar» é a barra fixa no fim da rolagem (DEC-377 (3)).
    expect(css).toMatch(/\.clinic-form--dock\s*\{[^}]*height:\s*100%/s)
    expect(css).toMatch(/\.clinic-form-scroll\s*\{[^}]*overflow-y:\s*auto/s)
    // Shell pregado ao viewport — evita barra inferior a meio do ecrã.
    expect(css).toMatch(/\.panel-app\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0/s)
    expect(css).toMatch(
      /:root\[data-keyboard=['"]open['"]\]\s*\.panel-app\s*\{[^}]*height:\s*var\(--panel-vvh\)/s,
    )
    expect(css).toMatch(/\.panel-sticky-clearance\s*\{[^}]*height:\s*var\(--panel-sticky-clearance\)/s)
    expect(css).toMatch(/\.svc-format-item\s*\{[^}]*position:\s*relative/s)
    expect(css).toMatch(/\.svc-format-item\s*\{[^}]*min-width:\s*0/s)
  })

  it('DEC-377 (3): o «Salvar» da ficha é a barra fixa, só com mudanças, e «Descartar» repõe', () => {
    renderForm(svc({ name: 'Massagem' }), {})
    expect(screen.queryByRole('button', { name: 'Salvar serviço' })).toBeNull()
    const nameField = screen.getByRole('textbox', { name: 'Nome no catálogo' }) as HTMLInputElement
    fireEvent.change(nameField, { target: { value: 'Massagem relaxante' } })
    const save = screen.getByRole('button', { name: 'Salvar serviço' })
    const bar = save.closest('.hours-savebar')
    expect(bar).toBeTruthy()
    expect(bar?.closest('.clinic-form-scroll')).toBeTruthy()
    expect(screen.getByText('Alterações por salvar')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }))
    expect(screen.queryByRole('button', { name: 'Salvar serviço' })).toBeNull()
    expect((screen.getByRole('textbox', { name: 'Nome no catálogo' }) as HTMLInputElement).value).toBe(
      'Massagem',
    )
  })

  it('mostra o título e os três cartões de formato sem cortar o texto', () => {
    renderForm(
      svc({
        name: 'Massagem',
        variantKind: 'Tipo',
        variantKindPlural: 'Tipos',
        variantSelection: 'uma',
        zones: [
          {
            id: 'z1',
            name: 'Relaxante',
            durationMinutes: 60,
            priceCents: 18_000,
            audience: 'ambos',
            active: true,
            sortOrder: 0,
          },
        ],
      }),
      {},
    )
    expect(screen.getByRole('heading', { name: 'Como o cliente escolhe' }).textContent).toBe(
      'Como o cliente escolhe',
    )
    const group = screen.getByRole('radiogroup', { name: 'Como o cliente escolhe' })
    const copy = group.textContent ?? ''
    expect(copy).toContain('Só um')
    expect(copy).toContain('Uma opção')
    expect(copy).toContain('Várias juntas')
    expect(copy).not.toMatch(/\bno o cliente escolhe\b/)
    const uma = within(group).getByRole('radio', { name: /Uma opção/ })
    expect(uma.getAttribute('aria-checked')).toBe('true')
  })
})

describe('ServiceForm — opções agrupadas e palavras (DEC-176)', () => {
  const z = (
    id: string,
    name: string,
    audience: 'ambos' | 'feminino' | 'masculino',
    over: Partial<{ durationMinutes: number; priceCents: number | null; synonyms: string[] }> = {},
  ) => ({
    id,
    name,
    durationMinutes: 10,
    priceCents: 5_000,
    audience,
    active: true,
    sortOrder: 0,
    synonyms: [] as string[],
    ...over,
  })

  function depilacao(over: Partial<ClinicService> = {}) {
    return svc({
      name: 'Depilação',
      bufferMinutes: 15,
      variantKind: 'Zona',
      variantKindPlural: 'Zonas',
      variantSelection: 'varias',
      zones: [
        z('z1', 'Axila', 'feminino', { synonyms: ['sovaco'] }),
        z('z2', 'Axila', 'masculino', { priceCents: 6_000, synonyms: ['sovaco'] }),
        z('z3', 'Pernas', 'feminino', { durationMinutes: 20, priceCents: 12_000 }),
      ],
      ...over,
    })
  }

  it('mostra uma linha por nome, com tempo e preço de cada público e os sinônimos', () => {
    renderForm(depilacao(), {})
    const list = screen.getByRole('list', { name: 'Zonas' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('Fem. 10 min · R$ 50,00; Masc. 10 min · R$ 60,00')).toBeTruthy()
    expect(screen.getByText('Só fem. 20 min · R$ 120,00')).toBeTruthy()
    expect(screen.getByText('Também: sovaco')).toBeTruthy()
    expect(screen.getByText('Sem sinônimos')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Zonas · 2' })).toBeTruthy()
  })

  it('sinônimos e nome da opção gravam em todas as variantes do grupo', async () => {
    const upsertService = vi.fn(async () => depilacao())
    const replaceServiceZones = vi.fn(async () => depilacao())
    renderForm(depilacao(), { upsertService, replaceServiceZones } as unknown as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Editar Axila' }))
    const sheetField = screen.getAllByRole('textbox', { name: 'Também chamam de' }).at(-1)!
    fireEvent.change(sheetField, { target: { value: 'axilas' } })
    fireEvent.keyDown(sheetField, { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(replaceServiceZones).toHaveBeenCalled())
    const sent = (replaceServiceZones.mock.calls[0] as unknown[])[2] as Array<Record<string, unknown>>
    expect(sent.slice(0, 2)).toMatchObject([
      { id: 'z1', name: 'Axila', audience: 'feminino', synonyms: ['sovaco', 'axilas'] },
      { id: 'z2', name: 'Axila', audience: 'masculino', synonyms: ['sovaco', 'axilas'] },
    ])
  })

  it('explicação para a IA: comum + override opcional por género (DEC-189)', async () => {
    const upsertService = vi.fn(async () => depilacao())
    const replaceServiceZones = vi.fn(async () => depilacao())
    renderForm(
      depilacao({
        zones: [
          z('z1', 'Axila', 'feminino', { synonyms: ['sovaco'] }),
          z('z2', 'Axila', 'masculino', { priceCents: 6_000, synonyms: ['sovaco'] }),
        ],
      }),
      { upsertService, replaceServiceZones } as unknown as Partial<PanelApi>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Editar Axila' }))
    const common = screen.getByRole('textbox', { name: 'Explicação para a IA' })
    fireEvent.change(common, { target: { value: 'Axila com cera.' } })
    const femOnly = screen.getByRole('textbox', { name: /Só feminino/i })
    fireEvent.change(femOnly, { target: { value: 'Inclui a dobra feminina.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(replaceServiceZones).toHaveBeenCalled())
    const sent = (replaceServiceZones.mock.calls[0] as unknown[])[2] as Array<Record<string, unknown>>
    expect(sent).toMatchObject([
      {
        id: 'z1',
        audience: 'feminino',
        clientExplanation: 'Axila com cera.',
        clientExplanationAudience: 'Inclui a dobra feminina.',
      },
      {
        id: 'z2',
        audience: 'masculino',
        clientExplanation: 'Axila com cera.',
        clientExplanationAudience: null,
      },
    ])
  })

  it('desmarcar um público gravado deixa a variante inativa; marcar cria a que falta', async () => {
    const upsertService = vi.fn(async () => depilacao())
    const replaceServiceZones = vi.fn(async () => depilacao())
    renderForm(depilacao(), { upsertService, replaceServiceZones } as unknown as Partial<PanelApi>)
    fireEvent.click(screen.getByRole('button', { name: 'Editar Axila' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Masculino' }))
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Editar Pernas' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Masculino' }))
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(replaceServiceZones).toHaveBeenCalled())
    const sent = (replaceServiceZones.mock.calls[0] as unknown[])[2] as Array<Record<string, unknown>>
    expect(sent).toHaveLength(4)
    expect(sent[1]).toMatchObject({ id: 'z2', active: false })
    expect(sent[3]).toMatchObject({ id: undefined, name: 'Pernas', audience: 'masculino', durationMinutes: 20 })
  })

  it('não deixa adicionar um nome que já está na lista', () => {
    renderForm(depilacao(), {})
    fireEvent.change(screen.getByRole('textbox', { name: 'Adicionar zona' }), { target: { value: 'axila' } })
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }))
    expect(screen.getByText(/«Axila» já está na lista/)).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Zonas' })).getAllByRole('listitem')).toHaveLength(2)
  })

  it('avisa quando singular e plural são iguais e corrige com um toque', () => {
    renderForm(depilacao({ variantKind: 'Zonas', variantKindPlural: 'Zonas' }), {})
    expect(screen.getByText(/«Zonas» nos dois dá «1 zonas»/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Usar «Zona»' }))
    expect((screen.getByLabelText(/nome no singular/) as HTMLInputElement).value).toBe('Zona')
    expect(screen.queryByText(/nos dois dá/)).toBeNull()
  })

  it('público em conflito: aviso junto de «Para quem» e «Usar «Qualquer»» grava qualquer', async () => {
    const upsertService = vi.fn(async () => depilacao())
    const replaceServiceZones = vi.fn(async () => depilacao())
    renderForm(depilacao({ audiencia: 'masculino' }), {
      upsertService,
      replaceServiceZones,
    } as unknown as Partial<PanelApi>)
    expect(screen.getByText(/2 zonas são só para feminino/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Usar «Qualquer»' }))
    expect(screen.queryByText(/só para feminino/)).toBeNull()
    const qualquer = within(screen.getByRole('radiogroup', { name: 'Para quem' })).getByRole('radio', {
      name: 'Qualquer',
    })
    expect(qualquer.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(upsertService).toHaveBeenCalled())
    expect((upsertService.mock.calls[0] as unknown[])[1]).toMatchObject({ audiencia: 'qualquer' })
  })

  it('«Como fica na agenda» soma as opções escolhidas, não a duração da linha', () => {
    renderForm(depilacao(), {})
    const hint = screen.getByRole('status', { name: 'Como fica na agenda' }).textContent ?? ''
    expect(hint).toContain('Ocupa a soma das zonas escolhidas + 15 min de intervalo, uma vez')
    expect(hint).toContain('Ex.: Axila + Pernas = 45 min')
    expect(hint).not.toContain('75')

    cleanup()
    renderForm(depilacao({ variantSelection: 'uma' }), {})
    const uma = screen.getByRole('status', { name: 'Como fica na agenda' }).textContent ?? ''
    expect(uma).toContain('Ocupa o tempo da zona escolhida + 15 min de intervalo. Ex.: Axila = 25 min')
    expect(screen.getByText('O cliente escolhe uma por visita.')).toBeTruthy()
    expect(screen.queryByText(/não se mistura feminino com masculino/)).toBeNull()
  })

  it('recusa um sinônimo que já está noutro serviço antes de gravar', () => {
    const snap = {
      settings: { tenantId: 't', timezone: 'America/Sao_Paulo', updatedAt: 0 },
      resources: [],
      services: [
        depilacao(),
        svc({
          id: 'svc_2',
          name: 'Massagem',
          variantKind: 'Tipo',
          variantKindPlural: 'Tipos',
          zones: [z('m1', 'Relaxante', 'ambos', { synonyms: ['pernas cansadas'] })],
        }),
      ],
      weeklyWindows: [],
      blocks: [],
    } as unknown as ClinicConfigSnapshot
    render(
      <ServiceForm tenantId="t" entityId="svc_1" snap={snap} api={{} as PanelApi} generation={1} onSaved={async () => {}} />,
    )
    const field = screen.getAllByRole('textbox', { name: 'Também chamam de' })[0]!
    fireEvent.change(field, { target: { value: 'Pernas cansadas' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(screen.getByText(/«Pernas cansadas» já está em Massagem › Relaxante/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Editar Axila' }))
    const inSheet = screen.getAllByRole('textbox', { name: 'Também chamam de' }).at(-1)!
    fireEvent.change(inSheet, { target: { value: 'pernas' } })
    fireEvent.keyDown(inSheet, { key: 'Enter' })
    expect(screen.getByText(/«pernas» já está em Depilação › Pernas/)).toBeTruthy()
  })

  it('«peito» vs zona «Peito»: bloqueia o add com erro inline e não chama o PUT', async () => {
    const replaceServiceZones = vi.fn(async () => depilacao())
    const upsertService = vi.fn(async () => depilacao())
    renderForm(
      depilacao({
        zones: [
          z('z_combo', 'peito e abdômen', 'ambos', {
            synonyms: ['abdominal', 'barriga'],
            durationMinutes: 25,
            priceCents: 15_000,
          }),
          z('z_peito', 'Peito', 'ambos', { durationMinutes: 10, priceCents: 5_000 }),
        ],
      }),
      { upsertService, replaceServiceZones } as unknown as Partial<PanelApi>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Editar peito e abdômen' }))
    const inSheet = screen.getAllByRole('textbox', { name: 'Também chamam de' }).at(-1)!
    fireEvent.change(inSheet, { target: { value: 'peito' } })
    fireEvent.keyDown(inSheet, { key: 'Enter' })
    expect(screen.getByRole('alert').textContent).toMatch(
      /«peito» já está em Depilação › Peito/,
    )
    // A palavra não entrou na lista; Aplicar / Salvar não disparam o PUT.
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    expect(screen.queryByRole('button', { name: 'Salvar serviço' })).toBeNull()
    touchName()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() => expect(upsertService).toHaveBeenCalled())
    expect(replaceServiceZones).toHaveBeenCalled()
    const sent = (replaceServiceZones.mock.calls[0] as unknown[])[2] as Array<{
      name: string
      synonyms: string[]
    }>
    const combo = sent.find((row) => row.name === 'peito e abdômen')
    expect(combo?.synonyms).toEqual(['abdominal', 'barriga'])
    expect(combo?.synonyms).not.toContain('peito')
  })

  it('acentos: «Abdômen» não entra se a lista já tem «abdomen»', () => {
    renderForm(
      depilacao({
        zones: [
          z('z1', 'peito e abdômen', 'ambos', { synonyms: ['abdomen'] }),
          z('z2', 'Peito', 'ambos'),
        ],
      }),
      {},
    )
    fireEvent.click(screen.getByRole('button', { name: 'Editar peito e abdômen' }))
    const inSheet = screen.getAllByRole('textbox', { name: 'Também chamam de' }).at(-1)!
    fireEvent.change(inSheet, { target: { value: 'Abdômen' } })
    fireEvent.keyDown(inSheet, { key: 'Enter' })
    expect(screen.getByRole('alert').textContent).toMatch(/já está na lista/)
  })

  it('Salvar bloqueia sinônimo já colidente no rascunho sem chamar o PUT zones', async () => {
    const replaceServiceZones = vi.fn(async () => depilacao())
    const upsertService = vi.fn(async () => depilacao())
    // Rascunho já traz a colisão (ex.: veio de estado antigo); o add pode ter falhado
    // noutro sítio, mas o Salvar não pode depender só do 400.
    renderForm(
      depilacao({
        zones: [
          z('z_combo', 'peito e abdômen', 'ambos', {
            synonyms: ['abdominal', 'peito', 'barriga'],
          }),
          z('z_peito', 'Peito', 'ambos'),
        ],
      }),
      { upsertService, replaceServiceZones } as unknown as Partial<PanelApi>,
    )
    // O nome entra na frase do erro: suja o rascunho por outro campo.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Serviço ativo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(
        /«peito» em «peito e abdômen» já está em Depilação › Peito/,
      ),
    )
    expect(replaceServiceZones).not.toHaveBeenCalled()
    expect(upsertService).not.toHaveBeenCalled()
  })
})
