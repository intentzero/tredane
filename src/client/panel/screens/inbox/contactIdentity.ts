/**
 * DEC-349 (REQ-133) — quem é quem sem foto: final do número, primeiro nome repetido na lista.
 * Regras puras, sem gravar nada.
 */

/** «••4321» a partir do endereço; `null` com menos de quatro dígitos. */
export function phoneTail(address: string | null | undefined): string | null {
  const digits = (address ?? '').replace(/\D/g, '')
  return digits.length >= 4 ? `••${digits.slice(-4)}` : null
}

function fold(word: string): string {
  return word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** Primeiro nome com letras (sem títulos); `null` quando o rótulo é um telefone. */
export function firstNameOf(label: string | null | undefined): string | null {
  const word = (label ?? '')
    .trim()
    .split(/\s+/)
    .find((w) => /^\p{L}/u.test(w) && !/^(dr|dra|sr|sra)\.?$/i.test(w))
  return word ?? null
}

/**
 * Primeiros nomes que aparecem em mais de um contato da lista (acento e caixa ignorados).
 * Devolve-os como aparecem pela primeira vez, pela ordem da lista.
 */
export function repeatedFirstNames(rows: ReadonlyArray<{ contactId: string; label: string }>): string[] {
  const seen = new Map<string, { name: string; ids: Set<string> }>()
  for (const r of rows) {
    const name = firstNameOf(r.label)
    if (!name) continue
    const key = fold(name)
    const entry = seen.get(key) ?? { name, ids: new Set<string>() }
    entry.ids.add(r.contactId)
    seen.set(key, entry)
  }
  return [...seen.values()].filter((e) => e.ids.size > 1).map((e) => e.name)
}

/** Texto do aviso; `null` sem nomes repetidos. */
export function namesakeNotice(names: string[]): string | null {
  if (names.length === 0) return null
  if (names.length === 1) return `${names[0]} aparece mais de uma vez nesta lista. Confira o final do número antes de responder.`
  return `Há nomes repetidos nesta lista (${names.join(', ')}). Confira o final do número antes de responder.`
}
