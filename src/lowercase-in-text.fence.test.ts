/**
 * Cerca da caixa mudada por código (DEC-378), em todo o `src`: telas e servidor.
 *
 * Classe: uma frase põe um rótulo ou um nome em minúsculas com `toLowerCase` e estraga nomes
 * próprios e siglas («A seguir: whatsapp», «laser lavieen», «led»). Camada: a montagem das frases,
 * nas telas (`src/client`) e no servidor (mensagem ao contato, página da cliente, e-mail, API).
 *
 * Em vez de `toLowerCase` num texto:
 * - rótulo fixo: `midSentence` (`client/ui/midSentence.ts`);
 * - tipo de variante escrito pela clínica: `variantKindInSentence` (`clinic/catalog/variant-kind.ts`);
 * - nome escrito pela clínica (serviço, variante, profissional, cliente): como foi escrito.
 *
 * A análise e os seus limites estão em `lowercase-in-text.ts`. Comparar, procurar e montar chave
 * continua livre; a chave montada com `${…}` entra em `KEYS`, uma linha por caso, com o motivo.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyzeLowercase, lowercaseInText, parseFile } from './lowercase-in-text'

const srcDir = __dirname

/**
 * Funções cujo retorno a cerca não segue. Cada uma tem o seu motivo; acrescentar aqui é decisão,
 * não atalho.
 */
const SANCTIONED: ReadonlyMap<string, string> = new Map([
  // Regra 2 da DEC-378: a forma única do tipo de variante, no servidor e nas telas.
  ['variantKindInSentence', 'regra 2 da DEC-378'],
  // Devolve só um estado fechado (`accepted`, `delivered`, `read`, `failed`), nunca texto livre.
  ['parseChannelDeliveryState', 'estado fechado'],
  // DEC-378, Em aberto: nome do serviço em minúsculas nas frases do atendimento (staging
  // 09/12/2026, com testes que afirmam a forma). É da classe; muda mensagem ao contato; decide o Paulo.
  ['serviceNameInProse', 'DEC-378 Em aberto: decide o Paulo'],
  // DEC-378, Em aberto: nomes de variante em minúsculas na pergunta «Temos …» (Paulo, 08/11/2026).
  // É da classe; muda mensagem ao contato; decide o Paulo.
  ['variantListInProse', 'DEC-378 Em aberto: decide o Paulo'],
])

/**
 * `${…}` que monta uma chave ou um texto que ninguém lê. A linha é a do código, sem espaços nas
 * pontas: se o código mudar, a exceção cai e volta a ser preciso justificá-la.
 */
const KEYS: ReadonlyMap<string, string> = new Map([
  // Chave de dono de palavra («serviço:variante»), para achar a mesma palavra em dois sítios.
  ['client/panel/screens/clinic/variantGroups.ts › const ownerKey = `${svc.id}:${foldWord(zone.name)}`', 'chave'],
  // Chave de identidade da variante (nome, género, duração, preço), para recusar a cópia igual.
  [
    "clinic/config/zones.ts › return `${nameKey(name)}\\0${audience}\\0${durationMinutes}\\0${priceCents ?? ''}`",
    'chave',
  ],
  [
    "clinic/config/catalog-transfer.ts › return `${foldName(z.name)}|${z.audience}|${z.durationMinutes}|${z.priceCents ?? 'null'}`",
    'chave',
  ],
  // Chave para não listar duas vezes a mesma variante.
  ["clinic/ai/variant-line.ts › const name = zone.name.trim().toLocaleLowerCase('pt-BR')", 'chave'],
  // Texto assinado do webhook do Mercado Pago: o provedor manda o id em minúsculas.
  ['pix/mercadopago/webhook.ts › return `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`', 'assinatura'],
  // Padrão de busca do SQL (`LIKE`), nunca mostrado.
  ['client-feedback/central.ts › params.push(`%${q.toLowerCase().replace(/[\\\\%_]/g, (m) => `\\\\${m}`)}%`)', 'busca'],
  // Avaliação: fala fictícia da cliente («Quanto custa depilação axila?»), entrada do léxico.
  [
    "clinic/ai/evals/catalog-matrix/generate.ts › return [{ role: 'client', text: `Quanto custa ${nameSaid} ${firstZone(service)!.name.toLowerCase()}?` }]",
    'fala fictícia da avaliação',
  ],
  // Avaliação: identificador do caso.
  [
    "clinic/ai/evals/catalog-matrix/generate.ts › id: `${prefix}·${intent}·${form}·${fold(service.name).replace(/[^a-z0-9]+/g, '-')}`,",
    'identificador',
  ],
])

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

describe('cerca: a frase não muda a caixa de um rótulo nem de um nome', () => {
  it('reconhece as formas da classe', () => {
    const bad = [
      'const a = <p>A seguir: {next.toLowerCase()}</p>',
      'const a = <b aria-label={`Fechar ${title.toLowerCase()}`} />',
      'const a = `Horário de ${days.map((d) => SHORT[d]!.toLowerCase()).join(", ")} alterado`',
      'const a = `${p.charAt(0).toLowerCase()}${p.slice(1)}`',
      'const a = <p>{(n === 1 ? one : many).toLocaleLowerCase("pt-BR")} </p>',
      // Pela variável.
      'function f(x: string) { const lower = x.toLowerCase(); return `Para ${lower}, qual?` }',
      'function f(x: string) { const word = x.trim().toLowerCase() || "zona"; return `qual ${word}` }',
    ]
    for (const code of bad) expect(lowercaseInText('x.tsx', code), code).toHaveLength(1)
    const fine = [
      'const a = list.filter((w) => !TITLES.has(w.toLowerCase()))',
      'const a = <p>{rows.find((r) => r.name.toLowerCase() === needle)?.name}</p>',
      'const a = `${rows.some((r) => r.email.toLowerCase().includes(q)) ? "sim" : "não"}`',
      'const key = email.trim().toLowerCase()',
      'function f(q: string) { const needle = q.toLowerCase(); return <p>{needle ? "a" : "b"}</p> }',
      'function f(q: string, rows: string[]) { const n = q.toLowerCase(); return `${rows.filter((r) => r.includes(n)).length} achados` }',
    ]
    for (const code of fine) expect(lowercaseInText('x.tsx', code), code).toHaveLength(0)
  })

  it('segue a função que devolve minúsculas, no arquivo e de um arquivo para outro', () => {
    const lib = parseFile(
      'lib.ts',
      'export function inProse(name: string) { return name.trim().toLowerCase() }\n' +
        'export const listed = (names: string[]) => names.map((n) => n.toLowerCase()).join(", ")\n' +
        'function fold(t: string) { return t.toLowerCase() }\n' +
        'export const same = (a: string, b: string) => fold(a) === fold(b)',
    )
    const use = parseFile(
      'use.ts',
      "import { inProse, listed } from './lib'\n" +
        'export const a = (s: string) => `Sim, fazemos ${inProse(s)}.`\n' +
        'export const b = (s: string[]) => `Temos ${listed(s)}.`\n' +
        'export const c = (s: string, t: string) => inProse(s) === t',
    )
    const found = analyzeLowercase([use, lib])
    expect(found.hits.get('use.ts')).toEqual([2, 3])
    expect(found.hits.get('lib.ts')).toBeUndefined()
    expect(found.lowering).toEqual(['fold', 'inProse', 'listed'])
    // A função aprovada não é seguida: quem a chama não é acusado.
    expect(analyzeLowercase([use, lib], { sanctioned: new Set(['inProse', 'listed']) }).hits.size).toBe(0)
  })

  it('nenhum texto do src põe um rótulo ou um nome em minúsculas', () => {
    const files = sourceFiles(srcDir).map((path) =>
      parseFile(relative(srcDir, path).split(sep).join('/'), readFileSync(path, 'utf8')),
    )
    const { hits } = analyzeLowercase(files, { sanctioned: new Set(SANCTIONED.keys()) })
    const used = new Set<string>()
    const found: string[] = []
    for (const file of files) {
      const lines = file.source.text.split('\n')
      for (const line of hits.get(file.fileName) ?? []) {
        const key = `${file.fileName} › ${lines[line - 1]!.trim()}`
        if (KEYS.has(key)) used.add(key)
        else found.push(`${file.fileName}:${line}`)
      }
    }
    expect(
      found,
      'use midSentence, variantKindInSentence ou o nome como foi escrito (ver lowercase-in-text.fence.test.ts)',
    ).toEqual([])
    // Exceção que já não casa com nenhuma linha sai da lista.
    expect([...KEYS.keys()].filter((key) => !used.has(key))).toEqual([])
  })

  it('as funções aprovadas existem', () => {
    const all = sourceFiles(srcDir)
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n')
    for (const name of SANCTIONED.keys()) expect(all, name).toContain(`function ${name}(`)
  })
})
