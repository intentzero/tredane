/**
 * Códigos de erro do Clerk, onde quer que venham.
 *
 * O Clerk (Core 3, `@clerk/shared`) devolve nas chamadas de `useSignIn`/`useSignUp` um
 * `ClerkAPIResponseError` cujo `code` de cima é sempre `api_response_error` e cuja
 * `message` é a frase do Clerk em inglês; o código que diz o que aconteceu
 * (`form_identifier_exists`, `form_code_incorrect`…) vem em `errors[]`. Quem mapeia
 * erros para frases em português lê os códigos por aqui, nunca só `err.code`, e nunca
 * mostra a `message` do Clerk.
 */

const WRAPPER_CODES = new Set(['api_response_error'])

type MaybeClerkError = {
  code?: unknown
  errors?: unknown
}

/** Todos os códigos do erro (o de cima e os de `errors[]`), em minúsculas, sem o código de embrulho. */
export function clerkErrorCodes(err: unknown): string[] {
  if (!err || typeof err !== 'object') return []
  const out: string[] = []
  const push = (code: unknown) => {
    if (typeof code !== 'string' || !code) return
    const lower = code.toLowerCase()
    if (!WRAPPER_CODES.has(lower) && !out.includes(lower)) out.push(lower)
  }
  const e = err as MaybeClerkError
  push(e.code)
  if (Array.isArray(e.errors)) {
    for (const inner of e.errors) {
      if (inner && typeof inner === 'object') push((inner as { code?: unknown }).code)
    }
  }
  return out
}

/** Algum código do erro contém algum dos pedaços dados. */
export function hasClerkCode(err: unknown, ...fragments: string[]): boolean {
  const codes = clerkErrorCodes(err)
  return codes.some((code) => fragments.some((f) => code.includes(f)))
}
