// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as routes from '../routes'
import { rememberAgendaView, resetAgendaView } from '../screens/agenda/agendaView'
import type { ShellAreaRoute } from './KeptAreas'
import { areaRootRoute, clearTabResets, isAreaRoot, reselectTab, useTabReset } from './tabReselect'

function Reset({ fn }: { fn: () => boolean }) {
  useTabReset('agenda', fn)
  return null
}

beforeEach(() => {
  resetAgendaView()
  clearTabResets()
  document.body.innerHTML = ''
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const t = 't'

describe('raiz de cada área (DEC-338 (3))', () => {
  const cases: [ShellAreaRoute, boolean][] = [
    [{ kind: 'area', area: 'inicio', tenantId: t }, true],
    [{ kind: 'area', area: 'conversas', tenantId: t, section: 'lista' }, true],
    [{ kind: 'area', area: 'conversas', tenantId: t, section: 'thread', conversationId: 'c' }, false],
    [{ kind: 'area', area: 'conversas', tenantId: t, section: 'contato', conversationId: 'c', contactId: 'k' }, false],
    [{ kind: 'area', area: 'acompanhamento', tenantId: t, section: 'quadro' }, true],
    [{ kind: 'area', area: 'acompanhamento', tenantId: t, section: 'detalhe', opportunityId: 'o' }, false],
    [{ kind: 'area', area: 'agenda', tenantId: t, section: 'dia' }, true],
    [{ kind: 'area', area: 'agenda', tenantId: t, section: 'semana' }, true],
    [{ kind: 'area', area: 'agenda', tenantId: t, section: 'compromisso', appointmentId: 'a' }, false],
    [{ kind: 'area', area: 'agenda', tenantId: t, section: 'agendar' }, false],
    [{ kind: 'area', area: 'clientes', tenantId: t, section: 'lista' }, true],
    [{ kind: 'area', area: 'clientes', tenantId: t, section: 'ficha', contactId: 'k' }, false],
    [{ kind: 'area', area: 'clinica', tenantId: t, section: 'hub' }, true],
    [{ kind: 'area', area: 'clinica', tenantId: t, section: 'servicos' }, false],
  ]
  it.each(cases)('%o → raiz %s', (route, root) => {
    expect(isAreaRoot(route)).toBe(root)
    // A raiz de qualquer rota é ela própria uma raiz da mesma área.
    const back = areaRootRoute(route) as ShellAreaRoute
    expect(back.area).toBe(route.area)
    expect(isAreaRoot(back)).toBe(true)
  })

  it('a Agenda volta à vista em que se estava; o detalhe aberto da Semana volta à Semana', () => {
    const open: ShellAreaRoute = { kind: 'area', area: 'agenda', tenantId: t, section: 'compromisso', appointmentId: 'a' }
    expect(areaRootRoute(open)).toMatchObject({ section: 'dia' })
    rememberAgendaView('week')
    expect(areaRootRoute(open)).toMatchObject({ section: 'semana' })
    resetAgendaView()
    expect(areaRootRoute({ ...open, fromWeek: true })).toMatchObject({ section: 'semana' })
  })
})

describe('tocar de novo na aba ativa', () => {
  it('1.º fecha a folha sem acrescentar histórico; 2.º volta ao começo; 3.º sobe ao topo', () => {
    const nav = vi.spyOn(routes, 'navigatePanel').mockImplementation(() => undefined)
    const sheet: ShellAreaRoute = { kind: 'area', area: 'agenda', tenantId: t, section: 'compromisso', appointmentId: 'a' }
    expect(reselectTab(sheet)).toBe('root')
    expect(nav).toHaveBeenCalledWith(expect.objectContaining({ area: 'agenda', section: 'dia' }), true)

    let offToday = true
    render(
      <Reset
        fn={() => {
          if (!offToday) return false
          offToday = false
          return true
        }}
      />,
    )
    const day: ShellAreaRoute = { kind: 'area', area: 'agenda', tenantId: t, section: 'dia' }
    expect(reselectTab(day)).toBe('reset')

    const main = document.createElement('main')
    main.id = 'panel-main'
    document.body.appendChild(main)
    main.scrollTop = 240
    main.scrollTo = vi.fn(function (this: HTMLElement) {
      this.scrollTop = 0
    }) as unknown as typeof main.scrollTo
    expect(reselectTab(day)).toBe('top')
    expect(main.scrollTo).toHaveBeenCalled()
    expect(reselectTab(day)).toBe('none')
    expect(nav).toHaveBeenCalledTimes(1)
  })

  it('a área desmontada (escondida pelo KeptAreas) deixa de responder', () => {
    const fn = vi.fn(() => true)
    const { unmount } = render(<Reset fn={fn} />)
    unmount()
    expect(reselectTab({ kind: 'area', area: 'agenda', tenantId: t, section: 'dia' })).toBe('none')
    expect(fn).not.toHaveBeenCalled()
  })
})
