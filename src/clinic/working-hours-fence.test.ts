import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/*
 * Cerca do expediente (DEC-369, Paulo 17/12/2026).
 *
 * Classe: quem decide se uma data ou um instante está aberto juntava, cada um à sua maneira, o
 * horário semanal e os bloqueios. Um horário diferente numa data só valeria onde alguém se
 * lembrasse de o ler. Fora de `src/clinic/config/` o expediente lê-se só por
 * `config/working-hours.ts` (`loadWorkingHours`, `dayWindows`) ou pelo que se constrói sobre
 * ele (`loadClinicOpening`), e os bloqueios por `config/blocks.ts`.
 *
 * Este teste lê o código de `src/` (fora de testes e migrações) e recusa:
 * - chamar `listEffectiveWeeklyWindows` ou `listWeeklyWindows` fora de `config/`;
 * - SQL que leia ou escreva `weekly_windows` ou `resource_blocks` fora de `config/`.
 * Comentários não contam: só identificadores e textos, pelo analisador do TypeScript.
 */

const srcDir = resolve(__dirname, '..')
const repoDir = resolve(srcDir, '..')
const OWNER_DIR = join(srcDir, 'clinic', 'config')
const SKIPPED = [join(srcDir, 'clinic', 'migrations'), join(srcDir, 'clinic', 'migrations.ts')]

const WEEKLY_READERS = new Set(['listEffectiveWeeklyWindows', 'listWeeklyWindows'])
const TABLE_SQL = /\b(?:FROM|JOIN|INTO|UPDATE)\s+(weekly_windows|resource_blocks|date_hours)\b/i

type Hit = { file: string; line: number; text: string }

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (SKIPPED.some((s) => path === s || path.startsWith(s + sep))) continue
    if (statSync(path).isDirectory()) {
      out.push(...sourceFiles(path))
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) {
      out.push(path)
    }
  }
  return out
}

function hitsIn(path: string): Hit[] {
  return hitsInText(relative(repoDir, path), readFileSync(path, 'utf8'))
}

function hitsInText(file: string, text: string): Hit[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const hits: Hit[] = []
  const add = (node: ts.Node, what: string) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    hits.push({ file, line: line + 1, text: what })
  }
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && WEEKLY_READERS.has(node.text)) add(node, node.text)
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
        || ts.isTemplateMiddle(node) || ts.isTemplateTail(node))
      && TABLE_SQL.test(node.text)
    ) {
      add(node, node.text.match(TABLE_SQL)![0])
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return hits
}

describe('cerca do expediente (DEC-369)', () => {
  it('fora de config/, o horário semanal e os bloqueios só se leem pelo módulo do expediente', () => {
    const hits = sourceFiles(srcDir)
      .filter((path) => !path.startsWith(OWNER_DIR + sep))
      .flatMap(hitsIn)
      .map((h) => `${h.file}:${h.line} ${h.text}`)
    expect(
      hits,
      'Leia o expediente por loadWorkingHours (src/clinic/config/working-hours.ts) ou loadClinicOpening, e os bloqueios por config/blocks.ts.',
    ).toEqual([])
  })

  it('a cerca vê uma leitura direta', () => {
    const probe = [
      '// listWeeklyWindows num comentário não conta',
      'listEffectiveWeeklyWindows(db, t)',
      'db.all(`SELECT * FROM resource_blocks WHERE tenant_id = ${t}`)',
    ].join('\n')
    expect(hitsInText('probe.ts', probe).map((h) => `${h.line} ${h.text}`)).toEqual([
      '2 listEffectiveWeeklyWindows',
      '3 FROM resource_blocks',
    ])
  })
})
