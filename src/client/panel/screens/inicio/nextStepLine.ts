import { formatTime } from '../../format/dates'

/**
 * A frase do Início que diz o que fazer agora (DEC-382, Proposto nos textos).
 *
 * Uma só resposta, por esta ordem: quem espera por alguém, o horário em curso, o próximo
 * horário de hoje, nada a fazer. Com a clínica por preparar não há frase: o cartão «Prepare a
 * clínica para atender» já é a resposta, e a frase só o repetia. Não repete os números dos cartões: aponta
 * para o primeiro deles, e leva lá: à fila do Início ou à Agenda de hoje (Paulo, 18/12/2026). Sem os dados carregados não há frase (`null`), para não dizer «tudo
 * em dia» antes de saber.
 */
export type NextStepInput = {
  /** `null` enquanto a configuração não chegou ou para quem não é a responsável. */
  setupIncomplete: boolean | null
  /** `null` enquanto o resumo não chegou. */
  queueTotal: number | null
  /** Horários confirmados de hoje; `null` enquanto a agenda não chegou. */
  appointments: readonly { startsAt: number; endsAt: number }[] | null
  now: number
  timeZone: string
}

/** Para onde a frase leva: a fila do Início, a Agenda de hoje, ou a lado nenhum. */
export type NextStep = { text: string; target: 'fila' | 'agenda' | null }

export function nextStepLine(input: NextStepInput): NextStep | null {
  const { setupIncomplete, queueTotal, appointments, now, timeZone } = input
  if (setupIncomplete) return null
  if (queueTotal === null || appointments === null) return null
  if (queueTotal === 1) return { text: '1 pessoa precisa de você agora.', target: 'fila' }
  if (queueTotal > 1) return { text: `${queueTotal} pessoas precisam de você agora.`, target: 'fila' }
  const ahead = appointments.filter((a) => a.endsAt > now).sort((a, b) => a.startsAt - b.startsAt)
  const current = ahead.find((a) => a.startsAt <= now)
  if (current) return { text: `Atendimento em curso até ${formatTime(current.endsAt, timeZone)}.`, target: 'agenda' }
  const next = ahead[0]
  if (next) {
    return {
      text: `Ninguém espera por você. Próximo horário às ${formatTime(next.startsAt, timeZone)}.`,
      target: 'agenda',
    }
  }
  return {
    text:
      appointments.length > 0
        ? 'Ninguém espera por você e os horários de hoje já passaram.'
        : 'Ninguém espera por você e não há horários hoje.',
    target: null,
  }
}
