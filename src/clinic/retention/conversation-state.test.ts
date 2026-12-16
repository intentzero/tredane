import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { bootClinicDb } from '../test-db'
import {
  CONTACT_CHILD_TABLES,
  CONVERSATION_CHILDREN_WITH_OWN_CHILDREN,
  CONVERSATION_STATE_TABLES,
} from './conversation-state'

type ClinicDbHandle = ReturnType<typeof bootClinicDb>['db']

/** Tabelas com chave estrangeira para `parent`, lidas do esquema depois de todas as migrações. */
function fkChildren(db: ClinicDbHandle, parent: string): string[] {
  const tables = db
    .all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .map((row) => row.name)
  return tables
    .filter((table) =>
      db
        .all<{ table: string }>(`SELECT "table" FROM pragma_foreign_key_list(?)`, table)
        .some((fk) => fk.table === parent),
    )
    .sort()
}

describe('estado da conversa apagado com a conversa (AC-52 / lab_reset)', () => {
  it('toda a tabela com FK para conversations ou contacts está tratada pelos dois caminhos', () => {
    const { db, close } = bootClinicDb({ clock: createControllableClock(0) })
    try {
      const handled = new Set<string>([
        ...CONVERSATION_STATE_TABLES,
        ...CONVERSATION_CHILDREN_WITH_OWN_CHILDREN,
        ...CONTACT_CHILD_TABLES,
      ])
      const missing = [...fkChildren(db, 'conversations'), ...fkChildren(db, 'contacts')].filter(
        (table) => !handled.has(table),
      )
      // Uma migração criou uma tabela que referencia a conversa ou o contacto: sem a tratar,
      // a exclusão de contacto e o lab_reset falham com FOREIGN KEY. Se a tabela não tem filhas,
      // junte-a a CONVERSATION_STATE_TABLES; se tem, apague-a explicitamente nos dois caminhos.
      expect(missing).toEqual([])
    } finally {
      close()
    }
  })

  it('as tabelas de estado não têm filhas próprias (podem sair numa só passagem)', () => {
    const { db, close } = bootClinicDb({ clock: createControllableClock(0) })
    try {
      const withChildren = CONVERSATION_STATE_TABLES.filter((table) => fkChildren(db, table).length > 0)
      expect(withChildren).toEqual([])
    } finally {
      close()
    }
  })

  it('as filhas com filhas próprias só têm as netas que os dois caminhos já apagam', () => {
    const { db, close } = bootClinicDb({ clock: createControllableClock(0) })
    try {
      // Snapshot do grafo: uma neta nova obriga a rever contact-delete.ts e lab/reset.ts.
      expect({
        messages: fkChildren(db, 'messages'),
        opportunities: fkChildren(db, 'opportunities'),
        attachments: fkChildren(db, 'attachments'),
        outbound_messages: fkChildren(db, 'outbound_messages'),
      }).toEqual({
        messages: ['attachments', 'outbound_messages'],
        opportunities: ['opportunity_stage_history'],
        attachments: [],
        outbound_messages: [],
      })
    } finally {
      close()
    }
  })
})
