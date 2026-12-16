import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/*
 * Cerca do canal (ADR-0024 §4, fase F0; DEC-335, Paulo 15/12/2026).
 *
 * Classe: o domínio da clínica descreve o que quer dizer no formato de um provedor
 * (o WhatsApp da Meta). Este teste lê o código de `src/clinic/` e conta, por ficheiro,
 * cada importação da pasta do adaptador e cada palavra do provedor. A linha de base
 * (`channel-fence.baseline.json`) guarda o que existe hoje e só pode descer:
 *
 * - ficheiro novo com uma palavra do provedor, ou número acima da base: falha;
 * - número abaixo da base: falha até a base descer (`CHANNEL_FENCE_SHRINK=1`);
 * - a base nunca sobe por este caminho; subir à mão é visível na revisão.
 *
 * Fora da contagem: testes, `src/clinic/migrations/` (histórico, não se reescreve)
 * e `src/clinic/whatsapp/` (dados do adaptador, ADR-0024 §3.6). Comentários não
 * contam: são lidos pelo analisador do TypeScript, que só vê identificadores e textos.
 *
 * As palavras partem identificadores e textos por camelCase, `_`, `.` e espaços:
 * `wa_id`, `waId` e `SELECT wa_id` contam todos como `wa_id`.
 */

const clinicDir = __dirname
const srcDir = resolve(clinicDir, '..')
const repoDir = resolve(srcDir, '..')
const BASELINE_PATH = join(clinicDir, 'channel-fence.baseline.json')

/** Pastas do adaptador: importar delas é depender do canal. */
const ADAPTER_DIRS = [join(srcDir, 'whatsapp'), join(clinicDir, 'whatsapp')]
const SKIPPED_DIRS = [join(clinicDir, 'migrations'), join(clinicDir, 'whatsapp')]

type Rule =
  | 'importa-adaptador'
  | 'whatsapp'
  | 'meta'
  | 'wamid'
  | 'waba'
  | 'wa_id'
  | 'template'
  | 'interactive'
  | 'cta_url'

type Hit = { rule: Rule; line: number; text: string }
type Counts = Record<string, Partial<Record<Rule, number>>>

/*
 * «meta» também é o nome dos metadados da própria clínica, do pedido ao modelo e de
 * um recurso da agenda (`meta.tenantId`, `clinic_meta`, `requestMeta`, `resourceMeta`),
 * e o prefixo «meta-» do português num texto («meta-comentários»). Só esses ficam de fora.
 */
const META_OWN_PREVIOUS_WORDS = new Set(['clinic', 'request', 'resource'])

/*
 * «template» também é o nome das frases fixas do próprio Tredane (DEC-104,
 * `src/clinic/ai/dialogue-acts.ts`), que não são modelos da Meta. Ficam de fora
 * o identificador solto `template`/`templates` e estes identificadores, que são
 * nossos. Um nome novo para frases nossas entra aqui, na revisão.
 */
const OWN_TEMPLATE_IDENTIFIERS = new Set([
  'requireInTemplate',
  'avoidInTemplate',
  'usableTemplates',
  'pickTemplates',
  'DAY_TEMPLATES',
])

function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase())
}

function termRules(text: string, isIdentifier: boolean): Rule[] {
  if (isIdentifier && (text === 'meta' || text === 'template' || text === 'templates')) return []
  const ws = words(isIdentifier ? text : text.replace(/\bmeta-(?=\p{L})/giu, ' '))
  const out: Rule[] = []
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]
    const next = ws[i + 1]
    const prev = ws[i - 1]
    if (w === 'whatsapp') out.push('whatsapp')
    else if (w === 'wamid') out.push('wamid')
    else if (w === 'waba') out.push('waba')
    else if (w === 'interactive') out.push('interactive')
    else if (w === 'wa' && next === 'id') out.push('wa_id')
    else if (w === 'cta' && next === 'url') out.push('cta_url')
    else if (w === 'meta' && !(prev && META_OWN_PREVIOUS_WORDS.has(prev))) out.push('meta')
    else if ((w === 'template' || w === 'templates') && !(isIdentifier && OWN_TEMPLATE_IDENTIFIERS.has(text))) {
      out.push('template')
    }
  }
  return out
}

function isInside(file: string, dir: string): boolean {
  return file === dir || file.startsWith(dir + sep)
}

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (SKIPPED_DIRS.includes(p)) continue
      out.push(...sourceFiles(p))
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) {
      out.push(p)
    }
  }
  return out
}

function moduleSpecifierOf(node: ts.Node): ts.StringLiteralLike | null {
  const parent = node.parent
  if (!parent || !ts.isStringLiteralLike(node)) return null
  if ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node) {
    return node
  }
  if (ts.isExternalModuleReference(parent)) return node
  if (ts.isLiteralTypeNode(parent) && parent.parent && ts.isImportTypeNode(parent.parent)) return node
  if (
    ts.isCallExpression(parent)
    && parent.expression.kind === ts.SyntaxKind.ImportKeyword
    && parent.arguments[0] === node
  ) {
    return node
  }
  return null
}

function importsAdapter(file: string, specifier: string): boolean {
  if (!specifier.startsWith('.')) return false
  const target = resolve(dirname(file), specifier)
  return ADAPTER_DIRS.some((d) => isInside(target, d))
}

function scan(file: string): Hit[] {
  const text = readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const hits: Hit[] = []
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1

  const visit = (node: ts.Node): void => {
    const specifier = moduleSpecifierOf(node)
    if (specifier) {
      if (importsAdapter(file, specifier.text)) {
        hits.push({ rule: 'importa-adaptador', line: lineOf(node), text: specifier.text })
      }
      return
    }
    let value: string | null = null
    let isIdentifier = false
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      value = node.text
      isIdentifier = true
    } else if (
      ts.isStringLiteral(node)
      || ts.isNoSubstitutionTemplateLiteral(node)
      || ts.isTemplateHead(node)
      || ts.isTemplateMiddle(node)
      || ts.isTemplateTail(node)
    ) {
      value = node.text
    }
    if (value) {
      for (const rule of termRules(value, isIdentifier)) {
        hits.push({ rule, line: lineOf(node), text: value.length > 60 ? `${value.slice(0, 57)}…` : value })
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
  for (const file of sourceFiles(clinicDir)) {
    const found = scan(file)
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

describe('cerca do canal (ADR-0024 F0)', () => {
  const { counts, hits } = scanAll()
  let baseline = readBaseline()

  if (process.env.CHANNEL_FENCE_SHRINK === '1') {
    baseline = shrink(baseline, counts)
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`)
  }

  it('nenhum ficheiro de src/clinic passa da linha de base', () => {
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
        'Código novo em src/clinic/ usa o vocabulário do WhatsApp (ADR-0024, DEC-335).',
        'O domínio fala intenção; o formato, a janela e os estados são do adaptador.',
        'Se a palavra é do Tredane e não da Meta, troque o nome ou acrescente a exceção',
        'em channel-fence.test.ts, na revisão. Não suba a linha de base.',
      ].join('\n'),
    ).toEqual([])
  })

  it('a linha de base desce quando o código desce', () => {
    const stale: string[] = []
    for (const [file, byRule] of Object.entries(baseline)) {
      for (const [rule, allowed] of Object.entries(byRule) as Array<[Rule, number]>) {
        const n = counts[file]?.[rule] ?? 0
        if (n < allowed) stale.push(`${file} — «${rule}»: base ${allowed}, código ${n}`)
      }
    }
    expect(
      stale,
      'O código saiu do vocabulário do WhatsApp: desça a base com\n'
        + '  CHANNEL_FENCE_SHRINK=1 npx vitest run src/clinic/channel-fence.test.ts',
    ).toEqual([])
  })

  it('a linha de base está ordenada e sem zeros', () => {
    expect(JSON.stringify(baseline)).toBe(JSON.stringify(sorted(baseline)))
  })

  it('as regras reconhecem o provedor e deixam o que é do Tredane', () => {
    expect(termRules('wamidFromExternalMessageId', true)).toEqual(['wamid'])
    expect(termRules('SELECT id FROM contacts WHERE wa_id = ?', false)).toEqual(['wa_id'])
    expect(termRules('waId', true)).toEqual(['wa_id'])
    expect(termRules('interactiveCtaUrl', true)).toEqual(['interactive', 'cta_url'])
    expect(termRules('mapMetaStatusToDelivery', true)).toEqual(['meta'])
    expect(termRules('META_PAYMENT_ERROR_CODE', true)).toEqual(['meta'])
    expect(termRules('whatsapp.send', false)).toEqual(['whatsapp'])
    expect(termRules('SendOutboundTemplateInput', true)).toEqual(['template'])
    expect(termRules('template', false)).toEqual(['template'])
    // Nossos: metadados da clínica e do pedido, frases fixas do Tredane.
    expect(termRules('meta', true)).toEqual([])
    expect(termRules('clinic_meta', false)).toEqual([])
    expect(termRules('requestMeta', true)).toEqual([])
    expect(termRules('template', true)).toEqual([])
    expect(termRules('usableTemplates', true)).toEqual([])
    expect(termRules('metadata', true)).toEqual([])
    expect(termRules('resourceMeta', true)).toEqual([])
    expect(termRules('avoidInTemplate', true)).toEqual([])
    expect(termRules('Não fines com meta-comentários.', false)).toEqual([])
    expect(termRules('Validação Meta em staging', false)).toEqual(['meta'])
  })

  it('importar da pasta do adaptador conta; da clínica não', () => {
    const from = join(clinicDir, 'inbox', 'x.ts')
    expect(importsAdapter(from, '../../whatsapp/meta')).toBe(true)
    expect(importsAdapter(from, '../whatsapp/channel')).toBe(true)
    expect(importsAdapter(from, '../whatsapp')).toBe(true)
    expect(importsAdapter(from, './window')).toBe(false)
    expect(importsAdapter(from, '../../whatsapp-x/y')).toBe(false)
    expect(importsAdapter(from, 'whatsapp')).toBe(false)
  })
})
