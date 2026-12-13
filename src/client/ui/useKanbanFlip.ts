import { useLayoutEffect, useRef, type RefObject } from 'react'
import {
  keysWithStageChange,
  playFlipAnimations,
  readFlipRects,
  type FlipRectMap,
} from './flipLayout'

export type StageKeyMap = Map<string, string>

/** Um cartão que mudou de coluna entre duas leituras do quadro. */
export type KanbanMove = { key: string; from: string; to: string }

/** Build boardKey → pipeline stage from columnized data. */
export function buildStageKeyMap(
  byStage: Partial<Record<string, { boardKey?: string; id: string }[]>> | null,
): StageKeyMap {
  const map: StageKeyMap = new Map()
  if (!byStage) return map
  for (const [stage, cards] of Object.entries(byStage)) {
    for (const card of cards ?? []) {
      map.set(card.boardKey ?? card.id, stage)
    }
  }
  return map
}

/**
 * After kanban data updates, FLIP-animate cards whose stage changed.
 * Skips the first paint; call `captureBeforeUpdate()` immediately before setState.
 */
export function useKanbanFlip(
  boardRef: RefObject<HTMLElement | null>,
  byStage: Partial<Record<string, { boardKey?: string; id: string }[]>> | null,
  /** DEC-302: avisa quem mudou de coluna e quando pousa (ms), para o momento começar à chegada. */
  onMoved?: (moves: KanbanMove[], landsInMs: number) => void,
) {
  const onMovedRef = useRef(onMoved)
  onMovedRef.current = onMoved
  const flipBeforeRef = useRef<FlipRectMap | null>(null)
  const stageBeforeRef = useRef<StageKeyMap>(new Map())
  const initialPaintRef = useRef(true)

  function captureBeforeUpdate() {
    const root = boardRef.current
    if (!root || initialPaintRef.current) return
    flipBeforeRef.current = readFlipRects(root)
    // As etapas de antes são as do último quadro pintado (o efeito abaixo guarda-as). Lê-las aqui
    // do `byStage` do fecho dava etapas antigas quando a releitura vem depois de um movimento
    // otimista, e o cartão voava duas vezes (DEC-302).
  }

  useLayoutEffect(() => {
    const root = boardRef.current
    if (!byStage || !root) return

    if (initialPaintRef.current) {
      initialPaintRef.current = false
      stageBeforeRef.current = buildStageKeyMap(byStage)
      flipBeforeRef.current = null
      return
    }

    const beforeRects = flipBeforeRef.current
    flipBeforeRef.current = null
    if (!beforeRects || beforeRects.size === 0) {
      stageBeforeRef.current = buildStageKeyMap(byStage)
      return
    }

    const prevStages = stageBeforeRef.current
    const nextStages = buildStageKeyMap(byStage)
    const moved = keysWithStageChange(prevStages, nextStages)
    stageBeforeRef.current = nextStages

    if (moved.length === 0) return
    // DEC-302: quem muda de coluna voa; os vizinhos que abrem ou fecham o espaço deslizam.
    const shifted = [...nextStages.keys()].filter((k) => beforeRects.has(k))
    const landsInMs = playFlipAnimations(root, beforeRects, shifted, { lift: moved })
    onMovedRef.current?.(
      moved.map((key) => ({ key, from: prevStages.get(key) ?? '', to: nextStages.get(key) ?? '' })),
      landsInMs,
    )
  }, [byStage, boardRef])

  return { captureBeforeUpdate }
}