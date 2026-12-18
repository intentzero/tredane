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
 * Como a frase chama o contato: o primeiro nome, ou, sem nome, o final do número («••4321»),
 * nunca um pedaço do telefone («+55»). Toda frase do painel que põe o contato no meio usa isto.
 */
export function contactCallName(label: string | null | undefined, address: string | null | undefined): string {
  return firstNameOf(label) ?? phoneTail(address) ?? 'o contato'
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

export type VisitHintInput = {
  nextVisit?: { startsAt: number; serviceName: string } | null
  lastVisit?: { startsAt: number; serviceName: string } | null
}

function civilDay(ms: number, timeZone: string): string {
  // en-CA dá AAAA-MM-DD: comparar dias no fuso da clínica (DEC-008).
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(ms),
  )
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000)
}

/** «14h» ou «14h30». */
export function hourLabel(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms))
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00'
  return m === '00' ? `${h}h` : `${h}h${m}`
}

export function dayMonth(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone, day: '2-digit', month: '2-digit' }).format(new Date(ms))
}

/**
 * DEC-349 (REQ-133, M-130): a linha da conversa diz o próximo horário («Qui 14h · Limpeza de pele»)
 * ou, sem ele, o último procedimento («Última: Drenagem · 02/12»). `null` sem horários.
 */
export function visitHint(
  c: VisitHintInput,
  timeZone: string,
  nowMs: number,
): { text: string; next: boolean } | null {
  if (c.nextVisit) {
    const { startsAt, serviceName } = c.nextVisit
    const diff = dayDiff(civilDay(startsAt, timeZone), civilDay(nowMs, timeZone))
    const day =
      diff <= 0
        ? 'Hoje'
        : diff === 1
          ? 'Amanhã'
          : diff < 7
            ? (() => {
                const w = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'short' })
                  .format(new Date(startsAt))
                  .replace('.', '')
                return w.charAt(0).toUpperCase() + w.slice(1)
              })()
            : dayMonth(startsAt, timeZone)
    return { text: `${day} ${hourLabel(startsAt, timeZone)} · ${serviceName}`, next: true }
  }
  if (c.lastVisit) {
    return {
      text: `Última: ${c.lastVisit.serviceName} · ${dayMonth(c.lastVisit.startsAt, timeZone)}`,
      next: false,
    }
  }
  return null
}
