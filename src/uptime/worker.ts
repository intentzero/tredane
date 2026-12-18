/**
 * Worker `tredane-uptime` (DEC-355, **Confirmado**): página de estado pública em `status.tredane.com`
 * e vigia de minuto a minuto do Worker de produção, de fora dele. Configuração em
 * `uptime/wrangler.jsonc`; a lógica está em `monitor.ts` e `render.ts`.
 *
 * Um Durable Object só (`UptimeMonitor`, nome fixo) guarda as verificações e o estado da queda em
 * SQLite: leitura e escrita consistentes, sem a demora de propagação do KV.
 */
import { DurableObject } from 'cloudflare:workers'
import { fromDurableObjectSql } from '../clinic/store'
import { defaultFetch } from '../worker/default-fetch'
import { ackNotice, ensureSchema, probeHealth, recordCheck, summarize, type CheckResult, type Notice } from './monitor'
import { renderNoticeEmail, renderStatusPage } from './render'

type SendEmail = {
  send(message: { to: string; from: string; subject: string; text?: string; html?: string }): Promise<unknown>
}

export type UptimeEnv = {
  MONITOR: DurableObjectNamespace<UptimeMonitor>
  /** D1 central de produção: só se lê a lista `cost_alert_recipients`. */
  DB: D1Database
  EMAIL: SendEmail
  HEALTH_URL: string
  EMAIL_FROM: string
  STATUS_URL: string
}

export class UptimeMonitor extends DurableObject<UptimeEnv> {
  #db: ReturnType<typeof fromDurableObjectSql> | null = null
  private db() {
    if (!this.#db) {
      this.#db = fromDurableObjectSql(this.ctx.storage as unknown as Parameters<typeof fromDurableObjectSql>[0])
      ensureSchema(this.#db)
    }
    return this.#db
  }
  async check(at: number, result: CheckResult): Promise<Notice> {
    return recordCheck(this.db(), at, result)
  }
  async ack(kind: 'down' | 'up'): Promise<void> {
    ackNotice(this.db(), kind)
  }
  async status(nowMs: number) {
    return summarize(this.db(), nowMs)
  }
}

function monitor(env: UptimeEnv) {
  return env.MONITOR.get(env.MONITOR.idFromName('producao'))
}

function log(entry: Record<string, unknown>): void {
  console.log(JSON.stringify({ channel: 'ops', event: 'ops.uptime', ...entry }))
}

async function notify(env: UptimeEnv, notice: Exclude<Notice, null>): Promise<'sent' | 'failed' | 'no_recipient'> {
  const { results } = await env.DB.prepare('SELECT email FROM cost_alert_recipients ORDER BY added_at, email').all<{
    email: string
  }>()
  const emails = results.map((r) => r.email)
  if (emails.length === 0) return 'no_recipient'
  const mail = renderNoticeEmail(notice, env.STATUS_URL)
  let sent = 0
  for (const to of emails) {
    try {
      await env.EMAIL.send({ to, from: env.EMAIL_FROM, ...mail })
      sent += 1
    } catch {
      /* conta-se abaixo; o próximo minuto tenta de novo */
    }
  }
  return sent > 0 ? 'sent' : 'failed'
}

export default {
  async scheduled(_controller: ScheduledController, env: UptimeEnv): Promise<void> {
    const at = Date.now()
    const result = await probeHealth(env.HEALTH_URL, defaultFetch)
    const stub = monitor(env)
    const notice = await stub.check(at, result)
    if (!notice) {
      if (!result.ok) log({ level: 'warn', outcome: 'check_failed', detail: { status: result.status, ms: result.ms } })
      return
    }
    try {
      const emailed = await notify(env, notice)
      // Lista vazia também confirma: não há a quem repetir.
      if (emailed !== 'failed') await stub.ack(notice.kind)
      log({ level: notice.kind === 'down' ? 'error' : 'info', outcome: notice.kind, detail: { emailed } })
    } catch (err) {
      log({ level: 'error', outcome: 'notify_error', detail: { error: err instanceof Error ? err.message : 'erro' } })
    }
  },

  async fetch(request: Request, env: UptimeEnv): Promise<Response> {
    const url = new URL(request.url)
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Método não permitido', { status: 405 })
    if (url.pathname === '/' || url.pathname === '/status.json') {
      const s = await monitor(env).status(Date.now())
      const headers = { 'cache-control': 'public, max-age=30', 'x-robots-tag': 'noindex' }
      if (url.pathname === '/status.json') {
        return Response.json({ state: s.state, lastCheckAt: s.lastCheckAt, uptimePct24h: s.uptimePct }, { headers })
      }
      return new Response(renderStatusPage(s), { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } })
    }
    return new Response('Não encontrado', { status: 404 })
  },
}
