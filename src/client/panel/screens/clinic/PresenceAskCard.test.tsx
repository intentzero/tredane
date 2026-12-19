/**
 * DEC-310: o cartão da presença diz quando a pergunta ainda espera a aprovação da Meta.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import { PresenceAskCard } from './PresenceAskCard'

function api(templateApproved: boolean | undefined) {
  return {
    getClinicPresence: vi.fn(async () => ({
      enabled: true,
      responseMinutes: 1440,
      cancelWindowMinutes: 1440,
      cancelWindowSource: 'default',
      templateApproved,
    })),
    patchClinicPresence: vi.fn(),
  } as unknown as PanelApi
}

const WAIT = 'A pergunta ainda espera a aprovação da Meta. Até lá, nenhuma sai.'

describe('PresenceAskCard (DEC-310)', () => {
  it('sem o modelo aprovado, avisa que nenhuma pergunta sai', async () => {
    render(<PresenceAskCard tenantId="clinic-demo-a" api={api(false)} generation={1} />)
    await screen.findByText(WAIT)
  })

  it('servidor antigo sem o campo conta como não aprovado', async () => {
    render(<PresenceAskCard tenantId="clinic-demo-a" api={api(undefined)} generation={1} />)
    await screen.findByText(WAIT)
  })

  it('com o modelo aprovado, não há nota de espera', async () => {
    render(<PresenceAskCard tenantId="clinic-demo-a" api={api(true)} generation={1} />)
    await screen.findByText(/A pergunta sai 48 h antes do horário/)
    expect(screen.queryByText(WAIT)).toBeNull()
  })
})

describe('PresenceAskCard: o tempo para responder grava pela barra (DEC-377 (3), Paulo 19/12/2026)', () => {
  function liveApi() {
    let state = {
      enabled: true,
      responseMinutes: 720,
      cancelWindowMinutes: 1440,
      cancelWindowSource: 'default' as const,
      templateApproved: true,
    }
    const patch = vi.fn(async (_t: string, body: { enabled?: boolean; responseMinutes?: number }) => {
      state = { ...state, ...body }
      return state
    })
    return {
      api: { getClinicPresence: vi.fn(async () => state), patchClinicPresence: patch } as unknown as PanelApi,
      patch,
    }
  }

  it('tocar num tempo só muda o rascunho; Descartar repõe; Salvar grava', async () => {
    const user = userEvent.setup()
    const { api: a, patch } = liveApi()
    render(<PresenceAskCard tenantId="clinic-demo-a" api={a} generation={1} />)
    await user.click(await screen.findByRole('radio', { name: '48 h' }))
    expect(patch).not.toHaveBeenCalled()
    const bar = screen.getByRole('region', { name: 'Alterações por salvar' })
    expect(bar.textContent).toContain('a pergunta passa a sair 72 h antes do horário')

    await user.click(within(bar).getByRole('button', { name: 'Descartar' }))
    expect(screen.queryByRole('region', { name: 'Alterações por salvar' })).toBeNull()
    expect((screen.getByRole('radio', { name: '12 h' }) as HTMLInputElement).checked).toBe(true)

    await user.click(screen.getByRole('radio', { name: '24 h' }))
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(patch).toHaveBeenCalledWith('clinic-demo-a', { responseMinutes: 1440 }, expect.anything())
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Alterações por salvar' })).toBeNull(),
    )
    expect((screen.getByRole('radio', { name: '24 h' }) as HTMLInputElement).checked).toBe(true)
  })

  it('o interruptor continua a gravar ao tocar', async () => {
    const user = userEvent.setup()
    const { api: a, patch } = liveApi()
    render(<PresenceAskCard tenantId="clinic-demo-a" api={a} generation={1} />)
    await user.click(await screen.findByRole('checkbox'))
    expect(patch).toHaveBeenCalledWith('clinic-demo-a', { enabled: false }, expect.anything())
  })
})
