/**
 * Classe: uma escolha numa tela de configuração da Clínica grava ao tocar, por fora da barra
 * fixa «Salvar» (DEC-377 (3)). Encontrada a 18/12/2026 no «Tempo que o cliente tem para
 * responder»; Paulo, 19/12/2026: passa pela barra. Só os interruptores gravam na hora.
 *
 * A cerca: em `screens/clinic`, o `onChange` de um botão de opção (`type="radio"`) ou de um
 * `Segmented` só muda estado; não chama `save(`, `api.` nem `patch`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = __dirname

function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...sources(p))
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(p)
  }
  return out
}

/** O texto do `onChange={…}` que vem a seguir a `from`, com as chavetas equilibradas. */
function handlerAfter(text: string, from: number): string | null {
  const end = text.indexOf('/>', from)
  const at = text.indexOf('onChange={', from)
  if (at < 0 || (end >= 0 && at > end && !text.slice(from, at).includes('<Segmented'))) return null
  let depth = 0
  for (let i = at + 'onChange='.length; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1)
  }
  return null
}

describe('escolhas da Clínica gravam pela barra (DEC-377 (3))', () => {
  it('nenhum onChange de opção ou de Segmented grava na hora', () => {
    const offenders: string[] = []
    for (const file of sources(ROOT)) {
      const text = readFileSync(file, 'utf8')
      const re = /type="radio"|<Segmented\b/g
      let m: RegExpExecArray | null
      while ((m = re.exec(text))) {
        const h = handlerAfter(text, m.index)
        if (h && /\b(save\w*\(|api\.|patch\w*\()/.test(h)) {
          const line = text.slice(0, m.index).split('\n').length
          offenders.push(`${relative(ROOT, file)}:${line}  ${h.replace(/\s+/g, ' ').slice(0, 90)}`)
        }
      }
    }
    expect(offenders.join('\n')).toBe('')
  })
})
