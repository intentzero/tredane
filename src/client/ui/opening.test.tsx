// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { BOOT_SPLASH_ID, BOOT_SPLASH_MARK, bootSplashHtml } from './bootSplashHtml'
import { OpeningOverlay, OpeningSplash, resetOpeningForTests, useOpeningHold } from './opening'
import { OPENING_GESTURES, OPENING_PHRASES } from './openingPhrases'

const html = bootSplashHtml({
  bonecoCss: readFileSync('src/client/ui/boneco.css', 'utf8'),
  wordmarkSvg: readFileSync('docs/design/brand/svg/tredane-nome-cor.svg', 'utf8'),
})

function mountBoot(path: string) {
  window.history.replaceState(null, '', path)
  document.head.innerHTML = ''
  document.body.innerHTML = html.replace(/<script>[\s\S]*<\/script>/, '')
  const style = html.match(/<style id="boot-splash-style">[\s\S]*?<\/style>/)![0]
  document.body.querySelector(`#${BOOT_SPLASH_ID}-style`)?.remove()
  document.head.insertAdjacentHTML('beforeend', style)
  const script = html.match(/<script>([\s\S]*)<\/script>/)![1]!
  new Function(script)()
}

describe('DEC-316 — abertura no index.html', () => {
  it('o index.html tem a marca onde o plugin pinta a abertura', () => {
    expect(readFileSync('index.html', 'utf8')).toContain(BOOT_SPLASH_MARK)
  })

  it('sorteia um gesto e uma frase da lista, e a frase nunca repete a anterior', () => {
    for (let i = 0; i < 12; i++) {
      const last = localStorage.getItem('tredane.opening.last')
      mountBoot('/c/tenant_x/agenda')
      const el = document.getElementById(BOOT_SPLASH_ID)!
      const phrase = el.querySelector('.boot-splash-phrase')!.textContent!
      expect(OPENING_PHRASES).toContain(phrase)
      expect(phrase).not.toBe(last)
      const gesture = el.querySelector('svg.bn')!.getAttribute('class')!.replace('bn bn-', '')
      expect(OPENING_GESTURES).toContain(gesture)
    }
  })

  it('o nome segue a cor do tema (um só desenho) e a abertura é só decoração', () => {
    expect(html).toContain('class="boot-splash-name" aria-hidden="true"')
    expect(html).not.toMatch(/boot-splash-name[^>]*fill="#/)
    expect(html).toContain(`<div id="${BOOT_SPLASH_ID}" aria-hidden="true">`)
    expect(html).toContain(":root[data-theme='dark'] #boot-splash{background:#120C1E")
  })

  it('DEC-317: três auras por trás do conteúdo, paradas com «reduzir movimento»', () => {
    mountBoot('/c/tenant_x/agenda')
    const el = document.getElementById(BOOT_SPLASH_ID)!
    const auras = [...el.querySelectorAll('.boot-splash-aura')].map((a) => a.className)
    expect(auras).toEqual([
      'boot-splash-aura boot-splash-aura--care',
      'boot-splash-aura boot-splash-aura--primary',
      'boot-splash-aura boot-splash-aura--success',
    ])
    expect(html).toMatch(/prefers-reduced-motion: reduce\)\{#boot-splash,#boot-splash \*\{animation:none!important/)
  })

  it('o painel (`/c/<clínica>/…`) mostra a abertura; a página do cliente e o admin não', () => {
    mountBoot('/c/tenant_x/agenda')
    expect(document.getElementById(BOOT_SPLASH_ID)).toBeTruthy()
    mountBoot('/clinicas')
    expect(document.getElementById(BOOT_SPLASH_ID)).toBeTruthy()
    for (const path of ['/c/abc', '/c', '/c/abc/', '/admin', '/admin/clinicas']) {
      mountBoot(path)
      expect(document.getElementById(BOOT_SPLASH_ID)).toBeNull()
      expect(document.getElementById(`${BOOT_SPLASH_ID}-style`)).toBeNull()
    }
  })
})

function Hold() {
  useOpeningHold()
  return null
}

describe('DEC-316 — uma só abertura enquanto o painel arranca', () => {
  beforeEach(() => {
    resetOpeningForTests()
    vi.useFakeTimers()
    mountBoot('/c/tenant_x/agenda')
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('passos seguidos não fazem a abertura sair e voltar; sai quando ninguém segura', () => {
    const first = render(<Hold />)
    first.unmount()
    // O passo seguinte monta dentro da folga: a abertura fica.
    act(() => vi.advanceTimersByTime(50))
    const second = render(<Hold />)
    act(() => vi.advanceTimersByTime(2000))
    expect(document.getElementById(BOOT_SPLASH_ID)?.classList.contains('boot-splash--out')).toBe(false)
    second.unmount()
    act(() => vi.advanceTimersByTime(1000))
    expect(document.getElementById(BOOT_SPLASH_ID)).toBeNull()
  })

  it('depois do arranque, uma nova espera mostra a abertura em React com o mesmo gesto e frase até ao fim', () => {
    const boot = render(<Hold />)
    boot.unmount()
    act(() => vi.advanceTimersByTime(2000))
    const overlay = render(<OpeningOverlay />)
    expect(document.querySelector('.panel-opening')).toBeNull()
    const a = render(<Hold />)
    const phrase = document.querySelector('.panel-opening-phrase')!.textContent
    expect(OPENING_PHRASES).toContain(phrase)
    a.unmount()
    const b = render(<Hold />)
    act(() => vi.advanceTimersByTime(100))
    expect(document.querySelector('.panel-opening-phrase')!.textContent).toBe(phrase)
    b.unmount()
    act(() => vi.advanceTimersByTime(400))
    expect(document.querySelector('.panel-opening')).toBeNull()
    overlay.unmount()
  })
})

describe('DEC-317 — auras na abertura em React', () => {
  afterEach(cleanup)
  it('desenha as mesmas três auras da abertura do index.html', () => {
    const { container } = render(<OpeningSplash gesture="acenar" phrase="Bom atendimento faz o cliente voltar." />)
    expect(container.querySelectorAll('.panel-opening-aura')).toHaveLength(3)
    for (const kind of ['care', 'primary', 'success']) {
      expect(container.querySelector(`.panel-opening-aura--${kind}`)).toBeTruthy()
    }
  })
})
