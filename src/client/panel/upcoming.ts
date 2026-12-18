/**
 * «Próximo» é só o que ainda não começou, contado no relógio da tela, não no da resposta.
 *
 * O servidor já separa futuros e passados (`starts_at > now`) no momento do pedido, mas o
 * painel fica aberto (áreas guardadas em `<Activity>`, abas de um dia para o outro) e o
 * Acompanhar mostrava o horário ligado ao ciclo como «Próximo compromisso» mesmo passado
 * (revisão do desktop, 17/12/2026). Toda etiqueta «Próximo», «Volta» ou «Próximo horário»
 * escolhe o horário por aqui; o que já começou é «Último» ou nada.
 */

/** O horário ainda não começou. */
export function isUpcoming(startsAt: number | null | undefined, nowMs: number): startsAt is number {
  return startsAt != null && startsAt > nowMs
}

/** Os horários confirmados que ainda não começaram, do mais cedo ao mais tarde. */
export function upcomingOnly<T extends { startsAt: number; status?: string }>(
  items: readonly T[],
  nowMs: number,
): T[] {
  return items
    .filter((a) => isUpcoming(a.startsAt, nowMs) && (a.status === undefined || a.status === 'confirmed'))
    .sort((a, b) => a.startsAt - b.startsAt)
}

/** O próximo horário confirmado, ou nada se todos já começaram. */
export function nextUpcoming<T extends { startsAt: number; status?: string }>(
  items: readonly T[],
  nowMs: number,
): T | null {
  return upcomingOnly(items, nowMs)[0] ?? null
}

/**
 * Reparte a agenda de um contato pelo relógio da tela: o que o servidor mandou como futuro e
 * já começou passa para o passado (mais recente primeiro), como o servidor faria agora.
 */
export function splitByNow<T extends { startsAt: number; status?: string }>(
  upcoming: readonly T[],
  past: readonly T[],
  nowMs: number,
): { upcoming: T[]; past: T[] } {
  const still = upcomingOnly(upcoming, nowMs)
  const started = upcoming.filter((a) => !still.includes(a))
  if (started.length === 0) return { upcoming: still, past: [...past] }
  return { upcoming: still, past: [...started, ...past].sort((a, b) => b.startsAt - a.startsAt) }
}
