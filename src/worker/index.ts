import { app } from './app'
import { purgeExpiredCentralClientFeedbackComments } from '../client-feedback/central'
import { fromD1 } from '../db/admin/async-store'
import { handleInboundQueue } from '../whatsapp/queue-consumer'
import { handleLlmQueueBatch } from '../ai/llm-queue-consumer'
import {
  isLlmQueueEnvelope,
  type LlmQueueEnvelope,
} from '../clinic/ai/llm-queue-types'
import { runReviewSamplesPurge } from '../review-samples'
import { purgeExpiredClientWebRows } from '../clientweb/cleanup'
import { purgeSupportRecords } from '../support/retention'
import { systemClock } from '../db/clock'
import { HEALTH_CRON, runCfWatchCron, runCronWatchCron, runErrorWatchCron, runHealthRefresh, runSpendWatchCron, runUptimeWatchCron } from '../ops/health-cron'
import { CRON_WATCH_CRON } from '../ops/cron-watch'
import type { WorkerBindings } from './bindings'
import type { InboundQueueMessage } from '../whatsapp/queue-types'
import { syncAllClinicTemplatesFromMeta } from '../whatsapp/template-sync'

export { ClinicDurableObject } from './clinic-do'
/** Workflow de expurgo — binding TENANT_PURGE em wrangler.jsonc. */
export { TenantPurgeWorkflow } from '../retention/workflow'

function isLlmQueueName(name: string): boolean {
  return /tredane-llm-/i.test(name)
}

/**
 * Worker: HTTP (Hono) + consumer INBOUND_EVENTS (#32) + LLM_JOBS (DEC-188)
 * + Workflow TenantPurgeWorkflow (expurgo ≤30 dias)
 * + cron DEC-159 (purge TTL amostras de revisão).
 */
const worker = {
  fetch: app.fetch.bind(app),
  async queue(
    batch: MessageBatch<InboundQueueMessage | LlmQueueEnvelope>,
    env: WorkerBindings,
    ctx: ExecutionContext,
  ): Promise<void> {
    if (isLlmQueueName(batch.queue) || batch.messages.some((m) => isLlmQueueEnvelope(m.body))) {
      await handleLlmQueueBatch(batch as MessageBatch<LlmQueueEnvelope>, env)
      return
    }
    await handleInboundQueue(batch as MessageBatch<InboundQueueMessage>, env, ctx)
  },
  async scheduled(
    controller: ScheduledController,
    env: WorkerBindings,
  ): Promise<void> {
    // Dois crons em `wrangler.jsonc`: o diário (purge, DEC-159) e o de 10 min (saúde, DEC-193).
    // DEC-355: o vigia do cron de 10 min corre à parte (só produção), para poder avisar se ele parar.
    if (controller.cron === CRON_WATCH_CRON) {
      await runCronWatchCron(env)
      return
    }
    if (controller.cron === HEALTH_CRON) {
      try {
        await runHealthRefresh(env)
      } finally {
        // DEC-285 (fase 2): o vigia do gasto corre mesmo se a saúde falhar.
        await runSpendWatchCron(env)
        // DEC-285 (fase 3): cada vigia tem o seu try; a Cloudflare corre mesmo se a IA falhar.
        await runCfWatchCron(env)
        // DEC-355: erros do Worker de produção; o seu try próprio não deixa um vigia derrubar os outros.
        await runErrorWatchCron(env)
        // DEC-355: o vigia externo (tredane-uptime) vigia este Worker; este vigia-o a ele.
        await runUptimeWatchCron(env)
      }
      return
    }
    await runReviewSamplesPurge(env)
    // DEC-310: estado real dos modelos de WhatsApp de cada clínica ligada, lido da Meta.
    try {
      await syncAllClinicTemplatesFromMeta({ env })
    } catch {
      /* fail-soft: os outros trabalhos do cron diário continuam */
    }
    // ADR-0018 §7a: links, sessões e contadores expirados da página da cliente.
    if (env.DB) await purgeExpiredClientWebRows(env.DB, systemClock)
    // VAL-09 / decisão 3 (17/11/2026, #896): registos de suporte com mais de 5 anos.
    if (env.DB) await purgeSupportRecords(env.DB, systemClock)
    // DEC-252(8): o texto das avaliações some aos 90 dias também na cópia central.
    if (env.DB) await purgeExpiredCentralClientFeedbackComments(fromD1(env.DB), systemClock.nowMs())
  },
}

export default worker
