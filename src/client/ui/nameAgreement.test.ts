import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Um nome escrito pela clínica (profissional, sala, equipamento, serviço) não diz o género.
 * Um particípio colado a ele («${nome} foi desativado») erra metade das vezes: o aviso ao
 * desativar dizia «Marina foi desativado» (17/12/2026). A frase diz o efeito sem concordar com o
 * nome («${nome} já não recebe novos agendamentos»). O sexo do contato (DEC-281) também não
 * serve aqui: não se infere pelo nome. Este teste recusa no painel um nome interpolado seguido
 * de um particípio no masculino ou no feminino.
 */

const clientDir = join(__dirname, '..')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (/\.tsx?$/.test(name) && !name.includes('.test.')) out.push(p)
  }
  return out
}

const PARTICIPLE =
  /\$\{[^}]*\b(name|nome|label|displayName)\}\s+(foi|está|ficou|fica|será)\s+[a-zà-ú]+(ad|id|íd)[oa]s?\b/g

export function nameAgreementFindings(files: Map<string, string>): string[] {
  const found: string[] = []
  for (const [file, src] of files) {
    for (const m of src.matchAll(PARTICIPLE)) {
      found.push(`${file}:${src.slice(0, m.index).split('\n').length}`)
    }
  }
  return found
}

describe('concordância com nomes da clínica', () => {
  it('nenhum aviso do painel põe um particípio a concordar com um nome', () => {
    const files = new Map(
      walk(join(clientDir, 'panel')).map((f) => [relative(clientDir, f), readFileSync(f, 'utf8')]),
    )
    expect(nameAgreementFindings(files)).toEqual([])
  })

  it('apanha a frase do defeito e deixa passar a frase sem género', () => {
    const bad = new Map([['x.tsx', '`${existing.name} foi desativado para novos agendamentos.`']])
    expect(nameAgreementFindings(bad)).toEqual(['x.tsx:1'])
    const good = new Map([['y.tsx', '`${existing.name} já não recebe novos agendamentos.`']])
    expect(nameAgreementFindings(good)).toEqual([])
  })
})
