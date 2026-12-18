/**
 * DEC-354 — o que o cartão «Quem é» diz. Regras puras, lidas da resposta do contato que a
 * conversa já carrega; nada é gravado.
 *
 * Sem dinheiro (DEC-354 (5)): o gasto fica na ficha, só para a responsável (DEC-338).
 */
import type { InboxContactDetail } from '../../api'
import { formatDateTime, formatDayMonth } from '../../format/dates'
import { phoneTail } from './contactIdentity'

export type QuemEFact = { label: string; value: string }

/** «Prefere «Mari» · ••0111»; só o final do número sem nome de tratamento; `null` sem nada. */
export function quemESubtitle(preferredName: string | null | undefined, address: string): string | null {
  const tail = phoneTail(address)
  const prefers = preferredName?.trim() ? `Prefere «${preferredName.trim()}»` : null
  const parts = [prefers, tail].filter((p): p is string => Boolean(p))
  return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * Próximo horário (sempre, «Nenhum marcado» sem ele), última visita (só com uma comparecida) e
 * aniversário (só com data). A última visita é a do perfil (compareceu, DEC-281); o nome do
 * procedimento vem do horário passado com o mesmo início, quando a resposta o traz.
 */
export function quemEFacts(info: InboxContactDetail, timeZone: string, nowMs: number): QuemEFact[] {
  const facts: QuemEFact[] = []
  const next = (info.appointments?.upcoming ?? [])
    .filter((a) => a.status === 'confirmed' && a.startsAt > nowMs)
    .sort((a, b) => a.startsAt - b.startsAt)[0]
  facts.push({
    label: 'Próximo horário',
    value: next
      ? `${formatDateTime(next.startsAt, timeZone, nowMs)} · ${next.serviceName}`
      : 'Nenhum marcado',
  })

  const lastAt = info.profile?.lastAttendedAt ?? null
  if (lastAt != null) {
    const service = (info.appointments?.past ?? []).find((a) => a.startsAt === lastAt)?.serviceName
    facts.push({
      label: 'Última visita',
      value: service
        ? `${service} · ${formatDayMonth(lastAt, timeZone, nowMs)}`
        : formatDayMonth(lastAt, timeZone, nowMs),
    })
  }

  const b = info.details?.birthday ?? null
  if (b) {
    const date = `${String(b.day).padStart(2, '0')}/${String(b.month).padStart(2, '0')}`
    const offers = info.details?.offers ?? null
    const suffix = offers ? (offers.accepted ? ' · aceita ofertas' : ' · não quer ofertas') : ''
    facts.push({ label: 'Aniversário', value: `${date}${suffix}` })
  }
  return facts
}
