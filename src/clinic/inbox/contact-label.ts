/**
 * Como o painel mostra um contato sem nome: o telefone com máscara, sempre o mesmo formato
 * («+55 11 9••••-5210»), venha o rótulo do servidor (Início, fila) ou do próprio painel.
 * Nenhuma tela da clínica mostra o número inteiro de quem não tem nome: o número completo só
 * aparece na ficha do contato, onde a equipe o procura de propósito.
 */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 4) return phone
  const last = digits.slice(-4)
  return `+${digits.slice(0, 2)} ${digits.slice(2, 4)} 9••••-${last}`
}

/** Nome do contato, ou o telefone com máscara, ou `fallback` sem nenhum dos dois. */
export function contactDisplayLabel(
  displayName: string | null | undefined,
  address: string | null | undefined,
  fallback = 'Cliente',
): string {
  const name = displayName?.trim()
  if (name) return name
  return address ? maskPhone(address) : fallback
}
