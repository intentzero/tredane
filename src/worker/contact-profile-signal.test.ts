import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Classe do defeito (17/12/2026): o perfil do contato (foto, aniversário, sexo, nome de tratamento)
 * gravava sem avisar, e cada tela do painel guarda a sua cópia — só relia quem fez a mudança.
 * Cerca: toda operação de `src/clinic/profile/` e `src/clientweb/details.ts` que escreve no
 * contato tem de ser chamada, no Durable Object, por um método que emite `contact.profile_changed`.
 */
const root = join(__dirname, '..')
const doSource = readFileSync(join(__dirname, 'clinic-do.ts'), 'utf8')

/**
 * Funções exportadas que escrevem em `contacts`: ou têm um UPDATE ao contato, ou chamam uma
 * função do mesmo ficheiro que o tem.
 */
function writers(file: string): string[] {
  const src = readFileSync(file, 'utf8')
  const fns: Array<{ name: string; exported: boolean; body: string }> = []
  const re = /^(export )?function (\w+)\(/gm
  const starts: Array<{ name: string; exported: boolean; at: number }> = []
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) starts.push({ name: m[2]!, exported: !!m[1], at: m.index })
  starts.forEach((st, i) =>
    fns.push({ name: st.name, exported: st.exported, body: src.slice(st.at, starts[i + 1]?.at) }),
  )
  const direct = new Set(fns.filter((f) => /UPDATE contacts\b/.test(f.body)).map((f) => f.name))
  return fns
    .filter(
      (f) =>
        f.exported &&
        (direct.has(f.name) || [...direct].some((d) => new RegExp(`\\b${d}\\(`).test(f.body))),
    )
    .map((f) => f.name)
}

/** Corpo do método do DO que contém a chamada. */
function methodsCalling(fn: string): string[] {
  const parts = doSource.split(/\n {2}(?:async )?(?:#)?\w+\(/)
  return parts.filter((p) => new RegExp(`\\b${fn}\\(`).test(p))
}

describe('contact.profile_changed (perfil do contato avisa as telas)', () => {
  const profileDir = join(root, 'clinic', 'profile')
  const files = [
    ...readdirSync(profileDir)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .map((f) => join(profileDir, f)),
    join(root, 'clientweb', 'details.ts'),
  ]
  // `markDataDeletionRequested` abre o alerta à equipe pelo outbox (já tem evento próprio).
  const exempt = new Set(['markDataDeletionRequested'])
  const all = files.flatMap(writers).filter((f) => !exempt.has(f))

  it('encontra as operações conhecidas (a cerca não está vazia)', () => {
    expect(all).toEqual(
      expect.arrayContaining(['setContactBirthdayOp', 'setContactPhotoOp', 'setContactSexOp', 'updateClientDetails']),
    )
  })

  // `updateClientDetails` e `setContactPhotoOp` chegam ao DO pelas funções da página da cliente.
  const viaClientWeb: Record<string, string> = {
    updateClientDetails: 'updateClientWebDetails',
    setContactPhotoOp: 'setContactPhotoOp',
  }

  for (const fn of all) {
    it(`${fn}: todo método do Durable Object que a chama emite o aviso`, () => {
      const callers = new Set([fn, viaClientWeb[fn] ?? fn])
      if (fn === 'setContactPhotoOp') callers.add('setClientWebPhoto')
      let found = 0
      for (const caller of callers) {
        for (const body of methodsCalling(caller)) {
          found++
          expect(body, `${caller} sem #emitContactProfileChanged`).toContain('#emitContactProfileChanged')
        }
      }
      expect(found, `${fn} não é chamada pelo Durable Object`).toBeGreaterThan(0)
    })
  }
})
