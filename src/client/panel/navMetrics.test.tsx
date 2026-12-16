// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { NavView } from '../../nav-metrics/vocab'
import { noteNavOrigin, resetNavMetricsForTest, sendRetapPoint, useNavMetrics } from './navMetrics'
import type {
  AcompanhamentoSection,
  AgendaSection,
  ClientesSection,
  ClinicaSection,
  ConversasSection,
  PanelRoute,
} from './routes'

// Toda secção de rota do painel tem de ser uma vista do vocabulário: senão o ponto diria «-».
type AnySection = AgendaSection | ConversasSection | ClientesSection | AcompanhamentoSection | ClinicaSection
const everySectionIsAView: [Exclude<AnySection, NavView>] extends [never] ? true : false = true

const agenda = (section?: 'dia' | 'agendar'): PanelRoute =>
  ({ kind: 'area', area: 'agenda', tenantId: 't', ...(section ? { section } : {}) }) as PanelRoute

afterEach(() => resetNavMetricsForTest())

describe('ponto de navegação no painel (DEC-338 (4))', () => {
  it('todas as secções das rotas estão no vocabulário', () => {
    expect(everySectionIsAView).toBe(true)
  })

  it('um ponto por mudança de área ou vista, com a origem dita antes ou «link»', () => {
    const send = vi.fn(async () => {})
    const { rerender } = renderHook(({ r }) => useNavMetrics(r, true, send), {
      initialProps: { r: agenda('dia') },
    })
    expect(send).toHaveBeenLastCalledWith('t', expect.objectContaining({ area: 'agenda', view: 'dia', origin: 'link' }))
    noteNavOrigin('agendar_centro')
    rerender({ r: agenda('agendar') })
    expect(send).toHaveBeenLastCalledWith('t', expect.objectContaining({ view: 'agendar', origin: 'agendar_centro' }))
    // A mesma área e vista não contam outra vez; a origem pendente não vaza para a seguinte.
    rerender({ r: agenda('agendar') })
    expect(send).toHaveBeenCalledTimes(2)
    rerender({ r: { kind: 'area', area: 'inicio', tenantId: 't' } as PanelRoute })
    expect(send).toHaveBeenLastCalledWith('t', expect.objectContaining({ area: 'inicio', view: '-', origin: 'link' }))
  })

  it('sem a membership pronta não envia; quando fica pronta, conta a abertura', () => {
    const send = vi.fn(async () => {})
    const { rerender } = renderHook(({ ready }) => useNavMetrics(agenda('dia'), ready, send), {
      initialProps: { ready: false },
    })
    expect(send).not.toHaveBeenCalled()
    rerender({ ready: true })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('o toque repetido que fica na mesma rota envia já, com a área à vista', () => {
    const send = vi.fn(async () => {})
    renderHook(() => useNavMetrics(agenda('dia'), true, send))
    sendRetapPoint()
    expect(send).toHaveBeenLastCalledWith('t', expect.objectContaining({ area: 'agenda', origin: 'toque_repetido' }))
  })

  it('um erro ao enviar não parte a navegação', () => {
    const send = vi.fn(async () => {
      throw new Error('offline')
    })
    expect(() => renderHook(() => useNavMetrics(agenda('dia'), true, send))).not.toThrow()
  })
})
