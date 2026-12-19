/**
 * Cerca da caixa mudada por código (análise do desktop, 18/12/2026).
 *
 * Classe: uma frase de tela põe um rótulo em minúsculas com `toLowerCase` e estraga nomes
 * próprios e siglas («A seguir: whatsapp»). Camada: a montagem das frases em `src/client`.
 *
 * O teste lê cada arquivo com o analisador do TypeScript e recusa `toLowerCase` /
 * `toLocaleLowerCase` cujo resultado vai para texto: dentro de `${…}` de um modelo ou de `{…}`
 * no JSX (texto ou atributo). Comparar e procurar (`===`, `includes`, `has`, …) continua livre.
 * Em vez dele: `midSentence` (rótulo fixo), `variantKindInSentence` (tipo de variante) ou o nome
 * como a clínica o escreveu. Ver `ui/midSentence.ts`.
 *
 * Limite conhecido: a cerca não segue variáveis. `const lower = x.toLowerCase()` usado depois
 * numa frase passa; esses casos foram migrados à mão.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const clientDir = join(__dirname, '..')
const LOWER = new Set(['toLowerCase', 'toLocaleLowerCase'])
/** Métodos que comparam ou procuram: o que lhes chega não é texto de tela. */
const COMPARES = new Set([
  'includes', 'startsWith', 'endsWith', 'indexOf', 'localeCompare', 'has', 'get', 'set', 'test', 'match', 'search',
])
const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
])

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

function calleeName(call: ts.CallExpression): string | null {
  return ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : null
}

/** O resultado desta chamada acaba em texto de tela? Sobe pela árvore até saber. */
function reachesText(start: ts.Node): boolean {
  let child = start
  let parent = child.parent
  while (parent) {
    if (ts.isTemplateSpan(parent) || ts.isJsxExpression(parent)) return true
    if (ts.isBinaryExpression(parent)) {
      if (EQUALITY.has(parent.operatorToken.kind)) return false
    } else if (ts.isPropertyAccessExpression(parent)) {
      // `x.toLowerCase().trim()`: segue pela cadeia; `.includes(…)` compara.
      const call = parent.parent
      if (!ts.isCallExpression(call) || call.expression !== parent) return false
      if (COMPARES.has(parent.name.text)) return false
      child = call
      parent = call.parent
      continue
    } else if (ts.isCallExpression(parent)) {
      // Argumento de outra chamada: só `map` devolve o que a função devolve.
      const name = calleeName(parent)
      const mapped = (ts.isArrowFunction(child) || ts.isFunctionExpression(child)) && (name === 'map' || name === 'flatMap')
      if (!mapped) return false
    } else if (ts.isArrowFunction(parent)) {
      if (parent.body !== child) return false
    } else if (
      !ts.isParenthesizedExpression(parent) &&
      !ts.isConditionalExpression(parent) &&
      !ts.isNonNullExpression(parent) &&
      !ts.isAsExpression(parent) &&
      !ts.isTemplateExpression(parent)
    ) {
      return false
    }
    child = parent
    parent = parent.parent
  }
  return false
}

export function lowercaseInText(fileName: string, text: string): number[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind)
  const lines: number[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && LOWER.has(calleeName(node) ?? '') && reachesText(node)) {
      lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return lines
}

describe('cerca: a frase não muda a caixa de um rótulo', () => {
  it('reconhece as formas da classe', () => {
    const bad = [
      'const a = <p>A seguir: {next.toLowerCase()}</p>',
      'const a = <b aria-label={`Fechar ${title.toLowerCase()}`} />',
      'const a = `Horário de ${days.map((d) => SHORT[d]!.toLowerCase()).join(", ")} alterado`',
      'const a = `${p.charAt(0).toLowerCase()}${p.slice(1)}`',
      'const a = <p>{(n === 1 ? one : many).toLocaleLowerCase("pt-BR")} </p>',
    ]
    for (const code of bad) expect(lowercaseInText('x.tsx', code), code).toHaveLength(1)
    const fine = [
      'const a = list.filter((w) => !TITLES.has(w.toLowerCase()))',
      'const a = <p>{rows.find((r) => r.name.toLowerCase() === needle)?.name}</p>',
      'const a = `${rows.some((r) => r.email.toLowerCase().includes(q)) ? "sim" : "não"}`',
      'const key = email.trim().toLowerCase()',
    ]
    for (const code of fine) expect(lowercaseInText('x.tsx', code), code).toHaveLength(0)
  })

  it('nenhuma tela põe um rótulo em minúsculas dentro de uma frase', () => {
    const found = sourceFiles(clientDir).flatMap((path) =>
      lowercaseInText(path, readFileSync(path, 'utf8')).map(
        (line) => `${relative(clientDir, path).split(sep).join('/')}:${line}`,
      ),
    )
    expect(found, 'use midSentence, variantKindInSentence ou o nome como foi escrito (ui/midSentence.ts)').toEqual([])
  })
})
