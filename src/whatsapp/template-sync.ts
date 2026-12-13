/**
 * DEC-310 — estado real dos modelos de WhatsApp lido da Meta.
 *
 * Lê `GET /{WABA_ID}/message_templates` com o token da ligação da clínica e entrega ao Clinic
 * DO o estado de cada modelo (`applyWhatsappTemplateStatuses`). Corre ao ligar o WhatsApp e no
 * cron diário; o webhook `message_template_status_update` atualiza um modelo de cada vez.
 *
 * No modo sintético não há leitura: o DO mantém o catálogo aprovado (local e testes).
 * Falha a ler não toca no DO: fica o último estado conhecido (uma clínica nova já está com
 * tudo pendente desde a ligação). O token nunca entra em logs.
 */
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import { workerCaller } from '../clinic'
import type { MetaTemplateStatusEntry } from '../clinic/inbox/templates'
import { createChannelLogger } from '../ops/log'
import { metaSealKeys } from '../security/sealed-secret'
import type { WorkerBindings } from '../worker/bindings'
import { openAccessToken } from './crypto'
import { graphApiVersion, resolveMetaSendMode } from './meta'

/** Teto de páginas por conta (100 modelos por página). */
const MAX_PAGES = 20
const REQUEST_TIMEOUT_MS = 10_000
const defaultLog = createChannelLogger('whatsapp_templates')

export type TemplateSyncClinic = {
  applyWhatsappTemplateStatuses(
    caller: ReturnType<typeof workerCaller>,
    entries: MetaTemplateStatusEntry[],
  ): Promise<unknown>
}

export type TemplateSyncDeps = {
  env: WorkerBindings
  fetchImpl?: typeof fetch
  /** Stub do Clinic DO (testes); por defeito, o DO da clínica no `env`. */
  clinic?: (tenantId: string) => TemplateSyncClinic
  log?: (entry: { level: 'info' | 'warn' | 'error'; event: string; detail: Record<string, unknown> }) => void
}

export type TemplateSyncResult =
  | { status: 'synced'; templates: number }
  | { status: 'skipped'; reason: 'synthetic' | 'no_binding' }
  | { status: 'failed'; errorCode: string }

type BindingRow = {
  waba_id: string
  status: string
  access_token_cipher: string | null
}

/** Lê os modelos da conta, seguindo a paginação da Graph API. */
export async function fetchMetaTemplateStatuses(input: {
  fetchImpl: typeof fetch
  version: string
  wabaId: string
  accessToken: string
}): Promise<MetaTemplateStatusEntry[] | { errorCode: string }> {
  const out: MetaTemplateStatusEntry[] = []
  const first = new URL(
    `https://graph.facebook.com/${input.version}/${encodeURIComponent(input.wabaId)}/message_templates`,
  )
  first.searchParams.set('fields', 'name,language,status')
  first.searchParams.set('limit', '100')
  let next: string | null = first.toString()
  for (let page = 0; next && page < MAX_PAGES; page += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    let body: { data?: unknown; paging?: { next?: unknown } }
    try {
      const res = await input.fetchImpl(next, {
        method: 'GET',
        headers: { Authorization: `Bearer ${input.accessToken}` },
        signal: controller.signal,
      })
      if (!res.ok) return { errorCode: `meta_templates_http_${res.status}` }
      body = (await res.json()) as typeof body
    } catch {
      return { errorCode: 'meta_templates_unreachable' }
    } finally {
      clearTimeout(timer)
    }
    const data = Array.isArray(body.data) ? body.data : []
    for (const item of data) {
      if (!item || typeof item !== 'object') continue
      const t = item as Record<string, unknown>
      if (typeof t.name === 'string' && typeof t.language === 'string' && typeof t.status === 'string') {
        out.push({ name: t.name, language: t.language, status: t.status })
      }
    }
    next = typeof body.paging?.next === 'string' ? body.paging.next : null
  }
  if (next) return { errorCode: 'meta_templates_too_many_pages' }
  return out
}

function defaultClinic(env: WorkerBindings) {
  return (tenantId: string): TemplateSyncClinic =>
    env.CLINIC.get(env.CLINIC.idFromName(clinicDurableObjectName(tenantId))) as unknown as TemplateSyncClinic
}

/** Lê o estado dos modelos da clínica na Meta e grava-o no DO. */
export async function syncClinicTemplatesFromMeta(
  deps: TemplateSyncDeps,
  tenantId: string,
): Promise<TemplateSyncResult> {
  const log = deps.log ?? defaultLog
  let mode: 'live' | 'synthetic'
  try {
    mode = resolveMetaSendMode(deps.env)
  } catch {
    log({ level: 'error', event: 'whatsapp_templates.sync_failed', detail: { tenantId, errorCode: 'meta_live_missing_credentials' } })
    return { status: 'failed', errorCode: 'meta_live_missing_credentials' }
  }
  if (mode !== 'live') return { status: 'skipped', reason: 'synthetic' }
  if (!deps.env.DB) return { status: 'failed', errorCode: 'd1_unavailable' }

  const row = await deps.env.DB.prepare(
    `SELECT b.waba_id AS waba_id, b.status AS status, c.access_token_cipher AS access_token_cipher
     FROM whatsapp_phone_bindings b
     LEFT JOIN whatsapp_credentials c ON c.binding_id = b.id
     WHERE b.tenant_id = ? AND b.status = 'active'
     LIMIT 1`,
  )
    .bind(tenantId)
    .first<BindingRow>()
  if (!row) return { status: 'skipped', reason: 'no_binding' }
  if (!row.access_token_cipher) {
    log({ level: 'warn', event: 'whatsapp_templates.sync_failed', detail: { tenantId, errorCode: 'whatsapp_credential_missing' } })
    return { status: 'failed', errorCode: 'whatsapp_credential_missing' }
  }

  let accessToken: string
  try {
    accessToken = await openAccessToken(row.access_token_cipher, metaSealKeys(deps.env))
  } catch {
    log({ level: 'error', event: 'whatsapp_templates.sync_failed', detail: { tenantId, errorCode: 'whatsapp_credential_unreadable' } })
    return { status: 'failed', errorCode: 'whatsapp_credential_unreadable' }
  }

  const fetched = await fetchMetaTemplateStatuses({
    fetchImpl: deps.fetchImpl ?? fetch,
    version: graphApiVersion(deps.env),
    wabaId: row.waba_id,
    accessToken,
  })
  if (!Array.isArray(fetched)) {
    log({ level: 'warn', event: 'whatsapp_templates.sync_failed', detail: { tenantId, errorCode: fetched.errorCode } })
    return { status: 'failed', errorCode: fetched.errorCode }
  }

  const clinic = (deps.clinic ?? defaultClinic(deps.env))(tenantId)
  await clinic.applyWhatsappTemplateStatuses(workerCaller(tenantId, 'whatsapp:templates'), fetched)
  log({ level: 'info', event: 'whatsapp_templates.synced', detail: { tenantId, templates: fetched.length } })
  return { status: 'synced', templates: fetched.length }
}

/** Cron diário: lê os modelos de cada clínica com WhatsApp ligado. Uma falha não pára as outras. */
export async function syncAllClinicTemplatesFromMeta(
  deps: TemplateSyncDeps,
): Promise<{ synced: number; failed: number; skipped: number }> {
  const log = deps.log ?? defaultLog
  const totals = { synced: 0, failed: 0, skipped: 0 }
  try {
    if (resolveMetaSendMode(deps.env) !== 'live') return totals
  } catch {
    /* configuração live incompleta: cada clínica regista a falha abaixo */
  }
  if (!deps.env.DB) return totals
  const { results } = await deps.env.DB.prepare(
    `SELECT DISTINCT tenant_id AS tenant_id FROM whatsapp_phone_bindings WHERE status = 'active'`,
  ).all<{ tenant_id: string }>()
  for (const r of results ?? []) {
    try {
      const res = await syncClinicTemplatesFromMeta(deps, r.tenant_id)
      if (res.status === 'synced') totals.synced += 1
      else if (res.status === 'failed') totals.failed += 1
      else totals.skipped += 1
    } catch {
      totals.failed += 1
      log({ level: 'error', event: 'whatsapp_templates.sync_failed', detail: { tenantId: r.tenant_id, errorCode: 'sync_threw' } })
    }
  }
  return totals
}
