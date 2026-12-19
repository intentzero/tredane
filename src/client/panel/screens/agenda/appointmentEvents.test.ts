/**
 * Classe: um campo do registo de alterações do horário chega cru à tela
 * (staging, 18/12/2026: «confirmed», «contact:web», o id de quem fez, o código do motivo).
 *
 * Prova sobre todos os valores conhecidos, não só sobre o caso visto: toda operação, todo
 * autor que escreve registos e todo motivo da lista dão texto sem código; um código
 * desconhecido não aparece; o id de uma pessoa nunca aparece; a folha usa este caminho.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APPOINTMENT_CHANGE_REASONS } from '../../../../clinic/constants'
import { CLIENT_WEB_ACTOR } from '../../../../clinic/scheduling/novelties'
import { appointmentEventLine, eventReasonText, type AppointmentEvent } from './appointmentEvents'

const TZ = 'America/Sao_Paulo'
/** «Agora» fixo: 18/12/2026 10:00 em São Paulo; o registo é de ontem, 17/12 às 14:30. */
const NOW = Date.UTC(2026, 11, 18, 13, 0)
const OPERATIONS: AppointmentEvent['operation'][] = ['confirmed', 'cancelled', 'rescheduled']
const ACTORS = [
  null,
  CLIENT_WEB_ACTOR,
  'system:pix_webhook',
  'system:ai-autobook',
  'user_2abcDEFghiJKL',
  'synthetic:bruno',
]
const staff = (id: string | null | undefined, _stored: unknown, fallback: string) =>
  id === 'user_2abcDEFghiJKL' ? 'Ana Fictícia' : fallback

const ev = (over: Partial<AppointmentEvent>): AppointmentEvent => ({
  id: 'aptevt_1',
  operation: 'confirmed',
  actorId: null,
  reason: null,
  previousJson: null,
  newJson: null,
  occurredAt: Date.UTC(2026, 11, 17, 17, 30),
  ...over,
})

/** Nada que pareça um código: sem «_», sem «:», sem palavras inglesas das operações. */
function looksRaw(text: string): boolean {
  return /[_:](?!\d)|\b(confirmed|cancelled|rescheduled|contact|system|user)\b/.test(text)
}

describe('appointmentEventLine', () => {
  it('toda operação × autor × motivo dá texto legível, sem código nem id', () => {
    for (const operation of OPERATIONS)
      for (const actorId of ACTORS)
        for (const reason of [null, ...APPOINTMENT_CHANGE_REASONS]) {
          const { title, meta } = appointmentEventLine(ev({ operation, actorId, reason }), staff, TZ, NOW)
          const shown = `${title} · ${meta}`
          expect(looksRaw(shown), shown).toBe(false)
          if (actorId) expect(shown).not.toContain(actorId)
        }
  })

  it('diz quem fez e quando, na hora da clínica', () => {
    expect(appointmentEventLine(ev({ actorId: CLIENT_WEB_ACTOR }), staff, TZ, NOW)).toEqual({
      title: 'Marcado pelo cliente na página',
      meta: 'Ontem · 14:30',
    })
    expect(
      appointmentEventLine(
        ev({ operation: 'rescheduled', actorId: 'user_2abcDEFghiJKL', reason: 'contato_remarcou' }),
        staff,
        TZ,
        NOW,
      ),
    ).toEqual({ title: 'Remarcado por Ana Fictícia', meta: 'Cliente remarcou · Ontem · 14:30' })
    expect(appointmentEventLine(ev({ actorId: 'system:pix_webhook' }), staff, TZ, NOW).title).toBe(
      'Marcado depois do pagamento do sinal',
    )
    expect(appointmentEventLine(ev({ actorId: 'synthetic:bruno' }), staff, TZ, NOW).title).toBe(
      'Marcado por alguém da equipe',
    )
  })
})

describe('eventReasonText', () => {
  it('código conhecido pelo nome, desconhecido não aparece, texto do servidor passa', () => {
    expect(eventReasonText('nao_compareceu')).toBe('Não compareceu')
    expect(eventReasonText('motivo_novo')).toBeNull()
    expect(eventReasonText('Remanejado ao desativar Sala 2')).toBe('Remanejado ao desativar Sala 2')
    expect(eventReasonText('  ')).toBeNull()
  })
})

describe('a folha do horário', () => {
  it('desenha os registos só por appointmentEventLine', () => {
    const src = readFileSync(join(__dirname, 'CompromissoScreen.tsx'), 'utf8')
    expect(src).toContain('appointmentEventLine(e, staffLabel, timezone)')
    expect(src).not.toMatch(/\be\.(operation|actorId|reason)\b/)
  })
})
