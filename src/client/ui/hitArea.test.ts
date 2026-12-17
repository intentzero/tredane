import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Área clicável de 44 px (UX-08, DEC-081). Classe de defeito: a lista de panel.css dá a cada
 * classe um ::after absoluto da largura toda, que estende o alvo de toque do próprio controlo.
 * Posta num recipiente (div, span…) com um controlo dentro, o ::after pinta por cima dos filhos
 * e engole o clique: o interruptor «Aberta neste dia» do Horário e o «Alterar» do Reservar bloco
 * não respondiam ao rato nem ao dedo. Este teste recusa qualquer classe da lista posta num
 * elemento HTML que não seja um controlo (exceto ícone decorativo com aria-hidden, dentro do
 * controlo). Componentes com maiúscula (React Aria, botões próprios) contam como controlo.
 */

const clientDir = join(__dirname, '..')
const panelCss = readFileSync(join(clientDir, 'ui', 'panel.css'), 'utf8')

const INTERACTIVE_HTML = new Set(['button', 'a', 'input', 'label', 'select', 'textarea', 'summary'])

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (name.endsWith('.tsx') && !name.includes('.test.')) out.push(p)
  }
  return out
}

function hitAreaClasses(): string[] {
  const start = panelCss.indexOf('Área clicável ≥ 44 px (UX-08)')
  expect(start).toBeGreaterThan(-1)
  const end = panelCss.indexOf('position: relative;', start)
  const block = panelCss.slice(start, end)
  return [...block.matchAll(/^\.([a-z0-9-]+)\s*[,{]/gm)].map((m) => m[1]!)
}

describe('área clicável de 44 px', () => {
  it('a lista existe e o ::after cobre as mesmas classes', () => {
    const classes = hitAreaClasses()
    expect(classes.length).toBeGreaterThan(10)
    for (const c of classes) expect(panelCss).toContain(`.${c}::after`)
  })

  it('nenhuma classe da lista vai num recipiente que não é controlo', () => {
    const classes = hitAreaClasses()
    const offenders: string[] = []
    for (const file of walk(clientDir)) {
      const src = readFileSync(file, 'utf8')
      for (const cls of classes) {
        const token = new RegExp(`className=[{"'\`][^\\n]*?(?<![\\w-])${cls}(?![\\w-])`, 'g')
        for (const m of src.matchAll(token)) {
          const at = m.index!
          let lt = src.lastIndexOf('<', at)
          while (lt > 0 && !/[A-Za-z]/.test(src[lt + 1] ?? '')) lt = src.lastIndexOf('<', lt - 1)
          const tag = /^<([A-Za-z][\w.]*)/.exec(src.slice(lt))?.[1] ?? '?'
          if (/^[A-Z]/.test(tag) || INTERACTIVE_HTML.has(tag)) continue
          if (src.slice(lt, at + m[0].length + 200).includes('aria-hidden')) continue
          const line = src.slice(0, at).split('\n').length
          offenders.push(`${relative(clientDir, file)}:${line} <${tag} className="…${cls}…">`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
