/**
 * DEC-239 — a saída do redator só chega a um efeito pelo campo fechado `tipo`; a leitura de
 * prosa que resta só recusa.
 */
import { describe, expect, it } from 'vitest'
import type { AiContextPayload } from '../../ai'
import { URL_IN_TEXT_RE, validateClientOutbound } from './outbound-validate'
import { TEAM_PROMISE_WITHOUT_KIND, decideRedactorOutput } from './redactor-reply'

const context: AiContextPayload = {
  contactFirstName: 'Carla',
  stage: null,
  services: [],
  messages: [{ direction: 'inbound', body: 'Fazem pacote para noivas?' }],
  hasClinicOutbound: false,
  clinicOutboundCount: 0,
}

const raw = (mensagem: string, tipo?: string) =>
  JSON.stringify({ mensagem, notas: '', ...(tipo ? { tipo } : {}) })

describe('decideRedactorOutput', () => {
  it('resposta simples passa com o tipo declarado', () => {
    const d = decideRedactorOutput(raw('Temos pacotes o ano todo.', 'resposta'), { context })
    expect(d).toEqual({ ok: true, text: 'Temos pacotes o ano todo.', notes: '', kind: 'resposta' })
  })

  it('sem `tipo` vale resposta', () => {
    const d = decideRedactorOutput(raw('Temos pacotes o ano todo.'), { context })
    expect(d.ok && d.kind).toBe('resposta')
  })

  it('promessa de equipe só passa com `nao_sei`', () => {
    const promise = 'Não tenho essa informação, a equipe confirma.'
    const ok = decideRedactorOutput(raw(promise, 'nao_sei'), { context })
    expect(ok.ok && ok.kind).toBe('nao_sei')
    for (const tipo of [undefined, 'resposta', 'localizacao']) {
      const d = decideRedactorOutput(raw(promise, tipo), { context })
      expect(d).toEqual({ ok: false, rejection: TEAM_PROMISE_WITHOUT_KIND })
    }
  })

  it('`tipo` fora da lista é rejeitado antes de qualquer efeito', () => {
    const d = decideRedactorOutput(raw('Oi!', 'handoff'), { context })
    expect(d).toEqual({ ok: false, rejection: 'invalid_types' })
  })

  it('link no texto do modelo é rejeitado, qualquer que seja o tipo', () => {
    for (const tipo of ['resposta', 'nao_sei', 'localizacao']) {
      const d = decideRedactorOutput(raw('Veja em https://maps.app.goo.gl/x', tipo), { context })
      expect(d).toEqual({ ok: false, rejection: 'contains_url' })
    }
  })
})

describe('link no texto (validador único)', () => {
  it('reconhece as formas de link e não confunde hora, preço ou reticências', () => {
    for (const t of ['https://x.example', 'http://x.example', 'www.clinica.com', 'clinica.com.br', 'maps.app.goo.gl/abc']) {
      expect(URL_IN_TEXT_RE.test(t)).toBe(true)
    }
    for (const t of ['Abrimos às 09:00.', 'Custa R$ 150,00.', 'Então... até já', 'seg–sex 9–18', 'Dra. Ana atende.']) {
      expect(URL_IN_TEXT_RE.test(t)).toBe(false)
    }
  })

  it('só o texto do modelo é recusado por link; frase do backend não', () => {
    expect(validateClientOutbound('Veja em https://x.example', { source: 'llm' })).toEqual({
      ok: false,
      reason: 'contains_url',
    })
    expect(validateClientOutbound('Veja em https://x.example', { source: 'phrase' })).toEqual({ ok: true })
  })
})
