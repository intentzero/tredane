import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Desde o #1124 (KeptAreas) as áreas visitadas ficam no DOM, escondidas por
 * <Activity>. Uma regra do shell que pergunta «há tal tela dentro do painel?»
 * (`.panel-app:has(.conversas-3col)`, `.panel-shell-main:has(> .inbox-thread)`)
 * passa a responder sim também pela área escondida: o cabeçalho sumia em
 * Acompanhar, Agenda… depois de abrir Conversas. A classe de defeito fecha-se
 * aqui: toda a leitura do conteúdo da área pelo shell passa por `.panel-area`
 * (só a visível tem `data-active`).
 */

const uiDir = join(__dirname, '../../ui')
const cssFiles = [
  join(__dirname, '../../styles.css'),
  ...readdirSync(uiDir)
    .filter((f) => f.endsWith('.css'))
    .map((f) => join(uiDir, f)),
]

/** Seletores (já separados por vírgula de topo) de todos os blocos de regra. */
function selectors(css: string): string[] {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: string[] = []
  for (const m of noComments.matchAll(/([^{};]+)\{/g)) {
    const prelude = (m[1] ?? '').trim()
    if (!prelude || prelude.startsWith('@')) continue
    // Separar por vírgulas fora de parênteses.
    let depth = 0
    let cur = ''
    for (const ch of prelude) {
      if (ch === '(') depth++
      if (ch === ')') depth--
      if (ch === ',' && depth === 0) {
        out.push(cur.trim())
        cur = ''
      } else cur += ch
    }
    out.push(cur.trim())
  }
  return out
}

/** Filhos diretos do `.panel-app` que não são conteúdo de área. */
const SHELL_CHILDREN = /^>\s*\.(panel-nav|panel-strip|whatsapp-global-banner|panel-status)\b/

/** Argumentos de `.panel-app:has(…)` e `.panel-shell-main:has(…)`. */
function shellHasArgs(sel: string): string[] {
  const args: string[] = []
  const re = /\.(panel-app|panel-shell-main)(?:[.\w-]|\[[^\]]*\])*:has\(/g
  for (const m of sel.matchAll(re)) {
    let depth = 1
    let i = m.index! + m[0].length
    const start = i
    while (i < sel.length && depth > 0) {
      if (sel[i] === '(') depth++
      if (sel[i] === ')') depth--
      i++
    }
    args.push(sel.slice(start, i - 1).trim())
  }
  return args
}

describe('CSS do shell e áreas guardadas (KeptAreas)', () => {
  const all = cssFiles.flatMap((f) =>
    selectors(readFileSync(f, 'utf8')).map((s) => ({ file: f.split('/').pop(), s })),
  )

  it('lê algum seletor (o parser não ficou vazio)', () => {
    expect(all.some(({ s }) => s.includes('.panel-shell-header'))).toBe(true)
  })

  it('todo `:has()` do shell sobre conteúdo de área só considera a área à vista', () => {
    const offenders: string[] = []
    for (const { file, s } of all) {
      for (const arg of shellHasArgs(s)) {
        for (const part of arg.split(/,(?![^(]*\))/).map((p) => p.trim())) {
          if (SHELL_CHILDREN.test(part)) continue
          if (part.includes('.panel-area[data-active]')) continue
          offenders.push(`${file}: ${s}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('nenhum seletor trata a tela como filha direta do <main> (há o `.panel-area` no meio)', () => {
    const offenders = all
      .filter(({ s }) => /\.panel-shell-main\s*>(?!\s*:where\(\.panel-area)/.test(s))
      .map(({ file, s }) => `${file}: ${s}`)
    expect(offenders).toEqual([])
  })
})

/*
 * Celular (12/12/2026): o nome da clínica partilhava a linha com o espaço livre
 * do cabeçalho e as ações num `flex`; o botão do nome não encolhia e um nome
 * longo passava por baixo do ícone de Configurar (Início), da busca ou da conta.
 * DEC-308 (13/12/2026) pôs a clínica de volta na linha das ações, como cápsula:
 * a classe continua fechada pela grade — áreas nomeadas não se sobrepõem, e a
 * coluna da clínica é a única que encolhe (minmax(0, 1fr)), com o botão a
 * cortar o nome com reticências.
 */
describe('cabeçalho do shell no celular', () => {
  const css = readFileSync(join(uiDir, 'panel.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const phoneBlocks = [...css.matchAll(/@media\s*\(max-width:\s*767\.98px\)\s*\{/g)].map((m) => {
    let depth = 1
    let i = m.index! + m[0].length
    const start = i
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++
      if (css[i] === '}') depth--
      i++
    }
    return css.slice(start, i - 1)
  })
  const phone = phoneBlocks.find((b) => /\.panel-shell-header\s*\{[^}]*grid-template-areas/.test(b)) ?? ''

  /** Grade de uma regra: colunas e linhas de áreas. */
  function grid(selector: string): { columns: string[]; rows: string[][] } {
    const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const body = new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`).exec(phone)?.[1] ?? ''
    const columns = (/grid-template-columns:\s*([^;]+);/.exec(body)?.[1] ?? '').match(/minmax\([^)]*\)|\S+/g) ?? []
    const areas = /grid-template-areas:\s*([^;]+);/.exec(body)?.[1] ?? ''
    const rows = [...areas.matchAll(/'([^']*)'/g)].map((m) => m[1]!.trim().split(/\s+/))
    return { columns, rows }
  }

  /** Índices das colunas `minmax(0, …)`, as únicas que encolhem. */
  const shrinking = (columns: string[]) =>
    columns.map((c, i) => (c.startsWith('minmax(0') ? i : -1)).filter((i) => i >= 0)

  it('aberto: a clínica, com as ações na mesma linha, é a única coluna que encolhe', () => {
    const { columns, rows } = grid('.panel-shell-header')
    const clinicRow = rows.find((r) => r.includes('clinic'))!
    expect(clinicRow).toEqual(expect.arrayContaining(['clinic', 'actions']))
    expect(shrinking(columns).map((i) => clinicRow[i])).toEqual(['clinic'])
  })

  it('aberto: o espaço do cabeçalho fica na linha do título, não na da clínica (DEC-309)', () => {
    const { rows } = grid('.panel-shell-header')
    const clinicRow = rows.find((r) => r.includes('clinic'))!
    const titleRow = rows.find((r) => r.includes('title'))!
    expect(clinicRow).not.toContain('slot')
    expect(titleRow).toContain('slot')
  })

  it('recolhido: só o título encolhe; a cápsula fica nas iniciais', () => {
    const { columns, rows } = grid('.panel-shell-header[data-compact]')
    expect(rows).toHaveLength(1)
    expect(shrinking(columns).map((i) => rows[0]![i])).toEqual(['title'])
    expect(phone).toMatch(/\[data-compact\]\s*\.panel-clinic-pill\s*>\s*:not\(\.clinic-initials\)[^{]*\{[^}]*display:\s*none/)
  })

  it('põe a cápsula da clínica na área clinic', () => {
    expect(phone).toMatch(/\.panel-shell-clinic\s*>\s*\.panel-clinic-pill\s*\{[^}]*grid-area:\s*clinic/)
  })

  it('deixa a cápsula do nome encolher para cortar com reticências', () => {
    expect(phone).toMatch(/\.panel-clinic-pill\s*\{[^}]*min-width:\s*0/)
  })
})

/*
 * DEC-309: o <main> tem tabindex -1 só para ser o alvo do «Saltar para o conteúdo». Um toque numa
 * área vazia também o foca e, depois de digitar, o `:focus-visible` desenhava um anel do tamanho
 * da tela. A classe fecha-se na regra: o anel do <main> depende de `data-skip-target`.
 */
describe('anel de foco do <main>', () => {
  const css = readFileSync(join(uiDir, 'panel.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

  it('nenhuma regra desenha o anel do <main> só por `:focus-visible`', () => {
    expect(css).not.toMatch(/\.panel-shell-main:focus-visible/)
  })

  it('o anel do <main> só existe com `data-skip-target`', () => {
    expect(css).toMatch(/\.panel-shell-main\[data-skip-target\]:focus\s*\{[^}]*outline:\s*var\(--size-focus-ring-width\)/)
  })
})
