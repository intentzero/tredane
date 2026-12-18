import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contactCallName } from './contactIdentity'
import { elapsedLabel, waitingLabel } from './urgency'

/**
 * Duas classes vistas na conversa no celular (17/12/2026):
 * 1. Tempo decorrido contado à mão num componente: «Precisa de alguém · há 5614 min».
 *    Camada: o componente. Correção: `elapsedLabel` (min → h → d) é o único formatador curto.
 * 2. O nome do contato tirado cortando o rótulo no primeiro espaço: sem nome, o rótulo é o
 *    telefone e a frase dizia «espere +55 escrever de novo». Correção: `contactCallName`.
 * A cerca recusa as duas formas em qualquer componente do painel.
 */

const PANEL = join(__dirname, '..', '..')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : []
  })
}

const MIN = 60_000
const now = 1_000_000_000_000

describe('elapsedLabel', () => {
  it('passa de minutos a horas e a dias', () => {
    expect(elapsedLabel(now - 30_000, now)).toBe('agora')
    expect(elapsedLabel(now - 42 * MIN, now)).toBe('há 42 min')
    expect(elapsedLabel(now - 59 * MIN, now)).toBe('há 59 min')
    expect(elapsedLabel(now - 60 * MIN, now)).toBe('há 1 h')
    expect(elapsedLabel(now - 23 * 60 * MIN, now)).toBe('há 23 h')
    expect(elapsedLabel(now - 5614 * MIN, now)).toBe('há 3 d')
  })
  it('a espera da lista diz o mesmo', () => {
    expect(waitingLabel(now - 5614 * MIN, now)).toBe('espera há 3 d')
    expect(waitingLabel(now, now)).toBe('espera agora')
  })
})

describe('contactCallName', () => {
  it('usa o primeiro nome quando há nome', () => {
    expect(contactCallName('Maria Conceição Souza', '5500900000001')).toBe('Maria')
    expect(contactCallName('Dra. Bianca Lopes', '5500900000002')).toBe('Bianca')
  })
  it('sem nome, usa o final do número e nunca um pedaço do telefone', () => {
    for (const label of ['+55 00 9••••-8727', '+5500900008727', '(00) 90000-8727']) {
      expect(contactCallName(label, '5500900008727')).toBe('••8727')
    }
  })
  it('sem nome nem número, diz «o contato»', () => {
    expect(contactCallName(null, null)).toBe('o contato')
  })
})

describe('cerca: componentes não contam tempo nem cortam o nome à mão', () => {
  const files = sources(PANEL)
  it('encontra os componentes', () => {
    expect(files.length).toBeGreaterThan(50)
  })
  it('nenhum componente escreve «há ${n} min»', () => {
    const bad = files.filter((f) => /há \$\{[^}]+\} min/.test(readFileSync(f, 'utf8')))
    expect(bad.map((f) => relative(PANEL, f))).toEqual([])
  })
  it('nenhum componente tira o nome cortando um rótulo no primeiro espaço', () => {
    const bad = files.filter((f) => /\blabel\.split\(\s*["'` ]+["'`]?\s*\)\[0\]/.test(readFileSync(f, 'utf8')))
    expect(bad.map((f) => relative(PANEL, f))).toEqual([])
  })
})
