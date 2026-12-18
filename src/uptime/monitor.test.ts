import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { fromNodeSqlite } from '../clinic/store'
import { ackNotice, ensureSchema, probeHealth, recordCheck, summarize, type CheckResult } from './monitor'
import { renderNoticeEmail, renderStatusPage } from './render'

const T0 = Date.UTC(2026, 11, 17, 12, 0, 0)
const MIN = 60_000
const OK: CheckResult = { ok: true, status: 200, ms: 80 }
const FAIL: CheckResult = { ok: false, status: 0, ms: 10_000 }

function db() {
  const d = fromNodeSqlite(new DatabaseSync(':memory:'))
  ensureSchema(d)
  return d
}

describe('probeHealth', () => {
  const res = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status })
  it('aceita só 200 com status ok', async () => {
    expect((await probeHealth('https://x/api/health', res(200, { status: 'ok' }) as typeof fetch)).ok).toBe(true)
    expect((await probeHealth('https://x/api/health', res(200, { status: 'degraded' }) as typeof fetch)).ok).toBe(false)
    expect((await probeHealth('https://x/api/health', res(503, { status: 'ok' }) as typeof fetch)).ok).toBe(false)
  })
  it('corpo que não é JSON, erro de rede e tempo esgotado contam como falha, sem lançar', async () => {
    const html = (async () => new Response('<html>erro 1101</html>', { status: 200 })) as typeof fetch
    expect((await probeHealth('https://x', html)).ok).toBe(false)
    const boom = (async () => {
      throw new Error('rede')
    }) as typeof fetch
    expect(await probeHealth('https://x', boom)).toMatchObject({ ok: false, status: 0 })
    const hang = ((_u: string, init?: RequestInit) =>
      new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('abort'))))) as typeof fetch
    expect(await probeHealth('https://x', hang, Date.now, 20)).toMatchObject({ ok: false, status: 0 })
  })
})

describe('recordCheck', () => {
  it('uma ou duas falhas seguidas não são queda', () => {
    const d = db()
    expect(recordCheck(d, T0, FAIL)).toBeNull()
    expect(recordCheck(d, T0 + MIN, FAIL)).toBeNull()
    expect(recordCheck(d, T0 + 2 * MIN, OK)).toBeNull()
    expect(summarize(d, T0 + 2 * MIN).state).toBe('up')
  })

  it('três falhas seguidas: «caiu» com a hora da primeira falha, repetido até confirmar', () => {
    const d = db()
    recordCheck(d, T0, FAIL)
    recordCheck(d, T0 + MIN, FAIL)
    expect(recordCheck(d, T0 + 2 * MIN, FAIL)).toEqual({ kind: 'down', since: T0 })
    // o e-mail falhou: o minuto seguinte tenta de novo
    expect(recordCheck(d, T0 + 3 * MIN, FAIL)).toEqual({ kind: 'down', since: T0 })
    ackNotice(d, 'down')
    expect(recordCheck(d, T0 + 4 * MIN, FAIL)).toBeNull()
    expect(summarize(d, T0 + 4 * MIN)).toMatchObject({ state: 'down', downSince: T0 })
  })

  it('volta: «voltou» com a duração só se o «caiu» foi enviado; repete até confirmar', () => {
    const d = db()
    for (let i = 0; i < 3; i++) recordCheck(d, T0 + i * MIN, FAIL)
    ackNotice(d, 'down')
    expect(recordCheck(d, T0 + 10 * MIN, OK)).toEqual({ kind: 'up', downMinutes: 10 })
    expect(recordCheck(d, T0 + 11 * MIN, OK)).toEqual({ kind: 'up', downMinutes: 0 })
    ackNotice(d, 'up')
    expect(recordCheck(d, T0 + 12 * MIN, OK)).toBeNull()
    expect(summarize(d, T0 + 12 * MIN).state).toBe('up')
  })

  it('queda que nunca chegou a ser avisada não gera «voltou»', () => {
    const d = db()
    for (let i = 0; i < 3; i++) recordCheck(d, T0 + i * MIN, FAIL)
    expect(recordCheck(d, T0 + 3 * MIN, OK)).toBeNull()
  })

  it('guarda só 48 h de verificações', () => {
    const d = db()
    recordCheck(d, T0, OK)
    recordCheck(d, T0 + 49 * 60 * MIN, OK)
    expect(d.get<{ n: number }>('SELECT COUNT(*) AS n FROM checks')?.n).toBe(1)
  })
})

describe('summarize e página', () => {
  it('sem verificações: estado desconhecido, sem percentagem', () => {
    const s = summarize(db(), T0)
    expect(s).toMatchObject({ state: 'unknown', uptimePct: null, lastCheckAt: null })
    expect(s.buckets).toHaveLength(24)
    expect(renderStatusPage(s)).toContain('Sem verificação recente')
  })

  it('percentagem das últimas 24 h e blocos por hora', () => {
    const d = db()
    for (let i = 0; i < 99; i++) recordCheck(d, T0 + i * MIN, OK)
    recordCheck(d, T0 + 99 * MIN, FAIL)
    const s = summarize(d, T0 + 99 * MIN + 1)
    expect(s.uptimePct).toBe(99)
    expect(s.state).toBe('up')
    expect(s.buckets.reduce((a, b) => a + b.total, 0)).toBe(100)
    expect(s.buckets.reduce((a, b) => a + b.failed, 0)).toBe(1)
    const html = renderStatusPage(s)
    expect(html).toContain('Tudo funcionando')
    expect(html).toContain('99%')
  })

  it('verificação parada há mais de 5 min: não afirma que está no ar', () => {
    const d = db()
    recordCheck(d, T0, OK)
    expect(summarize(d, T0 + 6 * MIN).state).toBe('unknown')
  })

  it('página fora do ar mostra desde quando, sem detalhe técnico', () => {
    const d = db()
    for (let i = 0; i < 3; i++) recordCheck(d, T0 + i * MIN, { ok: false, status: 503, ms: 40 })
    const html = renderStatusPage(summarize(d, T0 + 3 * MIN))
    expect(html).toContain('Fora do ar')
    expect(html).toContain('Sem resposta desde')
    expect(html).not.toContain('503')
  })
})

describe('e-mails', () => {
  it('«caiu» e «voltou» com a ligação à página', () => {
    const down = renderNoticeEmail({ kind: 'down', since: T0 }, 'https://status.example.test')
    expect(down.subject).toBe('Tredane — produção fora do ar')
    expect(down.text).toContain('https://status.example.test')
    expect(down.text).toContain('17/12')
    const up = renderNoticeEmail({ kind: 'up', downMinutes: 12 }, 'https://status.example.test')
    expect(up.subject).toBe('Tredane — produção voltou')
    expect(up.text).toContain('cerca de 12 min')
    expect(renderNoticeEmail({ kind: 'up', downMinutes: 0 }, 'x').text).not.toContain('cerca de')
  })
})

describe('configuração', () => {
  it('uptime/wrangler.jsonc aponta para este Worker e vigia a produção', async () => {
    const { readFileSync } = await import('node:fs')
    const text = readFileSync('uptime/wrangler.jsonc', 'utf8')
    expect(text).toContain('"main": "../src/uptime/worker.ts"')
    expect(text).toContain('"class_name": "UptimeMonitor"')
    expect(text).toContain('"HEALTH_URL": "https://app.tredane.com/api/health"')
    expect(text).toContain('"pattern": "status.tredane.com"')
  })
})
