/**
 * Temporizadores que sobrevivem ao ficheiro de testes (projeto jsdom).
 *
 * Classe do defeito: um módulo agenda um `setTimeout`/`setInterval` fora do ciclo do React (ex.:
 * `opening.tsx` ao soltar a abertura no `cleanup`). Se o ficheiro termina antes de ele disparar, o
 * jsdom já foi desmontado e o callback falha com «document is not defined» — um erro não tratado
 * que o Vitest atribui a um ficheiro qualquer e que derruba o CI ao acaso.
 *
 * `trackTimers` embrulha os temporizadores globais e guarda os pendentes; `clearAll` cancela-os.
 * O setup do jsdom chama-o no `afterAll`, antes de o ambiente ser desmontado.
 */
export type TimerTracker = { pending: () => number; clearAll: () => void; restore: () => void }

export function trackTimers(g: typeof globalThis = globalThis): TimerTracker {
  const realSetTimeout = g.setTimeout
  const realClearTimeout = g.clearTimeout
  const realSetInterval = g.setInterval
  const realClearInterval = g.clearInterval
  const timeouts = new Set<ReturnType<typeof setTimeout>>()
  const intervals = new Set<ReturnType<typeof setInterval>>()

  const setTimeoutTracked = ((handler: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const id = realSetTimeout(
      (...a: unknown[]) => {
        timeouts.delete(id)
        handler(...a)
      },
      ms,
      ...args,
    )
    timeouts.add(id)
    return id
  }) as unknown as typeof setTimeout
  const clearTimeoutTracked = ((id?: ReturnType<typeof setTimeout>) => {
    if (id !== undefined) timeouts.delete(id)
    realClearTimeout(id)
  }) as typeof clearTimeout
  const setIntervalTracked = ((handler: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const id = realSetInterval(handler, ms, ...args)
    intervals.add(id)
    return id
  }) as unknown as typeof setInterval
  const clearIntervalTracked = ((id?: ReturnType<typeof setInterval>) => {
    if (id !== undefined) intervals.delete(id)
    realClearInterval(id)
  }) as typeof clearInterval

  // Mantém propriedades como `__promisify__` do Node.
  Object.assign(setTimeoutTracked, realSetTimeout)
  Object.assign(setIntervalTracked, realSetInterval)
  g.setTimeout = setTimeoutTracked
  g.clearTimeout = clearTimeoutTracked
  g.setInterval = setIntervalTracked
  g.clearInterval = clearIntervalTracked

  return {
    pending: () => timeouts.size + intervals.size,
    clearAll: () => {
      for (const id of timeouts) realClearTimeout(id)
      for (const id of intervals) realClearInterval(id)
      timeouts.clear()
      intervals.clear()
    },
    restore: () => {
      g.setTimeout = realSetTimeout
      g.clearTimeout = realClearTimeout
      g.setInterval = realSetInterval
      g.clearInterval = realClearInterval
    },
  }
}
