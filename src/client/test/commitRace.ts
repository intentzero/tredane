import type { ReactNode } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

/**
 * O momento em que um `findBy*`/`waitFor` pode devolver quando o CI está carregado: o microtask
 * logo a seguir ao commit, antes de o React correr os `useEffect` desse commit.
 *
 * Fora do `act`, um commit de prioridade normal (dados que chegam por uma promessa) agenda os
 * `useEffect` numa tarefa à parte. A Testing Library espera o DOM mudar e drena com um
 * `setTimeout(0)`; com a máquina lenta esse temporizador já venceu antes da tarefa do React, e o
 * teste segue com os efeitos por correr. Um ouvinte ligado num `useEffect` (`addEventListener`)
 * ainda não existe: o evento que o teste dispara perde-se, e o `findBy` seguinte esgota os 4 s.
 *
 * Aqui não há sorte: monta `ui` fora do `act` e devolve o primeiro elemento de `selector` nesse
 * microtask. Um componente cujo gesto já responde aqui não depende do ritmo dos efeitos.
 */
export async function mountAtCommit(
  ui: ReactNode,
  selector: string,
): Promise<{ el: HTMLElement; unmount: () => void }> {
  const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const prev = g.IS_REACT_ACT_ENVIRONMENT
  // Como a Testing Library durante um `waitFor`: o React agenda o trabalho como no navegador.
  g.IS_REACT_ACT_ENVIRONMENT = false
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    const el = await new Promise<HTMLElement>((resolve) => {
      const mo = new MutationObserver(() => {
        const found = container.querySelector<HTMLElement>(selector)
        if (!found) return
        mo.disconnect()
        resolve(found)
      })
      mo.observe(container, { childList: true, subtree: true })
      root.render(ui)
    })
    return {
      el,
      unmount: () => {
        act(() => root.unmount())
        container.remove()
      },
    }
  } finally {
    g.IS_REACT_ACT_ENVIRONMENT = prev
  }
}
