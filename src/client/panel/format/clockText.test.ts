// @vitest-environment node
import { readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { clockKey, parseClock, spokenClock } from './hour'

/**
 * Cerca, parte 3 da DEC-379: a hora que chega como dado.
 *
 * Classe: uma hora «HH:MM» que não sai de `clockTime` mas chega pronta (a hora de um horário
 * livre, a hora pedida, «o mais cedo possível» da página da cliente, a chave de uma rota) e
 * acaba numa frase («O mais cedo possível é às 11:15.»). As partes 1 e 2 (`hour.test.ts`) olham
 * para as chamadas e não a viam. **Camada:** o tipo. Quem guarda ou recebe uma hora de relógio
 * declara-a `ClockText`; esta cerca segue esse tipo com o verificador do TypeScript, por
 * variáveis, props e campos da API, e recusa-o num texto com palavras (a mesma regra de frase
 * das partes 1 e 2). Numa frase a hora passa por `spokenClock`.
 *
 * Limites, ditos com franqueza: uma hora guardada como `string` (sem o tipo) não é seguida, por
 * isso quem a produz usa `clockKey`, `parseClock` ou `clockTime`, que devolvem o tipo; e a
 * contagem de exceções prova que cada uso foi olhado, não que a classificação está certa.
 */
const CLOCK_TYPE = '`${number}:${number}`'
const LABEL_ATTRS = new Set(['aria-label', 'aria-description', 'title', 'alt', 'label', 'placeholder'])
const hasWord = (text: string) => /\p{L}/u.test(text)

/** Num texto com palavras? Pára numa chamada (a função transforma o valor) e na fronteira da função. */
function inPhrase(node: ts.Node, source: ts.SourceFile): boolean {
  let child: ts.Node = node
  for (let up = node.parent; up; child = up, up = up.parent) {
    if (ts.isCallExpression(up) || ts.isNewExpression(up)) return false
    if (ts.isTemplateExpression(up)) {
      if (hasWord(up.head.text) || up.templateSpans.some((s) => hasWord(s.literal.text))) return true
    } else if (ts.isBinaryExpression(up) && up.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const other = up.left === child ? up.right : up.left
      if (ts.isStringLiteralLike(other) && hasWord(other.text)) return true
    } else if (ts.isJsxAttribute(up)) {
      return LABEL_ATTRS.has(up.name.getText(source))
    } else if (ts.isJsxExpression(up) && (ts.isJsxElement(up.parent) || ts.isJsxFragment(up.parent))) {
      return up.parent.children.some((c) => ts.isJsxText(c) && hasWord(c.text))
    } else if (ts.isFunctionLike(up) || ts.isSourceFile(up) || ts.isStatement(up)) {
      return false
    }
  }
  return false
}

const isValueRead = (n: ts.Node): n is ts.Expression =>
  (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) &&
  !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) &&
  !(ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n) &&
  !(ts.isElementAccessExpression(n.parent) && n.parent.expression === n)

/** O nó é o nome que se declara (variável, parâmetro, campo), não uma leitura. */
const isDeclaredName = (n: ts.Node): boolean => {
  const p = n.parent
  return (
    (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isPropertyAssignment(p) ||
      ts.isPropertySignature(p) || ts.isPropertyDeclaration(p) || ts.isJsxAttribute(p)) &&
    p.name === n
  )
}

/** Linhas em que um valor do tipo `ClockText` entra numa frase. */
function clockTextInPhrase(program: ts.Program, file: ts.SourceFile): number[] {
  const checker = program.getTypeChecker()
  const lines: number[] = []
  const visit = (node: ts.Node) => {
    if (isValueRead(node) && !isDeclaredName(node)) {
      const type = checker.getNonNullableType(checker.getTypeAtLocation(node))
      if (checker.typeToString(type) === CLOCK_TYPE && inPhrase(node, file)) {
        lines.push(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return lines
}

function programOf(files: Record<string, string>): ts.Program {
  const options: ts.CompilerOptions = { strict: true, jsx: ts.JsxEmit.ReactJSX, noEmit: true, target: ts.ScriptTarget.ES2022 }
  const host = ts.createCompilerHost(options)
  const read = host.getSourceFile
  host.getSourceFile = (name, lang, ...rest) =>
    name in files ? ts.createSourceFile(name, files[name]!, lang, true, ts.ScriptKind.TSX) : read(name, lang, ...rest)
  host.fileExists = ((exists) => (name: string) => name in files || exists(name))(host.fileExists)
  return ts.createProgram(Object.keys(files), options, host)
}

describe('a hora que chega como dado (DEC-379, parte 3)', () => {
  it('clockKey e parseClock: a chave «HH:MM», e a hora lida bate com ela', () => {
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      const key = clockKey(minute)
      expect(parseClock(key)).toBe(key)
      const [h, m] = key.split(':').map(Number)
      expect(h! * 60 + m!).toBe(minute)
      expect(spokenClock(key)).toMatch(/^\d{1,2}h(\d{2})?$/)
    }
    expect(parseClock('24:00')).toBeUndefined()
    expect(parseClock('9:00')).toBeUndefined()
    expect(parseClock(null)).toBeUndefined()
  })

  it('reconhece a hora de relógio numa frase, por variável, campo ou prop, e aceita-a sozinha', () => {
    const head = 'type ClockText = `${number}:${number}`\ndeclare function spokenClock(c: string): string\n'
    const count = (code: string) => {
      const program = programOf({ '/x.tsx': head + code })
      return clockTextInPhrase(program, program.getSourceFile('/x.tsx')!).length
    }
    expect(count('declare const t: ClockText | null; const a = <p>O mais cedo é às {t}.</p>')).toBe(1)
    expect(count('declare const p: { earliest: ClockText }; const a = `Se ${p.earliest} estiver livre`')).toBe(1)
    expect(count('function F({ time }: { time: ClockText }) { return <b aria-label={`às ${time}`} /> }')).toBe(1)
    expect(count('declare const t: ClockText; const a = "Às " + t')).toBe(1)
    expect(count('declare const t: ClockText; const a = <p>Às {spokenClock(t)}.</p>')).toBe(0)
    expect(count('declare const t: ClockText; const a = <span>{t}</span>')).toBe(0)
    expect(count('declare const t: ClockText; const a = <input value={t} />')).toBe(0)
    expect(count('declare const t: ClockText; declare const id: string; const a = { key: `${id}|${t}` }')).toBe(0)
    expect(count('declare const t: string; const a = <p>Às {t}.</p>')).toBe(0)
  }, 60_000)

  /**
   * Exceções, por arquivo, com a contagem e o motivo. «Nome acessível»: o `aria-label` de um botão
   * que mostra a hora de relógio repete-a como está à vista (WCAG 2.5.3), a mesma exceção da
   * parte 2 em `hour.test.ts` (lista «precisa do Paulo» da DEC-379).
   */
  const CLOCK_TEXT_IN_PHRASE: Record<string, { uses: number; why: string }> = {
    'clientweb/TimeStep.tsx': {
      uses: 2,
      why: 'seletor CSS `[data-time="10:00"]` para rolar até ao primeiro sugerido (não é texto) e nome acessível do botão de horário',
    },
    'panel/screens/agenda/AgendaDayTeam.tsx': { uses: 2, why: 'nome acessível do livre «Livre 14:00–15:00…» e do bloco' },
    'panel/screens/agenda/AgendaWeekGrid.tsx': { uses: 1, why: 'nome acessível do cartão da grade da Semana' },
    'panel/screens/agenda/AgendarScreen.tsx': {
      uses: 2,
      why: 'nome acessível do botão de horário (1) e mensagem ao contato «…, às 14:00» (1), que passa a «às 14h» com o PR #1551 (DEC-379 (e))',
    },
  }

  it('nenhuma hora que chega como dado entra numa frase do painel ou da página da cliente', () => {
    const clientDir = join(__dirname, '..', '..')
    const sources = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return name === 'admin' ? [] : sources(path)
        return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
      })
    const configPath = ts.findConfigFile(clientDir, ts.sys.fileExists, 'tsconfig.json')!
    const config = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, join(configPath, '..'))
    const files = sources(clientDir)
    const program = ts.createProgram(files, { ...config.options, noEmit: true })
    const found: Record<string, number> = {}
    const where: string[] = []
    for (const path of files) {
      const lines = clockTextInPhrase(program, program.getSourceFile(path)!)
      const rel = relative(clientDir, path).split(sep).join('/')
      if (lines.length > 0) {
        found[rel] = lines.length
        where.push(`${rel}:${lines.join(',')}`)
      }
    }
    const allowed = Object.fromEntries(Object.entries(CLOCK_TEXT_IN_PHRASE).map(([file, x]) => [file, x.uses]))
    expect(
      found,
      `numa frase a hora que chega «HH:MM» passa por spokenClock («às 11h15»); achados: ${where.join(' ')}`,
    ).toEqual(allowed)
    for (const x of Object.values(CLOCK_TEXT_IN_PHRASE)) expect(x.why.length).toBeGreaterThan(10)
  }, 180_000)
})
