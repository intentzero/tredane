/**
 * DEC-310 — leitura do estado dos modelos na conta Meta e webhook de mudança de estado.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../db/clock'
import type { WorkerBindings } from '../worker/bindings'
import { fetchMetaTemplateStatuses, syncClinicTemplatesFromMeta } from './template-sync'
import { ingestWhatsappWebhook, type WebhookReceiptStore } from './webhook-ingest'
import { parseWhatsappWebhookPayload } from './webhook-parse'
import { computeHubSignature256, SYNTHETIC_APP_SECRET } from './webhook-verify'

function fakeFetch(pages: Array<{ status?: number; body?: unknown }>) {
  const calls: Array<{ url: string; auth: string | null }> = []
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), auth: new Headers(init?.headers).get('Authorization') })
    const page = pages.shift()
    if (!page) throw new Error('no more pages')
    return new Response(JSON.stringify(page.body ?? {}), { status: page.status ?? 200 })
  }) as typeof fetch
  return { impl, calls }
}

describe('leitura dos modelos na Meta (DEC-310)', () => {
  it('segue a paginação e devolve nome, língua e estado', async () => {
    const f = fakeFetch([
      {
        body: {
          data: [{ name: 'tredane_falar_sobre_horario', language: 'pt_BR', status: 'APPROVED', id: '1' }],
          paging: { next: 'https://graph.facebook.com/v25.0/waba_1/message_templates?after=x' },
        },
      },
      { body: { data: [{ name: 'tredane_confirmacao_presenca', language: 'pt_BR', status: 'PENDING' }, { bad: 1 }] } },
    ])
    const out = await fetchMetaTemplateStatuses({
      fetchImpl: f.impl,
      version: 'v25.0',
      wabaId: 'waba_1',
      accessToken: 'tok_fake',
    })
    expect(out).toEqual([
      { name: 'tredane_falar_sobre_horario', language: 'pt_BR', status: 'APPROVED' },
      { name: 'tredane_confirmacao_presenca', language: 'pt_BR', status: 'PENDING' },
    ])
    expect(f.calls[0]!.url).toContain('/v25.0/waba_1/message_templates')
    expect(f.calls[0]!.url).toContain('fields=name%2Clanguage%2Cstatus')
    expect(f.calls[0]!.auth).toBe('Bearer tok_fake')
    expect(f.calls).toHaveLength(2)
  })

  it('falha da Meta devolve um código e não uma lista (fica o último estado conhecido)', async () => {
    const f = fakeFetch([{ status: 403, body: { error: { message: 'x' } } }])
    expect(
      await fetchMetaTemplateStatuses({ fetchImpl: f.impl, version: 'v25.0', wabaId: 'w', accessToken: 't' }),
    ).toEqual({ errorCode: 'meta_templates_http_403' })
    const down = (async () => {
      throw new Error('offline')
    }) as typeof fetch
    expect(
      await fetchMetaTemplateStatuses({ fetchImpl: down, version: 'v25.0', wabaId: 'w', accessToken: 't' }),
    ).toEqual({ errorCode: 'meta_templates_unreachable' })
  })

  it('no modo sintético não lê a Meta nem toca no DO', async () => {
    let applied = false
    const res = await syncClinicTemplatesFromMeta(
      {
        env: { META_MODE: 'synthetic' } as unknown as WorkerBindings,
        clinic: () => ({
          applyWhatsappTemplateStatuses: async () => {
            applied = true
          },
        }),
        log: () => {},
      },
      'clinic-demo-a',
    )
    expect(res).toEqual({ status: 'skipped', reason: 'synthetic' })
    expect(applied).toBe(false)
  })
})

function templateStatusPayload(event: Record<string, unknown>) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba_1',
        time: 1765600000,
        changes: [{ field: 'message_template_status_update', value: event }],
      },
    ],
  }
}

describe('webhook message_template_status_update (DEC-310)', () => {
  const approved = {
    event: 'APPROVED',
    message_template_id: 123,
    message_template_name: 'tredane_falar_sobre_horario',
    message_template_language: 'pt_BR',
    reason: 'NONE',
  }

  it('o parser devolve a mudança de estado com a conta, sem item de mensagem', () => {
    const parsed = parseWhatsappWebhookPayload(templateStatusPayload(approved))
    expect(parsed.items).toHaveLength(0)
    expect(parsed.templateStatus).toEqual([
      { wabaId: 'waba_1', name: 'tredane_falar_sobre_horario', language: 'pt_BR', status: 'APPROVED' },
    ])
    const incomplete = parseWhatsappWebhookPayload(templateStatusPayload({ event: 'APPROVED' }))
    expect(incomplete.templateStatus).toBeUndefined()
    expect(incomplete.discarded[0]!.reason).toBe('template_status_incomplete')
  })

  it('o ingest entrega a cada clínica da conta, sem recibo nem fila', async () => {
    const raw = JSON.stringify(templateStatusPayload(approved))
    const sig = await computeHubSignature256(raw, SYNTHETIC_APP_SECRET)
    const applied: Array<{ tenantId: string; status: string }> = []
    const receipts: string[] = []
    const store: WebhookReceiptStore = {
      resolveTenant: async () => null,
      resolveBindingsByWaba: async (wabaId: string) =>
        wabaId === 'waba_1'
          ? [
              { tenantId: 'clinic-demo-a', bindingId: 'b1', phoneNumberId: 'pn1', status: 'active' },
              { tenantId: 'clinic-demo-a', bindingId: 'b2', phoneNumberId: 'pn2', status: 'active' },
            ]
          : [],
      insertReceipt: async (input: { providerEventKey: string }) => {
        receipts.push(input.providerEventKey)
        throw new Error('não devia gravar recibo')
      },
      markEnqueued: async () => {},
    } as unknown as WebhookReceiptStore
    const queue: unknown[] = []
    const res = await ingestWhatsappWebhook(
      {
        store,
        clock: createControllableClock(0),
        queue: { send: async (m) => void queue.push(m) },
        env: { META_MODE: 'synthetic' },
        applyTemplateStatus: async (tenantId, event) => {
          applied.push({ tenantId, status: event.status })
        },
      },
      { rawBody: raw, signatureHeader: sig },
    )
    expect(res.ok).toBe(true)
    expect(applied).toEqual([{ tenantId: 'clinic-demo-a', status: 'APPROVED' }])
    expect(receipts).toHaveLength(0)
    expect(queue).toHaveLength(0)
  })

  it('assinatura errada não aplica nada', async () => {
    const raw = JSON.stringify(templateStatusPayload(approved))
    let applied = false
    const res = await ingestWhatsappWebhook(
      {
        store: {} as WebhookReceiptStore,
        clock: createControllableClock(0),
        queue: { send: async () => {} },
        env: { META_MODE: 'synthetic' },
        applyTemplateStatus: async () => {
          applied = true
        },
      },
      { rawBody: raw, signatureHeader: 'sha256=deadbeef' },
    )
    expect(res.ok).toBe(false)
    expect(applied).toBe(false)
  })
})
