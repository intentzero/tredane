/** Formatação local para Agenda / Agendar (#35). */
import {
  APPOINTMENT_CHANGE_REASON_LABELS,
  type AppointmentChangeReason,
} from '../../../../clinic/constants'
import { isMissedAppointment } from '../../../../clinic/scheduling/outcome'

/**
 * Nome do motivo de cancelamento ou remarcação para a tela («Contato desistiu»).
 * É o único caminho do código (`contato_desistiu`) até ao texto: um código que a tabela
 * não conhece não aparece (devolve `null`), em vez de chegar cru à pessoa.
 * `changeReason.test.ts` recusa ler `.changeReason` no painel para mostrar sem passar aqui.
 */
export function changeReasonLabel(code: string | null | undefined): string | null {
  if (!code || !Object.hasOwn(APPOINTMENT_CHANGE_REASON_LABELS, code)) return null
  return APPOINTMENT_CHANGE_REASON_LABELS[code as AppointmentChangeReason]
}

export function formatSlotTime(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(ms))
}

export function formatDayLabel(isoDate: string, timeZone: string): {
  weekday: string
  day: string
} {
  const [y, m, d] = isoDate.split('-').map(Number)
  // Meio-dia UTC evita virada ao formatar só a data civil.
  const probe = Date.UTC(y!, m! - 1, d!, 15, 0, 0)
  const weekday = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    weekday: 'short',
  })
    .format(new Date(probe))
    .replace('.', '')
  const day = String(d).padStart(2, '0')
  return { weekday, day }
}

function civilProbe(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d!, 15, 0, 0))
}

/** «Terça, 27 de outubro» — data civil por extenso, sem o «-feira». */
export function formatLongDate(isoDate: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).formatToParts(civilProbe(isoDate))
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? ''
  const weekday = get('weekday').replace(/-feira$/, '')
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${get('day')} de ${get('month')}`
}

/** «qui, 12 nov» — data curta para o topo da Agenda no celular (DEC-170). */
export function formatShortDate(isoDate: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).formatToParts(civilProbe(isoDate))
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    (parts.find((p) => p.type === type)?.value ?? '').replace('.', '')
  return `${get('weekday')}, ${get('day')} ${get('month')}`
}

/**
 * «12–18 dez» ou «29 dez – 4 jan» — a semana no topo da Agenda no celular, na mesma
 * medida curta do Dia («sáb, 12 dez»), para caber ao lado de Dia · Semana sem cortar.
 */
export function formatShortDateRange(startIso: string, endIso: string, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat('pt-BR', { timeZone, day: 'numeric', month: 'short' })
  const part = (iso: string) => {
    const parts = fmt.formatToParts(civilProbe(iso))
    const get = (type: Intl.DateTimeFormatPartTypes) =>
      (parts.find((p) => p.type === type)?.value ?? '').replace('.', '')
    return { day: get('day'), month: get('month') }
  }
  const a = part(startIso)
  const b = part(endIso)
  return a.month === b.month ? `${a.day}–${b.day} ${b.month}` : `${a.day} ${a.month} – ${b.day} ${b.month}`
}

/** «26 de outubro – 1 de novembro» para o intervalo da semana. */
export function formatDateRange(
  startIso: string,
  endIso: string,
  timeZone: string,
): string {
  const fmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: 'numeric',
    month: 'long',
  })
  return `${fmt.format(civilProbe(startIso))} – ${fmt.format(civilProbe(endIso))}`
}

/** Dia civil AAAA-MM-DD no fuso dado (ex.: compromisso → Agenda). */
export function civilDateInZone(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms))
}

/** Query/rota de dia civil AAAA-MM-DD. */
export function isCivilDateParam(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

/** Próximos N dias civis a partir de «hoje» no fuso da clínica. */
export function upcomingCivilDates(
  timeZone: string,
  fromMs: number,
  count: number,
): string[] {
  const today = civilDateInZone(fromMs, timeZone)
  const [y, m, d] = today.split('-').map(Number)
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    const dt = new Date(Date.UTC(y!, m! - 1, d! + i))
    const yy = dt.getUTCFullYear()
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
    const dd = String(dt.getUTCDate()).padStart(2, '0')
    out.push(`${yy}-${mm}-${dd}`)
  }
  return out
}

export function reasonLabel(code: string): string {
  switch (code) {
    case 'appointment_conflict':
      return 'Horário ocupado por uma marcação confirmada'
    case 'room_at_capacity':
      return 'Esse horário nesta sala já está cheio.'
    case 'professional_other_room':
      return 'A profissional já está noutra sala nesse horário.'
    case 'room_sex_mismatch':
      return 'Nesse horário a sala está só para um dos públicos.'
    case 'resource_block':
      return 'Bloqueio pontual no recurso'
    case 'outside_weekly_hours':
      return 'Fora do expediente'
    case 'scheduling_not_allowed':
      return 'Agenda da clínica ainda não configurada'
    case 'hold_conflict':
      return 'Ocuparia o bloco reservado de outra paciente'
    case 'past_slot':
      return 'Horário já passou'
    default:
      return code
  }
}

/**
 * Estado do compromisso na folha: o mesmo que o cartão do dia mostra.
 * A falta (cancelamento «não compareceu» ou comparecimento «não veio») vem de
 * `isMissedAppointment`, para a folha não dizer «Confirmado» num horário marcado «Não veio».
 */
export function compromissoStatusLabel(a: {
  status: 'confirmed' | 'cancelled'
  changeReason?: string | null
  attendance?: string | null
}): string {
  if (isMissedAppointment(a)) return 'Não veio'
  return a.status === 'confirmed' ? 'Confirmada' : 'Cancelada'
}
