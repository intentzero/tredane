import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONTACT_SIGNAL_WAIVE_REASONS as serverList } from './contact-signal-waive'
import { CONTACT_SIGNAL_WAIVE_REASONS, displaySignalWaiveReason } from './signal-waive-reasons'

describe('motivos de dispensar o sinal no Contato', () => {
  it('o servidor e o painel leem a mesma lista', () => {
    expect(serverList).toBe(CONTACT_SIGNAL_WAIVE_REASONS)
    const panel = readFileSync(
      join(__dirname, '../../client/panel/screens/inbox/InboxContact.tsx'),
      'utf8',
    )
    expect(panel).toContain('CONTACT_SIGNAL_WAIVE_REASONS.map(')
    for (const reason of CONTACT_SIGNAL_WAIVE_REASONS) {
      expect(panel).not.toContain(`'${reason}'`)
    }
  })

  it('nenhum motivo traz jargão interno', () => {
    for (const reason of CONTACT_SIGNAL_WAIVE_REASONS) {
      expect(reason).not.toMatch(/(?<!\p{L})(?:owner|owners|thread|handoff)(?!\p{L})/iu)
    }
  })

  it('o rótulo antigo gravado lê-se com o atual, sem migrar', () => {
    expect(displaySignalWaiveReason('Indicação da owner')).toBe('Indicação da responsável')
    expect(CONTACT_SIGNAL_WAIVE_REASONS).toContain(displaySignalWaiveReason('Indicação da owner'))
  })

  it('motivos atuais, texto livre e ausência passam iguais', () => {
    for (const reason of CONTACT_SIGNAL_WAIVE_REASONS) {
      expect(displaySignalWaiveReason(reason)).toBe(reason)
    }
    expect(displaySignalWaiveReason('Combinado com a gerente')).toBe('Combinado com a gerente')
    expect(displaySignalWaiveReason(null)).toBeNull()
    expect(displaySignalWaiveReason(undefined)).toBeNull()
  })
})
