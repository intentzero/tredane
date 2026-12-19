// @vitest-environment node
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { spokenHour, spokenRange, timeInputValue } from './hour'

describe('a hora numa só casa (DEC-379)', () => {
  it('hora lida: sem zero à esquerda, minutos só quando existem', () => {
    expect(spokenHour(540)).toBe('9h')
    expect(spokenHour(570)).toBe('9h30')
    expect(spokenHour(0)).toBe('0h')
    expect(spokenHour(1085)).toBe('18h05')
    expect(spokenRange(540, 1080)).toBe('9h às 18h')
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
