import { useLayoutEffect, useSyncExternalStore } from 'react'
import nameUrl from '../../../docs/design/brand/svg/tredane-nome-cor.svg?url'
import nameDarkUrl from '../../../docs/design/brand/svg/tredane-nome-escuro.svg?url'
import { Boneco } from './Boneco'
import { BOOT_SPLASH_GONE, BOOT_SPLASH_ID } from './bootSplashHtml'
import { OPENING_GESTURES, OPENING_LAST_KEY, OPENING_PHRASES, type OpeningGesture } from './openingPhrases'

/**
 * DEC-316 — uma só abertura enquanto o painel arranca.
 *
 * A causa do «piscar» era de classe: cada passo do arranque (sessão, clínicas, clínica, área)
 * montava a sua própria tela de carregamento, com a sua frase e as manchas a recomeçar, e antes
 * do JavaScript a página era branca. Agora:
 * - a abertura é pintada no `index.html` (`bootSplashHtml.ts`), já no tema certo;
 * - cada passo que ainda espera só **segura** a abertura (`useOpeningHold`), sem desenhar nada;
 * - quando nenhum passo segura (com uma folga para o passo seguinte montar), ela sai num fade.
 * Depois do arranque, uma nova espera longa (trocar de clínica) mostra a mesma abertura em React,
 * com o mesmo gesto e a mesma frase durante toda essa espera.
 */

/** Folga para o passo seguinte segurar antes de a abertura sair (evita sair e voltar). */
const GAP_MS = 160
/** Tempo mínimo à vista, contado desde o início da página: menos do que isto parece um piscar. */
const MIN_VISIBLE_MS = 700
const FADE_MS = 240

type Choice = { gesture: OpeningGesture; phrase: string }

let holds = 0
let shown = false
let bootDone = false
let hideTimer: ReturnType<typeof setTimeout> | undefined
let choice: Choice | null = null
const listeners = new Set<() => void>()

if (typeof window !== 'undefined') {
  window.addEventListener(BOOT_SPLASH_GONE, () => {
    bootDone = true
    notify()
  })
}

function notify() {
  for (const l of listeners) l()
}

function pick(): Choice {
  const boot = (window as { __tredaneOpening?: Choice }).__tredaneOpening
  if (!bootDone && boot) return boot
  let last: string | null = null
  try {
    last = localStorage.getItem(OPENING_LAST_KEY)
  } catch {
    /* sem armazenamento: qualquer frase serve */
  }
  const rest = OPENING_PHRASES.filter((f) => f !== last)
  const phrase = rest[Math.floor(Math.random() * rest.length)] ?? OPENING_PHRASES[0]
  try {
    localStorage.setItem(OPENING_LAST_KEY, phrase)
  } catch {
    /* idem */
  }
  return { gesture: OPENING_GESTURES[Math.floor(Math.random() * OPENING_GESTURES.length)]!, phrase }
}

function finishBoot() {
  bootDone = true
  const el = document.getElementById(BOOT_SPLASH_ID)
  if (!el) return
  el.classList.add('boot-splash--out')
  setTimeout(() => {
    el.remove()
    document.getElementById(`${BOOT_SPLASH_ID}-style`)?.remove()
  }, FADE_MS + 40)
}

function scheduleHide() {
  clearTimeout(hideTimer)
  const sinceStart = typeof performance !== 'undefined' ? performance.now() : MIN_VISIBLE_MS
  const wait = bootDone ? GAP_MS : Math.max(GAP_MS, MIN_VISIBLE_MS - sinceStart)
  hideTimer = setTimeout(() => {
    if (holds > 0) return
    shown = false
    choice = null
    if (!bootDone) finishBoot()
    notify()
  }, wait)
}

function hold() {
  clearTimeout(hideTimer)
  holds += 1
  if (!shown) {
    shown = true
    choice = choice ?? pick()
    notify()
  }
}

function release() {
  holds = Math.max(0, holds - 1)
  if (holds === 0) scheduleHide()
}

/** Um passo do arranque ainda espera: a abertura fica. */
export function useOpeningHold() {
  useLayoutEffect(() => {
    hold()
    return release
  }, [])
}

/**
 * O arranque terminou sem nenhum passo a segurar (ex.: a raiz montou a primeira tela direto).
 * Chamado uma vez pela raiz depois da primeira montagem.
 */
export function settleOpening() {
  if (holds === 0 && !bootDone) scheduleHide()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}
const snapshot = () => (shown && bootDone ? choice : null)

/** A abertura em React, só depois do arranque (antes disso, a do `index.html` está por cima). */
export function OpeningOverlay() {
  const current = useSyncExternalStore(subscribe, snapshot, () => null)
  if (!current) return null
  return <OpeningSplash gesture={current.gesture} phrase={current.phrase} />
}

export function OpeningSplash({ gesture, phrase }: Choice) {
  return (
    <div className="panel-opening" aria-hidden="true">
      <span className="panel-opening-aura panel-opening-aura--care" />
      <span className="panel-opening-aura panel-opening-aura--primary" />
      <span className="panel-opening-aura panel-opening-aura--success" />
      <Boneco gesto={gesture} size={140} />
      <span className="brand-swap panel-opening-name">
        <img className="brand-on-light" src={nameUrl} height={34} alt="" draggable={false} />
        <img className="brand-on-dark" src={nameDarkUrl} height={34} alt="" draggable={false} />
      </span>
      <p className="panel-opening-phrase">{phrase}</p>
    </div>
  )
}

/** Só para testes: repõe o estado do módulo. */
export function resetOpeningForTests() {
  clearTimeout(hideTimer)
  holds = 0
  shown = false
  bootDone = false
  choice = null
  listeners.clear()
}
