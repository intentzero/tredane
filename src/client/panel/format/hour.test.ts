// @vitest-environment node
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { clockTime, clockTimeRange, spokenTime, spokenTimeRange } from './dates'
import { spokenClock, spokenHour, spokenRange, timeInputValue } from './hour'

describe('a hora numa só casa (DEC-379)', () => {
  it('hora lida: sem zero à esquerda, minutos só quando existem', () => {
    expect(spokenHour(540)).toBe('9h')
    expect(spokenHour(570)).toBe('9h30')
    expect(spokenHour(0)).toBe('0h')
    expect(spokenHour(1085)).toBe('18h05')
    expect(spokenRange(540, 1080)).toBe('9h às 18h')
  })

  it('hora escrita de relógio, dita numa frase', () => {
    expect(spokenClock('09:00')).toBe('9h')
    expect(spokenClock('14:30')).toBe('14h30')
    expect(spokenClock('00:05')).toBe('0h05')
  })

  it('de um instante, no fuso da clínica: lida na frase, de relógio na coluna', () => {
    const tz = 'America/Sao_Paulo'
    const at = Date.UTC(2026, 11, 18, 17, 0) // 14:00 em São Paulo
    const end = Date.UTC(2026, 11, 18, 18, 30)
    expect(spokenTime(at, tz)).toBe('14h')
    expect(spokenTime(end, tz)).toBe('15h30')
    expect(spokenTimeRange(at, end, tz)).toBe('14h às 15h30')
    expect(clockTime(at, tz)).toBe('14:00')
    expect(clockTimeRange(at, end, tz)).toBe('14:00–15:30')
    expect(spokenTime(Date.UTC(2026, 11, 18, 12, 5), tz)).toBe('9h05')
    expect(clockTime(Date.UTC(2026, 11, 18, 12, 5), tz)).toBe('09:05')
  })

  // Propriedade: as duas formas de um instante dizem a mesma hora, minuto a minuto, num dia inteiro.
  it('para qualquer instante do dia, a hora lida e a de relógio coincidem', () => {
    const tz = 'America/Sao_Paulo'
    const start = Date.UTC(2026, 11, 18, 3, 0)
    for (let i = 0; i < 24 * 60; i += 1) {
      const ms = start + i * 60_000
      expect(spokenTime(ms, tz)).toBe(spokenClock(clockTime(ms, tz)))
    }
  })

  it('valor do campo: sempre HH:MM', () => {
    expect(timeInputValue(540)).toBe('09:00')
    expect(timeInputValue(1085)).toBe('18:05')
  })

  // Propriedade: as duas formas dizem sempre a mesma hora, para qualquer minuto do dia.
  it('para qualquer minuto do dia, a hora lida e o valor do campo coincidem', () => {
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      const [h, m] = timeInputValue(minute).split(':').map(Number)
      const spoken = /^(\d{1,2})h(\d{2})?$/.exec(spokenHour(minute))!
      expect(Number(spoken[1])).toBe(h)
      expect(Number(spoken[2] ?? 0)).toBe(m)
    }
  })
})

/**
 * Cerca: `timeInputValue` só serve o `value` de um campo. Numa frase, num resumo ou num rótulo
 * de leitor de tela a hora é a lida (`spokenHour`, `spokenRange`).
 */
const clientDir = join(__dirname, '..', '..')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

export function timeInputValueOutsideField(fileName: string, text: string): number[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lines: number[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'timeInputValue') {
      const holder = node.parent
      const attr = ts.isJsxExpression(holder) ? holder.parent : null
      const inValue = attr != null && ts.isJsxAttribute(attr) && attr.name.getText(source) === 'value'
      if (!inValue) lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return lines
}

describe('cerca: a forma de relógio só no valor do campo', () => {
  it('reconhece o uso fora do campo', () => {
    expect(timeInputValueOutsideField('x.tsx', 'const a = <input value={timeInputValue(m)} />')).toHaveLength(0)
    expect(timeInputValueOutsideField('x.tsx', 'const a = `fecha às ${timeInputValue(m)}`')).toHaveLength(1)
    expect(timeInputValueOutsideField('x.tsx', 'const a = <p>{timeInputValue(m)}</p>')).toHaveLength(1)
    expect(timeInputValueOutsideField('x.tsx', 'const a = <b aria-label={timeInputValue(m)} />')).toHaveLength(1)
  })

  it('nenhuma tela usa o valor do campo como texto', () => {
    const found = sources(clientDir)
      .filter((path) => !path.endsWith(`format${sep}hour.ts`))
      .flatMap((path) =>
        timeInputValueOutsideField(path, readFileSync(path, 'utf8')).map(
          (line) => `${relative(clientDir, path).split(sep).join('/')}:${line}`,
        ),
      )
    expect(found, 'numa frase use spokenHour ou spokenRange (panel/format/hour.ts)').toEqual([])
  })
})

/**
 * Cerca «frases sim, colunas não» (DEC-379, Paulo, 18/12/2026).
 *
 * Classe: a hora de relógio («14:00») dentro de uma frase, de um resumo ou de um rótulo de leitor
 * de tela. A cerca tem duas partes:
 *
 * 1. Automática: `clockTime` / `clockTimeRange` (ou uma variável que guarda o resultado) não pode
 *    estar num texto com palavras: template com letras, soma com um texto com letras, atributo
 *    de rótulo (`aria-label`, `title`, `alt`, `label`, `placeholder`) ou JSX com texto irmão com
 *    letras. Separadores («·», «–», espaço) não contam como frase.
 * 2. Manual: `CLOCK_SITES` lista cada arquivo que usa a forma de relógio, com a contagem e o
 *    motivo. Um uso novo, ou num arquivo novo, falha até alguém o justificar aqui.
 *
 * Limites, ditos com franqueza: a parte 1 não segue a hora que sai por uma função que a devolve
 * (por isso não há funções de passagem: quem precisa da hora chama `clockTime` no lugar), nem a
 * que atravessa props; não vê uma hora «HH:MM» que já chega escrita (o horário da página da
 * cliente: aí a frase usa `spokenClock` por disciplina); e não olha para as formas de data com
 * hora de `dates.ts` (`formatDateTime`, `formatWhen`…), que continuam de relógio (Em aberto).
 * A parte 2 prova que cada uso foi olhado, não que a classificação está certa.
 */
const CLOCK_FNS = new Set(['clockTime', 'clockTimeRange'])
const LABEL_ATTRS = new Set(['aria-label', 'aria-description', 'title', 'alt', 'label', 'placeholder'])
const hasWord = (text: string) => /\p{L}/u.test(text)

export type ClockUse = { line: number; inPhrase: boolean }

/**
 * As formas de data com hora de relógio («qua. 16/12 · 14:00», «Hoje · 14:00»): ficam sozinhas
 * numa célula, num título ou num carimbo. Numa frase a cerca recusa-as: a frase usa
 * `formatWhenInSentence` ou `formatDateTimeInSentence` («hoje às 14h»).
 */
const DATE_CLOCK_FNS = new Set(['formatDateTime', 'formatDateTimeRange', 'formatWhen', 'formatAppointmentWhen', 'whenCell'])
let activeFns = CLOCK_FNS

function isClockCall(node: ts.Node): node is ts.CallExpression {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && activeFns.has(node.expression.text)
}

/** O nó está num texto com palavras? Sobe até à fronteira da função ou do elemento JSX. */
function inPhrase(node: ts.Node, source: ts.SourceFile): boolean {
  let child: ts.Node = node
  for (let up = node.parent; up; child = up, up = up.parent) {
    if (ts.isTemplateExpression(up)) {
      if (hasWord(up.head.text) || up.templateSpans.some((s) => hasWord(s.literal.text))) return true
    } else if (ts.isBinaryExpression(up) && up.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const other = up.left === child ? up.right : up.left
      if (ts.isStringLiteralLike(other) && hasWord(other.text)) return true
    } else if (ts.isJsxAttribute(up)) {
      return LABEL_ATTRS.has(up.name.getText(source))
    } else if (ts.isJsxExpression(up) && (ts.isJsxElement(up.parent) || ts.isJsxFragment(up.parent))) {
      return up.parent.children.some((c) => ts.isJsxText(c) && hasWord(c.text))
    } else if (ts.isFunctionLike(up) || ts.isSourceFile(up)) {
      return false
    }
  }
  return false
}

/** A expressão é a chamada, ou escolhe entre ramos em que um é a chamada (`a ? clockTime() : null`). */
function yieldsClock(expr: ts.Expression): boolean {
  if (isClockCall(expr)) return true
  if (ts.isParenthesizedExpression(expr)) return yieldsClock(expr.expression)
  if (ts.isConditionalExpression(expr)) return yieldsClock(expr.whenTrue) || yieldsClock(expr.whenFalse)
  return false
}

export function clockUses(fileName: string, text: string, fns: Set<string> = CLOCK_FNS): ClockUse[] {
  activeFns = fns
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const uses: ClockUse[] = []
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
  const visit = (node: ts.Node) => {
    if (isClockCall(node)) {
      const use: ClockUse = { line: lineOf(node), inPhrase: inPhrase(node, source) }
      // A hora guardada numa variável: cada leitura dela, no mesmo bloco, vale como a chamada.
      const decl = node.parent
      const holder = ts.isVariableDeclaration(decl) ? decl : null
      const viaBranch =
        !holder && ts.isVariableDeclaration(decl.parent) && decl.parent.initializer && yieldsClock(decl.parent.initializer)
          ? decl.parent
          : null
      const variable = holder ?? viaBranch
      if (variable && ts.isIdentifier(variable.name)) {
        const name = variable.name.text
        let scope: ts.Node = variable
        while (scope.parent && !ts.isBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent
        const read = (n: ts.Node) => {
          if (ts.isIdentifier(n) && n.text === name && n !== variable.name && inPhrase(n, source)) use.inPhrase = true
          ts.forEachChild(n, read)
        }
        read(scope)
      }
      uses.push(use)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return uses
}

/**
 * Onde a forma de relógio fica, por arquivo (caminho a partir de `src/client`): quantas chamadas
 * e porquê. «precisa do Paulo» marca o que ficou como estava por não ser claro se é frase ou
 * coluna (lista na DEC-379).
 */
const CLOCK_SITES: Record<string, { calls: number; why: string }> = {
  'panel/screens/agenda/AgendaDayList.tsx': {
    calls: 6,
    why: 'a hora à esquerda de cada linha da lista do dia e a pílula «Agora 14:32» nessa coluna',
  },
  'panel/screens/agenda/AgendaDayWeek.tsx': {
    calls: 7,
    why: 'a hora que abre cada cartão da grade (2), o cartão do livre «Livre 14:00–16:00» com o Pix pendente (2), o nome acessível do cartão tracejado (1) e a chave «HH:MM» que vai para o Agendar (2)',
  },
  'panel/screens/agenda/AgendaWeekGrid.tsx': {
    calls: 4,
    why: 'a pílula de «agora» na régua das horas, a hora de cada cartão da grade da Semana e o nome acessível desses cartões',
  },
  'panel/screens/agenda/AgendaDayTeam.tsx': {
    calls: 7,
    why: 'a pílula de «agora» na régua, a hora de cada bloco da linha, o livre «+ 14:00» e o nome acessível desses botões (com o Pix pendente no do livre)',
  },
  'panel/screens/agenda/AgendarScreen.tsx': {
    calls: 5,
    why: 'botões de horário em grade (1), chave «HH:MM» comparada com a rota (2), mensagem ao contato (1, Em aberto) e o rascunho «Hoje, 14:00» (1, precisa do Paulo)',
  },
  'panel/screens/agenda/agendarModel.ts': {
    calls: 2,
    why: 'data com intervalo «Hoje, qua. 16/12 · 14:00 – 15:00» (precisa do Paulo)',
  },
  'panel/screens/agenda/AgendaContext.tsx': {
    calls: 2,
    why: 'intervalo solto «14:00 – 15:00» no cartão do próximo horário (precisa do Paulo)',
  },
  'panel/screens/agenda/CompromissoScreen.tsx': {
    calls: 2,
    why: 'intervalo solto «14:00 – 15:00» no topo do horário aberto (precisa do Paulo)',
  },
  'panel/screens/agenda/NeedsYouList.tsx': {
    calls: 1,
    why: 'data com hora «qui. 19/12 · 10:00» quando não é hoje (precisa do Paulo)',
  },
  'panel/screens/inicio/InicioScreen.tsx': {
    calls: 3,
    why: 'a coluna das horas dos próximos horários (2) e a chave «HH:MM» da rota do Agendar (1)',
  },
  'panel/screens/inicio/DayStrip.tsx': {
    calls: 2,
    why: 'a marca «agora 15:18» na régua do dia (canvas da DEC-331) e a hora que abre o cartão do próximo',
  },
  'panel/screens/inbox/InboxThread.tsx': { calls: 2, why: 'a hora de cada mensagem e de cada evento da conversa' },
  'panel/screens/inbox/format.ts': { calls: 1, why: 'a hora da última mensagem, na coluna da lista de conversas' },
  'panel/screens/inbox/ContactAgendaSheet.tsx': {
    calls: 5,
    why: 'data com hora e com intervalo «qua. 16/12 · 14:00–15:00» (precisa do Paulo)',
  },
  'panel/screens/holds/ReservarBlocoSheet.tsx': {
    calls: 3,
    why: 'botões de horário em grade (1) e o nome acessível de cada botão (2)',
  },
  'panel/screens/holds/holdFormat.ts': { calls: 1, why: 'mensagem ao contato (Em aberto na DEC-379)' },
  'panel/screens/clinic/BlockForm.tsx': {
    calls: 1,
    why: 'lista dos horários marcados que o bloqueio apanha, uma hora por linha (precisa do Paulo)',
  },
  'panel/screens/clinic/DateHoursForm.tsx': {
    calls: 1,
    why: 'lista dos horários marcados que ficam fora, uma hora por linha (precisa do Paulo)',
  },
  'clientweb/ClientWebApp.tsx': { calls: 2, why: 'a hora que abre cada cartão e cada linha das marcações' },
  'clientweb/AppointmentRow.tsx': { calls: 1, why: 'a hora que abre a linha da marcação' },
}

/**
 * As frases em que a forma de relógio fica de propósito, por arquivo.
 *
 * «Nome acessível»: o `aria-label` de um botão ou cartão que mostra a hora de relógio repete a
 * hora como está à vista («14:00, Ana, Limpeza de pele…»), para o nome dito conter o texto que se
 * vê (WCAG 2.5.3). Lê a regra «rótulo de leitor de tela: hora lida» à letra ao contrário; está na
 * lista «precisa do Paulo» da DEC-379.
 */
const CLOCK_IN_PHRASE: Record<string, { uses: number; why: string }> = {
  'panel/screens/agenda/AgendaDayList.tsx': { uses: 1, why: '«Agora 14:32»: a pílula de agora, na coluna das horas' },
  'panel/screens/inicio/DayStrip.tsx': { uses: 1, why: '«agora 15:18»: a marca da régua do dia, como no canvas' },
  'panel/screens/agenda/AgendarScreen.tsx': {
    uses: 2,
    why: 'mensagem ao contato («…, às 14:00»), Em aberto (1); nome acessível do botão de horário (1)',
  },
  'panel/screens/agenda/AgendaDayTeam.tsx': {
    uses: 5,
    why: 'nome acessível do bloco, do cartão tracejado e do livre «+ 14:00» (este com início, fim e Pix pendente)',
  },
  'panel/screens/agenda/AgendaDayWeek.tsx': {
    uses: 3,
    why: 'cartão do livre na grade («Livre 14:00–16:00», «Pix pendente às 11:30») e nome acessível do cartão tracejado',
  },
  'panel/screens/agenda/AgendaWeekGrid.tsx': { uses: 2, why: 'nome acessível do cartão e do cartão tracejado' },
  'panel/screens/holds/ReservarBlocoSheet.tsx': { uses: 2, why: 'nome acessível do botão de horário («14:00 até 15:00»)' },
}

/** Nomes das cópias antigas: não voltam (o cronômetro de `auth/AuthParts.tsx` não é hora do dia). */
/** Data com hora de relógio dentro de uma frase: exceções, com a contagem. Vazio de propósito. */
const DATE_CLOCK_IN_PHRASE: Record<string, number> = {}

const OLD_NAMES = /\b(formatTime|formatTimeRange|formatSlotTime|formatClockTime|formatHourCompact)\b/

describe('cerca: frases sim, colunas não (DEC-379)', () => {
  const panelAndPage = sources(clientDir).filter((path) => {
    const rel = relative(clientDir, path).split(sep).join('/')
    return !rel.startsWith('admin/') && rel !== 'panel/format/dates.ts'
  })
  const usesByFile = new Map<string, ClockUse[]>()
  for (const path of panelAndPage) {
    const uses = clockUses(path, readFileSync(path, 'utf8'))
    if (uses.length > 0) usesByFile.set(relative(clientDir, path).split(sep).join('/'), uses)
  }

  it('reconhece a hora de relógio numa frase', () => {
    const phrase = (code: string) => clockUses('x.tsx', code).filter((u) => u.inPhrase).length
    expect(phrase('const a = `fecha às ${clockTime(ms, tz)}`')).toBe(1)
    expect(phrase('const a = "fecha às " + clockTime(ms, tz)')).toBe(1)
    expect(phrase('const a = <b aria-label={clockTime(ms, tz)} />')).toBe(1)
    expect(phrase('const a = <b aria-label={`${clockTime(ms, tz)}, ${name}`} />')).toBe(1)
    expect(phrase('const a = <p>Livre até {clockTime(ms, tz)}</p>')).toBe(1)
    expect(phrase('const a = <p>{on ? clockTime(ms, tz) : null} ocupado</p>')).toBe(1)
    expect(phrase('function f() { const t = clockTime(ms, tz); return `vence às ${t}` }')).toBe(1)
    expect(phrase('function f() { const t = on ? clockTime(ms, tz) : null; return <p>até {t}</p> }')).toBe(1)
    expect(phrase('const a = `das ${clockTimeRange(a, b, tz)}`')).toBe(1)
  })

  it('aceita a hora de relógio em coluna', () => {
    const phrase = (code: string) => clockUses('x.tsx', code).filter((u) => u.inPhrase).length
    expect(phrase('const a = <span className="agenda-row-time">{clockTime(ms, tz)}</span>')).toBe(0)
    expect(phrase('const a = <strong>{clockTime(ms, tz)} · {name}</strong>')).toBe(0)
    expect(phrase('const a = `${day} · ${clockTime(ms, tz)}`')).toBe(0)
    expect(phrase('const a = { time: clockTime(ms, tz) }')).toBe(0)
    expect(phrase('function f() { const t = clockTime(ms, tz); return <span>{t}</span> }')).toBe(0)
    // A frase está noutra função: a chamada que só devolve a hora não é a frase.
    expect(phrase('const t = (ms) => clockTime(ms, tz); const a = `às ${x}`')).toBe(0)
  })

  it('a forma de relógio só nos arquivos da lista, com a contagem da lista', () => {
    const found = Object.fromEntries([...usesByFile].map(([file, uses]) => [file, uses.length]))
    const listed = Object.fromEntries(Object.entries(CLOCK_SITES).map(([file, site]) => [file, site.calls]))
    expect(
      found,
      'numa frase use spokenTime ou spokenTimeRange; se é coluna, acrescente o arquivo a CLOCK_SITES com o motivo',
    ).toEqual(listed)
    for (const site of Object.values(CLOCK_SITES)) expect(site.why.length).toBeGreaterThan(10)
  })

  it('nenhuma frase com a hora de relógio fora das exceções', () => {
    const found = Object.fromEntries(
      [...usesByFile]
        .map(([file, uses]) => [file, uses.filter((u) => u.inPhrase).length] as const)
        .filter(([, n]) => n > 0),
    )
    const allowed = Object.fromEntries(Object.entries(CLOCK_IN_PHRASE).map(([file, x]) => [file, x.uses]))
    expect(found, 'numa frase, num resumo ou num rótulo de leitor de tela a hora é a lida (spokenTime)').toEqual(
      allowed,
    )
  })

  it('reconhece a data com hora de relógio numa frase e aceita-a sozinha', () => {
    const phrase = (code: string) => clockUses('x.tsx', code, DATE_CLOCK_FNS).filter((u) => u.inPhrase).length
    expect(phrase('const a = `vale até ${formatDateTime(ms, tz)}`')).toBe(1)
    expect(phrase('const a = <p>Próximo: {formatWhen(ms, tz)}</p>')).toBe(1)
    expect(phrase('const a = <b aria-label={`Marcação de ${formatAppointmentWhen(ms, tz)}`} />')).toBe(1)
    expect(phrase('function f() { const w = formatDateTime(ms, tz); return `Desde ${w}, nada chega` }')).toBe(1)
    expect(phrase('const a = <strong>{formatDateTime(ms, tz)}</strong>')).toBe(0)
    expect(phrase('const a = `${formatDateTime(ms, tz)} · ${name}`')).toBe(0)
    expect(phrase('const a = <h1>{formatAppointmentWhen(ms, tz)}</h1>')).toBe(0)
  })

  it('nenhuma frase com a data com hora de relógio fora das exceções', () => {
    const found: Record<string, number> = {}
    for (const path of panelAndPage) {
      const n = clockUses(path, readFileSync(path, 'utf8'), DATE_CLOCK_FNS).filter((u) => u.inPhrase).length
      if (n > 0) found[relative(clientDir, path).split(sep).join('/')] = n
    }
    expect(
      found,
      'numa frase a data com hora é a lida: formatWhenInSentence ou formatDateTimeInSentence («hoje às 14h»)',
    ).toEqual(DATE_CLOCK_IN_PHRASE)
  })

  it('as cópias antigas da hora não voltam', () => {
    const found = panelAndPage
      .filter((path) => OLD_NAMES.test(readFileSync(path, 'utf8')))
      .map((path) => relative(clientDir, path).split(sep).join('/'))
    expect(found, 'a hora de um instante vive em panel/format/dates.ts').toEqual([])
  })
})
