/**
 * Cerca dos componentes repetidos à mão (análise do desktop, 18/12/2026).
 *
 * Classe: uma tela desenha a sua versão de um componente que o painel já tem (aviso em linha,
 * estado vazio) ou que se repete com peles diferentes (interruptor, seletor de segmentos, o
 * «Salvar» da Clínica), com uma classe própria em `panel.css` em vez do componente partilhado.
 * Camada: os estilos por tela em `ui/panel.css` e o JSX de `src/client/panel` e `src/client/ui`
 * que os usa.
 *
 * O teste lê com o analisador do TypeScript só os textos (aspas, modelos) e conta, por arquivo,
 * cada classe feita à mão destas famílias. A linha de base (`component-fence.baseline.json`)
 * guarda o que ficou por migrar e só pode descer: número acima da base, ou arquivo novo, falha;
 * número abaixo falha até a base descer com
 * `COMPONENT_FENCE_SHRINK=1 npx vitest run src/client/ui/component-fence.test.ts`.
 *
 * Referência de cada família (docs/design/components.md, «Um componente por padrão»):
 * - aviso: `Banner` (`panel/states/Banner.tsx`; `inline` para o aviso que pede ação dentro de
 *   folha ou cartão, `plain` para a nota só texto por baixo de um campo ou no pé de um cartão,
 *   DEC-377 (5));
 * - vazio: `EmptyState` (`panel/states/StatusScreens.tsx`), forma grande para a tela ou a coluna;
 * - vazio-linha: `EmptyState compact`, a linha vazia de uma lista curta (DEC-377 (4));
 * - interruptor: `Switch` (`ui/Switch.tsx`, DEC-377 (1)); é o único arquivo onde as classes da
 *   pele (`panel-switch`) podem estar, e o único que usa o `Switch` do React Aria ou `role="switch"`;
 * - segmentos: `Segmented` (`panel/ui/Segmented.tsx`, DEC-377 (2)); só ele usa o
 *   `ToggleButtonGroup` do React Aria e as classes `panel-segmented*`;
 * - «Salvar» da Clínica (DEC-377 (3)): `DraftSaveBar` (`panel/screens/clinic/DraftSaveBar.tsx`).
 *   A família conta só o «Salvar» posto ao nível da tela: rodapé de cartão (`clinic-card-footer`),
 *   rodapé docado da ficha (`clinic-footer-dock`), uma barra fixa feita à mão (`hours-savebar`
 *   fora do próprio `DraftSaveBar`), o «Salvar» no cabeçalho do desktop (`clinic-bar-action`,
 *   `clinic-bar-pill` «Alterações por salvar»; DEC-183, revista pela DEC-377 a 18/12/2026 no
 *   Assistente, Proteções e Respostas) e o rodapé do editor de Respostas (`kn-actions`). Não conta `clinic-footer-actions`, que é a fila de botões
 *   genérica de folhas, diálogos e do próprio `DraftSaveBar` (folhas e formulários curtos mantêm
 *   o botão no rodapé da folha), nem o passo da configuração inicial (`setup-quick-actions`,
 *   `hours-setup-save`): «Salvar e continuar» com «A seguir: …» é o passo de um fluxo, que se
 *   salva também sem mudança (o horário sugerido), e não um rascunho de configuração.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const clientDir = join(__dirname, '..')
const BASELINE_PATH = join(__dirname, 'component-fence.baseline.json')
const SCANNED = ['panel/', 'ui/']

/** Onde a pele de cada família é a referência e não conta como feita à mão. */
const REFERENCE_HOME: Partial<Record<string, readonly string[]>> = {
  'ui/Switch.tsx': ['interruptor'],
}

type Family = 'aviso' | 'vazio' | 'vazio-linha' | 'interruptor' | 'segmentos' | 'salvar'

/** Classes feitas à mão de cada família. Uma classe nova da mesma família entra aqui. */
export const HANDMADE: Record<Family, readonly string[]> = {
  aviso: [
    'inbox-notice',
    'panel-alert',
    'clinic-banner',
    'clinic-warn',
    'acomp-alert',
    'words-warn',
    'panel-auth-warn',
    'panel-warn-text',
    'clinic-footnote-warn',
    'contact-agenda-notice',
    'panel-ok-text',
    'hold-warn',
    'pix-sheet-note',
    'pix-sheet-error',
    'svc-quick-note',
    'vc-kind-warn',
  ],
  vazio: ['clientes-empty-pane', 'conversas-empty-pane'],
  'vazio-linha': ['clinic-empty', 'conferir-empty', 'agd-empty', 'agenda-dayfoot-empty'],
  interruptor: ['clinic-switch', 'kn-switch', 'week-switch', 'bday-switch', 'panel-switch'],
  segmentos: [
    'vc-seg',
    'contact-agenda-segment',
    'agenda-view-toggle',
    'agenda-layout-toggle',
    'clientes-view-switch',
    'acomp-strip-seg',
  ],
  salvar: [
    'clinic-card-footer',
    'clinic-footer-dock',
    'hours-savebar',
    'clinic-bar-action',
    'clinic-bar-pill',
    'kn-actions',
  ],
}

/** O próprio componente partilhado usa a classe da família: aí ela não é feita à mão. */
const HOME: Record<string, string> = {
  'hours-savebar': 'panel/screens/clinic/DraftSaveBar.tsx',
}

const FAMILY_OF = new Map<string, Family>(
  (Object.entries(HANDMADE) as Array<[Family, readonly string[]]>).flatMap(([f, list]) =>
    list.map((c) => [c, f] as const),
  ),
)

/**
 * Aviso só texto feito à mão em CSS (DEC-377 (5)): uma regra cuja última classe acaba em
 * `-warn`, `-error`, `-alert`, `-notice`, `-note`, `-fail` ou `-ok-text` e pinta o texto com a
 * tinta de um tom. A cerca das classes acima só conhece nomes; esta recusa um nome novo. A lista
 * abaixo é o que ainda não migrou (aviso em caixa, erro de campo) e só pode descer.
 */
export const COLORED_NOTICE_GRANDFATHERED: readonly string[] = [
  'acomp-banner-error',
  'acomp-m-time--warn',
  'acomp-warn',
  'agd-warn',
  'agenda-pix-note',
  'ai-block-warn',
  'bday-hint--error',
  'block-form-impact--warn',
  'clinic-card-notice',
  'clinic-field-error',
  'clinic-form-error',
  'clinic-row-warn',
  'hint-warn',
  'hold-foot--warn',
  'inbox-notice',
  'panel-alert',
  'panel-auth-error',
  'panel-fail',
]

const TONE_INK = /(?<![-\w])color:\s*var\(--color-(?:warning|danger|success|attention)-ink\)/
const NOTICE_SUFFIX = /(?:-|--)(?:warn|warning|error|alert|notice|note|fail|ok-text)$/
/** Partes que não são aviso (ícone, etiqueta, botão, contador): ficam de fora. */
const NOT_A_NOTICE = /icon|chip|pill|btn|badge|dot|mark|count|item/

function cssFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...cssFiles(p))
    else if (name.endsWith('.css')) out.push(p)
  }
  return out
}

function coloredNoticeClasses(): Set<string> {
  const found = new Set<string>()
  for (const file of [...cssFiles(join(clientDir, 'ui')), ...cssFiles(join(clientDir, 'panel'))]) {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!TONE_INK.test(m[2]!)) continue
      for (const selector of m[1]!.split(',')) {
        const last = selector.trim().split(/[\s>+~]+/).pop() ?? ''
        const cls = [...last.matchAll(/\.([\w-]+)/g)].map((x) => x[1]!).pop()
        if (!cls || cls.startsWith('panel-banner') || NOT_A_NOTICE.test(cls)) continue
        if (NOTICE_SUFFIX.test(cls)) found.add(cls)
      }
    }
  }
  return found
}

type Counts = Record<string, Partial<Record<Family, number>>>
type Hit = { family: Family; line: number; cls: string }

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p))
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(p)
  }
  return out
}

/** Classes da família num texto: só a palavra inteira (`clinic-banner-ok` não é `clinic-banner`). */
export function handmadeIn(text: string): Array<{ family: Family; cls: string }> {
  const out: Array<{ family: Family; cls: string }> = []
  for (const token of text.split(/\s+/)) {
    const family = FAMILY_OF.get(token)
    if (family) out.push({ family, cls: token })
  }
  return out
}

function scan(file: string, rel: string): Hit[] {
  const src = readFileSync(file, 'utf8')
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind)
  const hits: Hit[] = []
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
      for (const h of handmadeIn((node as ts.LiteralLikeNode).text)) {
        if (HOME[h.cls] !== rel) hits.push({ ...h, line })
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
    const rel = relative(clientDir, file).split(sep).join('/')
    if (!SCANNED.some((d) => rel.startsWith(d))) continue
    const home = REFERENCE_HOME[rel] ?? []
    const found = scan(file, rel).filter((h) => !home.includes(h.family))
    if (found.length === 0) continue
    hits[rel] = found
    const byFamily: Partial<Record<Family, number>> = {}
    for (const h of found) byFamily[h.family] = (byFamily[h.family] ?? 0) + 1
    counts[rel] = byFamily
  }
  return { counts, hits }
}

function sorted(counts: Counts): Counts {
  const out: Counts = {}
  for (const file of Object.keys(counts).sort()) {
    const fams: Partial<Record<Family, number>> = {}
    for (const f of (Object.keys(counts[file]!) as Family[]).sort()) {
      if ((counts[file]![f] ?? 0) > 0) fams[f] = counts[file]![f]
    }
    if (Object.keys(fams).length > 0) out[file] = fams
  }
  return out
}

/** Desce a base onde o código já desceu; nunca sobe. */
function shrink(baseline: Counts, actual: Counts): Counts {
  const out: Counts = {}
  for (const [file, byFamily] of Object.entries(baseline)) {
    const fams: Partial<Record<Family, number>> = {}
    for (const [f, allowed] of Object.entries(byFamily) as Array<[Family, number]>) {
      fams[f] = Math.min(allowed, actual[file]?.[f] ?? 0)
    }
    out[file] = fams
  }
  return sorted(out)
}

/**
 * Interruptor feito à mão sem as classes da família: um `role="switch"` em JSX, o `Switch` do
 * React Aria importado fora de `ui/Switch.tsx`, ou uma linha de interruptor (`panel-switch-row`)
 * montada num `<label>` (com uma caixa de seleção que liga e desliga; DEC-377 (1),
 * alargada pelo Paulo a 19/12/2026 às caixas de seleção de ligar e desligar). Vale para todo o `src/client` (painel, página do
 * cliente, admin), porque o nome da classe nova seria outro.
 */
export function handmadeSwitchesIn(file: string, src: string): string[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind)
  const out: string[] = []
  const at = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const visit = (node: ts.Node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === 'react-aria-components'
    ) {
      const named = node.importClause?.namedBindings
      if (named && ts.isNamedImports(named)) {
        for (const el of named.elements) {
          if ((el.propertyName ?? el.name).text === 'Switch') out.push(`${file}:${at(el)}  Switch do React Aria`)
        }
      }
    }
    if (
      ts.isJsxAttribute(node) &&
      node.name.getText(sf) === 'className' &&
      node.parent.parent.tagName.getText(sf) === 'label' &&
      node.initializer &&
      ts.isStringLiteral(node.initializer) &&
      node.initializer.text.split(/\s+/).includes('panel-switch-row')
    ) {
      out.push(`${file}:${at(node)}  linha de interruptor num <label>`)
    }
    if (
      ts.isJsxAttribute(node) &&
      node.name.getText(sf) === 'role' &&
      node.initializer &&
      ((ts.isStringLiteral(node.initializer) && node.initializer.text === 'switch') ||
        (ts.isJsxExpression(node.initializer) &&
          node.initializer.expression &&
          ts.isStringLiteralLike(node.initializer.expression) &&
          node.initializer.expression.text === 'switch'))
    ) {
      out.push(`${file}:${at(node)}  role="switch"`)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

describe('um só interruptor (DEC-377 (1))', () => {
  it('fora de ui/Switch.tsx ninguém desenha um interruptor', () => {
    const found: string[] = []
    for (const file of sourceFiles(clientDir)) {
      const rel = relative(clientDir, file).split(sep).join('/')
      if (rel === 'ui/Switch.tsx') continue
      found.push(...handmadeSwitchesIn(rel, readFileSync(file, 'utf8')))
    }
    expect(
      found.join('\n'),
      'Interruptor feito à mão. Use o Switch de src/client/ui/Switch.tsx (docs/design/components.md).',
    ).toBe('')
  })

  it('apanha o role e o import', () => {
    expect(
      handmadeSwitchesIn(
        'x.tsx',
        "import { Button, Switch as S } from 'react-aria-components'\nconst a = <button role=\"switch\" />\nconst b = <i role={'switch'} />\nconst c = '[role=\"switch\"]'\nconst d = <label className=\"panel-switch-row x\"><input type=\"checkbox\" /></label>\nconst e = <Switch className=\"panel-switch-row\" />\nconst f = <div className=\"panel-switch-row\"><h2 /></div>",
      ),
    ).toEqual([
      'x.tsx:1  Switch do React Aria',
      'x.tsx:2  role="switch"',
      'x.tsx:3  role="switch"',
      'x.tsx:5  linha de interruptor num <label>',
    ])
  })
})

describe('cerca dos componentes repetidos à mão', () => {
  const { counts, hits } = scanAll()
  let baseline: Counts = existsSync(BASELINE_PATH)
    ? (JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Counts)
    : {}
  if (process.env.COMPONENT_FENCE_SHRINK === '1') {
    baseline = shrink(baseline, counts)
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`)
  }

  it('nenhum arquivo passa da linha de base', () => {
    const over: string[] = []
    for (const [file, byFamily] of Object.entries(counts)) {
      for (const [f, n] of Object.entries(byFamily) as Array<[Family, number]>) {
        const allowed = baseline[file]?.[f] ?? 0
        if (n <= allowed) continue
        const where = hits[file]!
          .filter((h) => h.family === f)
          .map((h) => `    ${file}:${h.line}  ${h.cls}`)
          .join('\n')
        over.push(`${file} — ${f}: ${n}, a base permite ${allowed}\n${where}`)
      }
    }
    expect(
      over.join('\n\n'),
      'Classe feita à mão de um componente que o painel já tem. Use o componente partilhado '
        + '(Banner, EmptyState, Switch, Segmented, DraftSaveBar; ver docs/design/components.md); não suba a linha de base.',
    ).toBe('')
  })

  it('a linha de base desce quando o código desce', () => {
    const stale: string[] = []
    for (const [file, byFamily] of Object.entries(baseline)) {
      for (const [f, allowed] of Object.entries(byFamily) as Array<[Family, number]>) {
        const n = counts[file]?.[f] ?? 0
        if (n < allowed) stale.push(`${file} — ${f}: base ${allowed}, código ${n}`)
      }
    }
    expect(
      stale.join('\n'),
      'Desça a base com COMPONENT_FENCE_SHRINK=1 npx vitest run src/client/ui/component-fence.test.ts',
    ).toBe('')
  })

  it('DEC-377 (2): só o Segmented desenha um seletor de segmentos', () => {
    const owner = 'panel/ui/Segmented.tsx'
    const outside: string[] = []
    for (const file of sourceFiles(clientDir)) {
      const rel = relative(clientDir, file).split(sep).join('/')
      if (!SCANNED.some((d) => rel.startsWith(d)) || rel === owner) continue
      const src = readFileSync(file, 'utf8')
      if (/\bToggleButtonGroup\b/.test(src)) outside.push(`${rel}: ToggleButtonGroup`)
      if (/\bpanel-segmented(-item)?\b/.test(src)) outside.push(`${rel}: panel-segmented`)
    }
    expect(
      outside.join('\n'),
      'Use o componente Segmented (panel/ui/Segmented.tsx); não monte outro seletor de segmentos.',
    ).toBe('')
  })

  it('a linha de base está ordenada e sem zeros', () => {
    expect(JSON.stringify(baseline)).toBe(JSON.stringify(sorted(baseline)))
  })

  it('nenhuma pele nova de aviso só texto em CSS', () => {
    const found = coloredNoticeClasses()
    const fresh = [...found].filter((c) => !COLORED_NOTICE_GRANDFATHERED.includes(c)).sort()
    expect(
      fresh.join('\n'),
      'Classe nova que pinta uma frase na cor de um tom (aviso feito à mão). Use '
        + '<Banner plain> para a nota e <Banner inline> para o aviso que pede ação.',
    ).toBe('')
    const gone = COLORED_NOTICE_GRANDFATHERED.filter((c) => !found.has(c))
    expect(gone.join('\n'), 'Tire da lista COLORED_NOTICE_GRANDFATHERED o que já migrou.').toBe('')
  })

  it('conta só a classe inteira', () => {
    expect(handmadeIn('inbox-notice ic-id-notice')).toEqual([{ family: 'aviso', cls: 'inbox-notice' }])
    expect(handmadeIn('clinic-banner clinic-banner-inline')).toEqual([
      { family: 'aviso', cls: 'clinic-banner' },
    ])
    expect(handmadeIn('panel-banner panel-banner-warn')).toEqual([])
    expect(handmadeIn('panel-segmented-item')).toEqual([])
  })

  it('o «Salvar» da Clínica conta só o lugar ao nível da tela (DEC-377 (3))', () => {
    expect(handmadeIn('clinic-footer-actions')).toEqual([])
    expect(handmadeIn('clinic-card-footer')).toEqual([{ family: 'salvar', cls: 'clinic-card-footer' }])
    expect(counts['panel/screens/clinic/DraftSaveBar.tsx']?.salvar).toBeUndefined()
  })

  it('o «Salvar» já não vive no cabeçalho do desktop (DEC-377, revê a DEC-183)', () => {
    expect(handmadeIn('clinic-bar-action clinic-bar-action--row')).toEqual([
      { family: 'salvar', cls: 'clinic-bar-action' },
    ])
    expect(handmadeIn('clinic-bar-pill clinic-bar-pill--warn')).toEqual([
      { family: 'salvar', cls: 'clinic-bar-pill' },
    ])
    expect(handmadeIn('clinic-bar-ctx')).toEqual([])
  })
})
