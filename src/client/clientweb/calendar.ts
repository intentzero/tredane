/**
 * DEC-231 «Pôr no calendário»: evento `.ics` gerado na própria página, sem pedido ao servidor.
 * Só leva o que a cliente já vê: serviço, data e hora, profissional, nome da clínica e o link
 * de «Como chegar». Nenhum dado da cliente. Sem lembrete (ponto Em aberto da DEC-231).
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

export function buildAppointmentIcs(
  a: Pick<ClientWebAppointment, 'id' | 'serviceName' | 'startsAt' | 'endsAt' | 'professionalName'>,
  clinicName: string,
  locationUrl: string | null | undefined,
  now: number = Date.now(),
): string {
  const url = locationUrl?.trim().startsWith('https://') ? locationUrl.trim() : null
  const description = [a.professionalName ? `Com ${a.professionalName}.` : '', url ? `Como chegar: ${url}` : '']
    .filter(Boolean)
    .join(' ')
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
    `SUMMARY:${escapeText(`${a.serviceName} · ${clinicName}`)}`,
    `LOCATION:${escapeText(clinicName)}`,
    ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []),
    ...(url ? [`URL:${url}`] : []),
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
