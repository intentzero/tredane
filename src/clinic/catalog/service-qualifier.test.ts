import { describe, expect, it } from 'vitest'
import { qualifierNotInService } from './service-qualifier'

const svc = (name: string, synonyms: string[] = []) => ({ name, synonyms, zones: [] })

describe('qualificador que o serviço não tem (DEC-246)', () => {
  it('recusa a mesma família com técnica diferente', () => {
    expect(qualifierNotInService('fazem peeling de cristal?', svc('Peeling químico'))).toBe('cristal')
    expect(qualifierNotInService('quanto custa a depilação com cera?', svc('Depilação a laser'))).toBe('cera')
    expect(qualifierNotInService('tem massagem com pedras quentes?', svc('Massagem relaxante'))).toBe('pedra')
  })
  it('aceita nome popular sem palavra da família e o qualificador que o serviço tem', () => {
    expect(qualifierNotInService('Vocês fazem botox?', svc('Toxina botulínica (3 regiões)'))).toBeNull()
    expect(qualifierNotInService('qual o valor da botulina?', svc('Toxina botulínica (3 regiões)'))).toBeNull()
    expect(qualifierNotInService('quanto custa a depilação com laser?', svc('Depilação a laser'))).toBeNull()
    expect(qualifierNotInService('quanto custa o bronze?', svc('Bronzeamento'))).toBeNull()
  })
  it('o sinónimo gravado pela owner conta como do serviço', () => {
    expect(qualifierNotInService('quanto custa o preenchimento de boca?', svc('Preenchimento labial'))).toBe('boca')
    expect(qualifierNotInService('quanto custa o preenchimento de boca?', svc('Preenchimento labial', ['boca']))).toBeNull()
  })
})
