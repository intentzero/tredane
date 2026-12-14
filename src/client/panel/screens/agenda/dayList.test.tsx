import { describe, expect, it } from 'vitest'
import type { AgendaAppointmentItem } from '../../api'
import { buildDayEntries, laneNameWidth, shortName, teamGutterWidth } from './dayList'
import { avatarInitials as initialsOf } from '../../../ui/avatarInitials'

const H = 3_600_000
const BASE = Date.UTC(2026, 9, 30, 12, 0, 0)

function apt(id: string, startH: number, durH: number, room: string | null, prof = 'p1'): AgendaAppointmentItem {
  return {
    id,
    serviceId: 's1',
    serviceName: 'Drenagem',
    professionalId: prof,
    professionalName: 'Bruna',
    roomResourceId: room,
    roomResourceName: room ? 'Sala Bem-estar' : null,
    startsAt: BASE + startH * H,
    endsAt: BASE + (startH + durH) * H,
    occupiesUntil: BASE + (startH + durH) * H,
    status: 'confirmed',
    contactLabel: id,
    contactId: null,
    conversationId: null,
    opportunityId: null,
    version: 1,
    changeReason: null,
  }
}

describe('lista do dia', () => {
  it('«Agora» entra por hora: depois do fim do expediente fica por baixo dele, antes dele fica por cima', () => {
    const items = [apt('a', 0, 1, null)]
    const closesAt = BASE + 6 * H
    const kinds = (now: number) =>
      buildDayEntries(items, new Map(), now, [], { closesAt }).map((e) => e.kind)
    expect(kinds(BASE + 8 * H)).toEqual(['apt', 'end', 'now'])
    expect(kinds(BASE + 3 * H)).toEqual(['apt', 'now', 'end'])
  })

  it('sala de 1 lugar fica como compromisso solto; sala compartilhada agrupa a faixa', () => {
    const items = [
      apt('a', 0, 1, 'sala1'),
      apt('b', 1, 1, 'sala3'),
      apt('c', 1.25, 1, 'sala3', 'p2'),
      apt('d', 4, 1, 'sala3'),
    ]
    const caps = new Map([['sala1', 1], ['sala3', 3]])
    const out = buildDayEntries(items, caps, null)
    expect(out.map((e) => e.kind)).toEqual(['apt', 'room', 'room'])
    const first = out[1]!
    if (first.kind !== 'room') throw new Error('esperava sala')
    expect(first.items.map((i) => i.id)).toEqual(['b', 'c'])
    expect(first.peak).toBe(2)
    expect(first.capacity).toBe(3)
  })

  it('marca «agora» antes do próximo horário e no fim quando já passou tudo', () => {
    const items = [apt('a', 0, 1, null), apt('b', 3, 1, null)]
    const mid = buildDayEntries(items, new Map(), BASE + 2 * H)
    expect(mid.map((e) => e.kind)).toEqual(['apt', 'now', 'apt'])
    const end = buildDayEntries(items, new Map(), BASE + 9 * H)
    expect(end.map((e) => e.kind)).toEqual(['apt', 'apt', 'now'])
  })

  it('iniciais e nome curto ignoram o título', () => {
    expect(initialsOf('Dra. Paula')).toBe('PA')
    expect(initialsOf('Lívia')).toBe('LÍ')
    expect(initialsOf('Maria Souza')).toBe('MS')
    expect(shortName('Dr. Tiago')).toBe('Tiago')
  })

  it('DEC-231: livres de uma profissional entram por hora, só num dia com marcações', () => {
    const free = [{ key: 'p1:x', professionalId: 'p1', professionalName: 'Bruna', startsAt: BASE + 2 * H, endsAt: BASE + 4 * H }]
    const withApt = buildDayEntries([apt('a', 0, 1, null), apt('b', 5, 1, null)], new Map(), null, free)
    expect(withApt.map((e) => e.kind)).toEqual(['apt', 'free', 'apt'])
    expect(buildDayEntries([], new Map(), null, free)).toEqual([])
  })
})

describe('largura da coluna de nomes nas faixas', () => {
  it('cabe o primeiro nome mais comprido, com folga, sem títulos', () => {
    expect(laneNameWidth(['Conceição Ribeiro', 'Dra. Luíza Andrade', 'Thaís Moreira'])).toBe('11ch')
    expect(laneNameWidth(['Ana', 'Bia'])).toBe('5ch')
    expect(laneNameWidth(['Thaís Moreira', 'Dra. Luíza Andrade'])).toBe('7ch')
    expect(laneNameWidth([])).toBe('5ch')
  })
  it('nomes muito compridos param em 11 letras (corta com reticências)', () => {
    expect(laneNameWidth(['Maximiliana Souza'])).toBe('11ch')
  })
})

describe('largura da primeira coluna da Semana em linhas', () => {
  it('nomes curtos de profissionais ficam nos 136 px de antes', () => {
    expect(teamGutterWidth(['Conceição', 'Luíza', 'Thaís'])).toBe(136)
    expect(teamGutterWidth([])).toBe(136)
  })
  it('o nome inteiro da sala cabe (visto em staging a 12/12/2026 cortado a 91 px)', () => {
    // «Sala 2 — Facial e corporal» mede 160 px em Roboto 14 semibold; o rótulo tem a coluna menos 44 px
    expect(teamGutterWidth(['Sala 1 — Injetáveis', 'Sala 2 — Facial e corporal']) - 44).toBeGreaterThanOrEqual(160)
    expect(teamGutterWidth(['Sala 1 — Injetáveis']) - 44).toBeGreaterThanOrEqual(117)
  })
  it('para em 240 px; acima disso corta com reticências', () => {
    expect(teamGutterWidth(['Sala de procedimentos estéticos avançados do segundo andar'])).toBe(240)
  })
  it('no tablet para em 160 px, para caberem pelo menos dois dias a 768 px', () => {
    expect(teamGutterWidth(['Sala 1 — Injetáveis', 'Sala 2 — Facial e corporal'], 160)).toBe(160)
    expect(teamGutterWidth(['Conceição', 'Luíza'], 160)).toBe(136)
    // a 768 px a grade tem ~472 px; cada dia tem pelo menos 132 px
    expect(Math.floor((472 - teamGutterWidth(['Sala 2 — Facial e corporal'], 160)) / 132)).toBeGreaterThanOrEqual(2)
  })
})
