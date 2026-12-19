import { describe, expect, it } from 'vitest'
import type { InboxConversation } from '../../api'
import {
  avatarTone,
  dayLabel,
  dualUnreadCount,
  isAssignmentHandoffPreview,
  previewLine,
  relativeTime,
  sameDay,
  windowHint,
} from './format'

const NOW = Date.UTC(2026, 9, 27, 18, 0) // 27/10/2026 15:00 em Brasília

describe('avatarTone', () => {
  it('é estável e fica entre 1 e 4', () => {
    expect(avatarTone('Marina Alves')).toBe(avatarTone('Marina Alves'))
    for (const n of ['Ana', 'Bruno', 'Carla Mendes', '+55 11 9••••-1234', '']) {
      expect([1, 2, 3, 4]).toContain(avatarTone(n))
    }
  })
})

describe('dayLabel / sameDay', () => {
  it('Hoje, Ontem e data por extenso, no fuso de Brasília', () => {
    expect(dayLabel(NOW - 60_000, NOW)).toBe('Hoje')
    expect(dayLabel(NOW - 86_400_000, NOW)).toBe('Ontem')
    expect(dayLabel(Date.UTC(2026, 9, 20, 18, 0), NOW)).toBe('20 de outubro')
  })

  it('23:30 de Brasília ainda é o mesmo dia mesmo já sendo o dia seguinte em UTC', () => {
    const a = Date.UTC(2026, 9, 27, 14, 0)
    const b = Date.UTC(2026, 9, 28, 2, 30) // 23:30 do dia 27 em Brasília
    expect(sameDay(a, b)).toBe(true)
  })
})

describe('windowHint', () => {
  it('diz até quando pode responder livremente', () => {
    expect(windowHint(Date.UTC(2026, 9, 27, 21, 33), NOW)).toBe(
      'Você pode responder livremente até hoje às 18h33.',
    )
    expect(windowHint(Date.UTC(2026, 9, 28, 15, 33), NOW)).toBe(
      'Você pode responder livremente até amanhã às 12h33.',
    )
  })

  it('sem janela ou já fechada não mostra nada', () => {
    expect(windowHint(null, NOW)).toBeNull()
    expect(windowHint(NOW - 1, NOW)).toBeNull()
  })
})

describe('relativeTime', () => {
  it('agora, minutos, hora de hoje, ontem, dia da semana e data', () => {
    expect(relativeTime(NOW - 20_000, NOW)).toBe('agora')
    expect(relativeTime(NOW - 12 * 60_000, NOW)).toBe('12 min')
    expect(relativeTime(Date.UTC(2026, 9, 27, 12, 5), NOW)).toBe('09:05')
    // 23:30 de ontem em Brasília é «ontem», mesmo com menos de 24 h.
    expect(relativeTime(Date.UTC(2026, 9, 27, 2, 30), NOW)).toBe('ontem')
    expect(relativeTime(Date.UTC(2026, 9, 24, 18, 0), NOW)).toMatch(/^sáb/)
    expect(relativeTime(Date.UTC(2026, 8, 12, 18, 0), NOW)).toBe('12/09')
    expect(relativeTime(Date.UTC(2025, 8, 12, 18, 0), NOW)).toBe('12/09/2025')
    expect(relativeTime(null, NOW)).toBe('')
  })
})

describe('previewLine — sem evento de transferência na lista', () => {
  function conv(over: Partial<InboxConversation>): InboxConversation {
    return {
      id: 'c1',
      tenantId: 't1',
      contactId: 'k1',
      status: 'open',
      assigneeClerkUserId: 'user_paulo',
      assigneeDisplayName: 'Paulo',
      assignmentVersion: 1,
      lastMessageAt: NOW,
      lastMessagePreview: 'oi',
      lastMessageDirection: 'inbound',
      unreadCount: 0,
      createdAt: NOW,
      updatedAt: NOW,
      needsPerson: false,
      contact: { id: 'k1' } as InboxConversation['contact'],
      ...over,
    }
  }

  it('esconde «X transferiu para Y» (prévia antiga de handoff)', () => {
    expect(isAssignmentHandoffPreview('Paulo transferiu para Paulo')).toBe(true)
    expect(
      previewLine(
        conv({
          lastMessagePreview: 'Paulo transferiu para Paulo',
          lastMessageDirection: 'system',
        }),
        'user_paulo',
      ),
    ).toBe('')
  })

  it('mantém mensagem útil do cliente e prévia outbound com prefixo', () => {
    expect(
      previewLine(
        conv({ lastMessagePreview: 'Oi aqui é a Gi', lastMessageDirection: 'inbound' }),
        'user_paulo',
      ),
    ).toBe('Oi aqui é a Gi')
    expect(
      previewLine(
        conv({
          lastMessagePreview: 'Para agendar, toque em Abrir agenda',
          lastMessageDirection: 'outbound',
          assigneeDisplayName: 'IA',
          assigneeClerkUserId: 'system:ai-autodraft',
        }),
        'user_paulo',
      ),
    ).toBe('IA: Para agendar, toque em Abrir agenda')
  })

  it('o prefixo vem de quem escreveu, não de quem atende agora', () => {
    // Paulo assumiu depois da resposta da IA: a prévia continua a ser da IA.
    expect(
      previewLine(
        conv({
          lastMessagePreview: 'Fazemos limpeza de pele',
          lastMessageDirection: 'outbound',
          lastOutboundAuthorClerkUserId: 'system:ai-autodraft',
          lastOutboundAuthorDisplayName: 'IA',
        }),
        'user_paulo',
      ),
    ).toBe('IA: Fazemos limpeza de pele')
    // A IA voltou a atender depois de uma mensagem de Paulo: continua «Você».
    expect(
      previewLine(
        conv({
          assigneeClerkUserId: 'system:ai-autodraft',
          assigneeDisplayName: 'IA',
          lastMessagePreview: 'Já confirmei',
          lastMessageDirection: 'outbound',
          lastOutboundAuthorClerkUserId: 'user_paulo',
          lastOutboundAuthorDisplayName: 'Paulo',
        }),
        'user_paulo',
      ),
    ).toBe('Você: Já confirmei')
    // Outra pessoa da equipe escreveu: o nome dela.
    expect(
      previewLine(
        conv({
          lastMessagePreview: 'Até amanhã',
          lastMessageDirection: 'outbound',
          lastOutboundAuthorClerkUserId: 'user_ana',
          lastOutboundAuthorDisplayName: 'Ana',
        }),
        'user_paulo',
      ),
    ).toBe('Ana: Até amanhã')
  })
})

describe('dualUnreadCount (DEC-160)', () => {
  it('mostra o círculo só com inbound não lido', () => {
    expect(
      dualUnreadCount({ unreadCount: 2, lastMessageDirection: 'inbound', status: 'open' }),
    ).toBe(2)
  })

  it('esconde o círculo depois da resposta IA (prévia outbound)', () => {
    expect(
      dualUnreadCount({ unreadCount: 2, lastMessageDirection: 'outbound', status: 'open' }),
    ).toBe(0)
  })

  it('não conta encerrada', () => {
    expect(
      dualUnreadCount({ unreadCount: 3, lastMessageDirection: 'inbound', status: 'closed' }),
    ).toBe(0)
  })
})
