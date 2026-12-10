import { describe, expect, it } from 'vitest'
import { CENTRAL_AUDIT_ACTIONS } from '../../db/admin/central-audit'
import { AUDIT_ACTION_LABEL, auditActionLabel } from './format'

/**
 * Toda ação da auditoria central tem texto na Platform Admin. O compilador já o exige
 * (`Record<CentralAuditAction, string>`); aqui garante-se que o texto é uma frase e não o código,
 * e que uma linha antiga com ação desconhecida continua a mostrar-se.
 */
describe('texto das ações da auditoria central', () => {
  it('cada ação da lista fechada tem uma frase própria', () => {
    for (const action of CENTRAL_AUDIT_ACTIONS) {
      const label = AUDIT_ACTION_LABEL[action]
      expect(label.trim().length, action).toBeGreaterThan(0)
      expect(label, action).not.toBe(action)
    }
    expect(Object.keys(AUDIT_ACTION_LABEL).sort()).toEqual([...CENTRAL_AUDIT_ACTIONS].sort())
  })

  it('uma ação que já não existe mostra o código em vez de falhar', () => {
    expect(auditActionLabel('tenant.create')).toBe('Criou a clínica')
    expect(auditActionLabel('legado.qualquer')).toBe('legado.qualquer')
  })
})
