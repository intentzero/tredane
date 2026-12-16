import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConversasShortcuts, conversasShortcut, setShortcutsEnabled } from './shortcuts'

const key = (k: string, extra: Partial<KeyboardEvent> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  isComposing: false,
  defaultPrevented: false,
  ...extra,
})

function mount(html: string): HTMLElement {
  document.body.innerHTML = html
  return document.body
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('conversasShortcut (DEC-343)', () => {
  it('liga cada tecla à sua ação, com maiúscula fixa também', () => {
    mount('<div class="conversas-3col-list"><button id="row">x</button></div>')
    const row = document.getElementById('row')
    const pairs: [string, string][] = [
      ['ArrowDown', 'next'],
      ['j', 'next'],
      ['ArrowUp', 'prev'],
      ['k', 'prev'],
      ['a', 'assume'],
      ['A', 'assume'],
      ['r', 'reply'],
      ['n', 'schedule'],
      ['g', ''],
      ['t', 'transfer'],
    ]
    for (const [k, action] of pairs) expect(conversasShortcut(key(k), row, document)).toBe(action || null)
    expect(conversasShortcut(key('?', { shiftKey: true }), row, document)).toBe('help')
    expect(conversasShortcut(key('x'), row, document)).toBeNull()
  })

  it('nunca a escrever: campo de texto, área de texto e conteúdo editável', () => {
    mount(
      '<div class="conversas-3col-thread"><textarea id="t"></textarea><input id="i" /><div id="c" contenteditable="true"></div></div>',
    )
    for (const id of ['t', 'i', 'c']) {
      expect(conversasShortcut(key('a'), document.getElementById(id), document)).toBeNull()
      expect(conversasShortcut(key('ArrowDown'), document.getElementById(id), document)).toBeNull()
    }
  })

  it('com modificadores a tecla não é nossa (⌘K continua da busca)', () => {
    mount('<div class="conversas-3col-list"><button id="row">x</button></div>')
    const row = document.getElementById('row')
    expect(conversasShortcut(key('k', { metaKey: true }), row, document)).toBeNull()
    expect(conversasShortcut(key('k', { ctrlKey: true }), row, document)).toBeNull()
    expect(conversasShortcut(key('a', { altKey: true }), row, document)).toBeNull()
    expect(conversasShortcut(key('A', { shiftKey: true }), row, document)).toBeNull()
  })

  it('fora da lista e da conversa não há atalhos (ficha do contato, Agendar, menu lateral)', () => {
    mount('<aside class="conversas-3col-contact"><button id="b">x</button></aside><nav><a id="n" href="#">x</a></nav>')
    expect(conversasShortcut(key('a'), document.getElementById('b'), document)).toBeNull()
    expect(conversasShortcut(key('ArrowDown'), document.getElementById('n'), document)).toBeNull()
  })

  it('dentro do Agendar aberto só o N vale (fecha-o); a escrever, nem esse', () => {
    mount(
      '<div class="conversas-3col-list"></div><aside id="ag" class="conversas-3col-agendar" tabindex="-1">' +
        '<button id="b">x</button><input id="q" /></aside>',
    )
    expect(conversasShortcut(key('n'), document.getElementById('ag'), document)).toBe('schedule')
    expect(conversasShortcut(key('n'), document.getElementById('b'), document)).toBe('schedule')
    for (const k of ['a', 't', 'r', 'j', 'ArrowDown', '?']) {
      expect(conversasShortcut(key(k), document.getElementById('b'), document)).toBeNull()
    }
    expect(conversasShortcut(key('n'), document.getElementById('q'), document)).toBeNull()
  })

  it('com o foco na página (depois de abrir a área) os atalhos valem', () => {
    mount('<div class="conversas-3col-list"></div>')
    expect(conversasShortcut(key('ArrowDown'), document.body, document)).toBe('next')
    expect(conversasShortcut(key('n'), null, document)).toBe('schedule')
  })

  it('um clique numa área vazia foca o contentor da área, e os atalhos continuam a valer', () => {
    mount(
      '<main id="m" tabindex="-1"><div class="conversas-3col"><div class="conversas-3col-list"></div>' +
        '<section class="conversas-3col-thread"></section><aside id="ag"><button id="b">x</button></aside></div></main>' +
        '<nav id="nav" tabindex="-1"><a href="#">Início</a></nav>',
    )
    expect(conversasShortcut(key('ArrowDown'), document.getElementById('m'), document)).toBe('next')
    expect(conversasShortcut(key('?', { shiftKey: true }), document.getElementById('m'), document)).toBe('help')
    // Um contentor sem a lista nem a conversa, ou um botão de outro painel, continua fora.
    expect(conversasShortcut(key('ArrowDown'), document.getElementById('nav'), document)).toBeNull()
    expect(conversasShortcut(key('a'), document.getElementById('b'), document)).toBeNull()
  })

  it('com uma folha ou menu aberto, as teclas são dela', () => {
    mount('<div class="conversas-3col-list"><button id="row">x</button></div><div role="dialog"></div>')
    expect(conversasShortcut(key('a'), document.getElementById('row'), document)).toBeNull()
  })

  it('as setas ficam com os controlos que as usam (filtros em abas, listas)', () => {
    mount('<div class="conversas-3col-list"><div role="tablist"><button id="tab">x</button></div></div>')
    const tab = document.getElementById('tab')
    expect(conversasShortcut(key('ArrowDown'), tab, document)).toBeNull()
    expect(conversasShortcut(key('a'), tab, document)).toBe('assume')
  })

  it('tecla presa repete só as setas', () => {
    mount('<div class="conversas-3col-list"><button id="row">x</button></div>')
    const row = document.getElementById('row')
    expect(conversasShortcut(key('ArrowDown', { repeat: true }), row, document)).toBe('next')
    expect(conversasShortcut(key('a', { repeat: true }), row, document)).toBeNull()
  })

  it('desligados na folha de atalhos, nenhuma tecla de uma letra faz nada (WCAG 2.1.4)', () => {
    mount('<div class="conversas-3col-list"><button id="row">x</button></div>')
    setShortcutsEnabled(false)
    expect(conversasShortcut(key('a'), document.getElementById('row'), document)).toBeNull()
    setShortcutsEnabled(true)
    expect(conversasShortcut(key('a'), document.getElementById('row'), document)).toBe('assume')
  })
})

describe('ConversasShortcuts', () => {
  it('corre a ação, impede o resto e ignora a ação sem dono', () => {
    const assume = vi.fn()
    render(
      <div className="conversas-3col-thread">
        <ConversasShortcuts assume={assume} transfer={null} />
        <button>x</button>
      </div>,
    )
    screen.getByRole('button', { name: 'x' }).focus()
    const ev = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
    window.dispatchEvent(ev)
    expect(assume).toHaveBeenCalledTimes(1)
    expect(ev.defaultPrevented).toBe(true)
    const ev2 = new KeyboardEvent('keydown', { key: 't', bubbles: true, cancelable: true })
    window.dispatchEvent(ev2)
    expect(ev2.defaultPrevented).toBe(false)
  })

  it('desmontada (área escondida), não ouve', () => {
    const assume = vi.fn()
    const { unmount } = render(<ConversasShortcuts assume={assume} />)
    unmount()
    fireEvent.keyDown(window, { key: 'a' })
    expect(assume).not.toHaveBeenCalled()
  })
})
