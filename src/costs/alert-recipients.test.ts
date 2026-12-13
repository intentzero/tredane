/**
 * DEC-285 (Paulo, 13/12/2026) — destinatários dos avisos de custo definidos na Platform Admin.
 * Dados fictícios.
 */
import { describe, expect, it } from 'vitest'
import { asyncFromSync } from '../db/admin/async-store'
import { bootAdminDb } from '../db/test-db'
import { getCostAlertRecipients, putCostAlertRecipients } from '../platform/cost-alerts'
import {
  COST_ALERT_RECIPIENTS_MAX,
  RecipientsInputError,
  deliverToRecipients,
  listCostAlertRecipients,
  setCostAlertRecipients,
  validateRecipients,
} from './alert-recipients'

let seq = 0
const ctx = (nowMs = 1_000) => ({ actorClerkUserId: 'user_synth_superadmin', nowMs, newId: () => `rcp_${++seq}` })

describe('validateRecipients', () => {
  it('minúsculas, sem espaços, sem linhas vazias e sem repetidos', () => {
    expect(validateRecipients({ emails: [' Paulo@Exemplo.test ', '', 'ops@exemplo.test', 'paulo@exemplo.test'] })).toEqual([
      'paulo@exemplo.test',
      'ops@exemplo.test',
    ])
    expect(validateRecipients({ emails: [] })).toEqual([])
  })

  it('recusa o que não é lista, o que não parece e-mail e mais de 10', () => {
    for (const bad of [null, {}, { emails: 'a@b.test' }, { emails: [3] }]) {
      expect(() => validateRecipients(bad)).toThrow(RecipientsInputError)
    }
    for (const bad of ['sem-arroba', 'a@b', 'a b@c.test', '@c.test', 'a@.test', 'a@b..test']) {
      expect(() => validateRecipients({ emails: [bad] }), bad).toThrow(/não parece um e-mail/)
    }
    const eleven = Array.from({ length: COST_ALERT_RECIPIENTS_MAX + 1 }, (_, i) => `p${i}@exemplo.test`)
    expect(() => validateRecipients({ emails: eleven })).toThrow(/No máximo 10/)
    expect(validateRecipients({ emails: eleven.slice(0, 10) })).toHaveLength(10)
  })

  it('a mensagem de erro diz a posição, não repete o endereço', () => {
    try {
      validateRecipients({ emails: ['ok@exemplo.test', 'segredo-pessoal'] })
    } catch (e) {
      expect((e as Error).message).toBe('O endereço 2 não parece um e-mail.')
    }
  })
})

describe('setCostAlertRecipients', () => {
  it('grava só a diferença, mantém a ordem de entrada e audita a contagem, não os endereços', async () => {
    const b = bootAdminDb()
    try {
      const db = asyncFromSync(b.db)
      expect(await listCostAlertRecipients(db)).toEqual([])
      const first = await setCostAlertRecipients(db, ['a@exemplo.test', 'b@exemplo.test'], ctx(1_000))
      expect(first).toEqual({ emails: ['a@exemplo.test', 'b@exemplo.test'], changed: true })
      const second = await setCostAlertRecipients(db, ['b@exemplo.test', 'c@exemplo.test'], ctx(2_000))
      expect(second.emails).toEqual(['b@exemplo.test', 'c@exemplo.test'])
      // b manteve a data de entrada; só o c é novo.
      const rows = await db.all<{ email: string; added_at: number }>('SELECT email, added_at FROM cost_alert_recipients ORDER BY email')
      expect(rows).toEqual([
        { email: 'b@exemplo.test', added_at: 1_000 },
        { email: 'c@exemplo.test', added_at: 2_000 },
      ])
      const audit = await db.all<{ metadata_json: string }>(
        `SELECT metadata_json FROM central_audit_events WHERE action = 'cost_alert_recipients.set' ORDER BY occurred_at`,
      )
      expect(audit.map((a) => JSON.parse(a.metadata_json))).toEqual([
        { before: 0, after: 2, added: 2, removed: 0 },
        { before: 2, after: 2, added: 1, removed: 1 },
      ])
      expect(audit.map((a) => a.metadata_json).join('')).not.toContain('@')
    } finally {
      b.close()
    }
  })

  it('guardar a mesma lista não muda nem audita; lista vazia desliga os e-mails', async () => {
    const b = bootAdminDb()
    try {
      const db = asyncFromSync(b.db)
      await setCostAlertRecipients(db, ['a@exemplo.test'], ctx())
      expect((await setCostAlertRecipients(db, ['a@exemplo.test'], ctx())).changed).toBe(false)
      expect((await setCostAlertRecipients(db, [], ctx())).emails).toEqual([])
      const n = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM central_audit_events WHERE action = 'cost_alert_recipients.set'`)
      expect(n!.n).toBe(2)
    } finally {
      b.close()
    }
  })
})

describe('rotas', () => {
  it('GET devolve a lista e o máximo; PUT valida e devolve 400 sem gravar', async () => {
    const b = bootAdminDb()
    try {
      const db = asyncFromSync(b.db)
      expect(await getCostAlertRecipients(db)).toEqual({ status: 200, body: { emails: [], max: 10 } })
      const bad = await putCostAlertRecipients(db, { emails: ['ok@exemplo.test', 'mau'] }, ctx())
      expect(bad).toEqual({ status: 400, body: { error: 'invalid_recipients', message: 'O endereço 2 não parece um e-mail.' } })
      expect(await listCostAlertRecipients(db)).toEqual([])
      const ok = await putCostAlertRecipients(db, { emails: ['Ok@Exemplo.test'] }, ctx())
      expect(ok).toEqual({ status: 200, body: { emails: ['ok@exemplo.test'], changed: true, max: 10 } })
    } finally {
      b.close()
    }
  })
})

describe('deliverToRecipients', () => {
  it('sent se pelo menos um saiu, failed se nenhum, no_recipient sem lista; uma exceção não impede os outros', async () => {
    const sent: string[] = []
    expect(await deliverToRecipients([], async () => ({ ok: true }))).toBe('no_recipient')
    expect(await deliverToRecipients(['a@x.test', 'b@x.test'], async () => ({ ok: false }))).toBe('failed')
    const out = await deliverToRecipients(['a@x.test', 'b@x.test', 'c@x.test'], async (to) => {
      if (to === 'b@x.test') throw new Error('boom')
      sent.push(to)
      return { ok: true }
    })
    expect(out).toBe('sent')
    expect(sent).toEqual(['a@x.test', 'c@x.test'])
  })
})
