import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BREAKPOINT, MEDIA } from './breakpoints'

/*
 * DEC-372 (3): duas larguras de «desktop» (1024 e 1280) espalhadas como texto solto deixavam a
 * faixa 1024 a 1279 misturar composições sem que ninguém o visse. A largura passa a ter nome
 * (`MEDIA` em `breakpoints.ts`) e o código não escreve outra consulta de largura à mão.
 *
 * BASE: ficheiros que ainda escrevem a consulta à mão, por donos de outro trabalho em curso
 * (Agenda e Agendar em redesenho; menu lateral no PR #1485). A base só desce: quem mexe num
 * destes ficheiros troca a consulta por `MEDIA` e tira-o daqui.
 */
const BASE: Record<string, number> = {
  'panel/shell/BottomNav.tsx': 2,
  'panel/shell/PanelShell.tsx': 2,
  'panel/screens/agenda/AgendaArea.tsx': 3,
  'panel/screens/agenda/AgendaDayWeek.tsx': 2,
  'panel/screens/agenda/AgendaWeekGrid.tsx': 1,
}

const clientDir = join(__dirname, '../..')
const WIDTH_QUERY = /\((?:min|max)-width:\s*[0-9.]+px\)/g

function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sources(path))
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

function handWritten(): Record<string, number> {
  const found: Record<string, number> = {}
  for (const file of sources(clientDir)) {
    const rel = relative(clientDir, file)
    if (rel === 'panel/ui/breakpoints.ts') continue
    const n = (readFileSync(file, 'utf8').match(WIDTH_QUERY) ?? []).length
    if (n > 0) found[rel] = n
  }
  return found
}

describe('larguras com nome (DEC-372 (3))', () => {
  it('as consultas nomeadas estão na escala da DEC-272', () => {
    expect(MEDIA).toEqual({
      phone: '(max-width: 767.98px)',
      tablet: '(min-width: 768px)',
      wide: '(min-width: 1024px)',
      desktop: '(min-width: 1280px)',
    })
    expect(Object.values(BREAKPOINT)).toEqual([480, 768, 1024, 1280, 1440])
  })

  it('nenhum ficheiro novo escreve uma consulta de largura à mão (usar MEDIA)', () => {
    const found = handWritten()
    const extra = Object.entries(found)
      .filter(([file, n]) => n > (BASE[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} (base ${BASE[file] ?? 0})`)
    expect(extra).toEqual([])
  })

  it('a base só desce: ficheiro já limpo sai da lista', () => {
    const found = handWritten()
    const stale = Object.entries(BASE)
      .filter(([file, n]) => (found[file] ?? 0) < n)
      .map(([file, n]) => `${file}: ${found[file] ?? 0} (base ${n})`)
    expect(stale).toEqual([])
  })
})
