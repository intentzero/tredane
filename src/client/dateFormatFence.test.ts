import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/*
 * Cerca das datas e do dinheiro (revisão do desktop, 17/12/2026).
 *
 * Classe: uma tela lê um instante como dia e hora, ou escreve um valor, com as suas próprias
 * opções do `Intl`. Sem `timeZone`, o dia e a hora saem no fuso do navegador e não no da
 * clínica (DEC-008); com opções próprias, o mesmo papel ganha formas diferentes
 * («16/12», «14 de dez.», «sex, 18, 12:30», «R$ 0» e «R$ 180,00»). A camada certa é uma
 * só: `src/client/panel/format/` (`dates.ts`, por papel e sempre com o fuso; `money.ts`).
 *
 * Este teste lê `src/client` com o analisador do TypeScript e conta, por ficheiro:
 * - `intl`: `Intl.DateTimeFormat`, `Intl.NumberFormat` ou `Intl.RelativeTimeFormat`;
 * - `toLocale`: `.toLocaleString()`, `.toLocaleDateString()` ou `.toLocaleTimeString()`;
 * - `hora-local`: `.getDate()`, `.getDay()`, `.getHours()`, `.getMinutes()`, `.getMonth()`,
 *   `.getFullYear()` e os `set…` correspondentes, que leem o fuso do navegador.
 * - `data-civil`: `.split('-')`, que desmonta uma data civil «AAAA-MM-DD» à mão
 *   (o módulo tem `civilParts`, `civilWeekday` e `formatCivilShortDate`);
 * - `dia-mês`: um texto que junta dia e mês com «/» à mão (`${d}/${m}`, `${p.day}/${p.month}`,
 *   `${String(dd).padStart(2, '0')}/…`), reconhecido pelo nome das partes.
 *
 * As duas últimas nasceram do fim do Agendar (18/12/2026): escrevia «qua 16/12, 14:00» com
 * `${weekday} ${slashDate(date)}` sobre a data civil, sem `Intl` nem `getDate()`, e por isso
 * passava a cerca com a forma antiga.
 *
 * A linha de base (`dateFormatFence.baseline.json`) guarda o que ainda falta migrar e só
 * pode descer: ficheiro novo ou número acima da base falha; número abaixo falha até a base
 * descer (`DATE_FENCE_SHRINK=1 npx vitest run src/client/dateFormatFence.test.ts`).
 * Ficam fora: os testes e `src/client/panel/format/` (o módulo). Comentários não contam.
 */

const clientDir = __dirname
const repoDir = resolve(clientDir, '..', '..')
const BASELINE_PATH = join(clientDir, 'dateFormatFence.baseline.json')
const MODULE_DIR = join(clientDir, 'panel', 'format')

type Rule = 'intl' | 'toLocale' | 'hora-local' | 'data-civil' | 'dia-mês'
type Hit = { rule: Rule; line: number; text: string }
type Counts = Record<string, Partial<Record<Rule, number>>>

const INTL_FORMATTERS = new Set(['DateTimeFormat', 'NumberFormat', 'RelativeTimeFormat'])
const TO_LOCALE = new Set(['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'])
const LOCAL_CLOCK = new Set([
  'getDate',
  'getDay',
  'getHours',
  'getMinutes',
  'getMonth',
  'getFullYear',
  'setDate',
  'setHours',
  'setMinutes',
  'setMonth',
  'setFullYear',
])

/** Nomes que, num texto com «/», dizem «isto é o dia ou o mês». */
const DAY_MONTH_NAMES = new Set(['d', 'dd', 'm', 'mm', 'day', 'month', 'dia', 'mes', 'mês'])

/** O nome da parte por baixo de `String(x)`, `Number(x)`, `pad(x)`, `x.padStart(…)` e `get('day')`. */
function partName(expr: ts.Expression): string | null {
  let e: ts.Expression = expr
  for (;;) {
    if (ts.isParenthesizedExpression(e)) e = e.expression
    else if (ts.isNonNullExpression(e)) e = e.expression
    else if (ts.isCallExpression(e)) {
      const callee = e.expression
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'padStart') e = callee.expression
      else if (e.arguments.length >= 1 && ts.isStringLiteral(e.arguments[0]!)) return e.arguments[0]!.text
      else if (e.arguments.length >= 1) e = e.arguments[0]!
      else return null
    } else break
  }
  if (ts.isIdentifier(e)) return e.text
  if (ts.isPropertyAccessExpression(e)) return e.name.text
  return null
}

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (p === MODULE_DIR || name === 'node_modules') continue
      out.push(...sourceFiles(p))
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) {
      out.push(p)
    }
  }
  return out
}

/** As ocorrências da classe num texto de código (exportado para o teste provar a cerca). */
function scanSource(text: string, fileName = 'x.tsx'): Hit[] {
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const hits: Hit[] = []
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  const snippet = (node: ts.Node) => {
    const t = node.getText(sf).replace(/\s+/g, ' ')
    return t.length > 70 ? `${t.slice(0, 67)}…` : t
  }
  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node)) {
      const spans = node.templateSpans
      for (let i = 0; i + 1 < spans.length; i++) {
        if (spans[i]!.literal.text !== '/') continue
        const a = partName(spans[i]!.expression)
        const b = partName(spans[i + 1]!.expression)
        if (a && b && DAY_MONTH_NAMES.has(a.toLowerCase()) && DAY_MONTH_NAMES.has(b.toLowerCase())) {
          hits.push({ rule: 'dia-mês', line: lineOf(node), text: snippet(node) })
          break
        }
      }
    }
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'split'
      && node.arguments.length === 1
      && ts.isStringLiteralLike(node.arguments[0]!)
      && node.arguments[0]!.text === '-'
    ) {
      hits.push({ rule: 'data-civil', line: lineOf(node), text: snippet(node) })
    }
    if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text
      if (ts.isIdentifier(node.expression) && node.expression.text === 'Intl' && INTL_FORMATTERS.has(name)) {
        hits.push({ rule: 'intl', line: lineOf(node), text: snippet(node.parent ?? node) })
      } else if (node.parent && ts.isCallExpression(node.parent) && node.parent.expression === node) {
        if (TO_LOCALE.has(name)) hits.push({ rule: 'toLocale', line: lineOf(node), text: snippet(node.parent) })
        else if (LOCAL_CLOCK.has(name)) hits.push({ rule: 'hora-local', line: lineOf(node), text: snippet(node.parent) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return hits
}

function scanAll(): { counts: Counts; hits: Record<string, Hit[]> } {
  const counts: Counts = {}
  const hits: Record<string, Hit[]> = {}
  for (const file of sourceFiles(clientDir)) {
    const found = scanSource(readFileSync(file, 'utf8'), file)
    if (found.length === 0) continue
    const rel = relative(repoDir, file).split(sep).join('/')
    hits[rel] = found
    const byRule: Partial<Record<Rule, number>> = {}
    for (const h of found) byRule[h.rule] = (byRule[h.rule] ?? 0) + 1
    counts[rel] = byRule
  }
  return { counts, hits }
}

function readBaseline(): Counts {
  if (!existsSync(BASELINE_PATH)) return {}
  return JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Counts
}

function sorted(counts: Counts): Counts {
  const out: Counts = {}
  for (const file of Object.keys(counts).sort()) {
    const byRule = counts[file]!
    const rules: Partial<Record<Rule, number>> = {}
    for (const rule of (Object.keys(byRule) as Rule[]).sort()) {
      if ((byRule[rule] ?? 0) > 0) rules[rule] = byRule[rule]
    }
    if (Object.keys(rules).length > 0) out[file] = rules
  }
  return out
}

/** Desce a base onde o código já desceu; nunca sobe. */
function shrink(baseline: Counts, actual: Counts): Counts {
  const out: Counts = {}
  for (const [file, byRule] of Object.entries(baseline)) {
    const now = actual[file] ?? {}
    const rules: Partial<Record<Rule, number>> = {}
    for (const [rule, allowed] of Object.entries(byRule) as Array<[Rule, number]>) {
      rules[rule] = Math.min(allowed, now[rule] ?? 0)
    }
    out[file] = rules
  }
  return sorted(out)
}

describe('cerca das datas e do dinheiro', () => {
  const { counts, hits } = scanAll()
  let baseline = readBaseline()

  if (process.env.DATE_FENCE_SHRINK === '1') {
    baseline = shrink(baseline, counts)
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`)
  }

  it('nenhum ficheiro de src/client passa da linha de base', () => {
    const over: string[] = []
    for (const [file, byRule] of Object.entries(counts)) {
      for (const [rule, n] of Object.entries(byRule) as Array<[Rule, number]>) {
        const allowed = baseline[file]?.[rule] ?? 0
        if (n <= allowed) continue
        const where = hits[file]!
          .filter((h) => h.rule === rule)
          .map((h) => `    ${file}:${h.line}  ${h.text}`)
          .join('\n')
        over.push(`${file} — «${rule}»: ${n}, a base permite ${allowed}\n${where}`)
      }
    }
    expect(
      over,
      [
        'Código em src/client formata data, hora ou dinheiro por conta própria.',
        'Use o papel certo de src/client/panel/format/dates.ts (sempre com o fuso da clínica)',
        'ou de format/money.ts. Se falta um papel, acrescente-o lá. Não suba a linha de base.',
      ].join('\n'),
    ).toEqual([])
  })

  it('a linha de base desce quando o código desce', () => {
    const stale: string[] = []
    for (const [file, byRule] of Object.entries(baseline)) {
      for (const [rule, allowed] of Object.entries(byRule) as Array<[Rule, number]>) {
        const n = counts[file]?.[rule] ?? 0
        if (n < allowed) stale.push(`${file} — «${rule}»: ${n}, a base ainda diz ${allowed}`)
      }
    }
    expect(
      stale,
      'Ótimo, o código desceu. Corra DATE_FENCE_SHRINK=1 npx vitest run src/client/dateFormatFence.test.ts',
    ).toEqual([])
  })

  it('a cerca apanha as formas da classe e deixa passar o resto', () => {
    const rules = (code: string) => scanSource(code).map((h) => h.rule)
    expect(rules(`new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit' })`)).toEqual(['toLocale'])
    expect(rules(`d.toLocaleString('pt-BR', { month: 'long' })`)).toEqual(['toLocale'])
    expect(rules(`new Intl.DateTimeFormat('pt-BR', { timeZone }).format(d)`)).toEqual(['intl'])
    expect(rules(`(c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })`)).toEqual(['toLocale'])
    expect(rules(`new Intl.NumberFormat('pt-BR').format(n)`)).toEqual(['intl'])
    expect(rules(`new Date(ms).getDate()`)).toEqual(['hora-local'])
    expect(rules(`d.getFullYear() === y`)).toEqual(['hora-local'])
    // Fora da classe: minúsculas pelo idioma, relógio em UTC, comparação de textos e comentários.
    expect(rules(`name.toLocaleLowerCase('pt-BR')`)).toEqual([])
    expect(rules(`d.getUTCDate() + d.getTime()`)).toEqual([])
    expect(rules(`new Intl.Collator('pt-BR').compare(a, b)`)).toEqual([])
    expect(rules(`// new Date().toLocaleString()\nconst x = 1`)).toEqual([])
  })

  it('a cerca apanha a data civil montada à mão e deixa passar caminhos e chaves', () => {
    const rules = (code: string) => scanSource(code).map((h) => h.rule)
    expect(rules(`const [, m, d] = iso.split('-')`)).toEqual(['data-civil'])
    expect(rules('return `${d}/${m}`')).toEqual(['dia-mês'])
    expect(rules('return `${p.day}/${p.month}`')).toEqual(['dia-mês'])
    expect(rules("return `${String(b.day).padStart(2, '0')}/${String(b.month).padStart(2, '0')}`")).toEqual(['dia-mês'])
    expect(rules('return `${Number(d)}/${Number(m)}`')).toEqual(['dia-mês'])
    expect(rules("return `${get('day')}/${get('month')}`")).toEqual(['dia-mês'])
    // Fora da classe: caminhos, chaves, outros separadores e frações.
    expect(rules('const url = `${base}/${encodeURIComponent(id)}`')).toEqual([])
    expect(rules('const key = `${tenantId}/${contactId}/${photoId}`')).toEqual([])
    expect(rules('const ratio = `${done}/${total}`')).toEqual([])
    expect(rules(`name.split(' ')`)).toEqual([])
    expect(rules(`slug.split('/')`)).toEqual([])
  })

  it('o código antigo do fim do Agendar seria recusado', () => {
    // Recortes de AgendarScreen.tsx antes de usar format/dates.ts (a tela de sucesso).
    const before = [
      `function slashDate(iso: string): string {`,
      `  const [, m, d] = iso.split('-')`,
      '  return `${d}/${m}`',
      `}`,
      'const whenShort = `${dayLabel.weekday} ${slashDate(p.date)}, ${start}`',
    ].join('\n')
    expect(scanSource(before).map((h) => h.rule)).toEqual(['data-civil', 'dia-mês'])
  })

  it('o código antigo da ficha e da conversa seria recusado', () => {
    // Recortes do código antes da migração (ContactHistorySheet, InboxThread, ContactProfileSection).
    const before = [
      `const month = d.toLocaleString('pt-BR', { month: 'long' })`,
      `const key = \`\${d.getFullYear()}-\${d.getMonth()}\``,
      `return new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })`,
      `return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })`,
    ].join('\n')
    expect(scanSource(before).map((h) => h.rule)).toEqual(['toLocale', 'hora-local', 'hora-local', 'toLocale', 'toLocale'])
  })
})
