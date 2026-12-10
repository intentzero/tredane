import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CENTRAL_AUDIT_ACTIONS,
  centralAuditInsert,
  isCentralAuditAction,
} from './central-audit'

const SRC = join(__dirname, '..', '..')
const THIS_MODULE = 'db/admin/central-audit.ts'

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return sourceFiles(p)
    return /\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p) ? [p] : []
  })
}

/**
 * Classe (#1123): uma ação gravada na auditoria central sem texto aparece como código na Platform Admin.
 * A garantia é do compilador — `CentralAuditAction` é a única entrada e o texto é um
 * `Record<CentralAuditAction, string>` — e só vale se ninguém gravar por fora. Este teste fecha a porta:
 * o único INSERT na tabela é o de `central-audit.ts`.
 */
describe('auditoria central: um só caminho de escrita', () => {
  it('nenhum módulo escreve na central_audit_events por conta própria', () => {
    const outside = sourceFiles(SRC)
      .filter((file) => relative(SRC, file) !== THIS_MODULE)
      .filter((file) => /INSERT\s+(?:OR\s+\w+\s+)?INTO\s+central_audit_events/i.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file))
    expect(outside).toEqual([])
  })

  it('a lista fechada não tem repetidos e só aceita o que lá está', () => {
    expect(new Set(CENTRAL_AUDIT_ACTIONS).size).toBe(CENTRAL_AUDIT_ACTIONS.length)
    expect(isCentralAuditAction('tenant.create')).toBe(true)
    expect(isCentralAuditAction('tenant.novo')).toBe(false)
  })

  it('o INSERT grava as onze colunas pela ordem, com nulos onde não há valor', () => {
    const { sql, params } = centralAuditInsert({
      id: 'aud_1',
      occurredAt: 10,
      actorClerkUserId: 'user_a',
      action: 'review.sample.read',
      objectType: 'review_sample',
      outcome: 'success',
    })
    expect(sql).toMatch(/INSERT INTO central_audit_events/)
    expect((sql.match(/\?/g) ?? []).length).toBe(11)
    expect(params).toEqual(['aud_1', 10, 'user_a', null, null, 'review.sample.read', 'review_sample', null, 'success', null, null])
  })
})
