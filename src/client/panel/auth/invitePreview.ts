/**
 * E-mail do convite pendente, mascarado (DEC-283, **Confirmado**).
 *
 * O Entrar, o Criar conta e o aceite mostram «O convite foi enviado para pa•••2@lucimark.com»
 * e avisam antes de pedir o código com outro e-mail. O token sai só no corpo do POST; a
 * resposta é a mesma para token inválido, expirado ou usado (`null`), e qualquer falha
 * também dá `null`: o aviso é uma ajuda, nunca um bloqueio.
 */
import { useEffect, useState } from 'react'
import { captureInviteTokenFromLocation } from './session'

const MASK = '•••'

export async function fetchInviteEmailMask(
  token: string,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const res = await fetch('/api/invitations/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      credentials: 'same-origin',
      signal,
    })
    if (!res.ok) return null
    const data: unknown = await res.json()
    if (!data || typeof data !== 'object' || !('email' in data)) return null
    const email = data.email
    return typeof email === 'string' && email.includes(MASK) && email.includes('@') ? email : null
  } catch {
    return null
  }
}

/**
 * O e-mail escrito pode ser o do convite? Compara as pontas que a máscara mostra
 * (começo do nome, fim do nome e domínio), sem diferença de maiúsculas.
 * Na dúvida (máscara estranha) responde que sim: o aviso nunca prende quem acertou.
 */
export function emailFitsInviteMask(typed: string, mask: string): boolean {
  const cut = mask.indexOf(MASK)
  if (cut < 0) return true
  const value = typed.trim().toLowerCase()
  const head = mask.slice(0, cut).toLowerCase()
  const tail = mask.slice(cut + MASK.length).toLowerCase()
  return value.length >= head.length + tail.length && value.startsWith(head) && value.endsWith(tail)
}

/**
 * Lê uma vez a máscara do convite pendente nesta aba; `null` sem convite ou sem resposta.
 * Vai buscar o token como o aceite (URL de `/invite/accept` primeiro, depois a sessão): no
 * aceite, o token ainda está na URL quando a tela monta.
 */
export function useInviteEmailMask(): string | null {
  const [mask, setMask] = useState<string | null>(null)
  useEffect(() => {
    const token = captureInviteTokenFromLocation()
    if (!token) return
    const controller = new AbortController()
    void fetchInviteEmailMask(token, controller.signal).then((value) => {
      if (!controller.signal.aborted) setMask(value)
    })
    return () => controller.abort()
  }, [])
  return mask
}
