import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * O `Switch` do React Aria não desenha nada: a pista e o botão são filhos que cada tela põe.
 * Sem eles, o interruptor fica só com o texto e ninguém vê que se pode ligar (ficha da
 * profissional, «Também atende no …», 17/12/2026). Este teste lê cada `<Switch` do painel e
 * recusa o que não tem um filho com a classe da pista.
 */

const clientDir = join(__dirname, '..')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (name.endsWith('.tsx') && !name.includes('.test.')) out.push(p)
  }
  return out
}

export function switchesWithoutTrack(files: Map<string, string>): string[] {
  const found: string[] = []
  for (const [file, src] of files) {
    for (const m of src.matchAll(/<Switch\b[\s\S]*?<\/Switch>/g)) {
      if (!/className="[^"]*-track\b/.test(m[0])) {
        const line = src.slice(0, m.index).split('\n').length
        found.push(`${file}:${line}`)
      }
    }
  }
  return found
}

describe('interruptor do painel', () => {
  it('todo <Switch> desenha a pista', () => {
    const files = new Map(
      walk(join(clientDir, 'panel')).map((f) => [relative(clientDir, f), readFileSync(f, 'utf8')]),
    )
    expect(switchesWithoutTrack(files)).toEqual([])
  })

  it('apanha o interruptor só com o texto', () => {
    const files = new Map([['x.tsx', '<Switch className="clinic-switch">Ligar</Switch>']])
    expect(switchesWithoutTrack(files)).toEqual(['x.tsx:1'])
  })
})
