import { describe, expect, it } from 'vitest'
import { systemClock } from '../../db/clock'
import { bootClinicDb } from '../test-db'
import { workerCaller } from '../envelopes'
import { ingestContactMessage } from '../operations'
import { BOARD_TERMINAL_WINDOW_MS } from '../pipeline/opportunities'
import { CONTACT_DIRECTORY_FILTERS, isContactDirectoryFilter, listContactsDirectory } from './conversations'

/**
 * DEC-251: os ciclos concluídos saem do quadro depois de 7 dias e «continuam na ficha da cliente».
 * O filtro «Concluídos» de Clientes é onde se encontram: qualquer ciclo em Concluído, dentro ou fora
 * da janela, com ou sem ciclo novo aberto depois; nenhuma outra etapa entra.
 */
describe('directório Clientes — filtro Concluídos', () => {
  it('lista quem tem algum ciclo concluído, também fora da janela do quadro', () => {
    const { db, close } = bootClinicDb()
    try {
      const tenantId = 'clinic-demo-directory-concluded'
      const caller = workerCaller(tenantId, 'user_synth_owner_a')
      const now = systemClock.nowMs()
      const ingest = (n: number, name: string) =>
        ingestContactMessage(
          db,
          caller,
          { providerEventKey: `wa:evt:conc-${n}`, channel: 'whatsapp', address: `55119999900${20 + n}`, displayName: name, body: 'Oi' },
          systemClock,
        ).contact!.id
      const ids = {
        recent: ingest(1, 'Ana Recente'),
        old: ingest(2, 'Bia Antiga'),
        lost: ingest(3, 'Cris Perdida'),
        open: ingest(4, 'Duda Aberta'),
      }
      const setStage = (contactId: string, stage: string, status: 'open' | 'closed', at: number) =>
        db.run(
          `UPDATE opportunities SET stage = ?, status = ?, updated_at = ? WHERE tenant_id = ? AND contact_id = ?`,
          stage,
          status,
          at,
          tenantId,
          contactId,
        )
      setStage(ids.recent, 'concluido', 'closed', now - 60_000)
      setStage(ids.old, 'concluido', 'closed', now - BOARD_TERMINAL_WINDOW_MS.concluido - 86_400_000)
      setStage(ids.lost, 'perdido', 'closed', now - 60_000)

      const names = (filter: 'concluded' | 'all') =>
        listContactsDirectory(db, tenantId, { nowMs: now, filter }).items.map((c) => c.displayName)
      expect(names('concluded')).toEqual(['Ana Recente', 'Bia Antiga'])
      expect(names('all')).toHaveLength(4)
      expect(
        listContactsDirectory(db, tenantId, { nowMs: now, filter: 'concluded', q: 'Bia' }).items.map((c) => c.id),
      ).toEqual([ids.old])
    } finally {
      close()
    }
  })

  it('a lista de filtros aceites é fechada', () => {
    expect(CONTACT_DIRECTORY_FILTERS).toContain('concluded')
    expect(isContactDirectoryFilter('concluded')).toBe(true)
    expect(isContactDirectoryFilter('concluidos')).toBe(false)
    expect(isContactDirectoryFilter('perdido')).toBe(false)
  })
})
