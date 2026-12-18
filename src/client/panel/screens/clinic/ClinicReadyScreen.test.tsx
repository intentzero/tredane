import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClinicConfigSnapshot, PanelApi } from '../../api'
import { ClinicReadyScreen } from './ClinicReadyScreen'

afterEach(cleanup)

function snap(missing: string[] = []): ClinicConfigSnapshot {
  return {
    settings: { tenantId: 't', timezone: 'America/Sao_Paulo', updatedAt: 0, aiAssistEnabled: false },
    services: [{ id: 's1', name: 'Limpeza fictícia', active: true }],
    resources: [{ id: 'p1', kind: 'professional', name: 'Ana', active: true, hoursMode: 'clinic' }],
    weeklyWindows: [{ id: 'w1', resourceId: '__clinic__', dayOfWeek: 1, startMinute: 540, endMinute: 1080 }],
    blocks: [],
    readiness: {
      missing,
      counts: { servicesActive: 1, professionalsActive: 1, roomsActive: 0, resourcesWithWeekly: 1 },
    },
  } as unknown as ClinicConfigSnapshot
}

function api(status: 'connected' | 'disconnected' = 'connected') {
  return {
    getWhatsappConnection: vi.fn(async () => ({ status, displayPhone: '+5511900000000' })),
    setClinicAiAssist: vi.fn(async (_t: string, on: boolean) => ({ aiAssistEnabled: on })),
  }
}

const view = (s: ClinicConfigSnapshot, a: ReturnType<typeof api>, isOwner = true) => (
  <ClinicReadyScreen tenantId="t" api={a as unknown as PanelApi} generation={1} snap={s} isOwner={isOwner} />
)

describe('Clínica pronta (DEC-366)', () => {
  it('mostra o teste com o número da clínica, a assistente e o que fazer depois', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const a = api()
    render(view(snap(), a))
    expect(screen.getByRole('heading', { name: 'Clínica pronta para atender' })).toBeTruthy()
    expect(screen.getByText('4 de 4 passos prontos')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar número' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('+5511900000000'))
    expect(await screen.findByRole('button', { name: 'Número copiado' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Abrir Conversas' })).toBeTruthy()
    // A assistente vem desligada; ligar usa a mesma rota do Assistente.
    fireEvent.click(screen.getByRole('switch'))
    await waitFor(() => expect(a.setClinicAiAssist).toHaveBeenCalledWith('t', true, expect.anything()))
    expect(screen.getByRole('link', { name: /Mais serviços/ }).textContent).toContain('1 cadastrado')
    expect(screen.getByRole('link', { name: 'Ir para o Início' })).toBeTruthy()
  })

  it('sem número conectado não oferece copiar, e só a responsável vê a assistente', async () => {
    const a = api('disconnected')
    render(view(snap(), a, false))
    await waitFor(() => expect(a.getWhatsappConnection).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Copiar número' })).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('se ainda falta um passo, diz qual em vez do fecho', () => {
    render(view(snap(['whatsapp']), api()))
    expect(screen.getByRole('heading', { name: 'Ainda falta um passo' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Conectar WhatsApp' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Clínica pronta para atender' })).toBeNull()
  })
})
