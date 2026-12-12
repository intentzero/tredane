/**
 * Matriz de catálogo (ver generate.ts) sobre a fotografia do catálogo da demo de staging.
 * Cada combinação serviço × forma do nome × intenção é um caso; o relatório final agrupa as
 * falhas por intenção e por forma, para corrigir a classe e não o caso. Um só ficheiro, casos
 * em série: cada caso é CPU pura (base nova copiada da base migrada, `test-db.ts`, e a
 * disponibilidade da verificação de invariantes), e correr casos em paralelo no mesmo
 * worker só os faz disputar a CPU.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { runDialogCase } from '../dialogs/runner'
import { generateCatalogMatrix, type MatrixCase } from './generate'
import { STAGING_DEMO_CATALOG } from './staging-demo-catalog'

const CASES = generateCatalogMatrix(STAGING_DEMO_CATALOG, 'CM')

/**
 * Classes de defeito ainda abertas. Cada caso aqui TEM de falhar: quando a classe for corrigida,
 * o teste falha até se tirar a entrada (como `knownFailure` no L1). Vazio desde 05/12/2026
 * (duração com zonas; preço pendente → serviço com tipos).
 */
const KNOWN_FAILURES: Record<string, string> = {}

type Failure = { c: MatrixCase; why: string }
const failures: Failure[] = []

describe('matriz de catálogo — demo de staging', () => {
  it('gera casos para todos os serviços', () => {
    const services = new Set(CASES.map((c) => c.matrix.service))
    expect(services.size).toBe(STAGING_DEMO_CATALOG.length)
  })

  it('as falhas conhecidas existem na matriz', () => {
    const ids = new Set(CASES.map((c) => c.id))
    expect(Object.keys(KNOWN_FAILURES).filter((id) => !ids.has(id))).toEqual([])
  })

  for (const c of CASES) {
    const known = KNOWN_FAILURES[c.id]
    it(`${c.id} · ${c.title}${known ? ` [falha conhecida: ${known}]` : ''}`, async () => {
      const r = await runDialogCase(c)
      if (known) {
        if (r.ok) throw new Error(`${c.id} passou: tirar de KNOWN_FAILURES («${known}»)`)
        return
      }
      if (!r.ok) {
        const why = [r.error, ...(r.expectErrors ?? []), ...r.invariants.filter((i) => !i.ok).map((i) => i.id)]
          .filter(Boolean)
          .join(' | ')
        failures.push({ c, why })
        throw new Error(why)
      }
    }, 30_000)
  }

  afterAll(() => {
    if (failures.length === 0) return
    const by = (key: (f: Failure) => string) => {
      const m = new Map<string, number>()
      for (const f of failures) m.set(key(f), (m.get(key(f)) ?? 0) + 1)
      return [...m.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `  ${k}: ${n}`)
        .join('\n')
    }
    console.log(
      `\nMATRIZ: ${failures.length}/${CASES.length} falhas\n` +
        `por intenção:\n${by((f) => f.c.matrix.intent)}\n` +
        `por forma:\n${by((f) => f.c.matrix.form)}\n` +
        `por serviço:\n${by((f) => f.c.matrix.service)}\n` +
        failures.map((f) => `- ${f.c.id}: ${f.why.slice(0, 300)}`).join('\n'),
    )
  })
})
