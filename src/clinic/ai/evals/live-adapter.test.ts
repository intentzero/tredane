import { describe, expect, it } from 'vitest'
import { GatedAiAdapter } from '../../../ai'
import { buildEvalLiveAdapter } from './live-adapter'

const gateway = { accountId: 'a', gatewayId: 'g', gatewayToken: 't' }

describe('adaptador live das medições (DEC-285)', () => {
  it('leva medidor e porta: não é o adaptador que recusa tudo', () => {
    const { adapter } = buildEvalLiveAdapter(gateway, { ceilingUsd: 1 })
    expect(adapter).toBeInstanceOf(GatedAiAdapter)
  })

  it('com o teto a zero, a porta recusa antes de chamar o provedor', async () => {
    const live = buildEvalLiveAdapter(gateway, { ceilingUsd: 0 })
    const out = await live.adapter.generate({ kind: 'reply', messages: [{ role: 'user', content: 'oi' }] } as never)
    expect(out.ok).toBe(false)
    expect(live.refused()).toBe(1)
    expect(live.spentUsd()).toBe(0)
  })
})
