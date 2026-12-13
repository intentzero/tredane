/**
 * DEC-239 — a saída do redator só chega a um efeito pelo campo fechado `tipo`; a leitura de
 * prosa que resta só recusa.
 */
import { describe, expect, it } from 'vitest'
import { buildExceptionClinicFacts, exceptionFactKeys, guardRedactorOutput, type AiContextPayload } from '../../ai'
import { URL_IN_TEXT_RE, validateClientOutbound } from './outbound-validate'
import { OWN_FOLLOW_UP_PROMISE, TEAM_PROMISE_WITHOUT_KIND, decideRedactorOutput, factsForPartial, redactorVerdictOnFacts } from './redactor-reply'

const context: AiContextPayload = {
  contactFirstName: 'Carla',
  stage: null,
  services: [],
  messages: [{ direction: 'inbound', body: 'Fazem pacote para noivas?' }],
  hasClinicOutbound: false,
  clinicOutboundCount: 0,
}

const withFacts: AiContextPayload = {
  ...context,
  clinic: {
    name: 'Clínica Fictícia',
    timezone: 'America/Sao_Paulo',
    nowLabel: 'quinta-feira, 10/12/2026 10:00',
    today: '2026-12-10',
    openingHours: ['segunda a sexta: 09:00–18:00'],
    reschedulePolicy: 'Remarque até 24 horas antes.',
    cancellationPolicy: null,
  },
}

const raw = (mensagem: string, tipo: string = 'resposta', fatos_usados: unknown = ['nome']) =>
  JSON.stringify({ mensagem, notas: '', tipo, fatos_usados })

describe('decideRedactorOutput', () => {
  it('resposta com um fato usado passa como resposta', () => {
    const d = decideRedactorOutput(raw('Temos pacotes o ano todo.'), { context: withFacts })
    expect(d).toEqual({
      ok: true,
      text: 'Temos pacotes o ano todo.',
      notes: '',
      kind: 'resposta',
      factsUsed: ['nome'],
    })
  })

  it('promessa de equipe só passa com `nao_sei`', () => {
    const promise = 'Não tenho essa informação, a equipe confirma.'
    const ok = decideRedactorOutput(raw(promise, 'nao_sei', []), { context: withFacts })
    expect(ok.ok && ok.kind).toBe('nao_sei')
    for (const tipo of ['resposta', 'localizacao']) {
      const d = decideRedactorOutput(raw(promise, tipo), { context: withFacts })
      expect(d).toEqual({ ok: false, rejection: TEAM_PROMISE_WITHOUT_KIND })
    }
  })

  // DEC-273: a resposta parcial (o facto responde a uma parte, a equipe confirma o resto) tem tipo
  // próprio; antes, com `resposta`, era recusada e saía a frase da DEC-107.
  it('`parcial` aceita a promessa de equipe; `resposta` com a mesma mensagem continua recusada', () => {
    const partial = 'Recomendamos de 8 a 10 sessões; a equipe confirma o ideal para você.'
    const ok = decideRedactorOutput(raw(partial, 'parcial', ['nome']), { context: withFacts })
    expect(ok.ok && ok.kind).toBe('parcial')
    const no = decideRedactorOutput(raw(partial, 'resposta', ['nome']), { context: withFacts })
    expect(no).toEqual({ ok: false, rejection: TEAM_PROMISE_WITHOUT_KIND })
  })

  // ADR-0020 §5.10: a IA escreve uma só mensagem por turno; a promessa de outra é recusada com
  // qualquer tipo (laboratório 11/12/2026, «Já te respondo com o que for possível…»).
  it('promessa de mensagem própria é recusada com qualquer tipo', () => {
    const own = 'Sobre a sala de espera, a equipe confirma. Já te respondo sobre a limpeza de pele também.'
    for (const tipo of ['resposta', 'nao_sei', 'parcial']) {
      const d = decideRedactorOutput(raw(own, tipo, []), { context: withFacts })
      expect(d.ok, tipo).toBe(false)
    }
    const d = decideRedactorOutput(raw('Vou verificar e te aviso.', 'nao_sei', []), { context: withFacts })
    expect(d).toEqual({ ok: false, rejection: OWN_FOLLOW_UP_PROMISE })
  })

  it('`tipo` fora da lista é rejeitado antes de qualquer efeito', () => {
    const d = decideRedactorOutput(raw('Oi!', 'handoff'), { context: withFacts })
    expect(d).toEqual({ ok: false, rejection: 'invalid_types' })
  })

  it('link no texto do modelo é rejeitado, qualquer que seja o tipo', () => {
    for (const tipo of ['resposta', 'nao_sei', 'parcial', 'localizacao']) {
      const d = decideRedactorOutput(raw('Veja em https://maps.app.goo.gl/x', tipo), { context: withFacts })
      expect(d).toEqual({ ok: false, rejection: 'contains_url' })
    }
  })
})

/**
 * ADR-0020 passo 2. Classe: a saída do redator é recuperada de dentro de prosa. Camada: a
 * fronteira da saída do redator. Prova: a leitura estrita recusa toda forma que não seja o objeto
 * exato da ferramenta, e `fatos_usados` só aceita chaves enviadas. Os fatos usados só se registam:
 * o efeito continua a ser o `tipo` (a regra «sem fato vale nao_sei» saiu, ADR-0020 §5.1).
 */
describe('envelope fechado do redator (ADR-0020 §3.4)', () => {
  const SENT = ['nome', 'localizacao', 'agora', 'expediente', 'regras'] as const
  const text = 'Abrimos de segunda a sexta, das 09:00 às 18:00.'

  it('as chaves enviadas são as dos fatos presentes no contexto', () => {
    expect(exceptionFactKeys(withFacts)).toEqual([...SENT])
    expect(exceptionFactKeys(withFacts, 'R$ 150,00')).toEqual([...SENT, 'calculado'])
    expect(exceptionFactKeys(context)).toEqual([])
  })

  for (const tipo of ['resposta', 'nao_sei', 'localizacao'] as const) {
    it(`${tipo} sem nenhum fato usado`, () => {
      const d = decideRedactorOutput(raw(text, tipo, []), { context: withFacts })
      // Cortesia («De nada!») não usa fato e não é falta de resposta: o efeito é o `tipo`.
      expect(d.ok && d.kind).toBe(tipo)
      expect(d.ok && d.factsUsed).toEqual([])
    })
    for (const key of SENT) {
      it(`${tipo} com o fato «${key}»`, () => {
        const d = decideRedactorOutput(raw(text, tipo, [key]), { context: withFacts })
        expect(d.ok && d.kind).toBe(tipo)
        expect(d.ok && d.factsUsed).toEqual([key])
      })
    }
  }

  it.each([
    ['chave que não foi enviada neste pedido', ['cancelamento']],
    ['chave que só existe com fatos calculados', ['calculado']],
    ['chave inventada', ['preco_promocional']],
    ['uma certa e uma inventada', ['nome', 'catalogo']],
    ['não é lista', 'nome'],
    ['lista com não-texto', [1]],
  ])('fatos_usados recusado: %s', (_name, used) => {
    const d = decideRedactorOutput(raw(text, 'resposta', used), { context: withFacts })
    expect(d).toEqual({ ok: false, rejection: 'invalid_types' })
  })

  it('sem contexto de clínica nenhuma chave vale; sem fato, o efeito é o tipo declarado', () => {
    expect(decideRedactorOutput(raw('Oi!', 'resposta', ['nome']), { context })).toEqual({
      ok: false,
      rejection: 'invalid_types',
    })
    const d = decideRedactorOutput(raw('Oi!', 'resposta', []), { context })
    expect(d.ok && d.kind).toBe('resposta')
  })

  const obj = { mensagem: text, notas: '', tipo: 'resposta', fatos_usados: ['nome'] }
  it.each([
    ['prosa solta', text],
    ['JSON dentro de prosa', `Claro! ${JSON.stringify(obj)}`],
    ['JSON entre cercas de código', '```json\n' + JSON.stringify(obj) + '\n```'],
    ['JSON truncado', JSON.stringify(obj).slice(0, -8)],
    ['formato antigo sem fatos_usados', JSON.stringify({ mensagem: text, notas: '', tipo: 'resposta' })],
    ['formato antigo sem tipo', JSON.stringify({ mensagem: text, notas: '' })],
    ['sinónimo de campo', JSON.stringify({ message: text, notas: '', tipo: 'resposta', fatos_usados: [] })],
    ['campo a mais', JSON.stringify({ ...obj, acao: 'pausar' })],
    ['lista no topo', JSON.stringify([obj])],
    ['mensagem vazia', JSON.stringify({ ...obj, mensagem: '   ' })],
    ['notas como lista', JSON.stringify({ ...obj, notas: ['x'] })],
  ])('leitura estrita recusa: %s', (_name, output) => {
    expect(decideRedactorOutput(output, { context: withFacts }).ok).toBe(false)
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

// ADR-0020 §5.12 (laboratório de 12/12/2026): o redator recebia a política de cancelamento com «sinal
// de R$ 50,00» e, ao citá-la, era recusado por `price_not_in_catalog` (a cliente recebia DEC-107). A
// classe: os factos dados ao redator e os que o validador aceita vinham de listas diferentes. Matriz:
// cada facto que pode levar um valor, e valores que não estão em lado nenhum (continuam recusados).
describe('§5.12: valor em R$ dado ao redator como facto não é recusado', () => {
  const clinic = withFacts.clinic!
  const service = {
    id: 'svc_1',
    name: 'Limpeza de pele',
    durationMinutes: 60,
    priceCents: 18_000,
    active: true,
  } as unknown as AiContextPayload['services'][number]
  const cases: Array<[string, AiContextPayload, string | undefined, string]> = [
    [
      'cancelamento',
      { ...withFacts, clinic: { ...clinic, cancellationPolicy: 'Sinal de R$ 50,00 por Pix; com menos de 24 h não se devolve.' } },
      undefined,
      'Aceitamos, e o sinal de R$ 50,00 é por Pix.',
    ],
    [
      'remarcação',
      { ...withFacts, clinic: { ...clinic, reschedulePolicy: 'Remarcar com menos de 24 h tem taxa de R$ 30,00.' } },
      undefined,
      'Pode remarcar; com menos de 24 h há uma taxa de R$ 30,00.',
    ],
    ['valor calculado', withFacts, 'Limpeza de pele: R$ 180,00, 60 min.', 'A limpeza de pele custa R$ 180,00.'],
    ['catálogo', { ...withFacts, services: [service] }, undefined, 'A limpeza de pele custa R$ 180,00.'],
  ]
  for (const [source, ctx, computedFacts, message] of cases) {
    it(`${source}: «${message}» passa`, () => {
      const d = decideRedactorOutput(raw(message), { context: ctx, computedFacts })
      expect(d.ok).toBe(true)
    })
  }
  for (const message of [
    'O sinal é de R$ 70,00.',
    'Hoje a limpeza de pele está por R$ 150,00.',
    'Parcelamos em 3x de R$ 60,00.',
  ]) {
    it(`valor em lado nenhum continua recusado: «${message}»`, () => {
      const ctx = { ...withFacts, services: [service], clinic: { ...clinic, cancellationPolicy: 'Sinal de R$ 50,00 por Pix.' } }
      const d = decideRedactorOutput(raw(message), { context: ctx, computedFacts: 'Limpeza de pele: R$ 180,00, 60 min.' })
      expect(d).toEqual({ ok: false, rejection: 'price_not_in_catalog' })
    })
  }
})

// DEC-294 (medição de 13/12/2026): «como pago o sinal» com o sinal ligado — o redator citou o facto
// `sinal` e a prosa dizia «chave Pix». A prosa não sai (o código escreve o facto), mas a recusa da
// prosa bloqueava o envelope e a cliente ouvia a frase de recurso. Propriedade: no caminho que só
// lê o envelope, nenhuma recusa da prosa decide; no caminho que envia a prosa, todas continuam.
describe('DEC-294: a prosa só se valida onde pode sair', () => {
  const PROSE_REFUSED = [
    'Pode pagar pela chave Pix da clínica.',
    'Use o Pix copia e cola que te mando.',
    'Seu tenant_id é abc.',
    'Já está marcado para sexta.',
  ]
  for (const prose of PROSE_REFUSED) {
    it(`«${prose}»: recusada se puder sair, o envelope vale se não sair`, () => {
      const keys = exceptionFactKeys(withFacts)
      const full = guardRedactorOutput(raw(prose, 'resposta', ['regras']), keys)
      expect(full.ok).toBe(false)
      const envelope = guardRedactorOutput(raw(prose, 'resposta', ['regras']), keys, { prose: false })
      expect(envelope.ok && envelope.factsUsed).toEqual(['regras'])
      // O veredicto (§5.14–5.15) decide pelo envelope; o caminho que envia a prosa recusa.
      expect(redactorVerdictOnFacts(raw(prose, 'resposta', ['regras']), { context: withFacts })).toEqual({ verdict: 'responde', facts: ['regras'] })
      expect(decideRedactorOutput(raw(prose, 'resposta', []), { context: withFacts }).ok).toBe(false)
    })
  }
  it('o envelope continua a ser conferido: facto não enviado é recusado', () => {
    expect(guardRedactorOutput(raw('ok', 'resposta', ['sinal']), exceptionFactKeys(withFacts), { prose: false }).ok).toBe(false)
  })
  it('a resposta publicada da FAQ vale a meias; a descrição não (§5.18)', () => {
    const r = raw('Aceitamos. O resto a equipe confirma.', 'parcial', ['calculado'])
    expect(redactorVerdictOnFacts(r, { context: withFacts, computedFacts: 'Sim, aceitamos cartão.', computedFactsWhole: true })).toEqual({
      verdict: 'parcial',
      facts: ['calculado'],
    })
    expect(redactorVerdictOnFacts(r, { context: withFacts, computedFacts: 'Limpeza com extração.' })).toEqual({ verdict: 'falta' })
  })
  it('o redator lê a resposta publicada como resposta inteira, não como descrição', () => {
    expect(buildExceptionClinicFacts(withFacts, 'Sim, aceitamos cartão.', { computedWhole: true })).toContain(
      '[calculado] Resposta publicada pela clínica: Sim, aceitamos cartão.',
    )
    expect(buildExceptionClinicFacts(withFacts, 'Limpeza com extração.')).toContain('[calculado] Do cadastro: Limpeza com extração.')
  })
})

describe('DEC-294: uma só chave para o mesmo conteúdo', () => {
  const published = 'Para reservar, pague o sinal de R$ 50,00 por Pix.\n\nRemarque com 24 h de antecedência.'
  const ctx: AiContextPayload = {
    ...withFacts,
    clinic: {
      ...withFacts.clinic!,
      reschedulePolicy: null,
      signalPolicy: { booking: 'Para reservar, pague o sinal de R$ 50,00 por Pix.', reschedule: 'Remarque com 24 h de antecedência.', cancel: '' },
    } as never,
  }
  it('o facto cujo texto está na resposta publicada não vai à parte; o resto vai', () => {
    expect(exceptionFactKeys(ctx)).toEqual(expect.arrayContaining(['sinal', 'remarcacao']))
    const keys = exceptionFactKeys(ctx, published)
    expect(keys).toContain('calculado')
    expect(keys).not.toContain('sinal')
    expect(keys).not.toContain('remarcacao')
    expect(keys).toContain('expediente')
  })
  it('uma descrição de serviço não esconde nenhum facto da clínica', () => {
    expect(exceptionFactKeys(ctx, 'Limpeza com extração.')).toEqual(expect.arrayContaining(['sinal', 'remarcacao', 'calculado']))
  })
  it('`sinal` já não se pode citar (chave não enviada → envelope inválido); `calculado` é o único caminho', () => {
    const r = raw('Sobre o sinal: R$ 50,00. O resto a equipe confirma.', 'parcial', ['sinal'])
    expect(redactorVerdictOnFacts(r, { context: ctx, computedFacts: published, computedFactsWhole: true })).toBeNull()
    const ok = raw('Sobre o sinal: R$ 50,00. O resto a equipe confirma.', 'parcial', ['calculado'])
    expect(redactorVerdictOnFacts(ok, { context: ctx, computedFacts: published, computedFactsWhole: true })).toEqual({
      verdict: 'parcial',
      facts: ['calculado'],
    })
  })
})

describe('`parcial` com factos da clínica: só os factos ligados a uma parte da pergunta (DEC-297)', () => {
  const ctx = (body: string) =>
    ({ messages: [{ direction: 'inbound', body }], hasClinicOutbound: false, clinicOutboundCount: 0 }) as unknown as AiContextPayload

  it('o facto citado como extra, sem parte que o responda, não sai', () => {
    const parts = [{ trecho: 'cartão', fato: null }]
    expect(factsForPartial(parts, ctx('Aceitam cartão?'), ['sinal'])).toEqual([])
  })

  it('o facto ligado a um trecho que existe na pergunta sai', () => {
    const parts = [
      { trecho: 'Tá aberto agora', fato: 'agora' },
      { trecho: 'estacionamento', fato: null },
    ]
    expect(factsForPartial(parts, ctx('tá aberto agora? e tem estacionamento?'), ['agora'])).toEqual(['agora'])
  })

  it('um trecho que a cliente não escreveu não liga nada', () => {
    const parts = [{ trecho: 'pagar no cartão', fato: 'sinal' }]
    expect(factsForPartial(parts, ctx('Aceitam cartão?'), ['sinal'])).toEqual([])
  })

  it('sem `partes` não há o que escrever', () => {
    expect(factsForPartial(undefined, ctx('Aceitam cartão?'), ['sinal'])).toEqual([])
  })

  it('o envelope recusa parte com chave que não foi enviada ou campo a mais', () => {
    const base = { mensagem: 'x', notas: '', tipo: 'parcial', fatos_usados: ['sinal'] }
    const keys = ['sinal']
    expect(guardRedactorOutput(JSON.stringify({ ...base, partes: [{ trecho: 'a', fato: 'nome' }] }), keys).ok).toBe(false)
    expect(guardRedactorOutput(JSON.stringify({ ...base, partes: [{ trecho: 'a', fato: null, x: 1 }] }), keys).ok).toBe(false)
    const ok = guardRedactorOutput(JSON.stringify({ ...base, partes: [{ trecho: 'a', fato: 'sinal' }] }), keys)
    expect(ok.ok && ok.parts).toEqual([{ trecho: 'a', fato: 'sinal' }])
  })
})
