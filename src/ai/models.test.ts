import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLE_MODELS } from './roles'
import { AI_MODELS, UnknownModelError, bareModelId, findModel, requireModel } from './models'

describe('registo de modelos (ADR-0021, passo 1)', () => {
  it('todo modelo por omissão dos papéis está no registo e pode servir produção', () => {
    for (const [role, id] of Object.entries(DEFAULT_ROLE_MODELS)) {
      expect(findModel(id), role).not.toBeNull()
      expect(requireModel(id).status, role).toBe('producao')
    }
  })

  it('identificadores únicos', () => {
    expect(new Set(AI_MODELS.map((m) => m.id)).size).toBe(AI_MODELS.length)
  })

  it('o registo não guarda preços: o preço vive só na tabela do admin (DEC-269, DEC-271 revista)', () => {
    for (const m of AI_MODELS) {
      expect(Object.keys(m).sort(), m.id).toEqual(['capabilities', 'id', 'status', 'vendor'])
    }
  })

  it('identificador fora do registo é erro', () => {
    expect(findModel('gpt-qualquer')).toBeNull()
    expect(() => requireModel('gpt-qualquer')).toThrow(UnknownModelError)
  })

  it('aceita o prefixo de fornecedor das inspeções', () => {
    expect(bareModelId('anthropic/claude-haiku-5-5')).toBe('claude-haiku-5-5')
    expect(bareModelId('synthetic/claude-sonnet-5-5')).toBe('claude-sonnet-5-5')
    expect(requireModel('anthropic/claude-haiku-5-5').id).toBe('claude-haiku-5-5')
  })
})
