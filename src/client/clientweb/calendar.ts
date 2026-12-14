/**
 * DEC-232 «Pôr no calendário», revisto pela DEC-257 (Paulo, 09/12/2026): o evento é gerado na
 * própria página, sem pedido ao servidor, e o formato depende do aparelho — `.ics` no iPhone e no
 * computador, link de modelo do Google Agenda no Android (onde o `.ics` em regra não cria evento).
 * Os dois formatos saem de `calendarEventFields`: título neutro «Horário na {clínica}» e o serviço
 * só na descrição (o link do Google leva o título ao Google). Nenhum dado da cliente.
 *
 * DEC-320 (5) (Paulo, 14/12/2026): o `.ics` leva um lembrete 2 h antes (VALARM). O link do Google
 * Agenda não aceita lembrete: lá vale o lembrete padrão da própria agenda da cliente.
 * DEC-320 (4): com a morada lida do link do mapa, o local é «clínica, morada».
 */
import type { ClientWebAppointment } from './api'

function utcStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** RFC 5545: escapa `\`, `;`, `,` e quebras de linha nos valores de texto. */
function escapeText(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

/** Linhas acima de 75 octetos dobram com CRLF + espaço (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line)
  if (bytes.length <= 75) return line
  const out: string[] = []
  let current = ''
  let size = 0
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length
    if (size + n > (out.length === 0 ? 75 : 74)) {
      out.push(current)
      current = ''
      size = 0
    }
    current += ch
    size += n
  }
  out.push(current)
  return out.join('\r\n ')
}

type CalendarAppointment = Pick<ClientWebAppointment, 'id' | 'serviceName' | 'startsAt' | 'endsAt' | 'professionalName'>

/** Onde fica a clínica: o link do mapa e, quando se lê dele, a morada (DEC-320 (4)). */
export type CalendarPlace = string | null | undefined | { url: string | null | undefined; address?: string | null }

function placeOf(p: CalendarPlace): { url: string | null | undefined; address: string | null } {
  if (p != null && typeof p === 'object') return { url: p.url, address: p.address?.trim() || null }
  return { url: p, address: null }
}

/** DEC-320 (5): minutos antes do início em que o `.ics` lembra. */
export const ICS_REMINDER_MINUTES = 120

export type CalendarEventFields = {
  title: string
  description: string
  location: string
  url: string | null
}

/** Campos comuns aos dois formatos (DEC-257): uma só fonte para o `.ics` e para o Google Agenda. */
export function calendarEventFields(
  a: CalendarAppointment,
  clinicName: string,
  place: CalendarPlace,
): CalendarEventFields {
  const { url: locationUrl, address } = placeOf(place)
  const url = locationUrl?.trim().startsWith('https://') ? locationUrl.trim() : null
  const service = a.serviceName.trim()
  const description = [
    service ? `${service}${a.professionalName ? ` com ${a.professionalName}` : ''}.` : '',
    url ? `Como chegar: ${url}` : '',
  ]
    .filter(Boolean)
    .join(' ')
  return { title: `Horário na ${clinicName}`, description, location: address ? `${clinicName}, ${address}` : clinicName, url }
}

export function buildAppointmentIcs(
  a: CalendarAppointment,
  clinicName: string,
  locationUrl: CalendarPlace,
  now: number = Date.now(),
): string {
  const { title, description, location, url } = calendarEventFields(a, clinicName, locationUrl)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Tredane//Pagina da cliente//PT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${a.id}@tredane`,
    `DTSTAMP:${utcStamp(now)}`,
    `DTSTART:${utcStamp(a.startsAt)}`,
    `DTEND:${utcStamp(a.endsAt)}`,
    `SUMMARY:${escapeText(title)}`,
    `LOCATION:${escapeText(location)}`,
    ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []),
    ...(url ? [`URL:${url}`] : []),
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText(title)}`,
    `TRIGGER:-PT${ICS_REMINDER_MINUTES / 60}H`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** Descarrega o `.ics`; o celular abre-o no calendário. */
export function downloadAppointmentIcs(ics: string): void {
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = 'marcacao.ics'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

/** Link de modelo do Google Agenda com os mesmos campos do `.ics` (DEC-257). */
export function buildGoogleCalendarUrl(
  a: CalendarAppointment,
  clinicName: string,
  locationUrl: CalendarPlace,
): string {
  const { title, description, location } = calendarEventFields(a, clinicName, locationUrl)
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${utcStamp(a.startsAt)}/${utcStamp(a.endsAt)}`,
    location,
  })
  if (description) params.set('details', description)
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

export type CalendarTarget = 'ics' | 'google'

/**
 * DEC-257: Android abre o Google Agenda; tudo o resto (iPhone, iPad, computador, agente
 * desconhecido) recebe o `.ics`, que é o formato padrão.
 */
export function calendarTargetFor(userAgent: string | null | undefined): CalendarTarget {
  return /\bAndroid\b/i.test(userAgent ?? '') ? 'google' : 'ics'
}

/** Ação do botão «Pôr no calendário»: escolhe o formato pelo aparelho. */
export function addAppointmentToCalendar(
  a: CalendarAppointment,
  clinicName: string,
  locationUrl: CalendarPlace,
  userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
): CalendarTarget {
  const target = calendarTargetFor(userAgent)
  if (target === 'google') {
    window.open(buildGoogleCalendarUrl(a, clinicName, locationUrl), '_blank', 'noopener,noreferrer')
  } else {
    downloadAppointmentIcs(buildAppointmentIcs(a, clinicName, locationUrl))
  }
  return target
}
