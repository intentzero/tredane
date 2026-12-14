import { describe, expect, it } from 'vitest'
import { addressFromMapUrl } from './address'

describe('morada lida do link do mapa (DEC-320 (4))', () => {
  it('lê a morada de /maps/place, /maps/search e dos parâmetros q e query', () => {
    expect(addressFromMapUrl('https://www.google.com/maps/place/Rua+das+Flores,+120+-+Centro,+S%C3%A3o+Paulo/@-23.5,-46.6,17z')).toBe(
      'Rua das Flores, 120 - Centro, São Paulo',
    )
    expect(addressFromMapUrl('https://www.google.com.br/maps/search/Av.+Paulista+1000')).toBe('Av. Paulista 1000')
    expect(addressFromMapUrl('https://maps.google.com/?q=Rua+Augusta,+500,+S%C3%A3o+Paulo')).toBe('Rua Augusta, 500, São Paulo')
    expect(addressFromMapUrl('https://www.google.com/maps/search/?api=1&query=Rua%20Oscar%20Freire%2C%20200')).toBe('Rua Oscar Freire, 200')
  })

  it('links curtos, coordenadas, nomes sem morada e outros sítios dão null', () => {
    for (const url of [
      'https://maps.app.goo.gl/AbCdEf123',
      'https://goo.gl/maps/xyz',
      'https://g.page/clinica-aurora',
      'https://www.google.com/maps/@-23.55,-46.63,17z',
      'https://www.google.com/maps?q=-23.55,-46.63',
      'https://www.google.com/maps/place/Cl%C3%ADnica+Aurora/@-23.5,-46.6,17z',
      'https://example.com/maps/place/Rua+X+1',
      'javascript:alert(1)',
      'não é link',
      null,
    ]) {
      expect(addressFromMapUrl(url)).toBeNull()
    }
  })

  it('encurta moradas muito longas', () => {
    const long = 'Rua ' + 'muito '.repeat(40) + 'comprida, 1'
    const got = addressFromMapUrl(`https://www.google.com/maps/search/${encodeURIComponent(long)}`)
    expect(got?.length).toBe(140)
    expect(got?.endsWith('…')).toBe(true)
  })
})
