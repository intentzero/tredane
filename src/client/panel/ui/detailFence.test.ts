import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * DEC-372 (3): o detalhe abre em dois modos só (coluna ao lado ou gaveta), com o mesmo teclado,
 * em `ui/DetailDrawer.tsx`. A classe de defeito é o detalhe feito à mão em cada área: um `<aside>`
 * com o seu próprio `keydown` na janela para o Esc e a sua própria volta do foco, que diverge do
 * resto (a Agenda da Semana até dezembro de 2026). Esta cerca recusa um ficheiro do painel que
 * pinta um `<aside` e escuta `keydown` na janela: use `DetailDrawer` ou `useDetailDismiss`.
 *
 * BASE: ficheiros que ainda o fazem, por donos de outro trabalho (Conversas: ficha do contato e
 * Agendar ao lado, DEC-344). A base só desce: quem mexe passa ao hook comum e tira-o daqui.
 */
const BASE: Record<string, number> = {
  'panel/screens/inbox/ConversasArea.tsx': 2,
}

const panelDir = join(__dirname, '..')
const WINDOW_KEYDOWN = /window\.addEventListener\(\s*['"]keydown['"]/g

function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sources(path))
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(path)
  }
  return out
}

function handMadeDetails(): Record<string, number> {
  const found: Record<string, number> = {}
  for (const file of sources(panelDir)) {
    const rel = `panel/${relative(panelDir, file)}`
    if (rel === 'panel/ui/DetailDrawer.tsx') continue
    const src = readFileSync(file, 'utf8')
    if (!/<aside\b/.test(src)) continue
    const n = (src.match(WINDOW_KEYDOWN) ?? []).length
    if (n > 0) found[rel] = n
  }
  return found
}

describe('detalhe feito à mão (DEC-372 (3))', () => {
  it('nenhum ficheiro novo pinta um <aside> com Esc próprio na janela (usar DetailDrawer)', () => {
    const extra = Object.entries(handMadeDetails())
      .filter(([file, n]) => n > (BASE[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} (base ${BASE[file] ?? 0})`)
    expect(extra).toEqual([])
  })

  it('a base só desce: ficheiro já limpo sai da lista', () => {
    const found = handMadeDetails()
    const stale = Object.entries(BASE)
      .filter(([file, n]) => (found[file] ?? 0) < n)
      .map(([file, n]) => `${file}: ${found[file] ?? 0} (base ${n})`)
    expect(stale).toEqual([])
  })
})
