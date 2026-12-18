import { describe, expect, it } from 'vitest'
import { autoDay, emptyDayReason, emptyDayText, isoDayOfWeek, reviewNotice, whenLabel } from './agendarModel'

const TZ = 'America/Sao_Paulo'
/** 12:30 de um dia civil em São Paulo (UTC−3). */
const at = (date: string, h: number, m = 0) => {
  const [y, mo, d] = date.split('-').map(Number)
  return Date.UTC(y!, mo! - 1, d!, h + 3, m)
}

describe('DEC-372 (2): o dia e a hora escritos de um só jeito', () => {
  it('amanhã, hoje e outro dia, sempre com dia da semana, data e intervalo', () => {
    expect(whenLabel('2026-12-18', '2026-12-17', TZ, at('2026-12-18', 12, 30), at('2026-12-18', 13, 30))).toBe(
      'Amanhã, sex. 18/12 · 12:30 – 13:30',
    )
    expect(whenLabel('2026-12-17', '2026-12-17', TZ, at('2026-12-17', 9), at('2026-12-17', 9, 45))).toBe(
      'Hoje, qui. 17/12 · 09:00 – 09:45',
    )
    expect(whenLabel('2026-12-21', '2026-12-17', TZ, at('2026-12-21', 14, 15), at('2026-12-21', 15))).toBe(
      'Seg. 21/12 · 14:15 – 15:00',
    )
  })

  it('a hora é a do fuso da clínica, não a do aparelho', () => {
    // 23:30 em São Paulo já é o dia seguinte em UTC.
    expect(whenLabel('2026-12-21', undefined, TZ, at('2026-12-21', 23, 30), at('2026-12-22', 0, 15))).toBe(
      'Seg. 21/12 · 23:30 – 00:15',
    )
  })
})

describe('DEC-372 (2): o aviso diz se a cliente recebe a mensagem e porquê', () => {
  const base = { name: 'Marina Souza', channel: 'Canal', notify: true }

  it('matriz: conversa × janela × caixa × o que sai', () => {
    for (const hasConversation of [true, false]) {
      for (const windowOpen of [true, false]) {
        for (const notify of [true, false]) {
          for (const what of ['aviso', 'link'] as const) {
            const n = reviewNotice({ ...base, hasConversation, windowOpen, notify, what })
            const sends = hasConversation && windowOpen && (what === 'link' || notify)
            expect(n.sends, JSON.stringify({ hasConversation, windowOpen, notify, what })).toBe(sends)
            expect(n.reason.length).toBeGreaterThan(0)
            // Nunca o jargão antigo.
            expect(`${n.text} ${n.reason}`).not.toMatch(/vinculad|Sem contato|agendamento|Compromisso|Reagendar/i)
            if (sends) expect(n.text).toBe(`Marina Souza recebe ${what === 'link' ? 'o link' : 'o aviso'} pelo Canal.`)
            else if (!hasConversation || !windowOpen) {
              expect(n.text).toBe('Marina Souza não tem conversa aberta: avise por outro meio.')
            } else expect(n.text).toBe('Marina Souza não recebe aviso: o envio está desligado.')
          }
        }
      }
    }
  })

  it('o porquê distingue janela fechada de horário sem conversa, com o nome do canal', () => {
    expect(reviewNotice({ ...base, hasConversation: true, windowOpen: false, what: 'aviso' }).reason).toMatch(
      /mais de 24 h.*Canal só aceita modelos aprovados/,
    )
    expect(reviewNotice({ ...base, hasConversation: false, windowOpen: false, what: 'aviso' }).reason).toMatch(
      /não está ligado a uma conversa/,
    )
    expect(reviewNotice({ ...base, hasConversation: true, windowOpen: true, what: 'aviso' }).reason).toMatch(
      /menos de 24 h/,
    )
  })

  it('sem nome usa o que houver, e sem nada «O contato»', () => {
    expect(reviewNotice({ ...base, name: '(11) 98765-4321', hasConversation: true, windowOpen: true, what: 'aviso' }).text)
      .toBe('(11) 98765-4321 recebe o aviso pelo Canal.')
    expect(reviewNotice({ ...base, name: null, hasConversation: false, windowOpen: false, what: 'aviso' }).text)
      .toBe('O contato não tem conversa aberta: avise por outro meio.')
  })
})

describe('DEC-372 (2): no «Quando?» o primeiro dia com vagas vem escolhido', () => {
  const today = '2026-12-17'
  it('hoje sem vagas (cheio ou fechado): passa ao primeiro dia com vagas', () => {
    expect(autoDay({ touched: false, current: today, earliest: { date: '2026-12-18' } })).toBe('2026-12-18')
  })
  it('hoje com vagas: fica hoje', () => {
    expect(autoDay({ touched: false, current: today, earliest: { date: today } })).toBe(today)
  })
  it('tudo vazio, ou ainda a procurar: fica onde está (e o vazio diz porquê)', () => {
    for (const earliest of ['none', 'searching', null] as const) {
      expect(autoDay({ touched: false, current: today, earliest })).toBe(today)
    }
  })
  it('um dia escolhido pela equipe nunca muda sozinho', () => {
    expect(autoDay({ touched: true, current: today, earliest: { date: '2026-12-20' } })).toBe(today)
  })
  it('um dia pedido depois do primeiro com vagas fica (pode ter vagas)', () => {
    expect(autoDay({ touched: false, current: '2026-12-22', earliest: { date: '2026-12-18' } })).toBe('2026-12-22')
  })
})

describe('DEC-372 (2): um dia sem vagas diz porquê', () => {
  const thu = '2026-12-17'
  const windows = [
    { resourceId: 'p1', dayOfWeek: isoDayOfWeek(thu), startMinute: 8 * 60, endMinute: 18 * 60 },
    { resourceId: 'p2', dayOfWeek: isoDayOfWeek(thu), startMinute: 10 * 60, endMinute: 20 * 60 },
  ]
  const input = { date: thu, today: thu, durationMinutes: 60, professionalIds: ['p1', 'p2'], windows }

  it('ISO: quinta é 4 e domingo 7, como o servidor', () => {
    expect(isoDayOfWeek(thu)).toBe(4)
    expect(isoDayOfWeek('2026-12-20')).toBe(7)
  })
  it('hoje já fechou quando nenhum horário cabe até ao último fim de expediente', () => {
    expect(emptyDayReason({ ...input, nowMinute: 19 * 60 + 30 })).toBe('today_closed')
    expect(emptyDayReason({ ...input, nowMinute: 18 * 60 })).toBe('full')
    expect(emptyDayText('today_closed')).toBe('Hoje já fechou: o expediente acabou.')
  })
  it('só a profissional do filtro conta', () => {
    expect(emptyDayReason({ ...input, professionalIds: ['p1'], nowMinute: 18 * 60 })).toBe('today_closed')
  })
  it('ninguém atende nesse dia da semana', () => {
    expect(emptyDayReason({ ...input, date: '2026-12-20', nowMinute: 0 })).toBe('no_hours')
    expect(emptyDayText('no_hours')).toBe('Ninguém atende neste dia da semana.')
  })
  it('outro dia com expediente e sem vagas está cheio', () => {
    expect(emptyDayReason({ ...input, date: '2026-12-24', nowMinute: 23 * 60 })).toBe('full')
    expect(emptyDayText('full')).toBe('Sem horários livres neste dia.')
  })
  it('sem expediente no cadastro não inventa motivo', () => {
    expect(emptyDayReason({ ...input, windows: [], nowMinute: 23 * 60 })).toBe('full')
  })
})
