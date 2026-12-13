/**
 * DEC-310: o cartão da presença diz quando a pergunta ainda espera a aprovação da Meta.
 */
import { render, screen } from '@testing-library/react'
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
