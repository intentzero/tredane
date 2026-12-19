/**
 * Transições de tela do painel (DEC-238). Entrar e voltar usam a View Transitions API;
 * a troca de área (aba) entra só por CSS, sem fotografar a página (ver `runAreaEntry`).
 * O endereço muda antes; só a atualização do React corre dentro da transição.
 * Sem suporte do navegador, com «reduzir movimento» ou em `replace`, a troca é seca.
 * O voltar do navegador não passa por aqui: o iOS já anima o gesto.
 *
 * Troca de área com direção (DEC-238, Confirmado por Paulo em 09/12/2026): a tela nova vem
 * do lado da aba escolhida na ordem da barra (`next` / `prev`); o CSS decide o eixo
 * (horizontal na barra inferior, vertical no rail).
 *
 * Telas que sobem como folha (DEC-356, Paulo 17/12/2026): no celular, a ficha do contato
 * (Clientes e Conversas) e o Agendar sobem de baixo por cima da tela de onde vêm (`sheet-up`)
 * e descem ao sair (`sheet-down`), venham de que área vierem.
 */
import { flushSync } from 'react-dom'
import { MEDIA } from './ui/breakpoints'

export type NavKind = 'forward' | 'back' | 'next' | 'prev' | 'tab' | 'sheet-up' | 'sheet-down'

/** Ordem das áreas na barra inferior e no rail (BottomNav, DEC-240 e DEC-387). */
const AREA_ORDER = ['inicio', 'agenda', 'conversas', 'acompanhamento', 'clientes', 'clinica']

/** Largura a partir da qual o painel tem colunas; aí só a troca de área anima. */
const WIDE_QUERY = MEDIA.tablet
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

function segments(pathname: string): string[] {
  return pathname.split('/').filter(Boolean)
}

/** Troca entre duas áreas da mesma clínica: lado da aba nova na barra; `tab` sem ordem. */
function areaStep(from: string[], to: string[]): NavKind {
  if (from[0] !== 'c' || to[0] !== 'c' || from[1] !== to[1]) return 'tab'
  const a = AREA_ORDER.indexOf(from[2] ?? '')
  const b = AREA_ORDER.indexOf(to[2] ?? '')
  if (a < 0 || b < 0 || a === b) return 'tab'
  return b > a ? 'next' : 'prev'
}

/** Telas que sobem como folha (DEC-356); `agendar` é a que sobe por cima das outras folhas. */
export type SheetScreen = 'ficha' | 'agendar'

/** `/c/:t/clientes/:id`, `/c/:t/conversas/contato/:id`, `/c/:t/conversas/:conv/contato`, `/c/:t/agenda/agendar`. */
export function sheetScreen(parts: string[]): SheetScreen | null {
  if (parts[0] !== 'c' || !parts[1]) return null
  const [, , area, a, b] = parts
  if (area === 'clientes' && a && !b) return 'ficha'
  if (area === 'conversas' && ((a === 'contato' && b) || (a && b === 'contato'))) return 'ficha'
  if (area === 'agenda' && a === 'agendar') return 'agendar'
  return null
}

function sheetStep(from: string[], to: string[]): NavKind | null {
  if (from[1] !== to[1]) return null
  const a = sheetScreen(from)
  const b = sheetScreen(to)
  if (a === b) return null
  if (b === 'agendar' || (b === 'ficha' && a === null)) return 'sheet-up'
  return 'sheet-down'
}

/**
 * Tipo de movimento entre dois caminhos; `null` quando a tela é a mesma. Com `sheets: false`
 * (a partir de 768 px, onde a ficha é uma coluna e o Agendar um painel) não há `sheet-*`.
 */
export function navKind(
  fromPath: string,
  toPath: string,
  { sheets = true }: { sheets?: boolean } = {},
): NavKind | null {
  if (fromPath === toPath) return null
  const from = segments(fromPath)
  const to = segments(toPath)
  const sheet = sheets ? sheetStep(from, to) : null
  if (sheet) return sheet
  const sameArea =
    from[0] === 'c' && to[0] === 'c' && from[1] === to[1] && from[2] !== undefined && from[2] === to[2]
  if (!sameArea) return areaStep(from, to)
  if (to.length > from.length) return 'forward'
  if (to.length < from.length) return 'back'
  return 'tab'
}

type TransitionDocument = Document & {
  startViewTransition?: (update: () => void | Promise<void>) => { finished: Promise<void> }
}

/**
 * Teto da espera pelo conteúdo antes de a View Transition fotografar a tela nova (DEC-359,
 * valor **Proposto**). Enquanto espera, a tela de onde se vem continua à vista e o toque não
 * chega; passado o teto, a tela sobe com o carregando e o conteúdo entra depois por
 * `useContentEntry`.
 */
export const CONTENT_WAIT_MS = 900

/** Um carregando de tela inteira ou de lista (`LoadingState`, `ListSkeleton`, …) no conteúdo. */
const BUSY_SELECTOR = '[aria-busy="true"]'

function contentRoot(): Pick<Document, 'querySelector'> {
  return document.getElementById('panel-main') ?? document
}

/**
 * Resolve quando o conteúdo da tela nova já não tem carregando, ou ao fim de `maxMs`.
 * É a classe do defeito de 17/12/2026: a transição fotografava a tela logo depois do toque,
 * quando ela ainda era o carregando, e o movimento animava o carregando e não o conteúdo.
 */
export function waitForContent(maxMs = CONTENT_WAIT_MS): Promise<void> {
  return new Promise((resolve) => {
    const busy = () => contentRoot().querySelector(BUSY_SELECTOR) !== null
    if (!busy()) {
      resolve()
      return
    }
    let done = false
    const finish = () => {
      if (done) return
      done = true
      observer?.disconnect()
      window.clearTimeout(timer)
      resolve()
    }
    const observer =
      typeof MutationObserver === 'function'
        ? new MutationObserver(() => {
            if (!busy()) finish()
          })
        : null
    observer?.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['aria-busy'],
    })
    const timer = window.setTimeout(finish, maxMs)
  })
}

function matches(query: string): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(query).matches
}

/** Tempo máximo da entrada de área (`--motion-duration-fast` mais folga); depois o `data-nav` sai. */
const AREA_ENTRY_MS = 200
let areaEntryToken = 0

/**
 * Troca de área (`next`, `prev`, `tab`): a tela nova entra só por CSS, sem View Transition.
 * A View Transition fotografa a página inteira antes de trocar e, enquanto anima, o toque
 * não chega à tela; no celular isso somava centenas de milissegundos a cada aba e engolia
 * o toque seguinte (DEC-238, revisão de 14/12/2026). Aqui o React troca já e a área à vista
 * entra com uma animação de composição (opacidade e deslocamento), sem bloquear nada.
 */
function runAreaEntry(kind: NavKind, update: () => void): void {
  const root = document.documentElement
  const token = ++areaEntryToken
  root.dataset.nav = kind
  update()
  window.setTimeout(() => {
    if (token === areaEntryToken && root.dataset.nav === kind) delete root.dataset.nav
  }, AREA_ENTRY_MS)
}

/** Corre `update` (o aviso ao React) dentro de uma transição, quando ela se aplica. */
export function runNavTransition(fromPath: string, toPath: string, update: () => void): void {
  const doc = document as TransitionDocument
  const kind = navKind(fromPath, toPath, { sheets: !matches(WIDE_QUERY) })
  if (!kind || matches(REDUCED_QUERY)) {
    update()
    return
  }
  if (kind === 'next' || kind === 'prev' || kind === 'tab') {
    runAreaEntry(kind, update)
    return
  }
  if (typeof doc.startViewTransition !== 'function' || matches(WIDE_QUERY)) {
    update()
    return
  }
  const root = document.documentElement
  areaEntryToken++
  root.dataset.nav = kind
  const clear = () => {
    if (root.dataset.nav === kind) delete root.dataset.nav
  }
  try {
    // DEC-359: a fotografia da tela nova espera o conteúdo (com teto): anima o conteúdo, não o carregando.
    const transition = doc.startViewTransition(() => {
      flushSync(update)
      return waitForContent()
    })
    void transition.finished.then(clear, clear)
  } catch {
    clear()
    update()
  }
}
