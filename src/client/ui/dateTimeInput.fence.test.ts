// @vitest-environment node
/**
 * Cerca do campo de hora e de data (análise do desktop, 18/12/2026).
 *
 * Classe: cada tela estilizava o seu `<input type="time|date">` com uma receita própria para o
 * WebKit do iPhone (três em `panel.css`, nenhuma no admin). Camada: os estilos por tela e o JSX
 * que escreve o campo nativo. Referência: `ui/DateTimeInput.tsx` com `ui/datetime.css`.
 *
 * O teste recusa, em todo o `src/client`: (1) um campo nativo de hora, data ou mês escrito fora
 * do componente; (2) CSS que mexa nas partes internas do WebKit ou escolha o campo pelo tipo
 * fora de `datetime.css`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const clientDir = join(__dirname, '..')
const NATIVE = new Set(['time', 'date', 'month', 'datetime-local', 'week'])
const HOME_TSX = 'ui/DateTimeInput.tsx'
const HOME_CSS = 'ui/datetime.css'
const CSS_RECIPE = /::-webkit-date-and-time-value|::-webkit-datetime-edit|\[type=['"]?(?:time|date|month|datetime-local|week)['"]?\]/

function files(dir: string, keep: (name: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path, keep)
    return keep(name) ? [path] : []
  })
}

const rel = (path: string) => relative(clientDir, path).split(sep).join('/')

/** Linhas onde um elemento JSX recebe `type` com um dos tipos nativos de data e hora. */
export function nativeDateTimeInputs(fileName: string, text: string): number[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lines: number[] = []
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'type' && node.initializer) {
      const init = node.initializer
      const value = ts.isStringLiteral(init)
        ? init.text
        : ts.isJsxExpression(init) && init.expression && ts.isStringLiteralLike(init.expression)
          ? init.expression.text
          : null
      const tag = node.parent.parent.tagName.getText(source)
      if (value && NATIVE.has(value) && tag !== 'DateTimeInput') {
        lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return lines
}

describe('cerca: um só campo de hora e de data', () => {
  it('reconhece o campo nativo escrito à mão', () => {
    expect(nativeDateTimeInputs('x.tsx', 'const a = <input type="time" value={v} />')).toHaveLength(1)
    expect(nativeDateTimeInputs('x.tsx', "const a = <Input type={'date'} />")).toHaveLength(1)
    expect(nativeDateTimeInputs('x.tsx', 'const a = <DateTimeInput type="time" value={v} />')).toHaveLength(0)
    expect(nativeDateTimeInputs('x.tsx', 'const a = <input type="text" />')).toHaveLength(0)
  })

  it('nenhuma tela escreve o campo nativo fora de DateTimeInput', () => {
    const found = files(clientDir, (n) => n.endsWith('.tsx') && !/\.test\.tsx$/.test(n))
      .filter((path) => rel(path) !== HOME_TSX)
      .flatMap((path) => nativeDateTimeInputs(path, readFileSync(path, 'utf8')).map((line) => `${rel(path)}:${line}`))
    expect(found, 'use DateTimeInput (ui/DateTimeInput.tsx)').toEqual([])
  })

  it('só datetime.css tem a receita do WebKit', () => {
    const found = files(clientDir, (n) => n.endsWith('.css'))
      .filter((path) => rel(path) !== HOME_CSS)
      .flatMap((path) =>
        readFileSync(path, 'utf8')
          .split('\n')
          .flatMap((line, i) => (CSS_RECIPE.test(line) ? [`${rel(path)}:${i + 1}`] : [])),
      )
    expect(found, 'a receita do campo nativo vive em ui/datetime.css').toEqual([])
  })

  it('a receita não depende da altura da linha, não colapsa vazia e não amplia ao focar', () => {
    const css = readFileSync(join(clientDir, HOME_CSS), 'utf8')
    const root = /\.panel-datetime \{([^}]*)\}/s.exec(css)?.[1] ?? ''
    expect(root).toMatch(/display:\s*flex/)
    expect(root).toMatch(/align-items:\s*center/)
    expect(root).toMatch(/line-height:\s*normal/)
    expect(root).toMatch(/-webkit-appearance:\s*none/)
    expect(root).toMatch(/min-height:\s*var\(--panel-datetime-h\)/)
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.panel-datetime \{\s*font-size:\s*max\(16px,/)
    expect(css).toMatch(
      /\.panel-datetime::-webkit-datetime-edit,\s*\.panel-datetime::-webkit-date-and-time-value \{[^}]*min-height:/s,
    )
    // O campo pequeno só encolhe com rato: ao toque o alvo nunca fica abaixo do de toque.
    expect(css).toMatch(/@media \(pointer: fine\) \{\s*\.panel-datetime\[data-size='sm'\]/)
    expect(css.replace(/@media \(pointer: fine\) \{[^}]*\}\s*\}/s, '')).not.toMatch(/data-size='sm'/)
  })
})
