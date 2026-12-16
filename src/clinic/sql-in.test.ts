/**
 * Teto de 100 parâmetros por consulta no SQLite do Durable Object.
 *
 * Em staging (12/12/2026) a ficha do contato falhou com «too many SQL variables»:
 * a lista de conversas (até 100) levava os ids dos contatos para um `IN (...)`,
 * mais o tenant = 101. Os testes não apanhavam porque o node:sqlite aceita milhares.
 * A classe fecha em três partes: o adaptador dos testes aplica o teto do DO,
 * listas feitas de dados passam por `allInChunks`, e o código não pode montar
 * um `IN (${...})` de dados fora dele (verificação abaixo).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../db/clock'
import { ingestContactMessage, workerCaller } from './index'
import { latestStageByContact, listContactsDirectory, listConversations } from './inbox/conversations'
import { getContactDetailOp } from './inbox/operations'
import { allInChunks } from './sql-in'
import { MAX_BOUND_PARAMS } from './store'
import { bootClinicDb } from './test-db'

const TENANT = 'clinic-demo-a'
const OWNER = 'user_synth_owner_a'

describe('teto de parâmetros do SQLite do DO', () => {
  it('o adaptador dos testes recusa mais de 100 parâmetros, como o DO', () => {
    const { db } = bootClinicDb()
    const ok = Array.from({ length: MAX_BOUND_PARAMS }, (_, i) => i)
    expect(db.get(`SELECT ${ok.map(() => '?').join(' + ')} AS n`, ...ok)).toBeDefined()
    const over = [...ok, 0]
    expect(() => db.get(`SELECT ${over.map(() => '?').join(' + ')} AS n`, ...over)).toThrow(
      /too many SQL variables/,
    )
  })

  it('allInChunks divide a lista pelo que sobra dos parâmetros fixos e junta os resultados', () => {
    const values = Array.from({ length: 250 }, (_, i) => `v${i}`)
    const sizes: number[] = []
    const out = allInChunks(values, 3, (marks, chunk) => {
      sizes.push(chunk.length)
      expect(marks.split(',').length).toBe(chunk.length)
      return chunk
    })
    expect(sizes).toEqual([97, 97, 56])
    expect(out).toEqual(values)
    expect(allInChunks([], 1, () => ['x'])).toEqual([])
    expect(() => allInChunks(['a'], MAX_BOUND_PARAMS, () => [])).toThrow()
  })
})

describe('clínica com mais de 100 contatos', () => {
  function seed(n: number) {
    const clock = createControllableClock(Date.UTC(2026, 11, 12, 12, 0))
    const booted = bootClinicDb({ clock })
    const caller = workerCaller(TENANT, OWNER)
    const contactIds: string[] = []
    for (let i = 0; i < n; i++) {
      const waId = `55119870${String(i).padStart(5, '0')}`
      const r = ingestContactMessage(
        booted.db,
        caller,
        { providerEventKey: `wa:cap:${i}`, channel: 'whatsapp', address: waId, displayName: `Pessoa ${i}`, body: 'oi' },
        clock,
      )
      contactIds.push(r.conversation!.contactId)
      clock.advance(60_000)
    }
    return { ...booted, clock, caller, contactIds }
  }

  it('lista, diretório e ficha do contato funcionam com 130 contatos', () => {
    const ctx = seed(130)
    const list = listConversations(ctx.db, TENANT, { filter: 'all', limit: 100 })
    expect(list.items).toHaveLength(100)
    expect(list.items.every((c) => c.stage !== undefined)).toBe(true)

    const dir = listContactsDirectory(ctx.db, TENANT, { limit: 100, nowMs: ctx.clock.nowMs() })
    expect(dir.items).toHaveLength(100)

    expect(latestStageByContact(ctx.db, TENANT, ctx.contactIds).size).toBe(130)

    // O primeiro contato não está entre as 100 conversas mais recentes da clínica.
    const oldest = getContactDetailOp(ctx.db, ctx.caller, ctx.contactIds[0]!, ctx.clock)
    expect(oldest.conversations).toHaveLength(1)
    expect(oldest.conversations[0]!.contactId).toBe(ctx.contactIds[0])
  })
})

describe('regra: `IN (${...})` feito de dados passa por allInChunks', () => {
  /**
   * Listas fixas e curtas, escritas no código (estados, atores, tabelas): não crescem
   * com os dados da clínica. Acrescentar aqui só uma lista que não vem de dados.
   */
  const FIXED_LISTS = new Map<string, string>([
    ['src/db/admin/tenants.ts', 'placeholders'], // estados de origem da transição (D1)
    ['src/clinic/scheduling/holds.ts', "statuses.map(() => '?').join(', ')"],
    ['src/clinic/config/resource-history.ts', "CHECKS.map(() => '?').join(', ')"],
    ['src/clinic/scheduling/novelties.ts', 'placeholders'], // CLIENT_ORIGIN_ACTORS
    ['src/clinic/ai/evals/dialogs/runner.ts', 'states'],
    ['src/lab/reset-sql.ts', 'ph'], // já em partes (`chunkIds`, 90)
  ])

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.test.ts'))
      .map((e) => join(e.parentPath, e.name))
  }

  it('nenhum IN (${...}) fora de allInChunks ou das listas fixas', () => {
    const root = join(__dirname, '..', '..')
    const offenders: string[] = []
    for (const file of sourceFiles(join(root, 'src'))) {
      const rel = relative(root, file)
      if (rel === 'src/clinic/sql-in.ts') continue
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/\bIN \(\$\{([^}]*)\}\)/g)) {
        const expr = m[1]!.trim()
        if (expr === 'marks' && text.includes('allInChunks(')) continue
        if (FIXED_LISTS.get(rel) === expr) continue
        offenders.push(`${rel}: IN (\${${expr}})`)
      }
    }
    expect(offenders).toEqual([])
  })
})
