import { describe, expect, it, vi } from 'vitest'
import {
  addAppointmentToCalendar,
  buildAppointmentIcs,
  buildGoogleCalendarUrl,
  calendarTargetFor,
  isIosOutsideSafari,
} from './calendar'

const APT = {
  id: 'apt-1',
  serviceName: 'Limpeza de pele',
  startsAt: Date.UTC(2026, 10, 25, 17, 15),
  endsAt: Date.UTC(2026, 10, 25, 18, 0),
  professionalName: 'Gi',
}

describe('«Pôr no calendário» (DEC-232, DEC-257)', () => {
  it('gera um evento com serviço, hora em UTC, profissional, clínica e link de Como chegar', () => {
    const ics = buildAppointmentIcs(APT, 'Clínica Aurora', 'https://maps.app.goo.gl/clinica-teste', Date.UTC(2026, 10, 20, 12, 0))
    const lines = ics.split('\r\n')
    expect(lines[0]).toBe('BEGIN:VCALENDAR')
    expect(lines).toContain('UID:apt-1@tredane')
    expect(lines).toContain('DTSTART:20261125T171500Z')
    expect(lines).toContain('DTEND:20261125T180000Z')
    expect(lines).toContain('DTSTAMP:20261120T120000Z')
    // DEC-257: título neutro; o serviço vai só na descrição.
    expect(lines).toContain('SUMMARY:Horário na Clínica Aurora')
    expect(ics).not.toMatch(/SUMMARY:[^\r]*Limpeza/)
    expect(ics.replace(/\r\n /g, '')).toContain('DESCRIPTION:Limpeza de pele com Gi. Como chegar: https://maps.app.goo.gl/clinica-teste')
    expect(lines).toContain('LOCATION:Clínica Aurora')
    expect(lines).toContain('URL:https://maps.app.goo.gl/clinica-teste')
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    // DEC-323 (5): um lembrete, 2 h antes; nenhum dado do cliente.
    expect(lines).toContain('BEGIN:VALARM')
    expect(lines).toContain('TRIGGER:-PT2H')
    expect(lines).toContain('ACTION:DISPLAY')
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(1)
    expect(ics).not.toMatch(/ATTENDEE|ORGANIZER|Marina/)
  })

  it('DEC-323 (4): com a morada lida do mapa, o local é «clínica, morada»', () => {
    const ics = buildAppointmentIcs(
      APT,
      'Clínica Aurora',
      { url: 'https://maps.app.goo.gl/clinica-teste', address: 'Rua Exemplo 100, São Paulo' },
      Date.UTC(2026, 10, 20, 12),
    )
    expect(ics.replace(/\r\n /g, '')).toContain('LOCATION:Clínica Aurora\\, Rua Exemplo 100\\, São Paulo')
  })

  it('escapa vírgulas e ponto e vírgula e ignora link que não é https', () => {
    const ics = buildAppointmentIcs({ ...APT, serviceName: 'Laser; axilas, virilha' }, 'Clínica, Centro', 'http://exemplo.test', 0)
    expect(ics).toContain(String.raw`SUMMARY:Horário na Clínica\, Centro`)
    expect(ics.replace(/\r\n /g, '')).toContain(String.raw`DESCRIPTION:Laser\; axilas\, virilha com Gi.`)
    expect(ics).not.toContain('URL:')
    expect(ics).not.toContain('Como chegar')
  })

  it('dobra linhas longas a 75 octetos', () => {
    const ics = buildAppointmentIcs({ ...APT, serviceName: 'Depilação a laser '.repeat(8) }, 'Clínica Aurora', null, 0)
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
  })
})

const UA = {
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidWhatsAppWebView:
    'Mozilla/5.0 (Linux; Android 13; moto g54 5G Build/T1TDS33; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
  androidTablet:
    'Mozilla/5.0 (Linux; Android 12; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iphoneFirefox:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
  iphoneEdge:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.0.2903.68 Mobile/15E148 Safari/605.1.15',
  iphoneGoogleApp:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/343.0.695551749 Mobile/15E148 Safari/604.1',
  iphoneInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,2; iOS 18_1; pt_BR; pt; scale=3.00; 1179x2556)',
  iphoneWhatsApp:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2.1 Mobile/15E148 Safari/604.1 [WAiOS/2.26.48]',
  iphoneFacebook:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0.49.106;FBBV/671234567;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.1;FBSS/3;FBCR/;FBID/phone;FBLC/pt_BR;FBOP/5]',
  iphoneUnknownApp:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1 AppQualquer/1.0',
  iphoneWebView: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  ipadSafari:
    'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipadChrome:
    'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  ipadDesktopMode:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  windowsChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
}

describe('formato pelo navegador (DEC-257, revista a 15/12/2026)', () => {
  // No iOS só o Safari entrega o `.ics` ao Calendário; os outros navegadores e as apps ignoram-no.
  it.each([
    ['androidChrome', 'google'],
    ['androidWhatsAppWebView', 'google'],
    ['androidTablet', 'google'],
    ['iphoneSafari', 'ics'],
    ['ipadSafari', 'ics'],
    ['iphoneChrome', 'google'],
    ['iphoneFirefox', 'google'],
    ['iphoneEdge', 'google'],
    ['iphoneGoogleApp', 'google'],
    ['iphoneInstagram', 'google'],
    ['iphoneWhatsApp', 'google'],
    ['iphoneFacebook', 'google'],
    ['iphoneUnknownApp', 'google'],
    ['iphoneWebView', 'google'],
    ['ipadChrome', 'google'],
    ['macSafari', 'ics'],
    ['ipadDesktopMode', 'ics'],
    ['windowsChrome', 'ics'],
    ['linuxFirefox', 'ics'],
  ] as const)('%s → %s', (ua, expected) => {
    expect(calendarTargetFor(UA[ua])).toBe(expected)
  })

  it('a dica do Safari aparece só no iOS fora do Safari', () => {
    const outside = [
      'iphoneChrome',
      'iphoneFirefox',
      'iphoneEdge',
      'iphoneGoogleApp',
      'iphoneInstagram',
      'iphoneWhatsApp',
      'iphoneFacebook',
      'iphoneUnknownApp',
      'iphoneWebView',
      'ipadChrome',
    ] as const
    for (const k of Object.keys(UA) as Array<keyof typeof UA>) {
      expect(isIosOutsideSafari(UA[k]), k).toBe((outside as readonly string[]).includes(k))
    }
    for (const ua of ['', null, undefined]) expect(isIosOutsideSafari(ua)).toBe(false)
  })

  it.each(['iphoneChrome', 'iphoneWhatsApp'] as const)(
    '%s: abre o Google Agenda no mesmo separador e não descarrega o .ics',
    (ua) => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null)
      const navigate = vi.fn()
      const createObjectURL = vi.fn(() => 'blob:x')
      const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL }
      Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
      expect(addAppointmentToCalendar(APT, 'Clínica Aurora', null, UA[ua], navigate)).toBe('google')
      // Os navegadores dentro de apps ignoram `window.open`: navega-se no mesmo separador.
      expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/calendar\.google\.com\//))
      expect(open).not.toHaveBeenCalled()
      expect(createObjectURL).not.toHaveBeenCalled()
      Object.assign(URL, original)
      open.mockRestore()
    },
  )

  it('agente vazio ou desconhecido recebe o .ics', () => {
    for (const ua of ['', null, undefined, 'curl/8.0', 'Androidish/1.0']) expect(calendarTargetFor(ua)).toBe('ics')
  })

  it('o link do Google Agenda leva os mesmos campos do .ics, com título neutro', () => {
    const url = new URL(buildGoogleCalendarUrl(APT, 'Clínica Aurora', 'https://maps.app.goo.gl/clinica-teste'))
    expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render')
    expect(url.searchParams.get('action')).toBe('TEMPLATE')
    expect(url.searchParams.get('text')).toBe('Horário na Clínica Aurora')
    expect(url.searchParams.get('dates')).toBe('20261125T171500Z/20261125T180000Z')
    expect(url.searchParams.get('location')).toBe('Clínica Aurora')
    expect(url.searchParams.get('details')).toBe('Limpeza de pele com Gi. Como chegar: https://maps.app.goo.gl/clinica-teste')
    expect(url.searchParams.get('text')).not.toContain('Limpeza')
  })

  it('o link do Google Agenda ignora local que não é https', () => {
    const url = new URL(buildGoogleCalendarUrl(APT, 'Clínica Aurora', 'http://exemplo.test'))
    expect(url.searchParams.get('details')).toBe('Limpeza de pele com Gi.')
  })

  it('no Android abre o Google Agenda no mesmo separador, sem descarregar ficheiro', () => {
    const navigate = vi.fn()
    const createObjectURL = vi.fn(() => 'blob:x')
    const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL }
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    expect(addAppointmentToCalendar(APT, 'Clínica Aurora', null, UA.androidChrome, navigate)).toBe('google')
    expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/calendar\.google\.com\//))
    expect(createObjectURL).not.toHaveBeenCalled()
    Object.assign(URL, original)
  })

  it('no iPhone descarrega o .ics e não abre o Google', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const createObjectURL = vi.fn(() => 'blob:x')
    const revokeObjectURL = vi.fn()
    const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL }
    Object.assign(URL, { createObjectURL, revokeObjectURL })
    const navigate = vi.fn()
    expect(addAppointmentToCalendar(APT, 'Clínica Aurora', null, UA.iphoneSafari, navigate)).toBe('ics')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(open).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    Object.assign(URL, original)
    open.mockRestore()
  })
})
