import { describe, expect, it } from 'vitest'
import { buildAppointmentIcs } from './calendar'

const APT = {
  id: 'apt-1',
  serviceName: 'Limpeza de pele',
  startsAt: Date.UTC(2026, 10, 25, 17, 15),
  endsAt: Date.UTC(2026, 10, 25, 18, 0),
  professionalName: 'Gi',
}

describe('«Pôr no calendário» (DEC-231)', () => {
  it('gera um evento com serviço, hora em UTC, profissional, clínica e link de Como chegar', () => {
    const ics = buildAppointmentIcs(APT, 'Clínica Aurora', 'https://maps.app.goo.gl/clinica-teste', Date.UTC(2026, 10, 20, 12, 0))
    const lines = ics.split('\r\n')
    expect(lines[0]).toBe('BEGIN:VCALENDAR')
    expect(lines).toContain('UID:apt-1@tredane')
    expect(lines).toContain('DTSTART:20261125T171500Z')
    expect(lines).toContain('DTEND:20261125T180000Z')
    expect(lines).toContain('DTSTAMP:20261120T120000Z')
    expect(lines).toContain('SUMMARY:Limpeza de pele · Clínica Aurora')
    expect(lines).toContain('LOCATION:Clínica Aurora')
    expect(lines).toContain('URL:https://maps.app.goo.gl/clinica-teste')
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    // Sem lembrete e sem dados da cliente.
    expect(ics).not.toMatch(/VALARM|ATTENDEE|ORGANIZER|Marina/)
  })

  it('escapa vírgulas e ponto e vírgula e ignora link que não é https', () => {
    const ics = buildAppointmentIcs({ ...APT, serviceName: 'Laser; axilas, virilha' }, 'Clínica, Centro', 'http://exemplo.test', 0)
    expect(ics).toContain(String.raw`SUMMARY:Laser\; axilas\, virilha · Clínica\, Centro`)
    expect(ics).not.toContain('URL:')
    expect(ics).not.toContain('Como chegar')
  })

  it('dobra linhas longas a 75 octetos', () => {
    const ics = buildAppointmentIcs({ ...APT, serviceName: 'Depilação a laser '.repeat(8) }, 'Clínica Aurora', null, 0)
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
  })
})
