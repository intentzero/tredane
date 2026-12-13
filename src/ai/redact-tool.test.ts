/**
 * ADR-0020 §5.20 (laboratório de 12/12/2026): o enum fixo de `fatos_usados` oferecia chaves que o
 * pedido não levava; com o sinal ligado, a pergunta pelo sinal citou `sinal` e a resposta foi
 * recusada (`invalid_types`). Prova sobre todas as combinações do que a clínica tem cadastrado: o
 * enum da ferramenta é exactamente o conjunto de chaves enviadas.
 */
import { describe, expect, it } from 'vitest'
import { EXCEPTION_FACT_KEYS, EXCEPTION_STABLE_SYSTEM, REDACT_TOOL, exceptionFactKeys, redactToolRequest } from './exception-prompt'
import type { AiContextPayload } from './types'

type Flags = { signal: boolean | undefined; resched: boolean; cancel: boolean; hours: boolean; maps: boolean; computed: boolean }

function context(f: Flags): AiContextPayload {
  return {
    clinic: {
      name: 'Clínica Exemplo',
      googleBusinessUrl: f.maps ? 'https://maps.example/x' : null,
      timezone: 'America/Sao_Paulo',
      nowLabel: 'quinta, 19/11/2026 09:00',
      today: '2026-11-19',
      openingHours: f.hours ? ['Segunda: 09:00–18:00'] : [],
      reschedulePolicy: f.resched ? 'Até 24 h antes.' : null,
      cancellationPolicy: f.cancel ? 'Sinal de R$ 50,00.' : null,
      signalEnabled: f.signal,
    },
  } as unknown as AiContextPayload
}

function enumOf(req: ReturnType<typeof redactToolRequest>): string[] {
  const schema = req.structuredOutput!.schema as { properties: { fatos_usados: { items: { enum: string[] } } } }
  return schema.properties.fatos_usados.items.enum
}

describe('ferramenta do redator: só os factos enviados (ADR-0020 §5.20)', () => {
  const combos: Flags[] = []
  for (const signal of [true, false, undefined])
    for (const resched of [true, false])
      for (const cancel of [true, false])
        for (const hours of [true, false])
          for (const maps of [true, false])
            for (const computed of [true, false]) combos.push({ signal, resched, cancel, hours, maps, computed })

  it(`${combos.length} combinações: o enum é o conjunto das chaves enviadas`, () => {
    for (const f of combos) {
      const ctx = context(f)
      const computed = f.computed ? 'A limpeza de pele dura 60 min.' : undefined
      const sent = exceptionFactKeys(ctx, computed)
      expect(new Set(enumOf(redactToolRequest(sent))), JSON.stringify(f)).toEqual(new Set(sent))
      // DEC-291: sem texto do sinal e com ele desligado, `sinal` vai (a frase «sem sinal») e é oferecido.
      if (f.signal === false) expect(enumOf(redactToolRequest(sent))).toContain('sinal')
      if (f.signal === undefined && !f.cancel) expect(enumOf(redactToolRequest(sent))).not.toContain('sinal')
    }
  })

  it('o resto da ferramenta fica igual à fixa', () => {
    const req = redactToolRequest(['nome'])
    const tool = req.structuredOutput!
    expect(tool.name).toBe(REDACT_TOOL.name)
    const without = (schema: unknown) =>
      Object.fromEntries(
        Object.entries((schema as { properties: Record<string, unknown> }).properties).filter(([k]) => k !== 'fatos_usados'),
      )
    expect(without(tool.schema)).toEqual(without(REDACT_TOOL.schema))
    expect(tool.forced).toBe(true)
    expect(enumOf(redactToolRequest([...EXCEPTION_FACT_KEYS]))).toEqual([...EXCEPTION_FACT_KEYS])
  })
})

describe('ferramenta do redator: `partes` obrigatório (DEC-297, Paulo 13/12/2026)', () => {
  // Opcional, o modelo omitia `partes` em `parcial` e a parte que os factos respondem perdia-se
  // na frase de falta (eval do sinal e das regras, 13/12/2026: «como pago o sinal»).
  const requiredOf = (schema: unknown) => (schema as { required: string[] }).required

  it('a ferramenta fixa e a de cada pedido exigem `partes`, com qualquer conjunto de factos', () => {
    expect(requiredOf(REDACT_TOOL.input_schema)).toContain('partes')
    const keys = [...EXCEPTION_FACT_KEYS]
    for (let mask = 0; mask < 1 << keys.length; mask++) {
      const sent = keys.filter((_, i) => mask & (1 << i))
      expect(requiredOf(redactToolRequest(sent).tools![0]!.input_schema)).toContain('partes')
    }
  })

  it('o pedido diz que `partes` vai com qualquer tipo, e não só com `parcial`', () => {
    expect(EXCEPTION_STABLE_SYSTEM).toContain('"partes" vai sempre, com qualquer tipo')
    expect(EXCEPTION_STABLE_SYSTEM).not.toMatch(/Com "parcial" preencha "partes"/)
    const partes = (REDACT_TOOL.input_schema as { properties: { partes: { description: string } } }).properties.partes
    expect(partes.description).not.toMatch(/Só com tipo parcial/)
  })
})
