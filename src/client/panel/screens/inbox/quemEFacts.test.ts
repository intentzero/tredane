import { describe, expect, it } from 'vitest'
import type { InboxContactDetail } from '../../api'
import { quemEFacts, quemESubtitle } from './quemEFacts'

/** DEC-354 — o que «Quem é» diz. Datas fictícias, fuso da clínica. */

const TZ = 'America/Sao_Paulo'
// Quarta, 16/12/2026, 12h em São Paulo.
const NOW = Date.UTC(2026, 11, 16, 15, 0)

function info(over: Partial<InboxContactDetail> = {}): InboxContactDetail {
  return {
    contact: { id: 'ctc_1', waId: '5511999000111', displayName: 'Marina Fictícia', createdAt: 0, blockedAt: null },
    conversations: [],
    appointments: { upcoming: [], past: [] },
    ...over,
  } as unknown as InboxContactDetail
}

function appt(startsAt: number, serviceName: string, status: 'confirmed' | 'cancelled' = 'confirmed') {
  return { id: `a_${startsAt}`, serviceName, startsAt, endsAt: startsAt + 3_600_000, status }
}

describe('quemESubtitle', () => {
  it('junta o nome de tratamento e o final do número', () => {
    expect(quemESubtitle('Mari', '5511999000111')).toBe('Prefere «Mari» · ••0111')
    expect(quemESubtitle(null, '5511999000111')).toBe('••0111')
    expect(quemESubtitle('  ', '12')).toBeNull()
  })
})

describe('quemEFacts', () => {
  it('sem horários diz «Nenhum marcado» e não inventa última visita nem aniversário', () => {
    expect(quemEFacts(info(), TZ, NOW)).toEqual([{ label: 'Próximo horário', value: 'Nenhum marcado' }])
  })

  it('o próximo é o primeiro confirmado no futuro; cancelado e passado não contam', () => {
    const facts = quemEFacts(
      info({
        appointments: {
          upcoming: [
            appt(Date.UTC(2026, 11, 22, 17, 0), 'Peeling'),
            appt(Date.UTC(2026, 11, 17, 13, 0), 'Cancelado', 'cancelled'),
            appt(Date.UTC(2026, 11, 18, 17, 30), 'Limpeza de pele'),
            appt(NOW - 3_600_000, 'Já foi'),
          ],
          past: [],
        } as never,
      }),
      TZ,
      NOW,
    )
    expect(facts[0]).toEqual({ label: 'Próximo horário', value: 'sex. 18/12 · 14:30 · Limpeza de pele' })
  })

  it('a última visita é a comparecida do perfil, com o procedimento do mesmo horário', () => {
    const at = Date.UTC(2026, 10, 21, 13, 0)
    const facts = quemEFacts(
      info({
        profile: { lastAttendedAt: at } as never,
        appointments: { upcoming: [], past: [appt(at, 'Peeling')] } as never,
      }),
      TZ,
      NOW,
    )
    expect(facts[1]).toEqual({ label: 'Última visita', value: 'Peeling · 21/11' })
    const noName = quemEFacts(info({ profile: { lastAttendedAt: at } as never }), TZ, NOW)
    expect(noName[1]).toEqual({ label: 'Última visita', value: '21/11' })
  })

  it('aniversário em dia e mês, com o «sim» ou o «não» às ofertas', () => {
    const base = { preferredName: null, photo: null, dataDeletionRequestedAt: null }
    const birthday = { day: 2, month: 3, year: 1990, source: 'client' as const, setAt: 0 }
    const yes = quemEFacts(info({ details: { ...base, birthday, offers: { accepted: true, at: 0 } } }), TZ, NOW)
    expect(yes.at(-1)).toEqual({ label: 'Aniversário', value: '02/03 · aceita ofertas' })
    const no = quemEFacts(info({ details: { ...base, birthday, offers: { accepted: false, at: 0 } } }), TZ, NOW)
    expect(no.at(-1)?.value).toBe('02/03 · não quer ofertas')
    const unknown = quemEFacts(info({ details: { ...base, birthday, offers: null } }), TZ, NOW)
    expect(unknown.at(-1)?.value).toBe('02/03')
  })

  it('nunca diz dinheiro, mesmo com gasto no perfil', () => {
    const facts = quemEFacts(info({ profile: { lastAttendedAt: null, spentCents: 123_400 } as never }), TZ, NOW)
    expect(JSON.stringify(facts)).not.toMatch(/R\$|1234|gast/i)
  })
})
