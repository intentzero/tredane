/**
 * Análise da cerca da DEC-378: onde um `toLowerCase` / `toLocaleLowerCase` acaba em texto que
 * alguém lê. Só ferramenta de teste (`lowercase-in-text.fence.test.ts`); nada em produção a importa.
 *
 * Lê cada arquivo com o analisador do TypeScript, sem tipos. Texto é `${…}` de um modelo ou `{…}`
 * de JSX. Comparar e procurar (`===`, `includes`, `has`, …) não é texto.
 *
 * Segue o valor por três caminhos:
 * - a cadeia de chamadas (`x.toLowerCase().trim()`) e o `map` que devolve o valor;
 * - a variável: `const lower = x.toLowerCase()` usado depois numa frase, no mesmo bloco;
 * - a função: quem devolve um valor em minúsculas passa a contar como `toLowerCase` em todas as
 *   chamadas, no mesmo arquivo e, se for exportada, nos outros (pelo nome).
 *
 * Limites conhecidos (sem tipos, por nome):
 * - não segue propriedade de objeto (`{ folded: x.toLowerCase() }`), elemento de lista, parâmetro
 *   de outra função nem atribuição a variável já declarada;
 * - não segue `+` entre textos (`'a ' + x.toLowerCase()`);
 * - duas funções exportadas com o mesmo nome contam como uma só;
 * - uma variável com o mesmo nome num bloco de dentro conta como a de fora.
 */
import ts from 'typescript'

const LOWER = new Set(['toLowerCase', 'toLocaleLowerCase'])
/** Métodos que comparam ou procuram: o que lhes chega não é texto de tela. */
const COMPARES = new Set([
  'includes', 'startsWith', 'endsWith', 'indexOf', 'localeCompare', 'has', 'get', 'set', 'test', 'match', 'search',
])
/** `a || b`, `a ?? b`: o valor passa. Qualquer outro operador (`===`, `+`, `&&`) para a busca. */
const PASSES = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken])

type Fn = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration

export type ParsedFile = { fileName: string; source: ts.SourceFile }

export function parseFile(fileName: string, text: string): ParsedFile {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  return { fileName, source: ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind) }
}

function calleeName(call: ts.CallExpression): string | null {
  if (ts.isPropertyAccessExpression(call.expression)) return call.expression.name.text
  return ts.isIdentifier(call.expression) ? call.expression.text : null
}

function isFn(node: ts.Node): node is Fn {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node)
  )
}

/** Nome com que a função é chamada: `function f`, `const f = () =>`, `const f = function () {}`. */
function fnName(fn: Fn): string | null {
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name && ts.isIdentifier(fn.name)) {
    return fn.name.text
  }
  const decl = fn.parent
  if (ts.isVariableDeclaration(decl) && decl.initializer === fn && ts.isIdentifier(decl.name)) return decl.name.text
  return null
}

function isExported(fn: Fn): boolean {
  const holder = ts.isFunctionDeclaration(fn) ? fn : fn.parent?.parent?.parent
  if (!holder || !(ts.isFunctionDeclaration(holder) || ts.isVariableStatement(holder))) return false
  return (ts.getModifiers(holder) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
}

function enclosingFn(node: ts.Node): Fn | null {
  for (let p = node.parent; p; p = p.parent) if (isFn(p)) return p
  return null
}

/** Usos da variável declarada em `decl`, no bloco onde ela vive e depois da declaração. */
function usesOf(decl: ts.VariableDeclaration, name: string): ts.Identifier[] {
  let scope: ts.Node = decl
  while (scope.parent && !ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isCaseClause(scope)) scope = scope.parent
  const out: ts.Identifier[] = []
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === name && node.pos >= decl.end) {
      const p = node.parent
      const isName =
        (ts.isPropertyAccessExpression(p) && p.name === node) ||
        (ts.isPropertyAssignment(p) && p.name === node) ||
        (ts.isVariableDeclaration(p) && p.name === node) ||
        ts.isParameter(p) ||
        ts.isBindingElement(p)
      if (!isName) out.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(scope)
  return out
}

type Sinks = { text: boolean; returns: Fn[] }

/** Para onde vai o valor desta expressão: texto, ou o retorno de uma função. */
function sinksOf(start: ts.Node, seen: Set<ts.Node>, out: Sinks): void {
  let child = start
  let parent = child.parent
  while (parent) {
    if (ts.isTemplateSpan(parent) || ts.isJsxExpression(parent)) {
      out.text = true
      return
    }
    if (ts.isBinaryExpression(parent)) {
      if (!PASSES.has(parent.operatorToken.kind)) return
    } else if (ts.isPropertyAccessExpression(parent)) {
      // `x.toLowerCase().trim()`: segue pela cadeia; `.includes(…)` compara.
      const call = parent.parent
      if (!ts.isCallExpression(call) || call.expression !== parent) return
      if (COMPARES.has(parent.name.text)) return
      child = call
      parent = call.parent
      continue
    } else if (ts.isCallExpression(parent)) {
      // Argumento de outra chamada: só `map` devolve o que a função devolve.
      const name = calleeName(parent)
      const mapped = isFn(child) && (name === 'map' || name === 'flatMap')
      if (!mapped) return
    } else if (ts.isArrowFunction(parent)) {
      if (parent.body !== child) return
      if (fnName(parent)) {
        out.returns.push(parent)
        return
      }
    } else if (ts.isReturnStatement(parent)) {
      const fn = enclosingFn(parent)
      if (!fn) return
      if (fnName(fn)) {
        out.returns.push(fn)
        return
      }
      // Função sem nome: só interessa se for o `map` de alguém.
      child = fn
      parent = fn.parent
      if (!ts.isCallExpression(parent)) return
      continue
    } else if (ts.isVariableDeclaration(parent)) {
      if (parent.initializer !== child || !ts.isIdentifier(parent.name) || seen.has(parent)) return
      seen.add(parent)
      for (const use of usesOf(parent, parent.name.text)) sinksOf(use, seen, out)
      return
    } else if (ts.isConditionalExpression(parent)) {
      // `cond ? a : b`: a condição só escolhe; o valor é `a` ou `b`.
      if (parent.condition === child) return
    } else if (
      !ts.isParenthesizedExpression(parent) &&
      !ts.isNonNullExpression(parent) &&
      !ts.isAsExpression(parent) &&
      !ts.isTemplateExpression(parent)
    ) {
      return
    }
    child = parent
    parent = parent.parent
  }
}

export type Analysis = {
  /** `arquivo` → linhas onde um valor em minúsculas entra num texto. */
  hits: Map<string, number[]>
  /** Funções que devolvem um valor em minúsculas (as que a análise descobriu). */
  lowering: string[]
}

export type AnalyzeOptions = {
  /**
   * Funções cujo retorno não se segue: a forma única de uma regra (`variantKindInSentence`) ou
   * uma decisão de produto à parte. Quem as chama não é acusado.
   */
  sanctioned?: ReadonlySet<string>
}

/**
 * Analisa os arquivos juntos, para seguir as funções exportadas de um arquivo para outro.
 * Repete até não descobrir mais nenhuma função que devolva minúsculas.
 */
export function analyzeLowercase(files: readonly ParsedFile[], opts: AnalyzeOptions = {}): Analysis {
  const sanctioned = opts.sanctioned ?? new Set<string>()
  /** Funções locais que devolvem minúsculas, por arquivo; e as exportadas, para todos. */
  const local = new Map<string, Set<string>>(files.map((f) => [f.fileName, new Set<string>()]))
  const exported = new Set<string>()
  const hits = new Map<string, Set<number>>()

  const isStart = (file: ParsedFile, node: ts.Node): node is ts.CallExpression => {
    if (!ts.isCallExpression(node)) return false
    const name = calleeName(node)
    if (!name) return false
    if (ts.isPropertyAccessExpression(node.expression)) return LOWER.has(name)
    return local.get(file.fileName)!.has(name) || exported.has(name)
  }

  for (let grew = true; grew; ) {
    grew = false
    for (const file of files) {
      const visit = (node: ts.Node) => {
        if (isStart(file, node)) {
          const out: Sinks = { text: false, returns: [] }
          sinksOf(node, new Set(), out)
          if (out.text) {
            const line = file.source.getLineAndCharacterOfPosition(node.getStart()).line + 1
            let lines = hits.get(file.fileName)
            if (!lines) hits.set(file.fileName, (lines = new Set()))
            lines.add(line)
          }
          for (const fn of out.returns) {
            const name = fnName(fn)!
            if (sanctioned.has(name)) continue
            const names = local.get(file.fileName)!
            if (!names.has(name)) {
              names.add(name)
              grew = true
            }
            if (isExported(fn) && !exported.has(name)) {
              exported.add(name)
              grew = true
            }
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(file.source)
    }
  }

  const lowering = new Set<string>(exported)
  for (const names of local.values()) for (const name of names) lowering.add(name)
  return {
    hits: new Map([...hits].map(([file, lines]) => [file, [...lines].sort((a, b) => a - b)])),
    lowering: [...lowering].sort(),
  }
}

/** Um arquivo só: as linhas onde um valor em minúsculas entra num texto. */
export function lowercaseInText(fileName: string, text: string, opts: AnalyzeOptions = {}): number[] {
  return analyzeLowercase([parseFile(fileName, text)], opts).hits.get(fileName) ?? []
}
