import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Uma ficha da Clínica guarda o rascunho em estado. Se a mesma instância passa de um id a
 * outro (de «novo» para a ficha criada, ou de uma profissional para outra), o rascunho da
 * anterior fica: a ficha criada por «Eu atendo» abria com o nome vazio e «1 alteração»
 * (17/12/2026), e «Salvar» apagava o nome. Cada `<…Form` montado por `ClinicArea` tem de
 * levar `key` com o id, para que cada ficha comece do que está guardado.
 */

export function formsWithoutKey(source: string): string[] {
  const missing: string[] = []
  const re = /<([A-Z]\w*Form)\b([^>]*)>/gs
  for (const m of source.matchAll(re)) {
    if (!/\bkey=/.test(m[2] ?? '')) missing.push(m[1]!)
  }
  return missing
}

describe('fichas da Clínica: uma instância por id', () => {
  it('cada ficha montada pela ClinicArea leva key', () => {
    const src = readFileSync(join(__dirname, 'ClinicArea.tsx'), 'utf8')
    expect(src).toMatch(/<ResourceForm\b/)
    expect(formsWithoutKey(src)).toEqual([])
  })

  it('o detetor apanha uma ficha sem key', () => {
    expect(formsWithoutKey('<ServiceForm\n  tenantId={t}\n/>')).toEqual(['ServiceForm'])
    expect(formsWithoutKey("<ServiceForm\n  key={id ?? 'novo'}\n  tenantId={t}\n/>")).toEqual([])
  })
})
