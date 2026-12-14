/**
 * Rotas públicas de webhook Meta (#32) — sem Clerk.
 * GET  /api/webhooks/whatsapp — challenge
 * POST /api/webhooks/whatsapp — assinatura + ingest
 */
import { Hono } from 'hono'
import { systemClock, type Clock } from '../db/clock'
import type { AdminDb } from '../db/admin/store'
import { workerCaller } from '../clinic'
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import { createChannelLogger } from '../ops/log'
import type { WorkerBindings } from '../worker/bindings'
import {
  ingestWhatsappWebhook,
  storeFromAdminDb,
  storeFromD1Ops,
} from './webhook-ingest'
import { createD1WebhookOps } from './webhook-d1'
import {
  computeHubSignature256,
  isMetaWebhookDisabled,
  resolveAppSecret,
  resolveVerifyToken,
  verifySubscriptionChallenge,
  type WebhookVerifyEnv,
} from './webhook-verify'
import type { WhatsappWebhookQueueMessage } from './queue-types'
import { processWhatsappMessage } from './queue-consumer'

/** Atraso da cópia de fallback na fila quando o webhook é processado inline. */
export const INBOUND_INLINE_FALLBACK_DELAY_S = 15

/** Teto do `waitUntil` inline (abaixo do corte ~30s da plataforma). */
export const INBOUND_INLINE_BUDGET_MS = 20_000

async function runInlineWithBudget(
  label: string,
  budgetMs: number,
  fn: () => Promise<'ack' | 'retry'>,
  clock: Clock,
): Promise<'ack' | 'retry' | 'timed_out'> {
  const started = clock.nowMs()
  let outcome: 'ack' | 'retry' | 'timed_out' = 'timed_out'
  try {
    outcome = await Promise.race([
      fn().then((v) => v),
      new Promise<'timed_out'>((resolve) => {
        setTimeout(() => resolve('timed_out'), budgetMs)
      }),
    ])
  } catch {
    return 'retry'
  }
  if (outcome === 'timed_out') {
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'webhook.inline_timed_out',
        label,
        budgetMs,
        elapsedMs: clock.nowMs() - started,
      }),
    )
  }
  return outcome
}

function executionWaitUntil(c: {
  executionCtx: { waitUntil(p: Promise<unknown>): void }
}): ((p: Promise<unknown>) => void) | null {
  try {
    const ctx = c.executionCtx
    return (p) => ctx.waitUntil(p)
  } catch {
    return null
  }
}

async function defaultInlineProcess(
  env: WorkerBindings,
  message: WhatsappWebhookQueueMessage,
): Promise<'ack' | 'retry'> {
  return processWhatsappMessage({ env }, message, 1)
}

export type WhatsappWebhookRouteOptions = {
  /** Testes: substitui o processamento inline (DO). */
  inlineProcess?: (
    env: WorkerBindings,
    message: WhatsappWebhookQueueMessage,
  ) => Promise<'ack' | 'retry'>
  syncAdminDbFactory?: (env: WorkerBindings | undefined) => AdminDb | null
  clockFactory?: () => Clock
  queueFactory?: (
    env: WorkerBindings | undefined,
  ) => { send(message: WhatsappWebhookQueueMessage): Promise<void> }
  logFactory?: (env: WorkerBindings | undefined) => (entry: {
    level: 'info' | 'warn' | 'error'
    event: string
    detail: Record<string, unknown>
  }) => void
}

type AppEnv = {
  Bindings: WorkerBindings
}

function verifyEnv(env: WorkerBindings | undefined): WebhookVerifyEnv {
  return {
    META_MODE: env?.META_MODE ?? 'synthetic',
    META_APP_SECRET: env?.META_APP_SECRET,
    META_VERIFY_TOKEN: env?.META_VERIFY_TOKEN,
    ENVIRONMENT: env?.ENVIRONMENT,
    META_APP_ID: env?.META_APP_ID,
  }
}

const defaultLog = createChannelLogger('whatsapp_webhook')

/** DEC-310: mudança de estado de um modelo → Clinic DO da clínica. */
function templateStatusApplier(env: WorkerBindings | undefined) {
  if (!env?.CLINIC) return undefined
  return async (
    tenantId: string,
    event: { name: string; language: string; status: string; rejectedReason?: string | null },
  ) => {
    const stub = env.CLINIC.get(env.CLINIC.idFromName(clinicDurableObjectName(tenantId)))
    await stub.applyWhatsappTemplateStatusEvent(workerCaller(tenantId, 'whatsapp:templates'), event)
  }
}

export function createWhatsappWebhookRoutes(opts: WhatsappWebhookRouteOptions = {}) {
  const app = new Hono<AppEnv>()

  app.get('/api/webhooks/whatsapp', (c) => {
    const url = new URL(c.req.url)
    const result = verifySubscriptionChallenge(
      {
        mode: url.searchParams.get('hub.mode'),
        token: url.searchParams.get('hub.verify_token'),
        challenge: url.searchParams.get('hub.challenge'),
      },
      verifyEnv(c.env),
    )
    if (!result.ok) {
      return c.text('forbidden', 403)
    }
    return c.text(result.challenge, 200)
  })

  app.post('/api/webhooks/whatsapp', async (c) => {
    if (isMetaWebhookDisabled(verifyEnv(c.env))) {
      return c.json({ error: 'webhook_unconfigured' }, 503)
    }
    const rawBody = await c.req.text()
    const signature = c.req.header('X-Hub-Signature-256') ?? null
    const clock = opts.clockFactory?.() ?? systemClock
    const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
    if (!syncDb && !c.env?.DB) {
      return c.json({ error: 'admin_unavailable' }, 503)
    }
    const store = syncDb
      ? storeFromAdminDb(syncDb, clock)
      : storeFromD1Ops(createD1WebhookOps(c.env.DB, clock))

    // Processamento inline (no próprio pedido, via waitUntil) + cópia atrasada na
    // fila como fallback. Só quando há ExecutionContext e a fila não é injetada.
    const waitUntil = opts.queueFactory ? null : executionWaitUntil(c)
    const inline: WhatsappWebhookQueueMessage[] = []
    const queue = opts.queueFactory?.(c.env) ?? {
      send: async (message: WhatsappWebhookQueueMessage) => {
        if (!c.env?.INBOUND_EVENTS) throw new Error('queue_unbound')
        if (waitUntil) {
          const fallback = { ...message, inlineFallback: true }
          await c.env.INBOUND_EVENTS.send(fallback, {
            delaySeconds: INBOUND_INLINE_FALLBACK_DELAY_S,
          })
          // P8 (rsamp_fa7f138): o processamento inline é a 1.ª tentativa, não a
          // retentativa da fila. Com `inlineFallback: true` aqui, o DO tratava o
          // toque inline como `queueFallbackResume` e escalava 1 s após a proposta.
          inline.push({ ...message, inlineFallback: false })
          return
        }
        await c.env.INBOUND_EVENTS.send(message)
      },
    }

    const log = opts.logFactory?.(c.env) ?? defaultLog
    const result = await ingestWhatsappWebhook(
      {
        store,
        clock,
        queue,
        env: verifyEnv(c.env),
        log,
        applyTemplateStatus: templateStatusApplier(c.env),
      },
      { rawBody, signatureHeader: signature },
    )

    if (waitUntil && inline.length > 0) {
      const env = c.env
      waitUntil(
        (async () => {
          for (const message of inline) {
            const started = clock.nowMs()
            try {
              const outcome = await runInlineWithBudget(
                message.receiptId,
                INBOUND_INLINE_BUDGET_MS,
                () => (opts.inlineProcess ?? defaultInlineProcess)(env, message),
                clock,
              )
              log({
                level: 'info',
                event:
                  outcome === 'timed_out' ? 'webhook.inline_timed_out_logged' : 'webhook.inline_processed',
                detail: {
                  receiptId: message.receiptId,
                  tenantId: message.tenantId,
                  kind: message.kind,
                  outcome,
                  inlineMs: clock.nowMs() - started,
                  sinceProviderMs:
                    typeof message.providerTimestamp === 'number'
                      ? clock.nowMs() - message.providerTimestamp
                      : null,
                },
              })
            } catch (err) {
              // Fallback da fila (atrasado) processa; ingest é idempotente por wamid.
              log({
                level: 'warn',
                event: 'webhook.inline_failed',
                detail: {
                  receiptId: message.receiptId,
                  tenantId: message.tenantId,
                  errorCode: (err instanceof Error ? err.message : 'inline_failed').slice(0, 80),
                },
              })
            }
          }
        })(),
      )
    }

    if (!result.ok) {
      return c.json({ error: result.error }, result.status)
    }
    return c.json(
      {
        ok: true,
        enqueued: result.enqueued,
        duplicates: result.duplicates,
        discarded: result.discarded,
      },
      200,
    )
  })

  /** Synthetic-only: assina e injeta payload de teste (CI). */
  app.post('/api/webhooks/whatsapp/dev/inject', async (c) => {
    const env = verifyEnv(c.env)
    if (env.META_MODE === 'live') {
      return c.json({ error: 'not_available_in_live' }, 404)
    }
    const secret = resolveAppSecret(env)
    if (!secret || !resolveVerifyToken(env)) {
      return c.json({ error: 'webhook_unconfigured' }, 503)
    }
    const body = await c.req.text()
    const signature = await computeHubSignature256(body, secret)
    const clock = opts.clockFactory?.() ?? systemClock
    const syncDb = opts.syncAdminDbFactory?.(c.env) ?? null
    if (!syncDb && !c.env?.DB) {
      return c.json({ error: 'admin_unavailable' }, 503)
    }
    const store = syncDb
      ? storeFromAdminDb(syncDb, clock)
      : storeFromD1Ops(createD1WebhookOps(c.env!.DB, clock))
    const queue = opts.queueFactory?.(c.env) ?? {
      send: async (message: WhatsappWebhookQueueMessage) => {
        if (!c.env?.INBOUND_EVENTS) throw new Error('queue_unbound')
        await c.env.INBOUND_EVENTS.send(message)
      },
    }
    const result = await ingestWhatsappWebhook(
      {
        store,
        clock,
        queue,
        env,
        log: opts.logFactory?.(c.env) ?? defaultLog,
      },
      { rawBody: body, signatureHeader: signature },
    )
    if (!result.ok) return c.json({ error: result.error }, result.status)
    return c.json(result, 200)
  })

  return app
}
