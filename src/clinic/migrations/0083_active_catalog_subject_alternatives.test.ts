import { describe, expect, it } from 'vitest'
import { CLINIC_SCHEMA_VERSION } from '../constants'
import { createControllableClock } from '../../db/clock'
import { bootClinicDb } from '../test-db'
import { MIGRATION_ID, MIGRATION_NAME } from './0083_active_catalog_subject_alternatives'

describe('migração 0083 — alternativas do sujeito activo (DEC-223)', () => {
  it('id, nome e alvo do schema', () => {
    expect(MIGRATION_ID).toBe(83)
    expect(MIGRATION_NAME).toBe('0083_active_catalog_subject_alternatives')
    expect(CLINIC_SCHEMA_VERSION).toBe(101)
  })

  it('cria a coluna alternative_service_ids, nula por defeito', () => {
    const { db, close } = bootClinicDb({ clock: createControllableClock(0) })
    try {
      const cols = db.all<{ name: string; notnull: number }>(
        `SELECT name, "notnull" FROM pragma_table_info('active_catalog_subjects')`,
      )
      expect(cols.find((col) => col.name === 'alternative_service_ids')).toEqual({
        name: 'alternative_service_ids',
        notnull: 0,
      })
    } finally {
      close()
    }
  })
})
