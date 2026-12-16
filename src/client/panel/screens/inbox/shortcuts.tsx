import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'

/**
 * DEC-343: atalhos de uma tecla nas Conversas a partir de 1024 px (lista · conversa).
 * Cada ação já existe num botão; a tecla só a encurta. Nada novo acontece por teclado.
 * As letras são as da parte «Em Conversas» da regra única do painel (mock
 * `docs/design/desktop/BuscaComandos.dc.html`, DEC-271): G fica livre para «Ir para».
 */
export type ConversasAction = 'next' | 'prev' | 'assume' | 'reply' | 'schedule' | 'transfer' | 'help'

const KEYMAP: Record<string, ConversasAction> = {
  arrowdown: 'next',
  j: 'next',
  arrowup: 'prev',
  k: 'prev',
  a: 'assume',
  r: 'reply',
  n: 'schedule',
  t: 'transfer',
  '?': 'help',
}

/** O que a folha «Atalhos de teclado» mostra, pela ordem. */
export const CONVERSAS_SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['↑', '↓'], label: 'Conversa anterior ou seguinte (também K e J)' },
  { keys: ['A'], label: 'Assumir a conversa' },
  { keys: ['R'], label: 'Escrever a resposta' },
  { keys: ['Esc'], label: 'Sair do campo de escrever' },
  { keys: ['N'], label: 'Agendar horário' },
  { keys: ['T'], label: 'Transferir para outra pessoa' },
  { keys: ['?'], label: 'Ver estes atalhos' },
]

/** A lista e a conversa. A ficha do contato e o Agendar têm os seus campos e ficam de fora. */
const SCOPE = '.conversas-3col-list, .conversas-3col-thread'
/** O Agendar ao lado da conversa (DEC-344): com o foco dentro dele só o N vale, para o fechar. */
const AGENDAR = '.conversas-3col-agendar'
/** Com uma folha ou menu aberto, as teclas são dela. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"]'
/** Controlos que usam as setas por conta própria. */
const ARROW_OWNERS = '[role="listbox"], [role="grid"], [role="tablist"], [role="radiogroup"], [role="menu"], [role="slider"]'

const PREF_KEY = 'tredane.conversasShortcuts'

/** WCAG 2.1.4: quem usa ditado ou tecla a tecla pode desligar os atalhos de uma tecla. */
export function shortcutsEnabled(): boolean {
  try {
    return window.localStorage.getItem(PREF_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setShortcutsEnabled(on: boolean): void {
  try {
    if (on) window.localStorage.removeItem(PREF_KEY)
    else window.localStorage.setItem(PREF_KEY, 'off')
  } catch {
    /* sem armazenamento: vale só nesta página */
  }
}

function isEditable(el: Element): boolean {
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if ((el as HTMLElement).isContentEditable === true) return true
  return el.closest('[contenteditable]:not([contenteditable="false"])') != null
}

type KeyLike = Pick<
  KeyboardEvent,
  'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'repeat' | 'isComposing' | 'defaultPrevented'
>

/**
 * A ação de uma tecla, ou `null` quando a tecla não é nossa: com modificadores (⌘K é da busca),
 * a escrever, com uma folha aberta, com o foco fora da lista e da conversa, ou com os atalhos
 * desligados. O foco na página (body) conta como dentro: é onde fica depois de abrir a área.
 */
export function conversasShortcut(e: KeyLike, active: Element | null, doc: Document): ConversasAction | null {
  if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return null
  const action = KEYMAP[e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase()]
  if (!action) return null
  const arrow = action === 'next' || action === 'prev'
  if (e.shiftKey && action !== 'help') return null
  if (e.repeat && !arrow) return null
  if (!shortcutsEnabled()) return null
  if (doc.querySelector(OVERLAY)) return null
  const el = active && active !== doc.body && active !== doc.documentElement ? active : null
  if (el) {
    if (isEditable(el)) return null
    // Dentro do Agendar aberto, o N que o abriu fecha-o; as outras teclas são dos seus campos e listas.
    if (el.closest(AGENDAR)) return action === 'schedule' ? action : null
    // Um contentor que tem a lista ou a conversa dentro (o `<main>` focado por um clique numa
    // área vazia) conta como a página: o foco não saiu das Conversas.
    if (!el.closest(SCOPE) && !el.querySelector(SCOPE)) return null
    if (arrow && el.closest(ARROW_OWNERS)) return null
  }
  return action
}

type Handlers = Partial<Record<ConversasAction, (() => void) | null | undefined>>

/**
 * Liga as teclas às ações dadas enquanto o componente está montado (a área escondida pelo
 * KeptAreas desmonta os efeitos). Cada chamador trata só das suas ações; a primeira que
 * tratar a tecla impede as outras (`preventDefault`).
 */
export function useConversasShortcuts(handlers: Handlers, enabled = true): void {
  const ref = useRef(handlers)
  useEffect(() => {
    ref.current = handlers
  })
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      const action = conversasShortcut(e, document.activeElement, document)
      if (!action) return
      const run = ref.current[action]
      if (!run) return
      e.preventDefault()
      run()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}

/** Folha «Atalhos de teclado»: a lista e o interruptor para os desligar. */
export function ConversasShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [on, setOn] = useState(shortcutsEnabled)
  useEffect(() => {
    if (open) setOn(shortcutsEnabled())
  }, [open])
  return (
    <ModalOverlay
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      className="panel-overlay panel-overlay--modal panel-overlay--center"
      isDismissable
    >
      <Modal className="block-contact-modal">
        <Dialog className="block-contact-dialog conversas-shortcuts" aria-labelledby="conversas-shortcuts-title">
          <div className="conversas-shortcuts-head">
            <Heading slot="title" id="conversas-shortcuts-title" className="block-contact-title">
              Atalhos de teclado
            </Heading>
            <Button className="panel-icon-btn" aria-label="Fechar" onPress={onClose}>
              <X aria-hidden size={20} strokeWidth={2} />
            </Button>
          </div>
          <p className="panel-muted-sm">Funcionam na lista e na conversa, fora do campo de escrever.</p>
          <dl className="conversas-shortcuts-list">
            {CONVERSAS_SHORTCUTS.map((s) => (
              <div key={s.label} className="conversas-shortcuts-row">
                <dt>
                  {s.keys.map((k) => (
                    <kbd key={k} className="panel-kbd">
                      {k}
                    </kbd>
                  ))}
                </dt>
                <dd>{s.label}</dd>
              </div>
            ))}
          </dl>
          <label className="panel-switch-row">
            <span>
              <span className="panel-switch-label">Usar atalhos de uma tecla</span>
              <span className="panel-muted-sm">Desligue se usa ditado ou um leitor de tela que escreve por si.</span>
            </span>
            <input
              type="checkbox"
              className="panel-checkbox"
              checked={on}
              onChange={(e) => {
                setOn(e.target.checked)
                setShortcutsEnabled(e.target.checked)
              }}
            />
          </label>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

/** Forma de componente do gancho, para quem só tem os dados depois de carregar (InboxThread). */
export function ConversasShortcuts({ enabled = true, ...handlers }: Handlers & { enabled?: boolean }) {
  useConversasShortcuts(handlers, enabled)
  return null
}
