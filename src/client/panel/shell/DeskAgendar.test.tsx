// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as routes from '../routes'
import { clearAgendarContext, setAgendarContext } from '../screens/agenda/agendarContext'
import { DeskAgendar } from './DeskAgendar'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** DEC-376: o «Agendar» do cabeçalho do desktop. */
describe('Agendar no cabeçalho do desktop (DEC-376)', () => {
  const agendar = { kind: 'area', area: 'agenda', tenantId: 't', section: 'agendar' } as const
  const agenda = { kind: 'area', area: 'agenda', tenantId: 't', section: 'dia' } as const

  it('abre o fluxo e não fica marcado fora dele', async () => {
    const go = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    render(<DeskAgendar tenantId="t" route={agenda} />)
    const link = screen.getByRole('link', { name: 'Agendar' })
    expect(link.getAttribute('aria-current')).toBeNull()
    await userEvent.click(link)
    expect(go).toHaveBeenCalledWith(expect.objectContaining({ area: 'agenda', section: 'agendar' }))
  })

  it('com o fluxo aberto fica marcado e tocar de novo não navega (DEC-338 (3), DEC-372 (2))', async () => {
    const go = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    render(<DeskAgendar tenantId="t" route={agendar} />)
    const link = screen.getByRole('link', { name: 'Agendar' })
    expect(link.getAttribute('aria-current')).toBe('page')
    await userEvent.click(link)
    expect(go).not.toHaveBeenCalled()
  })

  it('na Agenda leva o dia à vista e a profissional escolhida (DEC-341)', async () => {
    const go = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    const ctx = { tenantId: 't', date: '2026-12-22', professionalId: 'p1', fromWeek: true as const }
    act(() => setAgendarContext(ctx))
    render(<DeskAgendar tenantId="t" route={agenda} />)
    await userEvent.click(screen.getByRole('link', { name: 'Agendar' }))
    expect(go).toHaveBeenCalledWith(
      expect.objectContaining({ section: 'agendar', date: '2026-12-22', professionalId: 'p1', fromWeek: true as const }),
    )
    act(() => clearAgendarContext(ctx))
  })
})
