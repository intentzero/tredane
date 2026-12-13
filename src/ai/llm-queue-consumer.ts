/**
 * Consumer da fila `tredane-llm-*` (DEC-188 / #784).
 * Claim no DO → Claude via AI Gateway → apply/fail no DO.
 * Nunca lê SQLite de outra clínica; o snapshot vem no job.
 */
import {
  AI_TIMEOUT_MS,
  AI_MAX_OUTPUT_TOKENS_REPLY,
  roleModelsFromEnv,
  EXCEPTION_STABLE_SYSTEM,
  redactToolRequest,
  exceptionFactKeys,
  buildAiAdapter,
  buildExceptionUserContent,
  resolveAiMode,
  type AiContextPayload,
} from './index'
import { D1AiUsageRecorder } from './usage-store'
import { aiGateFor } from './switch'
import { fromD1 } from '../db/admin/async-store'
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import { queueCaller } from '../clinic'
import { systemClock, type Clock } from '../db/clock'
import type { WorkerBindings } from '../worker/bindings'
import type { ClinicDurableObject } from '../worker/clinic-do'
import {
  isLlmQueueEnvelope,
  type LlmQueueEnvelope,
  type LlmQueueMessage,
} from '../clinic/ai/llm-queue-types'
import type { RedactModelResult, RedactSnapshot } from '../clinic/ai/llm-snapshot'
import { classifyIntentWithLlm, isClosedIntent, lastClinicMessageOf } from './intent-classifier'
import { logIntentLlm } from './intent-llm-log'
import { frameFaqWithLlm } from './faq-framing'
import type { FaqFramingJob } from '../clinic/ai/faq-framing'

export type LlmProcessOutcome = 'ack' | { retryDelaySeconds: number }

export type LlmClinicStub = {
  claimLlmJob: (
    caller: ReturnType<typeof queueCaller>,
    input: { jobId: string; idempotencyKey: string },
  ) => Promise<{
    status: string
    job?: { id: string; snapshotJson: string; purpose: string; state: string; resultJson?: string | null }
  }>
  applyLlmResult: (
    caller: ReturnType<typeof queueCaller>,
    input: {
      jobId: string
      idempotencyKey: string
      result: RedactModelResult
    },
  ) => Promise<{
    status: string
    resumeAutodraft?: boolean
    conversationId?: string | null
    /** Código da recusa ou da falha (enumeração do validador; nunca o texto da mensagem). */
    reason?: string
    /** Com `open_reply`: facto do cadastro para o redator (ADR-0020 §5.4). */
    computedFacts?: string
    /** Com `faq_framing`: a entrada da FAQ da clínica, em unidades (DEC-295). */
    faqFraming?: FaqFramingJob
  }>
  failLlmJob: (
    caller: ReturnType<typeof queueCaller>,
    input: { jobId: string; idempotencyKey: string; errorCode: string },
  ) => Promise<{ status: string }>
  /** Opcional no tipo para stubs de teste mínimos; o DO real implementa. */
  runAutoDrafts?: (
    caller: ReturnType<typeof queueCaller>,
    opts?: { conversationId?: string; limit?: number },
  ) => Promise<unknown>
}

function clinicFromEnv(env: WorkerBindings, tenantId: string): LlmClinicStub {
  const id = env.CLINIC.idFromName(clinicDurableObjectName(tenantId))
  return env.CLINIC.get(id) as unknown as LlmClinicStub
}

function parseSnapshotJson<T>(json: string): T | null {
  try {
    return JSON.parse(json) as T
  } catch {
    return null
  }
}

async function callRedact(
  env: WorkerBindings,
  snapshot: RedactSnapshot,
  meta: { tenantId: string; jobId: string },
): Promise<RedactModelResult> {
  // DEC-269: cada chamada ao gateway entra na razão de uso da clínica antes de a mensagem terminar.
  const usage = env.DB ? new D1AiUsageRecorder(fromD1(env.DB), meta.tenantId, 'worker_queue') : null
  try {
    return await callRedactWith(env, snapshot, meta, usage)
  } finally {
    await usage?.flush()
  }
}

async function callRedactWith(
  env: WorkerBindings,
  snapshot: RedactSnapshot,
  meta: { tenantId: string; jobId: string },
  usage: D1AiUsageRecorder | null,
): Promise<RedactModelResult> {
  const mode = resolveAiMode(env.AI_MODE)
  // ADR-0021: modelo por papel, trocável por `AI_MODEL_<PAPEL>` sem deploy de código.
  const models = roleModelsFromEnv(env as unknown as Record<string, unknown>)
  const callMeta = {
    tenantId: meta.tenantId,
    conversationId: snapshot.conversationId,
    messageId: snapshot.messageId,
    jobId: meta.jobId,
  }
  const adapter = buildAiAdapter({
    mode,
    // DEC-285: medidor e interruptor de emergência; sem D1 o gateway real recusa a chamada.
    ...(usage && env.DB ? { meter: usage.sink, gate: aiGateFor(env.DB, fromD1(env.DB), meta.tenantId) } : {}),
    gateway: {
      accountId: env.CF_ACCOUNT_ID ?? '',
      gatewayId: env.AI_GATEWAY_ID ?? 'default',
      gatewayToken: env.AI_GATEWAY_TOKEN ?? '',
      anthropicApiKey: env.ANTHROPIC_API_KEY,
      ...(env.AI_GATEWAY_BYOK_ALIAS ? { byokAlias: env.AI_GATEWAY_BYOK_ALIAS } : {}),
    },
  })
  // DEC-295: FAQ da clínica. Só o enquadramento (unidades e abertura): sem classificador nem
  // redator. A saída que não valida chega ao DO como null e sai a entrada inteira.
  if (snapshot.faqFraming) {
    const framed = await frameFaqWithLlm(adapter, snapshot.question, snapshot.faqFraming.units, models.redator, callMeta)
    return {
      ok: !framed.code,
      text: '',
      model: framed.model,
      inputTokens: framed.inputTokens,
      outputTokens: framed.outputTokens,
      latencyMs: framed.latencyMs,
      ...(framed.code ? { code: framed.code } : {}),
      faqFraming: framed.output,
      modelCalls: 1,
    }
  }
  // DEC-221 / DEC-239: classifica a etiqueta antes de redigir. Etiqueta fechada → handler no DO
  // (salvo sombra); a confiança declarada só se regista. Falha do classificador = segue o redator.
  let intent: RedactModelResult['intent'] = null
  const shadowOnly = snapshot.classifyShadow === true
  // Cada chamada ao modelo conta no teto diário da clínica (#491), tenha ou não dado etiqueta.
  let modelCalls = 0
  if (snapshot.classify) {
    modelCalls += 1
    try {
      const c = await classifyIntentWithLlm(
        adapter,
        snapshot.question,
        (snapshot.serviceChoices ?? []).map((choice) => ({ name: choice.name })),
        lastClinicMessageOf(snapshot.context as AiContextPayload),
        snapshot.hasUpcomingVisit,
        models.classificador,
        callMeta,
      )
      if (c.result) {
        intent = {
          label: c.result.label,
          raw: c.result.raw,
          confidence: c.result.confidence,
          serviceIndex: c.result.serviceIndex,
          aspect: c.result.aspect,
          model: c.model,
          inputTokens: c.inputTokens,
          outputTokens: c.outputTokens,
        }
        const closed = isClosedIntent(c.result)
        if (shadowOnly) {
          // Sombra: mede sem desviar UX; o redator corre a seguir.
          logIntentLlm({
            tenantId: meta.tenantId,
            conversationId: snapshot.conversationId,
            messageId: snapshot.messageId,
            jobId: meta.jobId,
            origin: 'shadow',
            mode: 'shadow',
            label: c.result.label,
            raw: c.result.raw,
            confidence: c.result.confidence,
            closed,
            outcome: closed ? 'shadow_would_close' : 'shadow_open',
            model: c.model,
            inputTokens: c.inputTokens,
            outputTokens: c.outputTokens,
          })
        } else if (closed) {
          return {
            ok: true,
            text: '',
            model: c.model,
            inputTokens: c.inputTokens,
            outputTokens: c.outputTokens,
            latencyMs: null,
            intent,
            modelCalls,
          }
        }
      } else if (shadowOnly) {
        logIntentLlm({
          tenantId: meta.tenantId,
          conversationId: snapshot.conversationId,
          messageId: snapshot.messageId,
          jobId: meta.jobId,
          origin: 'shadow',
          mode: 'shadow',
          label: null,
          confidence: null,
          closed: false,
          outcome: 'shadow_open',
          model: c.model,
          inputTokens: c.inputTokens,
          outputTokens: c.outputTokens,
        })
      }
    } catch {
      intent = null
    }
  }
  const userContent = buildExceptionUserContent({
    context: snapshot.context as AiContextPayload,
    question: snapshot.question,
    computedFacts: snapshot.computedFacts,
    computedFactsWhole: snapshot.computedFactsWhole === true,
  })
  const gen = await adapter.generate({
    kind: 'reply',
    profile: 'exception',
    context: snapshot.context as AiContextPayload,
    warnings: [],
    servicesWithoutPrice: [],
    servicesWithoutExplanation: [],
    explanationSources: [],
    maxOutputTokens: AI_MAX_OUTPUT_TOKENS_REPLY,
    timeoutMs: AI_TIMEOUT_MS,
    model: models.redator,
    systemPromptOverride: EXCEPTION_STABLE_SYSTEM,
    userContentOverride: userContent,
    cacheStablePrefix: true,
    ...redactToolRequest(exceptionFactKeys(snapshot.context as AiContextPayload, snapshot.computedFacts)),
    call: { role: 'redator', ...callMeta },
  })
  modelCalls += 1
  if (!gen.ok) {
    return {
      ok: false,
      text: '',
      model: gen.model,
      inputTokens: null,
      outputTokens: null,
      latencyMs: gen.latencyMs,
      code: gen.code,
      ...(gen.httpStatus !== undefined ? { httpStatus: gen.httpStatus } : {}),
      intent,
      modelCalls,
    }
  }
  return {
    ok: true,
    text: gen.text,
    model: gen.model,
    inputTokens: gen.inputTokens,
    outputTokens: gen.outputTokens,
    latencyMs: gen.latencyMs,
    intent,
    modelCalls,
  }
}

export type ProcessLlmJobDeps = {
  env: WorkerBindings
  clock?: Clock
  clinicStub?: (tenantId: string) => LlmClinicStub
  log?: (entry: {
    level: 'info' | 'warn' | 'error'
    event: string
    detail: Record<string, unknown>
  }) => void
}

/**
 * Processa uma mensagem da fila LLM (ou invocação inline do Lab).
 */
export async function processLlmJob(
  msg: LlmQueueMessage,
  deps: ProcessLlmJobDeps,
): Promise<LlmProcessOutcome> {
  const clock = deps.clock ?? systemClock
  const log =
    deps.log ??
    ((e) => {
      console[e.level === 'info' ? 'info' : e.level === 'warn' ? 'warn' : 'error'](
        JSON.stringify({ level: e.level, event: e.event, ...e.detail, at: clock.nowMs() }),
      )
    })
  const stub = deps.clinicStub?.(msg.tenantId) ?? clinicFromEnv(deps.env, msg.tenantId)
  const caller = queueCaller(msg.tenantId)

  const claim = await stub.claimLlmJob(caller, {
    jobId: msg.jobId,
    idempotencyKey: msg.idempotencyKey,
  })

  if (claim.status === 'done') return 'ack'
  if (claim.status === 'missing' || claim.status === 'failed' || claim.status === 'resolved_stale') {
    if (claim.status === 'resolved_stale' || claim.status === 'failed') {
      try {
        await stub.failLlmJob(caller, {
          jobId: msg.jobId,
          idempotencyKey: msg.idempotencyKey,
          errorCode: claim.status === 'resolved_stale' ? 'claim_lease_expired' : 'job_failed',
        })
      } catch {
        /* best-effort */
      }
    }
    return 'ack'
  }
  if (claim.status === 'in_flight') {
    return { retryDelaySeconds: 5 }
  }
  if (claim.status !== 'claimed' || !claim.job) {
    return { retryDelaySeconds: 5 }
  }

  const snapshotJson = claim.job.snapshotJson
  try {
    const snapshot = parseSnapshotJson<RedactSnapshot>(snapshotJson)
    if (!snapshot || snapshot.purpose !== 'redact') {
      await stub.failLlmJob(caller, {
        jobId: msg.jobId,
        idempotencyKey: msg.idempotencyKey,
        errorCode: 'bad_snapshot',
      })
      return 'ack'
    }
    const result = await callRedact(deps.env, snapshot, {
      tenantId: msg.tenantId,
      jobId: msg.jobId,
    })
    let applied = await stub.applyLlmResult(caller, {
      jobId: msg.jobId,
      idempotencyKey: msg.idempotencyKey,
      result,
    })
    // ADR-0020 §5.2: etiqueta de informação sem facto pelo texto → o DO reabriu o job e o redator
    // responde com os factos cadastrados (validador e envelope). Uma só vez: sem classificador.
    if (applied.reason === 'open_reply') {
      const open = await callRedact(
        deps.env,
        {
          ...snapshot,
          classify: false,
          classifyShadow: false,
          // ADR-0020 §5.4: a descrição do serviço que o DO escolheu como facto.
          ...(applied.computedFacts ? { computedFacts: applied.computedFacts } : {}),
        },
        { tenantId: msg.tenantId, jobId: msg.jobId },
      )
      applied = await stub.applyLlmResult(caller, {
        jobId: msg.jobId,
        idempotencyKey: msg.idempotencyKey,
        result: open,
      })
    }
    // DEC-295: etiqueta `faq_clinic` com uma entrada publicada → o DO reabriu o job com a entrada em
    // unidades; uma chamada de enquadramento, sem classificador.
    if (applied.reason === 'faq_framing' && applied.faqFraming) {
      const framed = await callRedact(
        deps.env,
        { ...snapshot, classify: false, classifyShadow: false, faqFraming: applied.faqFraming },
        { tenantId: msg.tenantId, jobId: msg.jobId },
      )
      applied = await stub.applyLlmResult(caller, {
        jobId: msg.jobId,
        idempotencyKey: msg.idempotencyKey,
        result: framed,
      })
    }
    log({
      level: 'info',
      event: 'llm.job_applied',
      detail: {
        tenantId: msg.tenantId,
        jobId: msg.jobId,
        purpose: 'redact',
        applyStatus: applied.status,
        // Sem isto, uma saída recusada e uma falha do provedor dão a mesma frase DEC-107 e o
        // mesmo log. Só códigos: nem a pergunta nem a resposta entram aqui.
        providerOk: result.ok,
        providerCode: result.ok ? null : (result.code ?? null),
        providerStatus: result.httpStatus ?? null,
        intentLabel: result.intent?.label ?? null,
        reason: applied.reason ?? null,
      },
    })
    return 'ack'
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown'
    log({
      level: 'error',
      event: 'llm.job_error',
      detail: { tenantId: msg.tenantId, jobId: msg.jobId, error: message },
    })
    try {
      await stub.failLlmJob(caller, {
        jobId: msg.jobId,
        idempotencyKey: msg.idempotencyKey,
        errorCode: 'consumer_error',
      })
    } catch {
      /* best-effort */
    }
    return 'ack'
  }
}

export async function handleLlmQueueBatch(
  batch: MessageBatch<LlmQueueEnvelope>,
  env: WorkerBindings,
): Promise<void> {
  for (const message of batch.messages) {
    const body = message.body
    if (!isLlmQueueEnvelope(body)) {
      message.ack()
      continue
    }
    const outcome = await processLlmJob(body, { env })
    if (outcome === 'ack') message.ack()
    else message.retry({ delaySeconds: outcome.retryDelaySeconds })
  }
}

export type ClinicDurableObjectLlm = Pick<
  ClinicDurableObject,
  'claimLlmJob' | 'applyLlmResult' | 'failLlmJob' | 'runAutoDrafts'
>
