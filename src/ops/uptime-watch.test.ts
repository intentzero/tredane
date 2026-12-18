import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { createSimulatedEmailTransport } from '../email/simulated'
import { readUptimeStatus, runUptimeWatch, UPTIME_ALERT_REPEAT_MS, type UptimeRead } from './uptime-watch'

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0)
const MIN = 60_000
let seq = 0

const json = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch

describe('readUptimeStatus', () => {
  it('verificação recente: ok', async () => {
    expect(await readUptimeStatus('https://s/status.json', json({ lastCheckAt: NOW - 2 * MIN }), NOW)).toEqual({ ok: true, ageMin: 2 })
  })
  it('verificação com mais de 5 minutos, sem verificações, HTTP de erro, não-JSON ou rede: falha com motivo', async () => {
    expect(await readUptimeStatus('u', json({ lastCheckAt: NOW - 7 * MIN }), NOW)).toEqual({ ok: false, reason: 'a última verificação foi há 7 minutos' })
    expect((await readUptimeStatus('u', json({ lastCheckAt: null }), NOW)).ok).toBe(false)
    expect(await readUptimeStatus('u', json({}, 522), NOW)).toEqual({ ok: false, reason: 'a página de estado respondeu HTTP 522' })
    const html = (async () => new Response('<html>', { status: 200 })) as typeof fetch
    expect(await readUptimeStatus('u', html, NOW)).toEqual({ ok: false, reason: 'a página de estado não devolveu JSON' })
    const boom = (async () => {
      throw new Error('x')
    }) as typeof fetch
    expect(await readUptimeStatus('u', boom, NOW)).toEqual({ ok: false, reason: 'a página de estado não respondeu' })
  })
  it('o estado «down» da página não é falha deste vigia (a produção é quem corre isto)', async () => {
    expect((await readUptimeStatus('u', json({ state: 'down', lastCheckAt: NOW - MIN }), NOW)).ok).toBe(true)
  })
})

describe('runUptimeWatch', () => {
  const setup = () => {
    const db = asyncFromSync(bootAdminDb().db)
    const email = createSimulatedEmailTransport()
    const deps = (nowMs: number, read: UptimeRead) => ({
      db,
      nowMs,
      service: 'tredane-dev-production',
      read: async () => read,
      email,
      toEmails: ['ops@example.test'],
      appBaseUrl: 'https://app.example.test',
      newId: () => `uw_${++seq}`,
    })
    return { db, email, deps }
  }
  const BAD: UptimeRead = { ok: false, reason: 'a última verificação foi há 9 minutos' }

  it('página em dia: nada gravado', async () => {
    const { db, deps } = setup()
    expect(await runUptimeWatch(deps(NOW, { ok: true, ageMin: 1 }))).toEqual({ ok: true, ageMin: 1 })
    const n = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM central_audit_events WHERE action LIKE 'worker_errors.uptime%'`)
    expect(n?.n).toBe(0)
  })

  it('uma falha só fica na auditoria; a segunda seguida avisa, com o motivo no e-mail', async () => {
    const { email, deps } = setup()
    expect(await runUptimeWatch(deps(NOW, BAD))).toMatchObject({ failedRuns: 1, alerted: false })
    expect(email.mailbox).toHaveLength(0)
    expect(await runUptimeWatch(deps(NOW + 10 * MIN, BAD))).toMatchObject({ failedRuns: 2, alerted: true, emailed: 'sent' })
    const msg = email.mailbox[0]
    expect(msg?.subject).toContain('O vigia externo da produção (página de estado) parou')
    expect(msg?.template === 'worker_error_alert' ? msg.text : '').toContain('a última verificação foi há 9 minutos')
  })

  it('corrida boa no meio quebra a sequência', async () => {
    const { email, deps } = setup()
    await runUptimeWatch(deps(NOW, BAD))
    await runUptimeWatch(deps(NOW + 10 * MIN, { ok: true, ageMin: 0 }))
    expect(await runUptimeWatch(deps(NOW + 20 * MIN, BAD))).toMatchObject({ failedRuns: 1, alerted: false })
    expect(email.mailbox).toHaveLength(0)
  })

  it('repete no máximo de 6 em 6 horas', async () => {
    const { email, deps } = setup()
    await runUptimeWatch(deps(NOW, BAD))
    await runUptimeWatch(deps(NOW + 10 * MIN, BAD))
    await runUptimeWatch(deps(NOW + 20 * MIN, BAD))
    expect(email.mailbox).toHaveLength(1)
    const later = NOW + UPTIME_ALERT_REPEAT_MS + 20 * MIN
    await runUptimeWatch(deps(later, BAD))
    expect(await runUptimeWatch(deps(later + 10 * MIN, BAD))).toMatchObject({ alerted: true })
    expect(email.mailbox).toHaveLength(2)
  })

  it('sem destinatários: regista o alerta sem e-mail', async () => {
    const { deps } = setup()
    const d = (n: number) => ({ ...deps(n, BAD), email: null, toEmails: [] as string[] })
    await runUptimeWatch(d(NOW))
    expect(await runUptimeWatch(d(NOW + 10 * MIN))).toMatchObject({ alerted: true, emailed: 'no_recipient' })
  })
})

describe('configuração', () => {
  it('só produção tem UPTIME_STATUS_URL', async () => {
    const { readFileSync } = await import('node:fs')
    const text = readFileSync('wrangler.jsonc', 'utf8')
    const prod = text.slice(text.indexOf('"production": {'))
    const rest = text.slice(0, text.indexOf('"production": {'))
    expect(prod).toContain('"UPTIME_STATUS_URL": "https://status.tredane.com/status.json"')
    expect(rest).not.toContain('UPTIME_STATUS_URL')
  })
})
