import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parse } from 'css-tree'
import { describe, expect, it } from 'vitest'

/*
 * Um erro de sintaxe num ficheiro de estilos não falha o build: o navegador deita fora a regra
 * estragada e tudo o que ela engole. A 18/12/2026, apagar um seletor do fim de uma lista deixou
 * «.a,\n@media (min-width: 1280px) {…}» e o menu do desktop voltou ao rail de 84 px, com todos
 * os testes verdes. Classe: CSS que o navegador não lê inteiro. Prova: todo .css do cliente
 * parse sem erros.
 */
const ROOT = join(__dirname, '..')

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() && e.name !== 'node_modules'
      ? cssFiles(join(dir, e.name))
      : e.name.endsWith('.css')
        ? [join(dir, e.name)]
        : [],
  )
}

function errorsOf(css: string): string[] {
  const errors: string[] = []
  parse(css, {
    positions: true,
    onParseError: (err: { message: string; line?: number }) => errors.push(`${err.line ?? '?'}: ${err.message}`),
  })
  return errors
}

describe('os estilos do cliente leem-se inteiros', () => {
  it('nenhum .css de src/client tem erro de sintaxe', () => {
    const bad = cssFiles(ROOT).flatMap((f) => errorsOf(readFileSync(f, 'utf8')).map((e) => `${relative(ROOT, f)}:${e}`))
    expect(bad).toEqual([])
  })

  it('apanha a lista de seletores cortada antes de um @media', () => {
    expect(errorsOf('.a,\n.b,\n@media (min-width: 1280px) { .c { color: red; } }')).not.toEqual([])
    expect(errorsOf('.a,\n.b { display: none; }\n@media (min-width: 1280px) { .c { color: red; } }')).toEqual([])
  })
})
