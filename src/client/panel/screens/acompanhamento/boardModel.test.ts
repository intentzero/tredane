import { describe, expect, it } from 'vitest'
import type { OpportunityStage, PipelineOpportunity } from '../../api'
import { boardColumnCount, canMoveCard, canUndoMove, dayLabel, groupByDay, groupOpenCards, moveIntent } from './boardModel'

const base = { id: 'x', updatedAt: 0, stage: 'em_atendimento' } as PipelineOpportunity

describe('boardModel (DEC-251)', () => {
  it('Pix pendente e «Precisa de alguém» vão para «Precisa de você»; a IA para a assistente', () => {
    const groups = groupOpenCards([
      { ...base, id: 'ai', assigneeClerkUserId: 'system:ai-autodraft' },
      { ...base, id: 'pix', hasPendingPix: true, assigneeClerkUserId: 'system:ai-autodraft' },
      { ...base, id: 'team', assigneeClerkUserId: 'user_1' },
      { ...base, id: 'needs', needsPerson: true },
    ])
    expect(groups.map((g) => [g.group, g.cards.map((c) => c.id)])).toEqual([
      ['needs_you', ['pix', 'needs']],
      ['assistant', ['ai']],
      ['team', ['team']],
    ])
  })

  it('agrupa as etapas finais por dia, mais recente primeiro', () => {
    const now = Date.UTC(2026, 11, 9, 18) // 15:00 em São Paulo
    const groups = groupByDay(
      [
        { ...base, id: 'old', stageEnteredAt: now - 3 * 86_400_000 },
        { ...base, id: 'today', stageEnteredAt: now - 3_600_000 },
        { ...base, id: 'yday', stageEnteredAt: now - 86_400_000 },
      ],
      now,
    )
    expect(groups.map((g) => [g.label, g.cards.map((c) => c.id)])).toEqual([
      ['Hoje', ['today']],
      ['Ontem', ['yday']],
      [dayLabel(now - 3 * 86_400_000, now), ['old']],
    ])
    expect(dayLabel(now - 3 * 86_400_000, now)).toMatch(/06\/12$/)
  })
})

describe('moveIntent (DEC-271(g))', () => {
  const c = (stage: OpportunityStage, cardKind: 'cycle' | 'open_attendance' = 'cycle') => ({ stage, cardKind })
  const ALL: OpportunityStage[] = ['novo_contato', 'em_atendimento', 'agendado', 'concluido', 'perdido']

  it('matriz: soltar só entre as etapas em andamento; Agendado agenda; finais só pelo menu', () => {
    for (const from of ALL) {
      for (const to of ALL) {
        const drop = moveIntent(c(from), to, 'drop')
        const menu = moveIntent(c(from), to, 'menu')
        if (!canMoveCard(c(from)) || from === to) {
          expect([drop, menu]).toEqual(['none', 'none'])
        } else if (to === 'agendado') {
          expect([drop, menu]).toEqual(['schedule', 'schedule'])
        } else if (to === 'concluido' || to === 'perdido') {
          expect([drop, menu]).toEqual(['none', 'move'])
        } else {
          expect([drop, menu]).toEqual(['move', 'move'])
        }
      }
    }
  })

  it('o gémeo de atendimento nunca se move pelo quadro', () => {
    for (const to of ALL) {
      expect(moveIntent(c('agendado', 'open_attendance'), to, 'menu')).toBe('none')
    }
  })
})

describe('canUndoMove (DEC-272)', () => {
  it('desfaz entre etapas em andamento', () => {
    expect(canUndoMove('novo_contato', 'em_atendimento')).toBe(true)
    expect(canUndoMove('agendado', 'em_atendimento')).toBe(true)
  })

  it('nunca desfaz o que fecha ou reabre o ciclo', () => {
    const open: OpportunityStage[] = ['novo_contato', 'em_atendimento', 'agendado']
    for (const from of open) {
      expect(canUndoMove(from, 'concluido')).toBe(false)
      expect(canUndoMove(from, 'perdido')).toBe(false)
      expect(canUndoMove('perdido', from)).toBe(false)
    }
    expect(canUndoMove('em_atendimento', 'em_atendimento')).toBe(false)
  })
})

describe('número da coluna do quadro (etapa inteira, não os cartões carregados)', () => {
  const server = {
    stage: 'em_atendimento' as const,
    label: 'Em atendimento',
    count: 378,
    needsPersonCount: 188,
    unassignedCount: 300,
    mineCount: 4,
  }
  it('sem busca nem profissional, vale o servidor para cada filtro', () => {
    expect(boardColumnCount(server, 'all', 100, false)).toBe(378)
    expect(boardColumnCount(server, 'needs_person', 60, false)).toBe(188)
    expect(boardColumnCount(server, 'unassigned', 80, false)).toBe(300)
    expect(boardColumnCount(server, 'mine', 2, false)).toBe(4)
  })
  it('com busca ou profissional, ou sem resposta do servidor, conta o que está à vista', () => {
    expect(boardColumnCount(server, 'all', 3, true)).toBe(3)
    expect(boardColumnCount(undefined, 'all', 100, false)).toBe(100)
    expect(boardColumnCount({ stage: 'perdido', label: 'Perdido', count: 9 }, 'mine', 2, false)).toBe(2)
  })
})
