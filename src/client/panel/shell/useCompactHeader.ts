import { useEffect, useState } from 'react'

/** Desce além disto e o título grande recolhe (px). */
export const COMPACT_AFTER = 48
/** Volta ao título grande só perto do topo: a folga evita o vaivém quando o cabeçalho muda de altura. */
export const EXPAND_BEFORE = 8

/**
 * DEC-308: no celular, o cabeçalho recolhe para uma linha quando a tela rola e volta perto do topo.
 * As telas rolam em contentores próprios (a lista de Conversas, a Agenda…), não no `<main>`;
 * por isso ouve-se o `scroll` em captura no `<main>`, que apanha qualquer contentor de dentro.
 * `resetKey` (a área) devolve o título grande ao trocar de tela.
 */
export function useCompactHeader(main: HTMLElement | null, enabled: boolean, resetKey: string): boolean {
  const [compact, setCompact] = useState(false)

  useEffect(() => {
    setCompact(false)
    if (!main || !enabled) return
    const onScroll = (event: Event) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      // Uma faixa que rola para os lados (filtros, semana) não diz nada sobre a altura da tela.
      if (target.scrollHeight <= target.clientHeight) return
      const top = target.scrollTop
      setCompact((was) => (was ? top > EXPAND_BEFORE : top > COMPACT_AFTER))
    }
    main.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => main.removeEventListener('scroll', onScroll, { capture: true })
  }, [main, enabled, resetKey])

  return compact
}
