import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Acabamento do painel (DEC-272). Uma regra por assunto, igual em todas as
 * áreas: o CSS do painel tinha 52 sombras fora das três elevações, z-index de
 * 10 a 201 sem escala e transições com tempos soltos. A classe de defeito
 * («cada tela inventa a sua sombra, camada ou tempo») fecha-se aqui: estes
 * testes leem todo o CSS do painel e recusam o valor solto.
 *
 * - box-shadow: só var(--elevation-e1|e2|e3), none, anel (0 0 0 Npx cor) ou
 *   marca inset. Anel e marca não são elevação.
 * - z-index: 0 a 9 (empilhamento local de um componente), auto, ou uma das
 *   cinco camadas: var(--layer-x) ou calc(var(--layer-x) + n), n de 1 a 9.
 * - transition e animação de uma vez: só os tempos e a curva de movimento.
 *   Animação em ciclo (infinite ou um número de repetições) tem tempo próprio.
 */

const clientDir = join(__dirname, '..')

function cssFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...cssFiles(p))
    else if (name.endsWith('.css') && name !== 'tokens.css') out.push(p)
  }
  return out
}

/** O painel: o CSS comum e o das telas. A Platform Admin e a página do cliente têm o seu. */
const files = [
  join(clientDir, 'styles.css'),
  ...cssFiles(join(clientDir, 'ui')),
  ...cssFiles(join(clientDir, 'panel')),
]

interface Decl {
  file: string
  line: number
  prop: string
  value: string
  block: string
}

/** Declarações de todos os blocos de regra mais internos, com a linha de cada uma. */
function declarations(file: string): Decl[] {
  const raw = readFileSync(file, 'utf8')
  // Troca comentários por espaços do mesmo tamanho para manter as linhas.
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const out: Decl[] = []
  for (const m of css.matchAll(/\{([^{}]*)\}/g)) {
    const body = m[1] ?? ''
    const start = m.index! + 1
    let depth = 0
    let from = 0
    const parts: Array<[number, string]> = []
    for (let i = 0; i <= body.length; i++) {
      const ch = body[i]
      if (ch === '(') depth++
      if (ch === ')') depth--
      if ((ch === ';' && depth === 0) || i === body.length) {
        parts.push([from, body.slice(from, i)])
        from = i + 1
      }
    }
    for (const [offset, text] of parts) {
      const colon = text.indexOf(':')
      if (colon < 0) continue
      const prop = text.slice(0, colon).trim()
      if (!/^[a-z-]+$/.test(prop)) continue
      const lead = text.length - text.trimStart().length
      const line = css.slice(0, start + offset + lead).split('\n').length
      out.push({
        file: relative(clientDir, file),
        line,
        prop,
        value: text.slice(colon + 1).replace(/!important/g, '').replace(/\s+/g, ' ').trim(),
        block: body,
      })
    }
  }
  return out
}

const all = files.flatMap(declarations)

/** Separa por vírgulas fora de parênteses. */
function layers(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of value) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  out.push(cur.trim())
  return out
}

const where = (d: Decl) => `${d.file}:${d.line}  ${d.prop}: ${d.value}`

const ELEVATION = /^var\(--elevation-e[123]\)$/
const RING = /^0(px)? 0(px)? 0(px)? /
function shadowLayerOk(layer: string): boolean {
  return layer === 'none' || ELEVATION.test(layer) || layer.startsWith('inset ') || RING.test(layer)
}

const LAYER = /^(var\(--layer-(base|fixed|overlay|dialog|toast)\)|calc\(var\(--layer-(base|fixed|overlay|dialog|toast)\) \+ [1-9]\))$/
function zIndexOk(value: string): boolean {
  return value === 'auto' || /^-?[0-9]$/.test(value) || LAYER.test(value)
}

/** Tempo diferente de zero: «0s» (sem demora) não é um tempo de movimento. */
const LITERAL_TIME = /(^|[\s,(])-?(?!0+(\.0+)?m?s\b)\d*\.?\d+m?s\b/
const LITERAL_EASING = /(^|[\s,])(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)\b|cubic-bezier\(/
function transitionOk(value: string): boolean {
  return !LITERAL_TIME.test(value) && !LITERAL_EASING.test(value)
}

/** Animação em ciclo: infinite ou um número de repetições na mesma declaração ou no mesmo bloco. */
function isLoop(d: Decl): boolean {
  return /\binfinite\b/.test(d.block) || /animation-iteration-count/.test(d.block) || / \d+( |$)/.test(d.value.replace(/\d*\.?\d+m?s\b/g, ''))
}
function animationOk(d: Decl): boolean {
  if (d.value === 'none') return true
  if (isLoop(d)) return true
  return transitionOk(d.value)
}

/*
 * Cor solta (revisão do desktop, 17/12/2026): a pré-visualização do sinal Pix tinha o contorno
 * verde da paleta antiga (#A2D9CB) e 18 `var(--token, #hex)` guardavam cores antigas como
 * reserva. A cor do painel vem só dos tokens (docs/design/tokens.css): fora da definição de
 * uma propriedade (`--nome: #…`) e da máscara (só alfa), um hex no CSS do painel é recusado.
 * A base guarda o que ainda não tem token; só pode descer.
 */
const HEX = /#[0-9a-fA-F]{3,8}\b/
const HEX_BASELINE: ReadonlyArray<string> = [
  // Cores do público do serviço (DEC-098): feminino e masculino, claro e escuro, sem token próprio.
  'ui/panel.css  background: #fbeff3',
  'ui/panel.css  color: #8e2450',
  'ui/panel.css  background: #eaf1fa',
  'ui/panel.css  color: #1e4c86',
  'ui/panel.css  background: #3a1a2a',
  'ui/panel.css  color: #f2a7c3',
  'ui/panel.css  background: #1b2b4a',
  'ui/panel.css  color: #9db9f0',
  // styles.css carrega antes de tokens.css: a reserva é o valor claro do próprio token.
  'styles.css  color: var(--color-text-primary, #211339)',
  'styles.css  background: var(--color-surface-card, #FFFFFF)',
]
function hexOk(d: Decl): boolean {
  if (d.prop.startsWith('--')) return true
  if (/^(-webkit-)?mask(-image)?$/.test(d.prop)) return true
  return !HEX.test(d.value)
}

describe('cor só dos tokens', () => {
  it('nenhum hex solto no CSS do painel fora da base', () => {
    const loose = [...new Set(all.filter((d) => !hexOk(d)).map((d) => `${d.file}  ${d.prop}: ${d.value}`))]
    expect(loose.filter((l) => !HEX_BASELINE.includes(l))).toEqual([])
    // A base só desce: uma linha que já não existe sai da lista.
    expect(HEX_BASELINE.filter((b) => !loose.includes(b))).toEqual([])
  })

  it('recusa o contorno e a reserva da paleta antiga', () => {
    const decl = (prop: string, value: string): Decl => ({ file: 'x.css', line: 1, prop, value, block: '' })
    expect(hexOk(decl('border', 'var(--size-border-width) solid #A2D9CB'))).toBe(false)
    expect(hexOk(decl('color', 'var(--color-warning-ink, #6e4200)'))).toBe(false)
    expect(hexOk(decl('border', 'var(--size-border-width) solid var(--color-primary-border)'))).toBe(true)
    expect(hexOk(decl('--chip-bg', '#fff'))).toBe(true)
    expect(hexOk(decl('mask-image', 'linear-gradient(90deg, #000 50%, transparent)'))).toBe(true)
  })
})

describe('acabamento do painel (DEC-272)', () => {
  it('lê o CSS do painel', () => {
    expect(all.filter((d) => d.prop === 'box-shadow').length).toBeGreaterThan(50)
  })

  it('sombra só das três elevações; anel e marca inset não são elevação', () => {
    const bad = all
      .filter((d) => d.prop === 'box-shadow')
      .filter((d) => !layers(d.value).every(shadowLayerOk))
      .map(where)
    expect(bad).toEqual([])
  })

  it('z-index só local (0 a 9) ou numa das cinco camadas', () => {
    const bad = all
      .filter((d) => d.prop === 'z-index')
      .filter((d) => !zIndexOk(d.value))
      .map(where)
    expect(bad).toEqual([])
  })

  it('transições com os tempos e a curva de movimento', () => {
    const bad = all
      .filter((d) => d.prop === 'transition' || d.prop === 'transition-duration' || d.prop === 'transition-timing-function')
      .filter((d) => !transitionOk(d.value))
      .map(where)
    expect(bad).toEqual([])
  })

  it('animação de uma vez com os tempos e a curva de movimento', () => {
    const bad = all
      .filter((d) => d.prop === 'animation' || d.prop === 'animation-duration' || d.prop === 'animation-timing-function')
      .filter((d) => !animationOk(d))
      .map(where)
    expect(bad).toEqual([])
  })

  it('texto sobre fundo de preenchimento usa o par on-fill nos dois temas', () => {
    const bad = all.filter((d) => d.prop === 'color' && !fillTextOk(d)).map(where)
    expect(bad).toEqual([])
  })
})

/*
 * O fundo `--color-X-fill` pode ser o mesmo nos dois temas (o lima é); só o
 * par `--color-X-on-fill` garante o contraste com ele. Um token de texto do
 * tema (`--color-text-primary`) vira claro no escuro e some no lima.
 */
const FILL_BG = /var\(--color-([a-z-]+)-fill\)/
function fillTextOk(d: Decl): boolean {
  const bg = d.block.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]*)/)
  const fill = bg?.[1]?.match(FILL_BG)
  if (!fill) return true
  return d.value === `var(--color-${fill[1]}-on-fill)`
}

function tsxFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p))
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

describe('acabamento no estilo em linha dos componentes (DEC-272)', () => {
  it('nenhum zIndex de camada nem sombra solta em style={{…}}', () => {
    const bad: string[] = []
    for (const file of tsxFiles(join(clientDir, 'panel'))) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((text, i) => {
          const z = /zIndex:\s*(-?\d+)/.exec(text)
          if (z && Math.abs(Number(z[1])) >= 10) bad.push(`${relative(clientDir, file)}:${i + 1}  ${text.trim()}`)
          if (/boxShadow:/.test(text) && !/var\(--elevation-e[123]\)/.test(text))
            bad.push(`${relative(clientDir, file)}:${i + 1}  ${text.trim()}`)
        })
    }
    expect(bad).toEqual([])
  })
})

/**
 * Classe com variante calculada (`inbox-avatar--${tom}`): a família tem de existir no CSS.
 * Um nome trocado (`inbox-avatar-tone-${tom}`) não dá erro em lado nenhum e deixa a tela
 * sem o estilo, como os avatares sem círculo em Clientes.
 */
function missingClassFamilies(tsx: string, css: string): string[] {
  const out: string[] = []
  for (const m of tsx.matchAll(/className=\{`([^`]*)`\}/g)) {
    for (const t of m[1]!.matchAll(/(?:^|\s)([a-z][a-z0-9-]*-)\$\{/g)) {
      if (!css.includes(`.${t[1]}`)) out.push(t[1]!)
    }
  }
  return out
}

describe('variantes de classe com estilo (DEC-272)', () => {
  it('toda família de classe com variante calculada existe no CSS do painel', () => {
    const css = files.map((f) => readFileSync(f, 'utf8')).join('\n')
    const bad: string[] = []
    for (const file of tsxFiles(join(clientDir, 'panel'))) {
      for (const fam of missingClassFamilies(readFileSync(file, 'utf8'), css)) bad.push(`${relative(clientDir, file)}: ${fam}`)
    }
    expect(bad).toEqual([])
  })

  it('recusa a família que não existe e aceita a que existe', () => {
    const css = '.inbox-avatar--1 { color: red }'
    expect(missingClassFamilies('className={`inbox-avatar inbox-avatar-tone-${t}`}', css)).toEqual(['inbox-avatar-tone-'])
    expect(missingClassFamilies('className={`inbox-avatar inbox-avatar--${t}`}', css)).toEqual([])
  })
})

/**
 * Carregando (DEC-272): um texto «Carregando…» à vista, num parágrafo solto,
 * fica sem ícone nem anúncio e com um tom diferente em cada tela. Fora de
 * `states/`, usa-se `InlineLoading`, `ListSkeleton`, `ClinicSkeleton` ou
 * `LoadingState`; o texto escondido que só o leitor de tela lê pode ficar.
 */
const LOOSE_LOADING = /<(p|span|div)\b([^>]*)>\s*Carregando/g

function looseLoading(src: string): string[] {
  const out: string[] = []
  for (const m of src.matchAll(LOOSE_LOADING)) {
    if (/visually-hidden|sr-only/.test(m[2] ?? '')) continue
    out.push(m[0].replace(/\s+/g, ' '))
  }
  return out
}

describe('carregando com o mesmo desenho (DEC-272)', () => {
  it('nenhum «Carregando…» solto fora dos componentes de estado', () => {
    const bad: string[] = []
    for (const file of tsxFiles(join(clientDir, 'panel'))) {
      if (file.includes(`${join('panel', 'states')}`)) continue
      for (const hit of looseLoading(readFileSync(file, 'utf8'))) bad.push(`${relative(clientDir, file)}: ${hit}`)
    }
    expect(bad).toEqual([])
  })

  it('LoadingState só diz o que está a caminho: o texto termina em «…»', () => {
    const bad: string[] = []
    for (const file of [...tsxFiles(join(clientDir, 'panel')), ...tsxFiles(join(clientDir, 'admin'))]) {
      for (const m of readFileSync(file, 'utf8').matchAll(/<LoadingState\s+label="([^"]*)"/g)) {
        if (!m[1]!.trimEnd().endsWith('…')) bad.push(`${relative(clientDir, file)}: ${m[1]}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('recusa o parágrafo solto e aceita o texto só para leitor de tela', () => {
    expect(looseLoading('<p className="panel-meta">Carregando…</p>')).toHaveLength(1)
    expect(looseLoading('<p className="visually-hidden" role="status">\n  Carregando o Início…</p>')).toEqual([])
  })
})

/**
 * Pontos de quebra (DEC-272): cinco larguras para todo o painel — 480 (celular
 * estreito), 768 (tablet), 1024 (tablet deitado), 1280 (desktop) e 1440
 * (desktop largo). `min-width: N` abre a faixa e `max-width: N − 0,02` fecha a
 * de baixo, para não haver um píxel com as duas regras.
 */
const BREAKPOINTS = [480, 768, 1024, 1280, 1440]

function badBreakpoints(src: string): string[] {
  const out: string[] = []
  for (const m of src.matchAll(/\((min|max)-width:\s*([0-9.]+)px\)/g)) {
    const n = Number(m[2])
    const ok = m[1] === 'min' ? BREAKPOINTS.includes(n) : BREAKPOINTS.some((b) => Math.abs(b - 0.02 - n) < 1e-6)
    if (!ok) out.push(m[0])
  }
  return out
}

describe('pontos de quebra (DEC-272)', () => {
  it('@media do CSS e matchMedia do código só nas cinco larguras', () => {
    const bad: string[] = []
    for (const file of files) {
      const css = readFileSync(file, 'utf8')
      for (const rule of css.match(/@media[^{]*/g) ?? []) for (const b of badBreakpoints(rule)) bad.push(`${relative(clientDir, file)}: ${b}`)
    }
    for (const file of tsxFiles(join(clientDir, 'panel'))) {
      for (const b of badBreakpoints(readFileSync(file, 'utf8'))) bad.push(`${relative(clientDir, file)}: ${b}`)
    }
    expect(bad).toEqual([])
  })

  it('recusa a largura fora da escala e a borda que se sobrepõe', () => {
    expect(badBreakpoints('@media (min-width: 900px)')).toEqual(['(min-width: 900px)'])
    expect(badBreakpoints('@media (max-width: 1279px)')).toEqual(['(max-width: 1279px)'])
    expect(badBreakpoints('@media (min-width: 768px) and (max-width: 1023.98px)')).toEqual([])
  })
})

describe('regras do acabamento recusam o valor solto', () => {
  it('sombra', () => {
    expect(shadowLayerOk('0 8px 24px rgba(33, 19, 57, 0.14)')).toBe(false)
    expect(shadowLayerOk('var(--elevation-e2)')).toBe(true)
    expect(shadowLayerOk('inset 3px 0 0 var(--color-warning-ink)')).toBe(true)
    expect(shadowLayerOk('0 0 0 2px var(--color-surface-card)')).toBe(true)
  })
  it('camada', () => {
    expect(zIndexOk('45')).toBe(false)
    expect(zIndexOk('10')).toBe(false)
    expect(zIndexOk('2')).toBe(true)
    expect(zIndexOk('calc(var(--layer-overlay) + 1)')).toBe(true)
    expect(zIndexOk('calc(var(--layer-overlay) + 12)')).toBe(false)
  })
  it('tempo', () => {
    expect(transitionOk('transform 0.15s ease')).toBe(false)
    expect(transitionOk('left 120ms')).toBe(false)
    expect(transitionOk('transform var(--motion-duration-fast) var(--motion-easing-standard)')).toBe(true)
    expect(transitionOk('none')).toBe(true)
    expect(transitionOk('visibility 0s var(--motion-duration-base)')).toBe(true)
  })
  it('texto sobre preenchimento', () => {
    const decl = (block: string, value: string): Decl => ({ file: 'x.css', line: 1, prop: 'color', value, block })
    expect(fillTextOk(decl(' background: var(--color-accent-fill); color: x', 'var(--color-text-primary)'))).toBe(false)
    expect(fillTextOk(decl(' background: var(--color-accent-fill); color: x', 'var(--color-accent-on-fill)'))).toBe(true)
    expect(fillTextOk(decl(' background-color: var(--color-primary-fill); color: x', 'var(--color-accent-on-fill)'))).toBe(false)
    expect(fillTextOk(decl(' background: var(--color-surface-card); color: x', 'var(--color-text-primary)'))).toBe(true)
  })
})

describe('etiqueta de estado nunca sai de onde está (DEC-272)', () => {
  /** Regras com o seletor, sem comentários: o Badge é o componente base das etiquetas de estado. */
  const rules = files.flatMap((file) => {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
      file: relative(clientDir, file),
      selector: (m[1] ?? '').trim().replace(/\s+/g, ' '),
      body: m[2] ?? '',
    }))
  })

  it('o Badge tem a largura do texto até à largura de onde está e quebra se não couber', () => {
    // Visto em staging a 12/12/2026: «Encerrada · sem resposta» saía do cartão Situação do contato.
    const base = rules.find((r) => r.selector === '.panel-badge')
    expect(base?.body).toMatch(/max-width:\s*100%/)
    expect(base?.body).toMatch(/flex-shrink:\s*0/)
    const nowrap = rules.filter((r) => r.selector.includes('.panel-badge') && /white-space:\s*nowrap/.test(r.body))
    expect(nowrap.map((r) => `${r.file}  ${r.selector}`)).toEqual([])
  })
})
