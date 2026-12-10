import { describe, expect, it } from 'vitest'
import { parseServiceComboInputs } from './combo-input'

describe('parseServiceComboInputs (painel e laboratório)', () => {
  it('aceita a forma do painel e ignora campos que não são do combo', () => {
    expect(
      parseServiceComboInputs([
        { id: 'c1', name: 'Axila + pernas', priceCents: 11000, zoneIds: ['z1', 'z2'], active: false, extra: 1 },
        { name: 'Buço + axila', priceCents: 5000, zoneIds: ['z3', 'z1'] },
      ]),
    ).toEqual([
      { id: 'c1', name: 'Axila + pernas', priceCents: 11000, zoneIds: ['z1', 'z2'], active: false },
      { id: undefined, name: 'Buço + axila', priceCents: 5000, zoneIds: ['z3', 'z1'], active: undefined },
    ])
  })

  it.each([
    ['não é lista', { name: 'x' }, 'invalid_combos'],
    ['item nulo', [null], 'invalid_combos'],
    ['sem nome', [{ priceCents: 1, zoneIds: [] }], 'invalid_combos'],
    ['preço em texto', [{ name: 'x', priceCents: '10', zoneIds: [] }], 'invalid_combo_price'],
    ['zoneIds com número', [{ name: 'x', priceCents: 10, zoneIds: [1] }], 'invalid_combos'],
  ])('recusa %s', (_label, input, code) => {
    expect(() => parseServiceComboInputs(input)).toThrow(expect.objectContaining({ code }))
  })
})
