/**
 * Resolve com a resposta ou rejeita `AbortError` ao fim de `timeoutMs`,
 * mesmo que o `fetch` ignore o abort.
 */
export function raceFetch(
  pending: Promise<Response>,
  timeoutMs: number,
  controller: AbortController,
): Promise<Response> {
  let settled = false
  return new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      controller.abort()
      const err = new Error('AI Gateway timeout')
      err.name = 'AbortError'
      reject(err)
    }, timeoutMs)
    pending.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (err: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}
