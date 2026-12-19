import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SETUP_GAINS, SetupGains, gainReady } from './SetupGains'

afterEach(cleanup)

const steps = (done: string[]) =>
  (['horario', 'profissionais', 'servicos', 'whatsapp'] as const).map((key) => ({ key, ok: done.includes(key) }))

describe('ganhos da clínica por preparar (DEC-386)', () => {
  it('cada ganho fica pronto só quando todos os passos de que depende estão feitos', () => {
    // Matriz sobre as 16 combinações dos quatro passos.
    const keys = ['horario', 'profissionais', 'servicos', 'whatsapp']
    for (let mask = 0; mask < 16; mask++) {
      const done = keys.filter((_, i) => mask & (1 << i))
      const agenda = ['horario', 'profissionais', 'servicos'].every((k) => done.includes(k))
      const byKey = Object.fromEntries(SETUP_GAINS.map((g) => [g.key, gainReady(g, steps(done))]))
      expect(byKey).toEqual({ agendar: agenda, dia: agenda, conversas: done.includes('whatsapp') })
    }
  })

  it('«Salas» só conta quando está no caminho', () => {
    const withRooms = [...steps(['horario', 'profissionais', 'servicos']), { key: 'salas' as const, ok: false }]
    expect(gainReady(SETUP_GAINS[0]!, withRooms)).toBe(false)
  })

  it('só leitura: título, três ganhos, nenhum botão nem link; o feito diz «Já pronto»', () => {
    render(<SetupGains steps={steps(['whatsapp'])} />)
    const card = screen.getByRole('region', { name: 'Quando a clínica estiver pronta' })
    expect(within(card).getAllByRole('listitem')).toHaveLength(3)
    expect(within(card).queryByRole('button')).toBeNull()
    expect(within(card).queryByRole('link')).toBeNull()
    expect(within(card).getAllByText('Já pronto.')).toHaveLength(1)
  })
})
