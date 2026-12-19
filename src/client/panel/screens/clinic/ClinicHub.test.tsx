import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ClinicConfigSnapshot } from '../../api'
import { ClinicHub } from './ClinicHub'
import { templateStatus, templateTitle } from './whatsapp/format'

afterEach(cleanup)

function snap(over: {
  missing: string[]
  services?: number
  professionals?: number
  rooms?: number
}): ClinicConfigSnapshot {
  return {
    readiness: {
      agendaConfigured: over.missing.length === 0,
      schedulingAllowed: over.missing.length === 0,
      missing: over.missing,
      counts: {
        servicesActive: over.services ?? 0,
        professionalsActive: over.professionals ?? 0,
        roomsActive: over.rooms ?? 0,
      },
    },
  } as unknown as ClinicConfigSnapshot
}

describe('ClinicHub — progresso', () => {
  it('conta as 4 etapas (salas só quando um serviço as pede), na ordem de dependência, e diz qual é a próxima', () => {
    render(
      <ClinicHub
        tenantId="clinic-demo-a"
        snap={snap({
          missing: ['weekly_availability', 'whatsapp'],
          services: 3,
          professionals: 1,
          rooms: 1,
        })}
      />,
    )
    // Ninguém tem expediente: falta o horário e a profissional ainda não atende.
    expect(screen.getByText(/Faltam 3 passos para atender/)).toBeTruthy()
    // DEC-385: um só caminho; o passo de agora traz o porquê e o botão, sem cartão nem barra por cima.
    expect(screen.queryByText(/etapas prontas/)).toBeNull()
    expect(screen.queryByText(/Agora · passo/)).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.queryByText('O caminho')).toBeNull()
    const now = document.querySelector('.hub-path li[data-now]')!
    expect(now.textContent).toContain('1 · Horário da clínica')
    expect(within(now as HTMLElement).getByRole('button', { name: 'Definir horário' })).toBeTruthy()
  })

  it('a lista de passos segue a ordem horário → salas → profissionais → serviços', () => {
    // «O caminho» só aparece com 2 ou mais passos em falta (DEC-163).
    render(
      <ClinicHub
        tenantId="clinic-demo-a"
        snap={snap({
          missing: ['whatsapp'],
          services: 0,
          professionals: 1,
          rooms: 1,
        })}
      />,
    )
    const names = screen
      .getAllByRole('button')
      .map((b) => b.textContent ?? '')
      .filter((t) => /^[1-4] ·/.test(t))
      .map((t) => t.slice(0, 3))
    expect(names).toEqual(['1 ·', '2 ·', '3 ·', '4 ·'])
  })

  it('tudo pronto: sem barra, com aviso verde', () => {
    render(
      <ClinicHub
        tenantId="clinic-demo-a"
        snap={snap({ missing: [], services: 2, professionals: 1, rooms: 1 })}
      />,
    )
    expect(screen.getByText('Pronta para atender')).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getByText('Agenda e WhatsApp configurados.')).toBeTruthy()
    expect(screen.getByText('Quando atende')).toBeTruthy()
    expect(screen.getByText('Quem e onde')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Assistente/ })).toBeTruthy()
  })

  it('marca «Falta» só onde falta e «Pronto» só para leitor de tela onde está pronto', () => {
    render(
      <ClinicHub
        tenantId="clinic-demo-a"
        snap={snap({
          missing: ['whatsapp'],
          services: 3,
          professionals: 1,
          rooms: 1,
        })}
      />,
    )
    // DEC-163: com um só passo em falta, a clínica está em uso — faixa de uma linha e índice.
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getByText('Falta conectar o WhatsApp')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Conectar' })).toBeTruthy()
    // O WhatsApp em falta já está na faixa; os quadros não repetem o selo «Falta».
    expect(screen.queryByText('Falta')).toBeNull()
    expect(screen.getByRole('button', { name: /Não conectado\s*WhatsApp/ })).toBeTruthy()
    expect(screen.getByText('Quem e onde')).toBeTruthy()
  })

  it('mostra o valor atual em cada quadro (DEC-163, DEC-275(b))', () => {
    const base = snap({
      missing: ['whatsapp'],
      services: 2,
      professionals: 2,
      rooms: 1,
    })
    render(
      <ClinicHub
        tenantId="clinic-demo-a"
        snap={{
          ...base,
          settings: {
            aiAssistEnabled: false,
          } as ClinicConfigSnapshot['settings'],
          resources: [
            {
              id: 'p1',
              kind: 'professional',
              name: 'Ana Fictícia',
              active: true,
            },
            {
              id: 'p2',
              kind: 'professional',
              name: 'Bia Fictícia',
              active: true,
            },
            { id: 'r1', kind: 'room', name: 'Sala Fictícia', active: true },
          ] as unknown as ClinicConfigSnapshot['resources'],
          services: [
            {
              id: 's1',
              name: 'A',
              active: true,
              priceCents: 15000,
              professionalIds: ['p1'],
              roomRequirement: { mode: 'none' },
            },
            {
              id: 's2',
              name: 'B',
              active: true,
              priceCents: 48000,
              professionalIds: ['p2'],
              roomRequirement: { mode: 'none' },
            },
          ] as unknown as ClinicConfigSnapshot['services'],
        }}
      />,
    )
    expect(screen.getByText('Ana Fictícia e Bia Fictícia')).toBeTruthy()
    expect(screen.getByText('Sala Fictícia')).toBeTruthy()
    expect(screen.getByText(/De R\$\s?150,00 a R\$\s?480,00/)).toBeTruthy()
    expect(screen.getByText('2 prontos')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Desligado\s*Assistente/ })).toBeTruthy()
  })

  it('um só estado no topo: pronta, com o serviço por resolver e a ação (DEC-275(a))', () => {
    const base = snap({ missing: [], services: 2, professionals: 1, rooms: 0 })
    render(
      <ClinicHub
        tenantId="clinic-demo-a"
        snap={{
          ...base,
          resources: [
            {
              id: 'p1',
              kind: 'professional',
              name: 'Ana Fictícia',
              active: true,
            },
          ] as unknown as ClinicConfigSnapshot['resources'],
          services: [
            {
              id: 's1',
              name: 'massagem',
              active: true,
              priceCents: 20000,
              professionalIds: ['p1'],
              roomRequirement: { mode: 'none' },
            },
            {
              id: 's2',
              name: 'bronzeamento',
              active: true,
              priceCents: 15000,
              professionalIds: [],
              roomRequirement: { mode: 'none' },
            },
          ] as unknown as ClinicConfigSnapshot['services'],
        }}
      />,
    )
    expect(screen.getByText('Pronta para atender · 1 serviço por resolver')).toBeTruthy()
    expect(screen.getByText(/não pode ser marcado: ninguém faz este serviço/)).toBeTruthy()
    // Não volta a faixa verde separada do alerta (M-61).
    expect(screen.queryByText('Agenda e WhatsApp configurados.')).toBeNull()
    expect(screen.getByText('1 sem profissional')).toBeTruthy()
    screen.getByRole('button', { name: 'Escolher quem faz' }).click()
    expect(window.location.pathname).toBe('/c/clinic-demo-a/clinica/servicos/s2')
    expect(window.location.search).toBe('?parte=quem')
    expect(screen.getByRole('button', { name: 'Ver tudo em Conferir' })).toBeTruthy()
  })

  it('Equipe é botão e usa copy Atendente (não recepcionista)', () => {
    render(<ClinicHub tenantId="clinic-demo-a" snap={snap({ missing: [] })} />)
    expect(screen.getByText('Convidar atendentes')).toBeTruthy()
    expect(screen.queryByText('Em breve')).toBeNull()
    expect(screen.queryByText(/recepcionista/i)).toBeNull()
    expect(screen.getByRole('button', { name: /Equipe/ })).toBeTruthy()
  })

  it('ferramentas de staging só aparecem quando stagingCard é passado', () => {
    const { rerender } = render(<ClinicHub tenantId="clinic-demo-a" snap={snap({ missing: [] })} />)
    expect(screen.queryByText('Staging: ferramentas de teste')).toBeNull()
    rerender(
      <ClinicHub
        tenantId="clinic-demo-a"
        snap={snap({ missing: [] })}
        stagingCard={<p>Limpar agenda de teste</p>}
      />,
    )
    expect(screen.getByText('Staging: ferramentas de teste')).toBeTruthy()
    expect(screen.getByText('Limpar agenda de teste')).toBeTruthy()
  })
})

describe('modelos do WhatsApp', () => {
  it('nome legível e status em palavra de recepcionista', () => {
    expect(templateTitle('lembrete_horario')).toBe('Lembrete horario')
    expect(templateStatus('APPROVED')).toEqual({
      label: 'Aprovado',
      tone: 'open',
    })
    expect(templateStatus('PENDING').label).toBe('Em análise')
    expect(templateStatus('REJECTED').tone).toBe('bad')
    expect(templateStatus('algo_novo').label).toBe('Em análise')
  })
})
