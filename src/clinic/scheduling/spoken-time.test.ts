import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { spokenClock, spokenHour, spokenRange, spokenTimeAt } from './spoken-time'

describe('hora lida ao contato (DEC-379 (e))', () => {
  it('sem zero à esquerda, minutos só quando existem', () => {
    const cases: Array<[number, string]> = [
      [0, '0h'],
      [10, '0h10'],
      [9 * 60, '9h'],
      [9 * 60 + 30, '9h30'],
      [9 * 60 + 5, '9h05'],
      [14 * 60, '14h'],
      [23 * 60 + 45, '23h45'],
    ]
    for (const [minute, spoken] of cases) expect(spokenHour(minute)).toBe(spoken)
  })

  it('propriedade: a hora lida devolve o mesmo minuto em todo o dia', () => {
    for (let minute = 0; minute < 24 * 60; minute += 5) {
      const m = /^(\d{1,2})h(\d{2})?$/.exec(spokenHour(minute))
      expect(m, spokenHour(minute)).not.toBeNull()
      expect(Number(m![1]) * 60 + Number(m![2] ?? 0)).toBe(minute)
      expect(spokenHour(minute)).not.toMatch(/:/)
    }
  })

  it('intervalo, hora escrita de relógio e instante no fuso da clínica', () => {
    expect(spokenRange(540, 1080)).toBe('9h às 18h')
    expect(spokenClock('09:00')).toBe('9h')
    expect(spokenClock('14:30')).toBe('14h30')
    expect(spokenClock('sem hora')).toBe('sem hora')
    // 17:00 UTC = 14:00 em São Paulo
    expect(spokenTimeAt('America/Sao_Paulo', Date.UTC(2026, 11, 16, 17, 0))).toBe('14h')
    expect(spokenTimeAt('America/Sao_Paulo', Date.UTC(2026, 11, 16, 12, 30))).toBe('9h30')
    expect(spokenTimeAt('America/Sao_Paulo', Date.UTC(2026, 11, 17, 3, 10))).toBe('0h10')
  })
})

/**
 * Cerca «frases sim, colunas não» no servidor (DEC-379 (e), Paulo, 19/12/2026).
 *
 * Classe: a hora de relógio («14:00») num texto que vai ao contato. A hora lida nasce só em
 * `spoken-time.ts`; o resto do servidor que escreve hora de relógio é dado (chave, comparação,
 * API) ou texto que não vai ao contato. A cerca tem duas partes:
 *
 * 1. Automática: conta, em cada arquivo de `src/clinic`, `src/clientweb`, `src/ai`, `src/push` e
 *    `src/worker` (sem testes nem `evals/`), as construções que produzem relógio: um objeto com
 *    `hour` e `minute` (opções de `Intl.DateTimeFormat`), um template que junta `padStart` com
 *    `:` («`${hh}:${mm}`»), `toLocaleTimeString` e um texto com palavras e «HH:MM» escrito.
 * 2. Manual: `CLOCK_SITES` lista cada arquivo com essas construções, a contagem e o motivo. Um uso
 *    novo, ou num arquivo novo, falha até alguém o justificar aqui ou passar pela casa.
 *
 * Limites, ditos com franqueza: a cerca não segue uma hora «HH:MM» que já existe como dado (o id
 * de um horário da página, o `time` de um slot, o resultado de `localHHMM`) até uma frase; aí a
 * frase usa `spokenClock` por disciplina. Também não vê uma hora escrita por concatenação com `+`
 * nem por `Intl` com opções guardadas numa constante noutro arquivo. A parte 2 prova que cada uso
 * foi olhado, não que a classificação está certa.
 */
const srcDir = join(__dirname, '..', '..')
const ROOTS = ['clinic', 'clientweb', 'ai', 'push', 'worker']
const HOUSE = `clinic${sep}scheduling${sep}spoken-time.ts`

const CLOCK_SITES: Record<string, { count: number; why: string }> = {
  'clinic/scheduling/timezone.ts': { count: 2, why: 'formatadores internos do fuso (minuto do dia, partes): cálculo, nunca texto' },
  'clinic/ai/slot-offer.ts': { count: 2, why: '`localHHMM`: chave «HH:MM» dos horários da página e comparações' },
  'clinic/ai/schedule-context.ts': { count: 1, why: '`hhmm` dos horários livres: dado do validador local (DEC-118), nunca no prompt nem ao contato' },
  'clinic/ai/nlu/temporal.ts': { count: 3, why: 'leitura da hora que a cliente escreveu, normalizada para comparar' },
  'ai/reply-facts.ts': { count: 3, why: 'validador: normaliza as horas do texto do modelo para comparar' },
  'clinic/config/clinic-rules-transfer.ts': { count: 1, why: 'resumo das regras para o painel (transferência), não vai ao contato' },
  'clinic/config/validation.ts': { count: 1, why: 'mensagem de erro de validação da API («24:00»), não vai ao contato' },
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'evals' ? [] : sources(path)
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

const CLOCK_IN_WORDS = /\p{L}[^\n]*\b\d{1,2}:\d{2}\b|\b\d{1,2}:\d{2}\b[^\n]*\p{L}/u

/** Linhas das construções que produzem hora de relógio. */
export function clockConstructions(fileName: string, text: string): number[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const lines: number[] = []
  const at = (node: ts.Node) => lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const keys = new Set(
        node.properties.map((p) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : '')),
      )
      if (keys.has('hour') && keys.has('minute')) at(node)
    } else if (ts.isTemplateExpression(node)) {
      const joined = node.templateSpans.some(
        (s, i) =>
          /^:\d{2}\b/.test(s.literal.text) && /padStart/.test(s.expression.getText(source)) ||
          (s.literal.text.startsWith(':') &&
            i + 1 < node.templateSpans.length &&
            /padStart/.test(s.expression.getText(source) + node.templateSpans[i + 1]!.expression.getText(source))),
      )
      const texts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)]
      if (joined || texts.some((t) => CLOCK_IN_WORDS.test(t))) at(node)
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (CLOCK_IN_WORDS.test(node.text)) at(node)
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'toLocaleTimeString'
    ) {
      at(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return lines
}

describe('cerca: hora de relógio no servidor só como dado', () => {
  it('reconhece as construções', () => {
    expect(clockConstructions('x.ts', "new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' })")).toHaveLength(1)
    expect(clockConstructions('x.ts', "const a = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`")).toHaveLength(1)
    expect(clockConstructions('x.ts', "const a = 'Abrimos às 09:00.'")).toHaveLength(1)
    expect(clockConstructions('x.ts', 'const a = `Abrimos às 09:00, ${nome}.`')).toHaveLength(1)
    expect(clockConstructions('x.ts', 'const a = d.toLocaleTimeString()')).toHaveLength(1)
    expect(clockConstructions('x.ts', "const a = `${String(h).padStart(2, '0')}:00`")).toHaveLength(1)
    expect(clockConstructions('x.ts', 'const a = `Abrimos às ${spokenHour(m)}.`')).toHaveLength(0)
    expect(clockConstructions('x.ts', "const a = '09:00'")).toHaveLength(0)
  })

  it('cada construção de relógio fora da casa está listada e justificada', () => {
    const found: Record<string, number> = {}
    for (const root of ROOTS) {
      for (const path of sources(join(srcDir, root))) {
        if (path.endsWith(HOUSE)) continue
        const n = clockConstructions(path, readFileSync(path, 'utf8')).length
        if (n > 0) found[relative(srcDir, path).split(sep).join('/')] = n
      }
    }
    const listed = Object.fromEntries(Object.entries(CLOCK_SITES).map(([k, v]) => [k, v.count]))
    expect(found, 'texto ao contato: use spokenHour / spokenTimeAt / spokenClock (clinic/scheduling/spoken-time.ts)').toEqual(listed)
  })
})
