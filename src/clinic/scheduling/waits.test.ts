import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { serializeAgendaView } from '../../scheduling/serialize'
import { workerCaller } from '../envelopes'
import { homeSummaryOp } from '../home/summary'
import { newId } from '../ids'
import type { ClinicDb } from '../store'
import { bootClinicDb } from '../test-db'
import { queryAgendaViewOp } from './views'
import { clinicDayBounds } from './timezone'
import { listAgendaWaits } from './waits'

const TZ = 'America/Sao_Paulo'
const H = 3_600_000
const TENANT = 'clinic-demo-waits'
const OWNER = 'user_synth_owner_a'

/** Sexta, 11/12/2026, 15:00 em São Paulo. */
const TODAY = '2026-12-11'
const dayStart = clinicDayBounds(TZ, TODAY).dayStartsAt
const NOW = dayStart + 15 * H

type Fixture = (db: ClinicDb) => void

function appt(
  db: ClinicDb,
  startsAt: number,
  extra: { status?: string; attendance?: string | null; presence?: string | null } = {},
) {
  db.run(
    `INSERT INTO appointments (id, tenant_id, service_id, professional_id, contact_label,
       starts_at, ends_at, status, created_at, attendance, presence_state)
     VALUES (?, ?, 'svc', 'pro', 'Cliente Fictícia', ?, ?, ?, ?, ?, ?)`,
    newId('apt'),
    TENANT,
    startsAt,
    startsAt + H,
    extra.status ?? 'confirmed',
    NOW,
    extra.attendance ?? null,
    extra.presence ?? null,
  )
}

function pix(db: ClinicDb, expiresAt: number | null, status = 'awaiting_payment', startsAt: number | null = null) {
  db.run(
    `INSERT INTO pix_charges (id, tenant_id, account_id, provider, external_reference,
       amount_cents, status, expires_at, starts_at, professional_id, created_at, updated_at)
     VALUES (?, ?, 'acc', 'woovi', ?, 5000, ?, ?, ?, ?, ?, ?)`,
    newId('pix'),
    TENANT,
    newId('ref'),
    status,
    expiresAt,
    startsAt,
    startsAt != null ? 'pro' : null,
    NOW,
    NOW,
  )
}

/**
 * DEC-372 (1): o que espera por você — matriz de casos. Cada caso diz quantos itens a regra
 * única deve dar; o teste confere que o Início e a Agenda (Dia de hoje, Semana de outro mês e a
 * resposta serializada ao painel) dão esse mesmo número.
 */
const CASES: Array<[string, Fixture, number]> = [
  ['nada', () => {}, 0],
  [
    'presenças de hoje já começadas e por marcar (as «passadas»)',
    (db) => {
      appt(db, dayStart + 9 * H)
      appt(db, dayStart + 10 * H)
      appt(db, dayStart + 14 * H + 30 * 60_000) // começou às 14:30, ainda a decorrer
    },
    3,
  ],
  [
    'presença já marcada, cancelada, de ontem ou que ainda não começou não espera',
    (db) => {
      appt(db, dayStart + 9 * H, { attendance: 'arrived' })
      appt(db, dayStart + 10 * H, { attendance: 'no_show' })
      appt(db, dayStart + 11 * H, { status: 'cancelled' })
      appt(db, dayStart - 10 * H) // ontem, por marcar: fora do dia
      appt(db, dayStart + 17 * H) // ainda não começou
    },
    0,
  ],
  [
    'Pix por pagar (com e sem horário); vencido e pago não',
    (db) => {
      pix(db, NOW + H)
      pix(db, NOW + 2 * H, 'awaiting_payment', dayStart + 40 * H) // horário noutro dia: conta na mesma
      pix(db, null)
      pix(db, NOW - H) // vencido
      pix(db, NOW + H, 'paid')
    },
    3,
  ],
  [
    'presença perguntada pelo canal e sem resposta (DEC-234)',
    (db) => {
      appt(db, NOW + 20 * H, { presence: 'asked' })
      appt(db, NOW + 30 * H, { presence: 'confirmed' })
    },
    1,
  ],
  [
    'tudo junto: a pergunta já começada passa a presença por marcar (uma linha, não duas)',
    (db) => {
      appt(db, dayStart + 9 * H)
      appt(db, dayStart + 13 * H, { presence: 'asked' })
      pix(db, NOW + H)
      appt(db, NOW + 20 * H, { presence: 'asked' })
    },
    4,
  ],
]

describe('DEC-372 (1) — uma só fonte para «Precisa de você»', () => {
  it.each(CASES)('%s: Início e Agenda contam o mesmo', (_label, fixture, expected) => {
    const clock = createControllableClock(NOW)
    const { db, close } = bootClinicDb({ clock })
    try {
      const caller = workerCaller(TENANT, OWNER)
      homeSummaryOp(db, caller, clock) // liga a clínica ao tenant
      fixture(db)

      const waits = listAgendaWaits(db, TENANT, TZ, NOW)
      expect(waits).toHaveLength(expected)

      const home = homeSummaryOp(db, caller, clock)
      // Sem conversas, tudo o que o Início conta é da agenda.
      expect(home.needsYou.nonConversationTotal).toBe(expected)
      expect(home.needsYou.total).toBe(expected)

      const day = queryAgendaViewOp(db, caller, { view: 'day', date: TODAY }, clock)
      expect(day.waits).toHaveLength(expected)
      // A fila da Agenda não depende do intervalo pedido: a Semana de outro mês conta o mesmo.
      const other = queryAgendaViewOp(db, caller, { view: 'week', date: '2027-01-20' }, clock)
      expect(other.waits.map((w) => w.key)).toEqual(day.waits.map((w) => w.key))
      // O que o painel recebe (sem o valor do Pix) tem as mesmas linhas.
      const wire = serializeAgendaView(day)
      expect(wire.waits.map((w) => w.key)).toEqual(day.waits.map((w) => w.key))
      expect(wire.waits.some((w) => 'amountCents' in w)).toBe(false)
      // A vista da profissional não recebe a fila.
      expect(serializeAgendaView(day, { professionalView: true }).waits).toEqual([])

      // E as mesmas linhas: cada item da Agenda está na fila do Início com a mesma chave.
      const homeKeys = home.needsYou.queue.map((q) => q.key)
      for (const w of waits.slice(0, homeKeys.length)) expect(homeKeys).toContain(w.key)

      // «Tudo em dia» no Início só quando a Agenda também não tem nada.
      expect(home.needsYou.queue.length === 0).toBe(day.waits.length === 0)
    } finally {
      close()
    }
  })
})
