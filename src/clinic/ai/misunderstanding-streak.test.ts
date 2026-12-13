import { describe, expect, it } from 'vitest'
import {
  CONSECUTIVE_MISUNDERSTANDING_THRESHOLD,
  shouldEscalateAfterMisunderstanding,
} from './misunderstanding-streak'

describe('misunderstanding streak (fundador 15/11/2026)', () => {
  it('limiar aprovado = 2', () => {
    expect(CONSECUTIVE_MISUNDERSTANDING_THRESHOLD).toBe(2)
  })

  it('escala no limiar', () => {
    expect(shouldEscalateAfterMisunderstanding(1)).toBe(false)
    expect(shouldEscalateAfterMisunderstanding(2)).toBe(true)
  })
})