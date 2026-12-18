/**
 * Cerca dos testes: nada de `await import('./…')` de um módulo do projeto dentro de um teste sem
 * motivo. O tempo de transformar e avaliar esse grafo conta para os 5 s do teste: um teste que só
 * lê um ficheiro chegava a 2 s numa corrida limpa e passava do tempo com a suíte inteira no CI.
 *
 * Só fica de fora o ficheiro que precisa do módulo carregado depois de um mock ou de um ambiente
 * (`vi.mock`, `vi.doMock`, `vi.resetModules`, `vi.stubEnv`) e os harness, que correm à parte.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname)
const DYNAMIC = /await import\(\s*'\.\.?\//
const NEEDS_LATE_IMPORT = /vi\.(mock|doMock|resetModules|stubEnv)\(/

function testFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...testFiles(p))
    else if (/\.test\.tsx?$/.test(name) && !/\.harness\.test\.ts$/.test(name)) out.push(p)
  }
  return out
}

describe('cerca dos testes', () => {
  it('nenhum teste importa um módulo do projeto dentro do corpo sem precisar (conta para o tempo do teste)', () => {
    const bad = testFiles(ROOT)
      .filter((f) => f !== __filename)
      .filter((f) => {
        const text = readFileSync(f, 'utf8')
        return DYNAMIC.test(text) && !NEEDS_LATE_IMPORT.test(text)
      })
      .map((f) => relative(ROOT, f))
    expect(bad).toEqual([])
  })
})
