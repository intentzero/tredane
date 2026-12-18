/**
 * DEC-355 (Confirmado) — aviso de erros de teste à lista de destinatários. Dados fictícios.
 */
import { describe, expect, it } from 'vitest'
import { asyncFromSync } from '../db/admin/async-store'
import { bootAdminDb } from '../db/test-db'
import { setCostAlertRecipients } from '../costs/alert-recipients'
import { createSimulatedEmailTransport } from '../email/simulated'
import { sendTestErrorAlert } from './cost-alerts'

let seq = 0
const ctx = (nowMs = 1_000) => ({ actorClerkUserId: 'user_synth_superadmin', nowMs, newId: () => `tst_${++seq}` })
const BASE = 'https://app.example.test'

describe('sendTestErrorAlert', () => {
  it('com a lista vazia devolve 409 e não envia nem grava', async () => {
    const db = asyncFromSync(bootAdminDb().db)
    const email = createSimulatedEmailTransport()
    const out = await sendTestErrorAlert(db, email, BASE, 'tredane-dev-production', ctx())
    expect(out.status).toBe(409)
    expect(out.body.error).toBe('no_recipients')
    expect(email.mailbox).toHaveLength(0)
    expect(await db.all(`SELECT 1 FROM central_audit_events WHERE action = 'worker_errors.test'`)).toEqual([])
  })

  it('envia a cada destinatário, diz TESTE e audita sem os endereços', async () => {
    const db = asyncFromSync(bootAdminDb().db)
    await setCostAlertRecipients(db, ['a@exemplo.test', 'b@exemplo.test'], ctx())
    const email = createSimulatedEmailTransport()
    const out = await sendTestErrorAlert(db, email, BASE, 'tredane-dev-production', ctx(2_000))
    expect(out).toEqual({ status: 200, body: { emailed: 'sent', recipients: 2 } })
    expect(email.mailbox.map((m) => m.toEmail).sort()).toEqual(['a@exemplo.test', 'b@exemplo.test'])
    const msg = email.mailbox[0]!
    expect(msg.subject).toContain('TESTE')
    expect(msg.template === 'worker_error_alert' && msg.text).toContain('não há erro nenhum')
    const audit = await db.all<{ metadata_json: string; outcome: string }>(
      `SELECT metadata_json, outcome FROM central_audit_events WHERE action = 'worker_errors.test'`,
    )
    expect(audit).toHaveLength(1)
    expect(audit[0]!.outcome).toBe('success')
    expect(audit[0]!.metadata_json).not.toContain('@')
  })

  it('não toca na deduplicação do vigia (worker_errors.alert)', async () => {
    const db = asyncFromSync(bootAdminDb().db)
    await setCostAlertRecipients(db, ['a@exemplo.test'], ctx())
    await sendTestErrorAlert(db, createSimulatedEmailTransport(), BASE, 'w', ctx())
    expect(await db.all(`SELECT 1 FROM central_audit_events WHERE action = 'worker_errors.alert'`)).toEqual([])
  })

  it('e-mail que falha fica registado como falha e a resposta diz-o', async () => {
    const db = asyncFromSync(bootAdminDb().db)
    await setCostAlertRecipients(db, ['a@exemplo.test'], ctx())
    const email = createSimulatedEmailTransport()
    email.failNext(5)
    const out = await sendTestErrorAlert(db, email, BASE, 'w', ctx())
    expect(out.status === 200 && out.body.emailed).toBe('failed')
    const row = await db.get<{ outcome: string }>(`SELECT outcome FROM central_audit_events WHERE action = 'worker_errors.test'`)
    expect(row?.outcome).toBe('error')
  })
})
