import { act, render, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { describe, expect, it } from 'vitest'
import { KeptAreas, type ShellAreaRoute } from './KeptAreas'

const mounts: string[] = []
const effects: string[] = []

function Area({ name }: { name: string }) {
  const [id] = useState(() => {
    mounts.push(name)
    return `${name}-${mounts.length}`
  })
  useEffect(() => {
    effects.push(`on:${name}`)
    return () => {
      effects.push(`off:${name}`)
    }
  }, [name])
  return <p data-testid={`area-${name}`}>{id}</p>
}

const conversas = (tenantId = 't1'): ShellAreaRoute => ({
  kind: 'area',
  area: 'conversas',
  tenantId,
  section: 'lista',
})
const agenda = (tenantId = 't1'): ShellAreaRoute => ({
  kind: 'area',
  area: 'agenda',
  tenantId,
  section: 'dia',
})
const clinica: ShellAreaRoute = { kind: 'area', area: 'clinica', tenantId: 't1', section: 'hub' }

function Harness({
  route,
  scope = 't1:1:owner',
  allowed = () => true,
}: {
  route: ShellAreaRoute
  scope?: string
  allowed?: (area: string) => boolean
}) {
  return (
    <KeptAreas
      route={route}
      scope={scope}
      allowed={allowed}
      render={(r) => <Area name={r.area} />}
    />
  )
}

function reset() {
  mounts.length = 0
  effects.length = 0
}

describe('KeptAreas', () => {
  it('voltar a uma área não a monta de novo: o estado fica e os efeitos voltam a correr', () => {
    reset()
    const { rerender } = render(<Harness route={conversas()} />)
    const first = screen.getByTestId('area-conversas').textContent
    rerender(<Harness route={agenda()} />)
    // Escondida, a área para os efeitos (tempo real, relógios) e sai da árvore de acessibilidade.
    expect(effects).toContain('off:conversas')
    expect(screen.getByTestId('area-conversas').style.display).toBe('none')
    rerender(<Harness route={conversas()} />)
    expect(screen.getByTestId('area-conversas').textContent).toBe(first)
    expect(mounts.filter((m) => m === 'conversas')).toHaveLength(1)
    expect(effects.filter((e) => e === 'on:conversas')).toHaveLength(2)
  })

  it('só a área à vista tem `.panel-area[data-active]` (o CSS do shell lê só essa)', () => {
    reset()
    const { container, rerender } = render(<Harness route={conversas()} />)
    rerender(<Harness route={agenda()} />)
    const active = container.querySelectorAll('.panel-area[data-active]')
    expect(active).toHaveLength(1)
    expect(active[0]?.getAttribute('data-area')).toBe('agenda')
    expect(container.querySelector('.panel-area[data-area="conversas"]')).toBeTruthy()
    // Trocar o invólucro de área não remonta: a área continua a mesma instância.
    expect(mounts.filter((m) => m === 'conversas')).toHaveLength(1)
  })

  it('outra clínica ou outra geração descarta as áreas guardadas (DEC-017)', () => {
    reset()
    const { rerender } = render(<Harness route={conversas()} />)
    rerender(<Harness route={agenda()} />)
    act(() => {
      rerender(<Harness route={agenda('t2')} scope="t2:2:owner" />)
    })
    expect(screen.queryByTestId('area-conversas')).toBeNull()
    rerender(<Harness route={conversas('t2')} scope="t2:2:owner" />)
    expect(mounts.filter((m) => m === 'conversas')).toHaveLength(2)
  })

  it('uma área que o papel não pode ver não fica guardada', () => {
    reset()
    const { rerender } = render(<Harness route={clinica} />)
    rerender(<Harness route={agenda()} allowed={(a) => a === 'agenda'} />)
    expect(screen.queryByTestId('area-clinica')).toBeNull()
  })
})
