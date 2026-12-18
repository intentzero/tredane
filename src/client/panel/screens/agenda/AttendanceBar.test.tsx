// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgendaAppointmentItem } from '../../api'
import { AgendaDayList } from './AgendaDayList'
import { arrivedLabel, AttendanceBar, attendancePending, chargedShort } from './AttendanceBar'
import { buildDayEntries } from './dayList'

const H = 3_600_000
const BASE = Date.UTC(2026, 10, 19, 12, 0, 0)

function apt(id: string, startH: number, attendance: AgendaAppointmentItem['attendance'] = null) {
  return {
    id,
    serviceId: 's',
    serviceName: 'Depilação',
    professionalId: 'p',
    professionalName: 'Gi',
    roomResourceId: null,
    roomResourceName: null,
    startsAt: BASE + startH * H,
    endsAt: BASE + (startH + 1) * H,
    occupiesUntil: BASE + (startH + 1) * H,
    status: 'confirmed',
    contactLabel: `Cliente ${id}`,
    contactId: null,
    conversationId: null,
    opportunityId: null,
    version: 1,
    changeReason: null,
    attendance,
  } as AgendaAppointmentItem
}

afterEach(cleanup)

describe('presença por marcar', () => {
  it('só pede presença de quem já começou e ainda não foi marcado', () => {
    expect(attendancePending(apt('a', 0), BASE + H)).toBe(true)
    expect(attendancePending(apt('a', 2), BASE + H)).toBe(false)
    expect(attendancePending(apt('a', 0, 'arrived'), BASE + H)).toBe(false)
  })

  it('pendente mostra Chegou / Não veio; marcado mostra o estado e Desfazer', () => {
    const onSet = vi.fn()
    const { rerender } = render(<AttendanceBar item={apt('a', 0)} now={BASE + H} onSet={onSet} />)
    fireEvent.click(screen.getByRole('button', { name: 'Chegou' }))
    expect(onSet).toHaveBeenCalledWith('a', 'arrived')
    rerender(<AttendanceBar item={apt('a', 0, 'no_show')} now={BASE + H} onSet={onSet} />)
    expect(screen.getByText('Não veio')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(onSet).toHaveBeenCalledWith('a', null)
  })

  it('grade (desktop): botões com texto dentro do bloco; marcada vira selo e «Desfazer» fica num menu', async () => {
    const onSet = vi.fn()
    const { rerender } = render(<AttendanceBar item={apt('a', 0)} now={BASE + H} onSet={onSet} variant="grid" />)
    expect(screen.getByText('Presença:')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Não veio' }))
    expect(onSet).toHaveBeenCalledWith('a', 'no_show')
    rerender(<AttendanceBar item={apt('a', 0, 'arrived')} now={BASE + H} onSet={onSet} variant="grid" />)
    // Sem «Desfazer» solto: só aparece no menu do selo.
    expect(screen.queryByRole('button', { name: 'Desfazer' })).toBeNull()
    const chip = screen.getByRole('button', { name: /Chegou/ })
    expect(chip.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(chip)
    fireEvent.click((await screen.findByRole('menuitem', { name: 'Desfazer' })))
    expect(onSet).toHaveBeenLastCalledWith('a', null)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(chip)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('CSS: a presença na grade não aumenta o bloco e o menu pode flutuar por cima', () => {
    const css = readFileSync(join(__dirname, '../../../ui/panel.css'), 'utf8')
    const week = readFileSync(join(__dirname, 'AgendaDayWeek.tsx'), 'utf8')
    expect(week).not.toMatch(/GRID_(MARK|DONE)_HEIGHT/)
    expect(css).toMatch(/\.agenda-block-wrap--attendance\s*\{[^}]*overflow:\s*visible/s)
    expect(css).toMatch(/\.agenda-attendance-bar--grid\s*\{[^}]*position:\s*absolute/s)
  })

  it('CSS: bloco com presença fica acima da linha «agora» (Chegou / Não veio clicáveis)', () => {
    const css = readFileSync(join(__dirname, '../../../ui/panel.css'), 'utf8')
    // Linha decorativa: não captura toque.
    expect(css).toMatch(/\.agenda-now\s*\{[^}]*pointer-events:\s*none/s)
    // Faixa de presença acima da linha (z-index 2 → wrap com presença em 3).
    expect(css).toMatch(/\.agenda-block-wrap--attendance\s*\{[^}]*z-index:\s*3/s)
    expect(css).toMatch(/\.agenda-now\s*\{[^}]*z-index:\s*2/s)
    expect(css).toMatch(/\.agenda-block-wrap\s*\{[^}]*z-index:\s*1/s)
  })

  it('lista do celular: horários já resolvidos recolhem e abrem num toque', () => {
    const items = [apt('a', 0, 'arrived'), apt('b', 1, 'arrived'), apt('c', 2, 'no_show'), apt('d', 5)]
    const entries = buildDayEntries(items, new Map(), BASE + 4 * H)
    render(
      <AgendaDayList
        entries={entries}
        holds={[]}
        professionals={[{ id: 'p', name: 'Gi' }]}
        timezone="UTC"
        now={BASE + 4 * H}
        onOpen={() => {}}
        onOpenHold={() => {}}
        canMarkAttendance
        onSetAttendance={() => {}}
      />,
    )
    expect(screen.queryByText('Cliente a')).toBeNull()
    expect(screen.getByText('Cliente d')).toBeTruthy()
    const toggle = screen.getByRole('button', {
      name: /3 anteriores · 2 chegaram, 1 não veio/,
    })
    fireEvent.click(toggle)
    expect(screen.getByText('Cliente a')).toBeTruthy()
  })

  it('DEC-315: bloqueios que já acabaram recolhem com o passado; quem pede presença fica à vista', () => {
    const items = [apt('a', 0, 'arrived'), apt('b', 2), apt('d', 6)]
    const entries = [
      ...buildDayEntries(items, new Map(), BASE + 4 * H),
      { kind: 'block' as const, key: 'block:y', startsAt: BASE + 3 * H, endsAt: BASE + 3.5 * H, reason: 'almoco', scope: 'professional' as const },
    ].sort((x, y) => x.startsAt - y.startsAt || (x.kind === 'now' ? 1 : 0) - (y.kind === 'now' ? 1 : 0))
    render(
      <AgendaDayList
        entries={entries}
        holds={[]}
        professionals={[{ id: 'p', name: 'Gi' }]}
        timezone="UTC"
        now={BASE + 4 * H}
        onOpen={() => {}}
        onOpenHold={() => {}}
        canMarkAttendance
        onSetAttendance={() => {}}
      />,
    )
    expect(screen.queryByText('Cliente a')).toBeNull()
    expect(screen.queryByText('Bloqueado')).toBeNull()
    // «b» já começou e não tem presença: continua à vista para a equipe marcar.
    expect(screen.getByText('Cliente b')).toBeTruthy()
    expect(screen.getByText('Cliente d')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /1 anterior · 1 chegou/ }))
    expect(screen.getByText('Cliente a')).toBeTruthy()
    expect(screen.getByText('Bloqueado')).toBeTruthy()
  })
})

describe('selo do valor cobrado (DEC-327 (5)(b))', () => {
  it('ao lado de «Chegou», com a forma de dinheiro do painel (centavos sempre)', () => {
    expect(arrivedLabel({ attendance: 'arrived', chargedCents: 18000 })).toBe('Chegou · R$ 180,00')
    expect(arrivedLabel({ attendance: 'arrived', chargedCents: 18050 })).toBe('Chegou · R$ 180,50')
    expect(arrivedLabel({ attendance: 'arrived', chargedCents: 0 })).toBe('Chegou · R$ 0,00')
    expect(arrivedLabel({ attendance: 'arrived', chargedCents: 123456 })).toBe('Chegou · R$ 1.234,56')
    expect(arrivedLabel({ attendance: 'arrived', chargedCents: null })).toBe('Chegou')
    // Sem «Chegou» não há valor (a API já o limpa; o selo não confia nisso).
    expect(chargedShort({ attendance: 'no_show', chargedCents: 18000 })).toBeNull()
    // Para a equipe a API não manda o campo.
    expect(arrivedLabel({ attendance: 'arrived' })).toBe('Chegou')
  })

  it('o estado marcado no cartão mostra o valor', () => {
    render(
      <AttendanceBar
        item={{ ...apt('a', -1, 'arrived'), chargedCents: 9000 }}
        now={BASE}
        onSet={() => undefined}
      />,
    )
    expect(screen.getByText('Chegou · R$ 90,00')).toBeTruthy()
  })
})
