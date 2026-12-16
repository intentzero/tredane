import { describe, expect, it } from 'vitest'
import { CROP_MAX_ZOOM, clampFrame, cropRectOf, initialFrame, panFrame, zoomFrame } from './photoCropFrame'

const V = 240

describe('recorte da foto (DEC-349)', () => {
  it('começa ao centro e cobre a janela: o recorte é o quadrado central', () => {
    const f = initialFrame(V, 1200, 800)
    expect(cropRectOf(f)).toEqual({ sx: 200, sy: 0, side: 800 })
  })

  it('arrastar move o recorte e nunca deixa canto vazio', () => {
    const f = initialFrame(V, 1200, 800)
    // A imagem mostrada tem 360 × 240: há 120 px para os lados e nada para cima.
    expect(cropRectOf(panFrame(f, 60, 0))).toEqual({ sx: 0, sy: 0, side: 800 })
    expect(cropRectOf(panFrame(f, -1000, 0)).sx).toBe(400)
    expect(cropRectOf(panFrame(f, 0, 50)).sy).toBe(0)
  })

  it('o zoom fica entre 1 e o máximo e mantém o ponto escolhido no lugar', () => {
    const f = initialFrame(V, 1000, 1000)
    expect(zoomFrame(f, 0.2).zoom).toBe(1)
    expect(zoomFrame(f, 99).zoom).toBe(CROP_MAX_ZOOM)
    // Ao centro, zoom 2 mostra a metade central.
    expect(cropRectOf(zoomFrame(f, 2))).toEqual({ sx: 250, sy: 250, side: 500 })
    // No canto superior esquerdo, o canto fica fixo.
    expect(cropRectOf(zoomFrame(f, 2, 0, 0))).toEqual({ sx: 0, sy: 0, side: 500 })
  })

  it('qualquer enquadramento dá um quadrado dentro da imagem (propriedade)', () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < 500; i++) {
      const w = 100 + Math.floor(rnd() * 4000)
      const h = 100 + Math.floor(rnd() * 4000)
      let f = initialFrame(V, w, h)
      f = zoomFrame(f, 1 + rnd() * 5, rnd() * V, rnd() * V)
      f = panFrame(f, (rnd() - 0.5) * 2000, (rnd() - 0.5) * 2000)
      f = clampFrame(f)
      const r = cropRectOf(f)
      expect(r.side).toBeGreaterThan(0)
      expect(r.sx).toBeGreaterThanOrEqual(0)
      expect(r.sy).toBeGreaterThanOrEqual(0)
      expect(r.sx + r.side).toBeLessThanOrEqual(w + 1e-6)
      expect(r.sy + r.side).toBeLessThanOrEqual(h + 1e-6)
    }
  })
})
