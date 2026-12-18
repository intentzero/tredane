import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * DEC-361: a lista de Conversas tem o título «Conversas» no celular, e só no celular.
 * Fence por fonte: o título existe nos dois ramos da lista (com conversas e vazia) e o CSS
 * só o mostra abaixo de 768 px.
 */
describe('título «Conversas» no celular (DEC-361)', () => {
  const list = readFileSync(join(__dirname, 'InboxList.tsx'), 'utf8')
  const css = readFileSync(join(__dirname, '../../../ui/panel.css'), 'utf8')

  it('aparece na lista e na lista vazia, e é aria-hidden (o h1 do shell fica para o leitor de tela)', () => {
    expect(list.match(/<PhoneTitle \/>/g)).toHaveLength(2)
    expect(list).toMatch(/className="inbox-phone-title" aria-hidden="true"/)
  })

  it('o CSS esconde-o por defeito e mostra-o só no celular', () => {
    expect(css).toMatch(/\.inbox-phone-title \{\s*display: none;/)
    expect(css).toMatch(/@media \(max-width: 767\.98px\) \{\s*\.inbox-phone-title \{\s*display: block;/)
  })
})
