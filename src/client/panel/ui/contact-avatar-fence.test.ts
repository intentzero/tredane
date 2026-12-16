/**
 * DEC-349: a foto do contato entra em todo avatar de contato do painel quando existe.
 * O avatar de um contato desenha-se com `ContactAvatarMark` (foto ou iniciais), nunca com
 * `AvatarMark` sozinho, que só tem iniciais. Esta cerca conta os `<AvatarMark` diretos: os que
 * restam são de profissionais, salas ou a reserva de iniciais quando não há contato.
 * Quem acrescenta um avatar de contato usa `ContactAvatarMark`; não subir os números à mão.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')

/** Ficheiro → quantos `<AvatarMark` diretos ficam, e porquê. */
const ALLOWED: Record<string, { count: number; why: string }> = {
  'panel/ui/ContactPhoto.tsx': { count: 1, why: 'a reserva de iniciais do próprio ContactAvatarMark' },
  'panel/screens/agenda/AgendaContext.tsx': {
    count: 2,
    why: '«Próxima» sem contato ligado (marcação manual sem cliente) e as profissionais do filtro',
  },
  'panel/screens/agenda/AgendarSteps.tsx': { count: 1, why: 'o chip da cliente antes de haver contato escolhido' },
  'panel/screens/clinic/ResourcesScreen.tsx': { count: 1, why: 'profissionais e salas, não contatos' },
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.tsx') && !p.includes('.test.')) out.push(p)
  }
  return out
}

describe('avatar de contato com foto (DEC-349)', () => {
  it('nenhum avatar de contato desenha só as iniciais', () => {
    const found: Record<string, number> = {}
    for (const file of walk(ROOT)) {
      const n = (readFileSync(file, 'utf8').match(/<AvatarMark\b/g) ?? []).length
      if (n > 0) found[relative(ROOT, file)] = n
    }
    const expected = Object.fromEntries(Object.entries(ALLOWED).map(([f, v]) => [f, v.count]))
    expect(
      found,
      'Avatar de contato: use ContactAvatarMark (foto quando existe). AvatarMark direto só para profissionais, salas ou sem contato.',
    ).toEqual(expected)
  })
})
