import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { createSimulatedEmailTransport } from '../email/simulated'
import { CRON_ALERT_REPEAT_MS, CRON_STALE_MS, runCronWatch } from './cron-watch'

const NOW = Date.UTC(2026, 11, 17, 15, 5, 0)
let seq = 0
const MIN = 60_000

async function setup(readAtMs: number | null) {
  const db = asyncFromSync(bootAdminDb().db)
  if (readAtMs != null) {
    await db.run(
      `INSERT INTO tenant_health_summary (tenant_id, read_at, last_ok_at, status) VALUES ('clinic-demo-a', ?, NULL, 'unreachable')`,
      readAtMs,
    )
  }
  const email = createSimulatedEmailTransport()
  const deps = (nowMs: number) => ({
    db,
    nowMs,
    service: 'tredane-dev-production',
    email,
    toEmails: ['ops@example.test'],
    appBaseUrl: 'https://app.example.test',
    newId: () => `cw_${++seq}`,
  })
  return { db, email, deps }
}

describe('runCronWatch', () => {
  it('leitura recente: nada a avisar', async () => {
    const { email, deps } = await setup(NOW - 5 * MIN)
    expect(await runCronWatch(deps(NOW))).toEqual({ state: 'fresh', ageMin: 5 })
    expect(email.mailbox).toHaveLength(0)
  })

  it('sem nenhuma leitura gravada: não há o que medir, não avisa', async () => {
    const { email, deps } = await setup(null)
    expect(await runCronWatch(deps(NOW))).toEqual({ state: 'no_data' })
    expect(email.mailbox).toHaveLength(0)
  })

  it('no limite exato ainda é fresco; um minuto depois avisa, com os minutos no texto', async () => {
    const { email, deps } = await setup(NOW - CRON_STALE_MS)
    expect((await runCronWatch(deps(NOW))).state).toBe('fresh')
    const out = await runCronWatch(deps(NOW + MIN))
    expect(out).toMatchObject({ state: 'stale', ageMin: 26, alerted: true, emailed: 'sent' })
    const msg = email.mailbox[0]
    expect(msg?.subject).toContain('O cron de saúde de tredane-dev-production parou')
    expect(msg?.template === 'worker_error_alert' ? msg.text : '').toContain('há 26 minutos')
  })

  it('repete no máximo de 6 em 6 horas', async () => {
    const { db, email, deps } = await setup(NOW - 60 * MIN)
    expect(await runCronWatch(deps(NOW))).toMatchObject({ alerted: true })
    expect(await runCronWatch(deps(NOW + 30 * MIN))).toMatchObject({ state: 'stale', alerted: false })
    expect(email.mailbox).toHaveLength(1)
    expect(await runCronWatch(deps(NOW + CRON_ALERT_REPEAT_MS + MIN))).toMatchObject({ alerted: true })
    expect(email.mailbox).toHaveLength(2)
    const n = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM central_audit_events WHERE action = 'worker_errors.cron_stalled'`)
    expect(n?.n).toBe(2)
  })

  it('várias clínicas: conta a leitura mais recente, não a mais antiga', async () => {
    const { db, email, deps } = await setup(NOW - 120 * MIN)
    await db.run(`INSERT INTO tenant_health_summary (tenant_id, read_at, last_ok_at, status) VALUES ('clinic-demo-b', ?, NULL, 'ok')`, NOW - 3 * MIN)
    expect((await runCronWatch(deps(NOW))).state).toBe('fresh')
    expect(email.mailbox).toHaveLength(0)
  })

  it('sem destinatários: regista o alerta sem e-mail', async () => {
    const { deps } = await setup(NOW - 60 * MIN)
    const out = await runCronWatch({ ...deps(NOW), toEmails: [], email: null })
    expect(out).toMatchObject({ alerted: true, emailed: 'no_recipient' })
  })
})

describe('gatilhos em wrangler.jsonc', () => {
  it('produção tem o gatilho do vigia e o de saúde; staging não tem o do vigia', async () => {
    const { readFileSync } = await import('node:fs')
    const { HEALTH_CRON } = await import('./health-cron')
    const { CRON_WATCH_CRON } = await import('./cron-watch')
    const text = readFileSync('wrangler.jsonc', 'utf8')
    const prod = text.slice(text.indexOf('"production": {'))
    const staging = text.slice(text.indexOf('"staging": {'), text.indexOf('"production": {'))
    expect(prod).toContain(`"${CRON_WATCH_CRON}"`)
    expect(prod).toContain(`"${HEALTH_CRON}"`)
    expect(staging).not.toContain(`"${CRON_WATCH_CRON}"`)
  })
})
