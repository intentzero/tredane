/**
 * Classe: um código de motivo (`contato_desistiu`) chega cru à tela.
 * Encontrado em staging a 17/12/2026 na folha «Horários e procedimentos» da ficha do contato.
 *
 * Prova da classe, não do caso: (1) todo código conhecido tem nome e nenhum nome é o próprio
 * código; (2) um código desconhecido não aparece; (3) no painel, ninguém lê `.changeReason`
 * para mostrar sem passar por `changeReasonLabel` (só comparar com um código é permitido).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APPOINTMENT_CHANGE_REASONS } from '../../../../clinic/constants'
import { changeReasonLabel } from './format'

const CLIENT_ROOT = join(__dirname, '../../..')

function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...sources(p))
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

describe('changeReasonLabel', () => {
  it('dá um nome legível a todo motivo conhecido', () => {
    for (const code of APPOINTMENT_CHANGE_REASONS) {
      const label = changeReasonLabel(code)
      expect(label, code).toBeTruthy()
      expect(label).not.toBe(code)
      expect(label).not.toMatch(/_/)
    }
  })

  it('não mostra um código que não conhece', () => {
    expect(changeReasonLabel('motivo_novo_do_servidor')).toBeNull()
    expect(changeReasonLabel('toString')).toBeNull()
    expect(changeReasonLabel(null)).toBeNull()
    expect(changeReasonLabel('')).toBeNull()
  })
})

describe('o painel não mostra o código do motivo', () => {
  it('toda leitura de `.changeReason` compara ou passa por changeReasonLabel', () => {
    const offenders: string[] = []
    for (const file of sources(CLIENT_ROOT)) {
      const text = readFileSync(file, 'utf8')
      const lines = text.split('\n')
      lines.forEach((line, i) => {
        if (/^\s*(\*|\/\/|\/\*)/.test(line)) return
        const re = /\.changeReason\b/g
        let m: RegExpExecArray | null
        while ((m = re.exec(line))) {
          const before = line.slice(0, m.index)
          const after = line.slice(m.index + m[0].length)
          const compared = /^\s*(===|!==)/.test(after)
          const labelled = /changeReasonLabel\(\s*[\w.?]*$/.test(before)
          if (!compared && !labelled) offenders.push(`${relative(CLIENT_ROOT, file)}:${i + 1}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })
})
