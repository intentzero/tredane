/**
 * DEC-355 (Confirmado) — vigia dos erros do Worker de produção.
 *
 * Prova da classe: um erro que chega ao vigia nunca vira «zero erros» por formato desconhecido
 * (a resposta que não se reconhece é erro explícito); o texto do erro perde o que identifica
 * alguém antes de sair; o mesmo erro repete no máximo uma vez por hora e um erro novo não fica
 * escondido atrás de um antigo; um erro de esquema ou migração sai marcado à parte; sem
 * destinatários só há log e auditoria; nada é desligado. Uma invocação que acaba em falha sem
 * texto de erro (exceção não apanhada, CPU, memória, script em falta) também conta, e o cliente a
 * desligar não conta (DEC-355 (3)).
 */
import { describe, expect, it } from 'vitest'
import { bootAdminDb } from '../db/test-db'
import { asyncFromSync } from '../db/admin/async-store'
import { createSimulatedEmailTransport } from '../email/simulated'
import {
  handleWatchFailure,
  ERROR_ALERT_REPEAT_MS,
  FAILED_OUTCOMES,
  buildErrorQuery,
  buildFailureQuery,
  errorMinFromEnv,
  errorSignature,
  failureMessageOf,
  fetchWorkerErrors,
  isMigrationError,
  mergeWorkerErrors,
  normalizeErrorMessage,
  parseWorkerErrors,
  runErrorWatch,
  type WorkerErrorsFetch,
} from './error-watch'

const NOW = Date.UTC(2026, 11, 16, 20, 0, 0)
let seq = 0
const newId = () => `ew_${++seq}`
const ev = (error: string) => ({ $metadata: { error, service: 'tredane-dev-production' } })
const ok = (events: unknown[], count?: number) => ({ success: true, result: { events: { count: count ?? events.length, events } } })

describe('normalizeErrorMessage', () => {
  it('tira ids, e-mails e números longos e limita o tamanho', () => {
    const m = normalizeErrorMessage('falhou ctc_e01d058791cb4b00 de ana@exemplo.test tel 5511999000111 em 123e4567-e89b-12d3-a456-426614174000')
    expect(m).toBe('falhou <id> de <email> tel <n> em <id>')
    expect(normalizeErrorMessage('x'.repeat(500)).length).toBeLessThanOrEqual(160)
    expect(normalizeErrorMessage(undefined)).toBe('')
  })

  it('o mesmo erro com ids diferentes dá a mesma assinatura', () => {
    const a = normalizeErrorMessage('no such column: wa_id (cnv_aaaaaaaa11111111)')
    const b = normalizeErrorMessage('no such column: wa_id (cnv_bbbbbbbb22222222)')
    expect(errorSignature(a)).toBe(errorSignature(b))
  })
})

describe('isMigrationError', () => {
  it.each([
    'clinic schema not ready: esperada 99, encontrada 98',
    'SqliteError: FOREIGN KEY constraint failed',
    'no such column: wa_id',
    'migração 99 falhou',
  ])('reconhece %s', (m) => expect(isMigrationError(m)).toBe(true))
  it('não marca um erro comum', () => expect(isMigrationError('TypeError: x is undefined')).toBe(false))
})

describe('parseWorkerErrors', () => {
  it('agrupa por texto limpo e ordena pelos mais frequentes', () => {
    const r = parseWorkerErrors(ok([ev('A falhou'), ev('B falhou'), ev('A falhou')]))
    expect(r).toEqual({ ok: true, total: 3, groups: [{ message: 'A falhou', count: 2 }, { message: 'B falhou', count: 1 }] })
  })

  it('usa a contagem da API quando há mais eventos do que os devolvidos', () => {
    const r = parseWorkerErrors(ok([ev('A')], 250))
    expect(r.ok && r.total).toBe(250)
  })

  it('formato que não se reconhece é erro, nunca zero erros', () => {
    expect(parseWorkerErrors(null).ok).toBe(false)
    expect(parseWorkerErrors({ success: true, result: {} }).ok).toBe(false)
    expect(parseWorkerErrors({ success: true, result: { eventos: [] } }).ok).toBe(false)
    const refused = parseWorkerErrors({ success: false, errors: [{ message: 'Authentication error' }] })
    expect(refused.ok === false && refused.error).toContain('Authentication error')
  })

  it('lista vazia de eventos é zero erros verdadeiro', () => {
    expect(parseWorkerErrors(ok([]))).toEqual({ ok: true, total: 0, groups: [] })
  })
})

const failed = (outcome: string, entrypoint?: string, eventType?: string) => ({
  $metadata: { service: 'tredane-dev-production' },
  $workers: { outcome, entrypoint, eventType },
})

describe('falhas sem texto de erro (DEC-355 (3))', () => {
  it('a leitura das falhas pede só os estados de falha e só o que não tem erro (sem contar duas vezes)', () => {
    const q = buildFailureQuery('w', 1, 2) as { parameters: { filters: Array<{ key: string; operation: string; value?: string }> } }
    const byKey = Object.fromEntries(q.parameters.filters.map((f) => [f.key, f]))
    expect(byKey['$metadata.error']!.operation).toBe('is_null')
    const re = new RegExp(byKey['$workers.outcome']!.value!)
    for (const o of FAILED_OUTCOMES) expect(re.test(o)).toBe(true)
    // O cliente a desligar, o sucesso e o estado indefinido não são falha do Worker.
    for (const o of ['ok', 'canceled', 'responseStreamDisconnected', 'unknown', 'exceptionX', 'xexception']) expect(re.test(o)).toBe(false)
  })

  it('o texto diz o estado, quem tratou e por que via, sem identificadores', () => {
    expect(failureMessageOf(failed('exception', 'ClinicDurableObject', 'fetch'))).toBe(
      'Invocação terminou em exception sem erro registado (ClinicDurableObject, fetch)',
    )
    expect(failureMessageOf(failed('exceededCpu'))).toBe('Invocação terminou em exceededCpu sem erro registado (Worker)')
    expect(failureMessageOf({ '$workers.outcome': 'exceededMemory', '$workers.eventType': 'alarm' })).toBe(
      'Invocação terminou em exceededMemory sem erro registado (Worker, alarm)',
    )
  })

  it('cada estado de falha vira um grupo com contagem', () => {
    const r = parseWorkerErrors(
      ok(FAILED_OUTCOMES.flatMap((o) => [failed(o, 'ClinicDurableObject', 'fetch'), failed(o, 'ClinicDurableObject', 'fetch')])),
      failureMessageOf,
    )
    expect(r.ok && r.groups.map((g) => g.count)).toEqual(FAILED_OUTCOMES.map(() => 2))
    expect(r.ok && r.total).toBe(FAILED_OUTCOMES.length * 2)
  })

  it('juntar soma os totais e os grupos; uma leitura que falha faz falhar o todo', () => {
    const a: WorkerErrorsFetch = { ok: true, total: 2, groups: [{ message: 'A', count: 2 }] }
    const b: WorkerErrorsFetch = { ok: true, total: 3, groups: [{ message: 'F', count: 3 }] }
    expect(mergeWorkerErrors(a, b)).toEqual({ ok: true, total: 5, groups: [{ message: 'F', count: 3 }, { message: 'A', count: 2 }] })
    expect(mergeWorkerErrors(a, { ok: false, error: 'HTTP 500' })).toEqual({ ok: false, error: 'Invocações em falha: HTTP 500' })
    expect(mergeWorkerErrors({ ok: false, error: 'x' }, b).ok).toBe(false)
  })
})

describe('fetchWorkerErrors', () => {
  it('pede à conta certa, com o token, as duas leituras, e junta o resultado', async () => {
    type Sent = { url: string; auth: string | null; body: { queryId: string; parameters: { filters: Array<{ key: string }> } } }
    const seen: Sent[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Sent['body']
      seen.push({ url, auth: new Headers(init.headers).get('authorization'), body })
      const events = body.queryId === 'tredane-error-watch-failures' ? [failed('exception', 'ClinicDurableObject', 'fetch')] : [ev('A')]
      return new Response(JSON.stringify(ok(events)), { status: 200 })
    }) as unknown as typeof fetch
    const r = await fetchWorkerErrors({ accountId: 'acc 1', token: 't0k', service: 'w', fromMs: 1, toMs: 2, fetchImpl })
    expect(r.ok && r.total).toBe(2)
    expect(r.ok && r.groups.map((g) => g.message).sort()).toEqual([
      'A',
      'Invocação terminou em exception sem erro registado (ClinicDurableObject, fetch)',
    ])
    expect(seen).toHaveLength(2)
    for (const s of seen) {
      expect(s.url).toBe('https://api.cloudflare.com/client/v4/accounts/acc%201/workers/observability/telemetry/query')
      expect(s.auth).toBe('Bearer t0k')
    }
    expect(seen.map((s) => s.body).sort((x, y) => x.queryId.localeCompare(y.queryId))).toEqual([buildErrorQuery('w', 1, 2), buildFailureQuery('w', 1, 2)])
  })

  it('se só a leitura das falhas falhar, o vigia falha (nunca conta só metade)', async () => {
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { queryId: string }
      if (body.queryId === 'tredane-error-watch-failures') return new Response(JSON.stringify({ errors: [{ message: 'bad filter' }] }), { status: 400 })
      return new Response(JSON.stringify(ok([])), { status: 200 })
    }) as unknown as typeof fetch
    const r = await fetchWorkerErrors({ accountId: 'a', token: 't', service: 'w', fromMs: 1, toMs: 2, fetchImpl })
    expect(r).toEqual({ ok: false, error: 'Invocações em falha: HTTP 400: bad filter' })
  })

  it('HTTP de erro e falha de rede viram erro explícito', async () => {
    const http = await fetchWorkerErrors({
      accountId: 'a', token: 't', service: 'w', fromMs: 1, toMs: 2,
      fetchImpl: (async () => new Response(JSON.stringify({ errors: [{ message: 'forbidden' }] }), { status: 403 })) as unknown as typeof fetch,
    })
    expect(http.ok === false && http.error).toContain('HTTP 403: forbidden')
    const net = await fetchWorkerErrors({
      accountId: 'a', token: 't', service: 'w', fromMs: 1, toMs: 2,
      fetchImpl: (async () => { throw new Error('rede em baixo') }) as unknown as typeof fetch,
    })
    expect(net.ok === false && net.error).toContain('rede em baixo')
  })
})

describe('errorMinFromEnv', () => {
  it('padrão 1; inteiro positivo vale; o resto volta ao padrão e diz que é inválido', () => {
    expect(errorMinFromEnv(undefined)).toEqual({ min: 1, invalid: false })
    expect(errorMinFromEnv('5')).toEqual({ min: 5, invalid: false })
    expect(errorMinFromEnv('0')).toEqual({ min: 1, invalid: true })
    expect(errorMinFromEnv('2.5')).toEqual({ min: 1, invalid: true })
    expect(errorMinFromEnv('abc')).toEqual({ min: 1, invalid: true })
  })
})

describe('runErrorWatch', () => {
  const fetched = (...msgs: Array<[string, number]>): WorkerErrorsFetch => ({
    ok: true,
    total: msgs.reduce((a, [, n]) => a + n, 0),
    groups: msgs.map(([message, count]) => ({ message, count })),
  })
  const make = () => {
    const db = asyncFromSync(bootAdminDb().db)
    const email = createSimulatedEmailTransport()
    const base = { db, service: 'tredane-dev-production', min: 1, email, toEmails: ['ops@example.test'], appBaseUrl: 'https://app.example.test', newId }
    return { db, email, base }
  }

  it('avisa por e-mail e auditoria, com texto limpo, e não desliga nada', async () => {
    const { db, email, base } = make()
    const out = await runErrorWatch({ ...base, nowMs: NOW, fetchErrors: async () => fetched(['TypeError: x', 3], ['Y', 1]) })
    expect(out).toMatchObject({ ok: true, alerted: true, migration: false, emailed: 'sent', total: 4 })
    const msg = email.mailbox[0]
    expect(msg?.template).toBe('worker_error_alert')
    expect(msg?.subject).toContain('Erros em tredane-dev-production')
    const text = msg?.template === 'worker_error_alert' ? msg.text : ''
    expect(text).toContain('4 erro(s)')
    expect(text).toContain('3× TypeError: x')
    const audit = await db.all<{ actor_clerk_user_id: string; object_id: string }>(
      `SELECT actor_clerk_user_id, object_id FROM central_audit_events WHERE action = 'worker_errors.alert'`,
    )
    expect(audit).toHaveLength(2)
    expect(audit[0]!.actor_clerk_user_id).toBe('system:error-watch')
  })

  it('o mesmo erro repete no máximo uma vez por hora; um erro novo passa logo', async () => {
    const { email, base } = make()
    const a = () => fetched(['A falhou', 2])
    expect((await runErrorWatch({ ...base, nowMs: NOW, fetchErrors: async () => a() })).ok).toBe(true)
    const again = await runErrorWatch({ ...base, nowMs: NOW + 10 * 60_000, fetchErrors: async () => a() })
    expect(again.ok && again.alerted).toBe(false)
    const withNew = await runErrorWatch({ ...base, nowMs: NOW + 20 * 60_000, fetchErrors: async () => fetched(['A falhou', 2], ['B novo', 1]) })
    expect(withNew.ok && withNew.alerted).toBe(true)
    const later = await runErrorWatch({ ...base, nowMs: NOW + ERROR_ALERT_REPEAT_MS + 1, fetchErrors: async () => a() })
    expect(later.ok && later.alerted).toBe(true)
    expect(email.mailbox).toHaveLength(3)
  })

  it('um erro de esquema ou migração sai marcado à parte', async () => {
    const { email, base } = make()
    const out = await runErrorWatch({ ...base, nowMs: NOW, fetchErrors: async () => fetched(['clinic schema not ready: esperada 99, encontrada 98', 1]) })
    expect(out).toMatchObject({ ok: true, alerted: true, migration: true })
    expect(email.mailbox[0]?.subject).toContain('Erro de esquema ou migração')
  })

  it('abaixo do mínimo, ou sem erros, não avisa', async () => {
    const { email, base } = make()
    const few = await runErrorWatch({ ...base, min: 5, nowMs: NOW, fetchErrors: async () => fetched(['A', 2]) })
    expect(few.ok && few.alerted).toBe(false)
    const none = await runErrorWatch({ ...base, nowMs: NOW, fetchErrors: async () => ({ ok: true, total: 0, groups: [] }) })
    expect(none.ok && none.alerted).toBe(false)
    expect(email.mailbox).toHaveLength(0)
  })

  it('sem destinatários só há log e auditoria; e-mail que falha fica registado como falha', async () => {
    const { db, base } = make()
    const none = await runErrorWatch({ ...base, toEmails: [], email: null, nowMs: NOW, fetchErrors: async () => fetched(['A', 1]) })
    expect(none.ok && none.emailed).toBe('no_recipient')
    const failing = createSimulatedEmailTransport()
    failing.failNext(5)
    const bad = await runErrorWatch({ ...base, email: failing, nowMs: NOW + 1, fetchErrors: async () => fetched(['B', 1]) })
    expect(bad.ok && bad.emailed).toBe('failed')
    const row = await db.get<{ outcome: string }>(`SELECT outcome FROM central_audit_events WHERE action = 'worker_errors.alert' AND object_id = ?`, `worker_errors:${errorSignature('B')}`)
    expect(row?.outcome).toBe('error')
  })

  it('falha na leitura devolve o erro e não grava nem avisa', async () => {
    const { db, email, base } = make()
    const out = await runErrorWatch({ ...base, nowMs: NOW, fetchErrors: async () => ({ ok: false, error: 'HTTP 403' }) })
    expect(out).toEqual({ ok: false, error: 'HTTP 403' })
    expect(email.mailbox).toHaveLength(0)
    expect(await db.all(`SELECT 1 FROM central_audit_events WHERE action = 'worker_errors.alert'`)).toEqual([])
  })
})

describe('handleWatchFailure (o vigia falhou)', () => {
  const setup = () => {
    const db = asyncFromSync(bootAdminDb().db)
    const email = createSimulatedEmailTransport()
    const deps = (nowMs: number) => ({
      db,
      nowMs,
      service: 'tredane-dev-production',
      min: 1,
      fetchErrors: async () => ({ ok: false as const, error: 'x' }),
      email,
      toEmails: ['ops@example.test'],
      appBaseUrl: 'https://app.example.test',
      newId,
    })
    return { db, email, deps }
  }
  const MIN10 = 10 * 60 * 1000

  it('uma ou duas falhas seguidas só ficam na auditoria, sem e-mail', async () => {
    const { db, email, deps } = setup()
    expect(await handleWatchFailure(deps(NOW), 'HTTP 403: Forbidden')).toMatchObject({ failedRuns: 1, alerted: false })
    expect(await handleWatchFailure(deps(NOW + MIN10), 'HTTP 403: Forbidden')).toMatchObject({ failedRuns: 2, alerted: false })
    expect(email.mailbox).toHaveLength(0)
    const n = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM central_audit_events WHERE action = 'worker_errors.watch_failed'`)
    expect(n?.n).toBe(2)
  })

  it('três falhas seguidas avisam uma vez e depois ficam caladas por 6 horas', async () => {
    const { email, deps } = setup()
    await handleWatchFailure(deps(NOW), 'HTTP 403: Forbidden')
    await handleWatchFailure(deps(NOW + MIN10), 'HTTP 403: Forbidden')
    const third = await handleWatchFailure(deps(NOW + 2 * MIN10), 'HTTP 403: Forbidden')
    expect(third).toMatchObject({ failedRuns: 3, alerted: true, emailed: 'sent' })
    const msg = email.mailbox[0]
    expect(msg?.subject).toContain('O vigia de erros de tredane-dev-production falhou')
    expect(msg?.template === 'worker_error_alert' ? msg.text : '').toContain('HTTP 403: Forbidden')
    expect(await handleWatchFailure(deps(NOW + 3 * MIN10), 'HTTP 403: Forbidden')).toMatchObject({ alerted: false })
    expect(email.mailbox).toHaveLength(1)
    // 6 horas depois, ainda a falhar: avisa de novo.
    const later = NOW + 6 * 60 * 60 * 1000 + MIN10
    await handleWatchFailure(deps(later - MIN10), 'HTTP 403: Forbidden')
    await handleWatchFailure(deps(later), 'HTTP 403: Forbidden')
    const again = await handleWatchFailure(deps(later + MIN10), 'HTTP 403: Forbidden')
    expect(again.alerted).toBe(true)
    expect(email.mailbox).toHaveLength(2)
  })

  it('uma corrida boa no meio quebra a sequência', async () => {
    const { email, deps } = setup()
    await handleWatchFailure(deps(NOW), 'falha')
    await handleWatchFailure(deps(NOW + MIN10), 'falha')
    // corrida boa em NOW + 20 min (não regista nada); falha em NOW + 30 min: a janela de 25 min só cabe 3 corridas.
    const out = await handleWatchFailure(deps(NOW + 3 * MIN10), 'falha')
    expect(out).toMatchObject({ failedRuns: 2, alerted: false })
    expect(email.mailbox).toHaveLength(0)
  })

  it('o texto do erro sai limpo (sem e-mail nem identificadores)', async () => {
    const { db, deps } = setup()
    await handleWatchFailure(deps(NOW), 'falhou para dono@example.test id 123456789012')
    const row = await db.get<{ metadata_json: string }>(`SELECT metadata_json FROM central_audit_events WHERE action = 'worker_errors.watch_failed'`)
    expect(row?.metadata_json).not.toContain('dono@example.test')
    expect(row?.metadata_json).not.toContain('123456789012')
  })

  it('sem destinatários, regista o alerta sem e-mail', async () => {
    const { db, deps } = setup()
    const d = (n: number) => ({ ...deps(n), toEmails: [] as string[], email: null })
    await handleWatchFailure(d(NOW), 'f')
    await handleWatchFailure(d(NOW + MIN10), 'f')
    expect(await handleWatchFailure(d(NOW + 2 * MIN10), 'f')).toMatchObject({ alerted: true, emailed: 'no_recipient' })
    const n = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM central_audit_events WHERE action = 'worker_errors.watch_alert'`)
    expect(n?.n).toBe(1)
  })
})
