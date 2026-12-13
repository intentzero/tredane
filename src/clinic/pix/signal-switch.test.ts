/**
 * DEC-289: o interruptor do sinal da clínica demo (`lab_config_signal`) liga e desliga só o
 * `enabled`. Desligar e voltar a ligar tem de deixar o valor, o prazo e as regras como estavam,
 * porque a demo é partilhada e o teste desfaz o que mudou.
 */
import { describe, expect, it } from 'vitest'
import { bootClinicDb } from '../test-db'
import { getPixSignalSettings, updatePixSignalSettings } from './signal-settings'

const T = 'tenant_signal_switch'

describe('interruptor do sinal: desligar e voltar a ligar não muda mais nada', () => {
  for (const policyKind of ['credit_next', 'keep'] as const) {
    it(`regras ${policyKind}`, () => {
      const { db, clock, close } = bootClinicDb()
      try {
        updatePixSignalSettings(
          db,
          T,
          { enabled: true, amountKind: 'fixed', fixedCents: 5000, policyKind, creditWindowMinutes: 24 * 60 },
          clock,
        )
        const before = getPixSignalSettings(db, T, clock)
        expect(before.enabled).toBe(true)

        const off = updatePixSignalSettings(db, T, { enabled: false }, clock)
        expect(off.enabled).toBe(false)
        expect(off.fixedCents).toBe(before.fixedCents)
        expect(off.cancellationPolicy).toBe(before.cancellationPolicy)

        const on = updatePixSignalSettings(db, T, { enabled: true }, clock)
        // Tudo igual, menos a hora da última gravação.
        expect({ ...on, updatedAt: 0 }).toEqual({ ...before, updatedAt: 0 })
      } finally {
        close()
      }
    })
  }
})
