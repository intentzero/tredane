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
 * - aviso: `Banner` (`panel/states/Banner.tsx`; `inline` para o aviso dentro de folha ou cartão);
 * - vazio: `EmptyState` (`panel/states/StatusScreens.tsx`);
 * - interruptor e segmentos: ainda sem componente partilhado; a cerca só impede uma pele nova
 *   enquanto a migração da DEC-377 (1) e (2) não chega;
 * - «Salvar» da Clínica (DEC-377 (3)): `DraftSaveBar` (`panel/screens/clinic/DraftSaveBar.tsx`).
 *   A família conta só o «Salvar» posto ao nível da tela: rodapé de cartão (`clinic-card-footer`),
 *   rodapé docado da ficha (`clinic-footer-dock`) e uma barra fixa feita à mão (`hours-savebar`
 *   fora do próprio `DraftSaveBar`). Não conta `clinic-footer-actions`, que é a fila de botões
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

type Family = 'aviso' | 'vazio' | 'interruptor' | 'segmentos' | 'salvar'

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
  ],
  vazio: [
    'clinic-empty',
    'conferir-empty',
    'agd-empty',
    'agenda-dayfoot-empty',
    'clientes-empty-pane',
    'conversas-empty-pane',
  ],
  interruptor: ['clinic-switch', 'kn-switch', 'week-switch', 'bday-switch', 'panel-switch'],
  segmentos: [
    'vc-seg',
    'contact-agenda-segment',
    'agenda-view-toggle',
    'agenda-layout-toggle',
    'clientes-view-switch',
    'acomp-strip-seg',
  ],
  salvar: ['clinic-card-footer', 'clinic-footer-dock', 'hours-savebar'],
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
    const found = scan(file, rel)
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
        + '(Banner, EmptyState, DraftSaveBar; ver docs/design/components.md); não suba a linha de base.',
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

  it('a linha de base está ordenada e sem zeros', () => {
    expect(JSON.stringify(baseline)).toBe(JSON.stringify(sorted(baseline)))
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
})
