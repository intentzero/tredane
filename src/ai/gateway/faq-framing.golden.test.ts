import { describe, expect, it } from 'vitest'
import { buildAiAdapter } from '../index'
import { frameFaqWithLlm } from '../faq-framing'

describe('corpo enviado ao gateway: enquadramento da FAQ (DEC-295, ADR-0021 passo 4)', () => {
  it('redator / FAQ enquadrada', async () => {
    const out: { url: string; headers: Record<string, string>; body: string }[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const headers = Object.fromEntries(
        Object.entries(init.headers as Record<string, string>).sort(([a], [b]) => a.localeCompare(b)),
      )
      out.push({ url, headers, body: String(init.body) })
      return new Response(
        JSON.stringify({
          content: [{ type: 'tool_use', name: 'enquadrar_resposta', input: { abertura: '', unidades: [0] } }],
          usage: { input_tokens: 10, output_tokens: 5 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as unknown as typeof fetch
    const adapter = buildAiAdapter({
      mode: 'gateway',
      gateway: { accountId: 'acc', gatewayId: 'gw', gatewayToken: 'test-token', fetchImpl },
      meter: () => {},
      gate: async () => ({ allowed: true }) as const,
    })
    await frameFaqWithLlm(adapter, 'Tem estacionamento? vou de carro', [
      'Não temos estacionamento próprio.',
      'Há vagas na rua.',
    ])
    expect(out).toHaveLength(1)
    const c = out[0]!
    await expect(`${c.url}\n${JSON.stringify(c.headers)}\n${c.body}\n`).toMatchFileSnapshot('./__golden__/faq-enquadrada.txt')
  })
})
