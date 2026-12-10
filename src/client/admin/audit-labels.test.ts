import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AUDIT_ACTION_LABEL } from './format'

/**
 * Toda ação gravada na auditoria central (D1 `central_audit_events`) tem de ter texto na Platform Admin;
 * sem ele a atividade recente e a aba Auditoria mostram o código cru (ex.: `clinic.operational_reset`).
 *
 * As ações são gravadas por INSERT direto em vários módulos, por isso este teste lê cada ficheiro que
 * grava nessa tabela e recolhe os literais com forma de ação (`dominio.verbo`). Cada um tem de ter
 * texto em `AUDIT_ACTION_LABEL` ou estar em `NOT_ACTIONS` (permissões, tipos de evento em tempo real,
 * nomes de rota), que é a lista explícita do que aparece nesses ficheiros sem ser ação.
 */
const NOT_ACTIONS = new Set([
  // permissões (src/auth/permissions.ts) verificadas nos mesmos módulos
  'clinic.agenda.read',
  'clinic.config.write',
  'clinic.context.read',
  'clinic.inbox.read',
  'clinic.members.demote_owner',
  'clinic.members.invite_attendant',
  'clinic.members.invite_owner',
  'clinic.members.promote_to_owner',
  'clinic.members.revoke_attendant',
  'clinic.members.revoke_owner',
  // capacidades da sessão de suporte (src/db/admin/support.ts)
  'support.session.read',
  'support.diagnostics.read',
  // tipos de evento em tempo real / notificações
  'invitation.accepted',
  'support.request.created',
  'support.request.decided',
  'support.session.ended',
  'support.session.started',
  'support.termination.kept',
  'support.termination.requested',
  // nomes de rota auditados na sessão de suporte (metadados, não ação)
  'inbox.contact',
  'inbox.contacts',
  'inbox.conversation',
  'inbox.conversations',
  'realtime.ticket',
])

const ROOT = join(__dirname, '..', '..')

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return name === 'client' ? [] : tsFiles(p)
    return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : []
  })
}

function auditWriterLiterals(): Map<string, string[]> {
  const found = new Map<string, string[]>()
  for (const file of tsFiles(ROOT)) {
    const src = readFileSync(file, 'utf8')
    if (!/INSERT INTO central_audit_events|writeAudit\(/.test(src)) continue
    for (const [, lit] of src.matchAll(/'([a-z_]+(?:\.[a-z_]+)+)'/g)) {
      if (!lit) continue
      const files = found.get(lit) ?? []
      files.push(relative(ROOT, file))
      found.set(lit, files)
    }
  }
  return found
}

describe('texto das ações da auditoria central', () => {
  const literals = auditWriterLiterals()

  it('encontra os módulos que gravam na auditoria central', () => {
    expect(literals.size).toBeGreaterThan(20)
    expect(literals.has('tenant.create')).toBe(true)
    expect(literals.has('clinic.operational_reset')).toBe(true)
  })

  it('cada ação gravada tem texto ou está marcada como não-ação', () => {
    const missing = [...literals.entries()]
      .filter(([lit]) => !(lit in AUDIT_ACTION_LABEL) && !NOT_ACTIONS.has(lit))
      .map(([lit, files]) => `${lit} (${[...new Set(files)].join(', ')})`)
    expect(missing).toEqual([])
  })

  it('a lista de não-ações não esconde ações com texto', () => {
    expect([...NOT_ACTIONS].filter((x) => x in AUDIT_ACTION_LABEL)).toEqual([])
  })
})
