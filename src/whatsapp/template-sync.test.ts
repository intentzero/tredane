/**
 * DEC-310 — leitura do estado dos modelos na conta Meta e webhook de mudança de estado.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../db/clock'
import type { WorkerBindings } from '../worker/bindings'
import {
  SYNTHETIC_WHATSAPP_TEMPLATES,
  type MetaTemplateStatusEntry,
} from '../clinic/whatsapp/templates'
import { sealAccessToken } from './crypto'
import {
  catalogTemplatesMissingFromMeta,
  fetchMetaTemplateStatuses,
  metaTemplateCreateRequest,
  syncClinicTemplatesFromMeta,
} from './template-sync'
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
      { name: 'tredane_falar_sobre_horario', language: 'pt_BR', status: 'APPROVED', rejectedReason: null },
      { name: 'tredane_confirmacao_presenca', language: 'pt_BR', status: 'PENDING', rejectedReason: null },
    ])
    expect(f.calls[0]!.url).toContain('/v25.0/waba_1/message_templates')
    expect(f.calls[0]!.url).toContain('fields=name%2Clanguage%2Cstatus%2Crejected_reason')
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
      {
        wabaId: 'waba_1',
        name: 'tredane_falar_sobre_horario',
        language: 'pt_BR',
        status: 'APPROVED',
        rejectedReason: 'NONE',
      },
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

describe('criação dos modelos na conta da clínica (DEC-311(1))', () => {
  const byName = (name: string) => SYNTHETIC_WHATSAPP_TEMPLATES.find((t) => t.name === name)!

  it('submete presença, avisos e confirmação; nunca a retomada nem o sinal', () => {
    expect(
      SYNTHETIC_WHATSAPP_TEMPLATES.filter((t) => t.submitToMeta).map((t) => t.name).sort(),
    ).toEqual([
      'tredane_cancelamento_clinica',
      'tredane_confirmacao_horario',
      'tredane_confirmacao_presenca',
      'tredane_falar_sobre_horario',
      'tredane_horario_alterado',
      'tredane_remarcar_horario',
    ])
  })

  it('o pedido leva o corpo numerado, um exemplo por variável e os botões', () => {
    expect(metaTemplateCreateRequest(byName('tredane_confirmacao_presenca'))).toEqual({
      name: 'tredane_confirmacao_presenca',
      language: 'pt_BR',
      category: 'UTILITY',
      components: [
        {
          type: 'BODY',
          text: 'Olá, {{1}}! Seu horário na {{2}} está chegando. Serviço: {{3}}. Quando: {{4}}. Você confirma presença? Para remarcar ou cancelar, faça isso até {{5}} pelos botões abaixo.',
          example: {
            body_text: [
              ['Ana', 'Clínica Exemplo', 'Limpeza de pele', 'sexta, 20/03 às 14h30', 'quinta, 19/03 às 14h30'],
            ],
          },
        },
        {
          type: 'BUTTONS',
          buttons: [
            { type: 'QUICK_REPLY', text: 'Confirmo presença' },
            { type: 'QUICK_REPLY', text: 'Remarcar ou cancelar' },
          ],
        },
      ],
    })
  })

  // Regras da Meta para um modelo (whatsapp-templates-draft.md), sobre todo o catálogo.
  it.each(SYNTHETIC_WHATSAPP_TEMPLATES.map((t) => [t.name, t] as const))(
    '%s cumpre as regras da Meta',
    (_name, entry) => {
      const req = metaTemplateCreateRequest(entry) as {
        name: string
        components: Array<{ type: string; text?: string; buttons?: Array<{ text: string }> }>
      }
      expect(req.name).toMatch(/^[a-z0-9_]{1,512}$/)
      const text = req.components[0]!.text!
      expect(text.length).toBeLessThanOrEqual(1024)
      // A Meta (código 2388299) trata como fim do texto uma variável seguida só de pontuação:
      // «Profissional: {{5}}.» foi recusado em staging a 14/12/2026.
      expect(text).not.toMatch(/^[\s\p{P}]*\{\{/u)
      expect(text).not.toMatch(/\}\}[\s\p{P}]*$/u)
      expect(text).not.toMatch(/\}\}\s*\{\{/)
      expect(text).not.toMatch(/\{\{[a-z_]+\}\}/)
      const numbers = [...text.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]))
      expect(numbers).toEqual(entry.paramKeys.map((_, i) => i + 1))
      for (const b of req.components[1]?.buttons ?? []) expect(b.text.length).toBeLessThanOrEqual(25)
    },
  )

  it('a regra do fim do texto apanha a variável seguida só de pontuação', () => {
    const atEnd = /\}\}[\s\p{P}]*$/u
    expect('Profissional: {{5}}.').toMatch(atEnd)
    expect('até {{5}}!').toMatch(atEnd)
    expect('até {{5}} ').toMatch(atEnd)
    expect('Profissional: {{5}}. Até lá!').not.toMatch(atEnd)
    expect('até {{5}} pelos botões abaixo.').not.toMatch(atEnd)
  })

  it('cria só o que falta; um modelo rejeitado já existe e não é recriado', () => {
    const existing: MetaTemplateStatusEntry[] = [
      { name: 'tredane_confirmacao_presenca', language: 'pt_BR', status: 'REJECTED' },
      { name: 'tredane_remarcar_horario', language: 'pt_BR', status: 'APPROVED' },
      { name: 'tredane_falar_sobre_horario', language: 'en_US', status: 'APPROVED' },
    ]
    expect(catalogTemplatesMissingFromMeta(existing).map((t) => t.name).sort()).toEqual([
      'tredane_cancelamento_clinica',
      'tredane_confirmacao_horario',
      'tredane_falar_sobre_horario',
      'tredane_horario_alterado',
    ])
  })

  it('versão nova do texto: cria nome_v2 ao lado da v1, que não é recriada (DEC-311)', () => {
    const base = byName('tredane_confirmacao_horario')
    const v2 = {
      ...base,
      version: 2,
      bodyPreview: base.bodyPreview.replace('está confirmado', 'ficou confirmado'),
      previousVersions: [{ version: 1, bodyPreview: base.bodyPreview, paramKeys: base.paramKeys }],
    }
    const req = metaTemplateCreateRequest(v2) as { name: string; components: Array<{ text?: string }> }
    expect(req.name).toBe('tredane_confirmacao_horario_v2')
    expect(req.components[0]!.text).toContain('ficou confirmado')
    const v1Only: MetaTemplateStatusEntry[] = [{ name: 'tredane_confirmacao_horario', language: 'pt_BR', status: 'APPROVED' }]
    expect(catalogTemplatesMissingFromMeta(v1Only, [v2])).toEqual([v2])
    const both = [...v1Only, { name: 'tredane_confirmacao_horario_v2', language: 'pt_BR', status: 'PENDING' }]
    expect(catalogTemplatesMissingFromMeta(both, [v2])).toEqual([])
  })

  it('ao sincronizar, cria os que faltam e grava-os como pendentes; uma falha não pára o resto', async () => {
    const KEY = 'k'.repeat(48)
    const cipher = await sealAccessToken('tok_live_fake', { key: KEY, strict: true }, 'live')
    const env = {
      META_MODE: 'live',
      META_APP_ID: 'app',
      META_APP_SECRET: 'secret',
      TOKEN_ENCRYPTION_KEY: KEY,
      ENVIRONMENT: 'staging',
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({ waba_id: 'waba_1', status: 'active', access_token_cipher: cipher }),
          }),
        }),
      },
    } as unknown as WorkerBindings
    const posts: Array<{ name: string; auth: string | null }> = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return Response.json({
          data: SYNTHETIC_WHATSAPP_TEMPLATES.filter((t) => t.name !== 'tredane_confirmacao_presenca' && t.name !== 'tredane_horario_alterado').map((t) => ({
            name: t.name,
            language: t.language,
            status: 'APPROVED',
          })),
        })
      }
      expect(String(url)).toBe('https://graph.facebook.com/v25.0/waba_1/message_templates')
      const body = JSON.parse(String(init!.body)) as { name: string }
      posts.push({ name: body.name, auth: new Headers(init!.headers).get('Authorization') })
      if (body.name === 'tredane_horario_alterado') {
        return Response.json({ error: { code: 100, error_subcode: 2388024 } }, { status: 400 })
      }
      return Response.json({ id: '1', status: 'PENDING', category: 'UTILITY' })
    }) as typeof fetch
    let applied: MetaTemplateStatusEntry[] = []
    let createErrors: Array<{ name: string; errorCode: string }> = []
    const logs: string[] = []
    const res = await syncClinicTemplatesFromMeta(
      {
        env,
        fetchImpl,
        clinic: () => ({
          applyWhatsappTemplateStatuses: async (_caller, entries, errors) => {
            applied = entries
            createErrors = errors ?? []
          },
        }),
        log: (e) => logs.push(`${e.event} ${JSON.stringify(e.detail)}`),
      },
      'clinic-demo-a',
    )
    expect(posts.map((p) => p.name).sort()).toEqual(['tredane_confirmacao_presenca', 'tredane_horario_alterado'])
    expect(posts[0]!.auth).toBe('Bearer tok_live_fake')
    expect(res).toMatchObject({ status: 'synced', created: 1, createFailed: 1 })
    expect(applied).toContainEqual({ name: 'tredane_confirmacao_presenca', language: 'pt_BR', status: 'PENDING' })
    expect(applied.find((a) => a.name === 'tredane_horario_alterado')).toBeUndefined()
    expect(logs.some((l) => l.includes('meta_template_create_http_400_2388024'))).toBe(true)
    expect(createErrors).toEqual([
      { name: 'tredane_horario_alterado', language: 'pt_BR', errorCode: 'meta_template_create_http_400_2388024' },
    ])
    expect(logs.join('\n')).not.toContain('tok_live_fake')
  })
})
