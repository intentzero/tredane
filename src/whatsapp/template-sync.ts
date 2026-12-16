/**
 * DEC-310 — estado real dos modelos de WhatsApp lido da Meta.
 *
 * Lê `GET /{WABA_ID}/message_templates` com o token da ligação da clínica e entrega ao Clinic
 * DO o estado de cada modelo (`applyWhatsappTemplateStatuses`). Corre ao ligar o WhatsApp e no
 * cron diário; o webhook `message_template_status_update` atualiza um modelo de cada vez.
 *
 * DEC-311(1): no mesmo passo, cria na conta da clínica os modelos do catálogo marcados
 * `submitToMeta` que lá faltam (`POST /{WABA_ID}/message_templates`). Só cria o que falta pelo
 * nome e língua: um modelo rejeitado ou pausado já existe e não é recriado. O motivo da Meta
 * (`rejected_reason`) e o erro de uma criação recusada ficam no DO e aparecem no Platform Admin
 * (aba Saúde da clínica). O que a Meta aceitou entra logo como pendente.
 *
 * No modo sintético não há leitura: o DO mantém o catálogo aprovado (local e testes).
 * Falha a ler não toca no DO: fica o último estado conhecido (uma clínica nova já está com
 * tudo pendente desde a ligação). O token nunca entra em logs.
 */
import { clinicDurableObjectName } from '../clinic/demo/do-name'
import { workerCaller } from '../clinic'
import {
  metaTemplateBodyText,
  metaTemplateName,
  SYNTHETIC_WHATSAPP_TEMPLATES,
  WHATSAPP_TEMPLATE_PARAM_EXAMPLES,
  type MetaTemplateCreateError,
  type MetaTemplateStatusEntry,
  type WhatsappTemplateCatalogEntry,
} from '../clinic/whatsapp/templates'
import { createChannelLogger } from '../ops/log'
import { metaSealKeys } from '../security/sealed-secret'
import type { WorkerBindings } from '../worker/bindings'
import { openAccessToken } from './crypto'
import { graphApiVersion, resolveMetaSendMode } from './meta'
import { defaultFetch } from '../worker/default-fetch'

/** Teto de páginas por conta (100 modelos por página). */
const MAX_PAGES = 20
const REQUEST_TIMEOUT_MS = 10_000
const defaultLog = createChannelLogger('whatsapp_templates')

export type TemplateSyncClinic = {
  applyWhatsappTemplateStatuses(
    caller: ReturnType<typeof workerCaller>,
    entries: MetaTemplateStatusEntry[],
    createErrors?: MetaTemplateCreateError[],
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
  | { status: 'synced'; templates: number; created: number; createFailed: number }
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
  first.searchParams.set('fields', 'name,language,status,rejected_reason')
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
        out.push({
          name: t.name,
          language: t.language,
          status: t.status,
          rejectedReason: typeof t.rejected_reason === 'string' ? t.rejected_reason : null,
        })
      }
    }
    next = typeof body.paging?.next === 'string' ? body.paging.next : null
  }
  if (next) return { errorCode: 'meta_templates_too_many_pages' }
  return out
}

/**
 * Pedido de criação de um modelo do catálogo, como a Graph API o espera: corpo com `{{n}}` e um
 * exemplo por variável, e um botão de resposta rápida por título.
 */
export function metaTemplateCreateRequest(entry: WhatsappTemplateCatalogEntry): Record<string, unknown> {
  const examples = entry.paramKeys.map((k) => {
    const v = WHATSAPP_TEMPLATE_PARAM_EXAMPLES[k]
    if (!v) throw new Error(`template_example_missing:${entry.name}:${k}`)
    return v
  })
  const body: Record<string, unknown> = { type: 'BODY', text: metaTemplateBodyText(entry) }
  if (examples.length > 0) body.example = { body_text: [examples] }
  const components: Array<Record<string, unknown>> = [body]
  if (entry.quickReplies?.length) {
    components.push({
      type: 'BUTTONS',
      buttons: entry.quickReplies.map((text) => ({ type: 'QUICK_REPLY', text })),
    })
  }
  // DEC-311: o nome é o da versão atual (`nome` ou `nome_vN`); as anteriores ficam na conta.
  return {
    name: metaTemplateName(entry.name, entry.version ?? 1),
    language: entry.language,
    category: entry.category,
    components,
  }
}

/** Cria um modelo na conta. Devolve o estado que a Meta deu (normalmente `PENDING`). */
export async function createMetaTemplate(input: {
  fetchImpl: typeof fetch
  version: string
  wabaId: string
  accessToken: string
  entry: WhatsappTemplateCatalogEntry
}): Promise<{ status: string } | { errorCode: string }> {
  const url = `https://graph.facebook.com/${input.version}/${encodeURIComponent(input.wabaId)}/message_templates`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const res = await input.fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(metaTemplateCreateRequest(input.entry)),
      signal: controller.signal,
    })
    const body = (await res.json().catch(() => ({}))) as {
      status?: unknown
      error?: { code?: unknown; error_subcode?: unknown }
    }
    if (!res.ok) {
      const sub = body.error?.error_subcode ?? body.error?.code
      return {
        errorCode: `meta_template_create_http_${res.status}${typeof sub === 'number' ? `_${sub}` : ''}`,
      }
    }
    return { status: typeof body.status === 'string' ? body.status : 'PENDING' }
  } catch {
    return { errorCode: 'meta_template_create_unreachable' }
  } finally {
    clearTimeout(timer)
  }
}

/** Modelos do catálogo a criar: marcados `submitToMeta` e ausentes da conta (nome e língua). */
export function catalogTemplatesMissingFromMeta(
  existing: readonly MetaTemplateStatusEntry[],
  catalog: readonly WhatsappTemplateCatalogEntry[] = SYNTHETIC_WHATSAPP_TEMPLATES,
): WhatsappTemplateCatalogEntry[] {
  const have = new Set(existing.map((e) => `${e.name}\u0000${e.language}`))
  return catalog.filter(
    (t) => t.submitToMeta && !have.has(`${metaTemplateName(t.name, t.version ?? 1)}\u0000${t.language}`),
  )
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
    fetchImpl: deps.fetchImpl ?? defaultFetch,
    version: graphApiVersion(deps.env),
    wabaId: row.waba_id,
    accessToken,
  })
  if (!Array.isArray(fetched)) {
    log({ level: 'warn', event: 'whatsapp_templates.sync_failed', detail: { tenantId, errorCode: fetched.errorCode } })
    return { status: 'failed', errorCode: fetched.errorCode }
  }

  // DEC-311(1): cria o que falta. Uma falha não pára as outras nem a gravação do estado; o
  // modelo continua ausente (pendente no painel) e o cron do dia seguinte tenta outra vez.
  let created = 0
  const createErrors: MetaTemplateCreateError[] = []
  for (const entry of catalogTemplatesMissingFromMeta(fetched)) {
    const res = await createMetaTemplate({
      fetchImpl: deps.fetchImpl ?? defaultFetch,
      version: graphApiVersion(deps.env),
      wabaId: row.waba_id,
      accessToken,
      entry,
    })
    const name = metaTemplateName(entry.name, entry.version ?? 1)
    if ('status' in res) {
      created += 1
      fetched.push({ name, language: entry.language, status: res.status })
      log({ level: 'info', event: 'whatsapp_templates.created', detail: { tenantId, name, status: res.status } })
    } else {
      createErrors.push({ name, language: entry.language, errorCode: res.errorCode })
      log({ level: 'warn', event: 'whatsapp_templates.create_failed', detail: { tenantId, name, errorCode: res.errorCode } })
    }
  }

  const clinic = (deps.clinic ?? defaultClinic(deps.env))(tenantId)
  await clinic.applyWhatsappTemplateStatuses(
    workerCaller(tenantId, 'whatsapp:templates'),
    fetched,
    createErrors,
  )
  const createFailed = createErrors.length
  log({
    level: 'info',
    event: 'whatsapp_templates.synced',
    detail: { tenantId, templates: fetched.length, created, createFailed },
  })
  return { status: 'synced', templates: fetched.length, created, createFailed }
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
