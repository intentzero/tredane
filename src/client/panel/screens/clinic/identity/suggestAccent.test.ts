import { describe, expect, it } from 'vitest'
import { dominantHue, nearestAccent } from './suggestAccent'

/** Pixels RGBA repetidos. */
function pixels(...runs: Array<[number, number, number, number, number]>): number[] {
  return runs.flatMap(([r, g, b, a, n]) => Array.from({ length: n }, () => [r, g, b, a]).flat())
}

describe('DEC-340 — sugestão do acento pela cor dominante do logotipo', () => {
  it('logotipo verde-água sugere Petróleo; azul, Índigo; roxo, Violeta; rosa ou vinho, Ameixa', () => {
    expect(nearestAccent(dominantHue(pixels([14, 107, 109, 255, 50])))).toBe('petroleo')
    expect(nearestAccent(dominantHue(pixels([40, 80, 200, 255, 50])))).toBe('indigo')
    expect(nearestAccent(dominantHue(pixels([110, 60, 210, 255, 50])))).toBe('violeta')
    expect(nearestAccent(dominantHue(pixels([200, 60, 150, 255, 50])))).toBe('ameixa')
    expect(nearestAccent(dominantHue(pixels([150, 30, 50, 255, 50])))).toBe('ameixa')
  })

  it('ignora fundo branco, transparente e texto preto: conta a cor da marca', () => {
    const logo = pixels([255, 255, 255, 255, 400], [0, 0, 0, 0, 300], [20, 20, 20, 255, 200], [14, 107, 109, 255, 40])
    expect(nearestAccent(dominantHue(logo))).toBe('petroleo')
  })

  it('logotipo só cinzento ou vazio não sugere nada', () => {
    expect(nearestAccent(dominantHue(pixels([128, 128, 128, 255, 50], [255, 255, 255, 255, 50])))).toBeNull()
    expect(nearestAccent(dominantHue([]))).toBeNull()
  })
})
