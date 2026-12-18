import { beforeEach, describe, expect, it } from 'vitest'
import type { PipelineOpportunity } from '../../api'
import {
  ACTIVE_WINDOW_MS,
  MOMENT_WINDOW_MS,
  claimMoment,
  isActiveNow,
  momentFor,
  recentEntries,
  resetMomentsForTest,
} from './boardMoments'

const NOW = 1_800_000_000_000

function card(over: Partial<PipelineOpportunity>): PipelineOpportunity {
  return {
    id: 'o1',
    boardKey: 'o1',
    stage: 'em_atendimento',
    cardKind: 'cycle',
    lastInteractionAt: NOW - 1_000,
    ...over,
  } as PipelineOpportunity
}

describe('boardMoments (DEC-305)', () => {
  beforeEach(() => resetMomentsForTest())

  it('momento só em Agendado (celebra) e Perdido (assenta)', () => {
    expect(momentFor('agendado')).toBe('won')
    expect(momentFor('perdido')).toBe('lost')
    for (const s of ['novo_contato', 'em_atendimento', 'concluido']) expect(momentFor(s)).toBeNull()
  })

  it('conversa ativa: Novo cliente e Em atendimento, mensagem dentro da janela, nunca o gémeo', () => {
    expect(isActiveNow(card({}), NOW)).toBe(true)
    expect(isActiveNow(card({ stage: 'novo_contato' }), NOW)).toBe(true)
    expect(isActiveNow(card({ lastInteractionAt: NOW - ACTIVE_WINDOW_MS - 1 }), NOW)).toBe(false)
    expect(isActiveNow(card({ lastInteractionAt: null }), NOW)).toBe(false)
    for (const stage of ['agendado', 'concluido', 'perdido'] as const) expect(isActiveNow(card({ stage }), NOW)).toBe(false)
    expect(isActiveNow(card({ cardKind: 'open_attendance' }), NOW)).toBe(false)
  })

  it('cada entrada na coluna tem o momento uma só vez; outra coluna é outra entrada', () => {
    expect(claimMoment('o1', 'agendado', NOW)).toBe(true)
    expect(claimMoment('o1', 'agendado', NOW + 1_000)).toBe(false)
    expect(claimMoment('o1', 'perdido', NOW + 2_000)).toBe(true)
  })

  it('entradas recentes: dentro da janela, ainda não vistas, sem o gémeo', () => {
    const byStage = {
      agendado: [
        card({ id: 'a', boardKey: 'a', stage: 'agendado', stageEnteredAt: NOW - 5_000 }),
        card({ id: 'b', boardKey: 'b', stage: 'agendado', stageEnteredAt: NOW - MOMENT_WINDOW_MS - 1 }),
        card({ id: 'c', boardKey: 'c:attendance', stage: 'agendado', cardKind: 'open_attendance', stageEnteredAt: NOW }),
      ],
      perdido: [card({ id: 'd', boardKey: 'd', stage: 'perdido', stageEnteredAt: NOW - 5_000 })],
    }
    expect(recentEntries(byStage, NOW)).toEqual([
      { key: 'a', moment: 'won' },
      { key: 'd', moment: 'lost' },
    ])
    expect(recentEntries(byStage, NOW + 1_000)).toEqual([])
  })
})
