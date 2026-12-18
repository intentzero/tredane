import { describe, expect, it } from 'vitest'
import { trackTimers } from './pendingTimers'

const tick = (ms: number) => new Promise((r) => globalThis.setTimeout(r, ms))

describe('trackTimers', () => {
  it('cancela temporizadores e intervalos pendentes: nenhum callback corre depois de clearAll', async () => {
    const fake = { ...globalThis } as typeof globalThis
    fake.setTimeout = globalThis.setTimeout
    fake.clearTimeout = globalThis.clearTimeout
    fake.setInterval = globalThis.setInterval
    fake.clearInterval = globalThis.clearInterval
    const t = trackTimers(fake)
    const ran: string[] = []
    fake.setTimeout(() => ran.push('timeout'), 5)
    fake.setInterval(() => ran.push('interval'), 5)
    expect(t.pending()).toBe(2)
    t.clearAll()
    expect(t.pending()).toBe(0)
    await tick(30)
    expect(ran).toEqual([])
    t.restore()
  })

  it('um temporizador que já disparou ou foi cancelado deixa de contar', async () => {
    const fake = { ...globalThis } as typeof globalThis
    const t = trackTimers(fake)
    const ran: number[] = []
    fake.setTimeout((n: number) => ran.push(n), 1, 7)
    const id = fake.setTimeout(() => ran.push(0), 1_000)
    fake.clearTimeout(id)
    await tick(20)
    expect(ran).toEqual([7])
    expect(t.pending()).toBe(0)
    t.restore()
  })

  it('o setup do jsdom está ligado: os temporizadores globais são os embrulhados', () => {
    expect(globalThis.setTimeout.name).toBe('setTimeoutTracked')
  })
})
