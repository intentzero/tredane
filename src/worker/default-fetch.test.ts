import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { defaultFetch } from './default-fetch'

/*
 * Classe de defeito (14/12/2026): o `fetch` global passado como valor e chamado como método
 * (`this.fetchImpl(...)`) lança «Illegal invocation» no Worker e no browser. Os testes injetam
 * um `fetchImpl` falso, por isso só o ambiente real falhava («Sincronizar agora» em staging
 * devolveu `meta_templates_unreachable` sem chegar à Meta). Este teste lê todo o `src` e recusa
 * o identificador global `fetch` usado como valor; o caminho certo é `defaultFetch`.
 */

const srcDir = join(__dirname, '..')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === 'node_modules') continue
      out.push(...sourceFiles(p))
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) {
      out.push(p)
    }
  }
  return out
}

/** `fetch` global como valor: não é chamada, nem nome de propriedade, nem tipo. */
export function fetchUsedAsValue(fileName: string, text: string): number[] {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true)
  const lines: number[] = []
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === 'fetch') {
      const p = node.parent
      const allowed =
        (ts.isCallExpression(p) && p.expression === node) ||
        (ts.isPropertyAccessExpression(p) && p.name === node) ||
        ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) ||
          ts.isPropertySignature(p) || ts.isMethodSignature(p)) && p.name === node) ||
        ts.isTypeQueryNode(p) ||
        ts.isTypeReferenceNode(p) ||
        ts.isQualifiedName(p) ||
        (ts.isVariableDeclaration(p) && p.name === node) ||
        (ts.isParameter(p) && p.name === node) ||
        (ts.isFunctionDeclaration(p) && p.name === node) ||
        ts.isImportSpecifier(p) ||
        ts.isExportSpecifier(p) ||
        (ts.isBindingElement(p) && (p.name === node || p.propertyName === node))
      if (!allowed) lines.push(sf.getLineAndCharacterOfPosition(node.getStart()).line + 1)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return lines
}

describe('fetch global nunca passado como valor (Illegal invocation)', () => {
  it('nenhum ficheiro de src usa o `fetch` global como valor', () => {
    const offenders: string[] = []
    for (const file of sourceFiles(srcDir)) {
      if (file.endsWith('default-fetch.ts')) continue
      for (const line of fetchUsedAsValue(file, readFileSync(file, 'utf8'))) {
        offenders.push(`${relative(srcDir, file)}:${line}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('o detetor apanha as formas do defeito e deixa passar chamadas e tipos', () => {
    const bad = [
      'const f = opts.fetchImpl ?? fetch',
      'class A { f = fetch }',
      'run({ fetchImpl: fetch })',
      'function g(f: typeof fetch = fetch) {}',
      'call(fetch)',
      'const x = { fetch }',
    ]
    for (const src of bad) expect(fetchUsedAsValue('x.ts', src), src).not.toEqual([])
    const good = [
      "await fetch('https://x')",
      'type F = typeof fetch',
      'const o = { fetch: app.fetch.bind(app) }',
      'const r = env.ASSETS.fetch(req)',
      'class B { async fetch(req: Request) { return new Response() } }',
    ]
    for (const src of good) expect(fetchUsedAsValue('x.ts', src), src).toEqual([])
  })

  it('defaultFetch chama o fetch global sem receptor, mesmo guardado num objeto', async () => {
    const seen: unknown[] = []
    const original = globalThis.fetch
    globalThis.fetch = function (this: unknown) {
      seen.push(this)
      return Promise.resolve(new Response('ok'))
    } as typeof fetch
    try {
      const holder = { fetchImpl: defaultFetch }
      await holder.fetchImpl('https://exemplo.test/')
      expect(seen).toEqual([undefined])
    } finally {
      globalThis.fetch = original
    }
  })
})
