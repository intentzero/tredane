import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ContactAppointmentItem, InboxDirectoryContact } from './api'
import { appointmentFact } from './screens/acompanhamento/format'
import { visitLine } from './screens/clientes/ClientesList'
import { ContactHistorySheet } from './screens/inbox/ContactHistorySheet'
import { isUpcoming, nextUpcoming, splitByNow, upcomingOnly } from './upcoming'

afterEach(cleanup)

// Relógio fixo: quinta, 17/12/2026, 15:00 em São Paulo (18:00 UTC), o dia da revisão.
const NOW = Date.UTC(2026, 11, 17, 18, 0)
const H = 3_600_000
const D = 24 * H
const fmt = (ms: number) => new Date(ms).toISOString()

describe('«Próximo» só o que ainda não começou', () => {
  it('isUpcoming: o que começa agora já não é próximo', () => {
    expect(isUpcoming(NOW + 1, NOW)).toBe(true)
    expect(isUpcoming(NOW, NOW)).toBe(false)
    expect(isUpcoming(NOW - D, NOW)).toBe(false)
    expect(isUpcoming(null, NOW)).toBe(false)
  })

  it('nextUpcoming e upcomingOnly ignoram o passado e o cancelado e ordenam', () => {
    const items = [
      { id: 'b', startsAt: NOW + 2 * D, status: 'confirmed' },
      { id: 'passado', startsAt: NOW - D, status: 'confirmed' },
      { id: 'cancelado', startsAt: NOW + H, status: 'cancelled' },
      { id: 'a', startsAt: NOW + D, status: 'confirmed' },
    ]
    expect(upcomingOnly(items, NOW).map((a) => a.id)).toEqual(['a', 'b'])
    expect(nextUpcoming(items, NOW)?.id).toBe('a')
    expect(nextUpcoming([items[1]!], NOW)).toBeNull()
  })

  it('splitByNow passa para o passado o «futuro» da resposta que já começou', () => {
    const up = [
      { id: 'ontem', startsAt: NOW - D },
      { id: 'amanha', startsAt: NOW + D },
    ]
    const past = [{ id: 'mes', startsAt: NOW - 30 * D }]
    const r = splitByNow(up, past, NOW)
    expect(r.upcoming.map((a) => a.id)).toEqual(['amanha'])
    expect(r.past.map((a) => a.id)).toEqual(['ontem', 'mes'])
  })

  // Matriz: cada combinação de horário ligado (passado, agora, futuro, falta, nenhum) e próximo
  // do contato (passado, futuro, nenhum). «Próximo compromisso» nunca mostra um horário que já começou.
  const linkedCases = [
    { name: 'ligado passado', linked: { startsAt: NOW - D } },
    { name: 'ligado agora', linked: { startsAt: NOW } },
    { name: 'ligado futuro', linked: { startsAt: NOW + D } },
    { name: 'ligado com falta', linked: { startsAt: NOW - D, missed: true } },
    { name: 'sem ligado', linked: null },
  ]
  const nextCases = [
    { name: 'próximo passado', next: NOW - 2 * H },
    { name: 'próximo futuro', next: NOW + 3 * D },
    { name: 'sem próximo', next: null },
  ]
  for (const l of linkedCases) {
    for (const n of nextCases) {
      for (const missing of [false, true]) {
        it(`Acompanhar: ${l.name}, ${n.name}, missing=${missing}`, () => {
          const f = appointmentFact(l.linked, n.next, missing, NOW, fmt)
          const shown = f.value.match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/)?.[0]
          if (f.label === 'Próximo compromisso' && shown) {
            expect(Date.parse(shown)).toBeGreaterThan(NOW)
          }
          if (f.label === 'Último compromisso') {
            expect(Date.parse(shown!)).toBeLessThanOrEqual(NOW)
          }
        })
      }
    }
  }

  it('Acompanhar: o caso da revisão (qua., 16/12 ligado) passa a «Último compromisso»', () => {
    const f = appointmentFact({ startsAt: Date.UTC(2026, 11, 16, 17) }, null, false, NOW, fmt)
    expect(f.label).toBe('Último compromisso')
  })

  it('Clientes: «Próximo:» só com horário que ainda não começou', () => {
    const base = { id: 'c1', waId: '5511999000111', displayName: 'Cliente Fictícia' } as unknown as InboxDirectoryContact
    const visit = (startsAt: number) => ({ startsAt, serviceName: 'Limpeza de pele' })
    expect(visitLine({ ...base, nextVisit: visit(NOW + D) } as InboxDirectoryContact, 'America/Sao_Paulo', NOW).next).toBe(true)
    const stale = visitLine(
      { ...base, nextVisit: visit(NOW - H), lastVisit: visit(NOW - 30 * D) } as InboxDirectoryContact,
      'America/Sao_Paulo',
      NOW,
    )
    expect(stale.next).toBe(false)
    expect(stale.text).not.toMatch(/^Próximo/)
  })

  it('Horários do contato: o «futuro» que já começou não aparece em «Próximo»', () => {
    const appt = (id: string, startsAt: number) =>
      ({
        id,
        serviceId: 's1',
        serviceName: id,
        professionalId: 'p1',
        professionalName: 'Gi',
        roomResourceName: null,
        startsAt,
        endsAt: startsAt + H,
        status: 'confirmed',
        version: 1,
      }) as unknown as ContactAppointmentItem
    render(
      <ContactHistorySheet
        isOpen
        onClose={() => {}}
        tenantId="t1"
        label="Cliente Fictícia"
        upcoming={[appt('Ontem', NOW - D), appt('Amanha', NOW + D)]}
        past={[]}
        profile={null}
        nowMs={NOW}
      />,
    )
    const nextGroup = screen.getByRole('heading', { name: 'Próximo' }).closest('section')!
    expect(nextGroup.textContent).toContain('Amanha')
    expect(nextGroup.textContent).not.toContain('Ontem')
  })
})
