import { describe, expect, it } from 'vitest'
import {
  isCatalogServiceListBody,
  isGreetingOnly,
  isSlotTimePickByText,
  offeredServiceDisambiguation,
  pickServiceFromOfferedList,
  routeToClientWeb,
  servicesCitedInText,
  servicesNamedInText,
  type RouteServiceHint,
} from './route-intent'

const services: RouteServiceHint[] = [
  { id: 'dep', name: 'Depilação', active: true, synonyms: ['depilar'], zones: [{ name: 'Axila', active: true }, { name: 'Pernas', active: true }] },
  { id: 'mas', name: 'Massagem', active: true, zones: [] },
  { id: 'masrel', name: 'Massagem relaxante', active: true, zones: [] },
  { id: 'lim', name: 'Limpeza de pele', active: true, zones: [] },
  { id: 'old', name: 'Peeling antigo', active: false, zones: [] },
]
const route = (text: string, hasUpcoming = false) => routeToClientWeb({ text, services, hasUpcoming })

describe('encaminhamento do chat para a página (DEC-202)', () => {
  it('marcar com serviço único reconhecido leva o serviço', () => {
    expect(route('Quero marcar massagem relaxante amanhã às 10h')).toEqual({ purpose: 'agendar', serviceId: 'masrel', noUpcoming: false, rule: 'verbo' })
    expect(route('quero agendar limpeza de pele')).toMatchObject({ purpose: 'agendar', serviceId: 'lim' })
    expect(route('tem horário para depilação sexta?')).toMatchObject({ purpose: 'agendar', serviceId: 'dep' })
  })

  it('serviço pela zona, pelo sinónimo e com plural leve', () => {
    expect(route('quero marcar axilas')).toMatchObject({ purpose: 'agendar', serviceId: 'dep' })
    expect(route('quero depilar amanhã')).toMatchObject({ purpose: 'agendar', serviceId: 'dep' })
  })

  it('o nome curto contido no longo não conta como ambíguo', () => {
    expect(servicesCitedInText(services, 'massagem relaxante').map((s) => s.id)).toEqual(['masrel'])
    expect(servicesCitedInText(services, 'uma massagem').map((s) => s.id)).toEqual(['mas'])
  })

  it('staging 05/12/2026: o início do nome reconhece o serviço só quando um único bate', () => {
    const demo: RouteServiceHint[] = [
      { id: 'limp', name: 'Limpeza de pele profunda', active: true, zones: [] },
      { id: 'aval', name: 'Avaliação estética', active: true, zones: [] },
      { id: 'lasax', name: 'Depilação a laser — axilas', active: true, zones: [] },
      { id: 'laspe', name: 'Depilação a laser — pernas inteiras', active: true, zones: [] },
    ]
    const ids = (text: string) => servicesNamedInText(demo, text).map((s) => s.id)
    expect(ids('Quanto custa a limpeza de pele?')).toEqual(['limp'])
    expect(ids('limpeza de pele')).toEqual(['limp'])
    // O início comum a dois serviços não escolhe nenhum.
    expect(ids('quanto custa a depilação a laser?')).toEqual([])
    // Uma palavra solta do fim do nome não basta («clínica estética» não é a avaliação).
    expect(ids('vocês são uma clínica estética?')).toEqual([])
  })

  it('staging 05/12/2026: o nome mais longo citado ganha ao nome curto que é o seu início', () => {
    const demo: RouteServiceHint[] = [
      { id: 'dep', name: 'Depilação', active: true, zones: [{ name: 'Axila', active: true }] },
      { id: 'lasax', name: 'Depilação a laser — axilas', active: true, zones: [] },
      { id: 'laspe', name: 'Depilação a laser — pernas inteiras', active: true, zones: [] },
      { id: 'lim', name: 'Limpeza de pele', active: true, zones: [] },
      { id: 'limp', name: 'Limpeza de pele profunda', active: true, zones: [] },
    ]
    const ids = (text: string) => servicesNamedInText(demo, text).map((s) => s.id)
    expect(ids('Vocês fazem depilação a laser?')).toEqual(['lasax', 'laspe'])
    expect(ids('depilação a laser nas axilas')).toEqual(['lasax'])
    expect(ids('quanto custa a depilação?')).toEqual(['dep'])
    // «a» sozinho não é o início do nome do laser.
    expect(ids('quero depilação a tarde')).toEqual(['dep'])
    // O nome curto citado inteiro, sem mais palavras do longo, continua a ganhar.
    expect(ids('limpeza de pele')).toEqual(['lim'])
    expect(ids('limpeza de pele profunda')).toEqual(['limp'])
  })

  it('ADR-0019 §5.8: a rota diz se foi o verbo ou só o serviço com «quero/preciso» ou um dia', () => {
    // Verbo inequívoco ou pedido de vaga: decide.
    expect(route('quero agendar limpeza de pele')).toMatchObject({ rule: 'verbo' })
    expect(route('tem horário para depilação sexta?')).toMatchObject({ rule: 'verbo' })
    // Só o serviço com sinal fraco: pedido ou pergunta sobre o serviço; o classificador decide.
    for (const text of [
      'Quero fazer limpeza de pele',
      'Limpeza de pele sexta à tarde',
      'Quantas sessões de limpeza de pele eu preciso?',
      'Preciso raspar antes da depilação?',
      'Posso fazer limpeza de pele grávida?',
    ]) {
      expect(route(text), text).toMatchObject({ purpose: 'agendar', rule: 'servico' })
    }
  })

  it('pedido de marcar sem serviço único abre sem serviço', () => {
    expect(route('quero marcar')).toEqual({ purpose: 'agendar', serviceId: null, noUpcoming: false, rule: 'verbo' })
    expect(route('tem vaga amanhã?')).toMatchObject({ purpose: 'agendar', serviceId: null })
    expect(route('quero marcar massagem e depilação')).toMatchObject({ purpose: 'agendar', serviceId: null })
  })

  it('TRE-77: «pode me atender amanhã?» encaminha Abrir agenda sem pedir serviço', () => {
    expect(route('Você pode-me atender amanhã?')).toEqual({
      purpose: 'agendar',
      serviceId: null,
      noUpcoming: false,
      rule: 'verbo',
    })
    expect(route('Você pode me atender esta tarde?')).toMatchObject({
      purpose: 'agendar',
      serviceId: null,
    })
    // FAQ pura de expediente (sem disponibilidade) não é pedido de marcar.
    expect(route('Vocês abrem amanhã?')).toBeNull()
  })

  it('DEC-220: «me mostra a agenda» / «ver a agenda» / «consultar a agenda» encaminha (não cai no LLM)', () => {
    expect(route('Me mostra a agenda novamente')).toEqual({
      purpose: 'agendar',
      serviceId: null,
      noUpcoming: false,
      rule: 'verbo',
    })
    expect(route('quero ver a agenda')).toMatchObject({ purpose: 'agendar', serviceId: null })
    expect(route('mostrar agenda')).toMatchObject({ purpose: 'agendar' })
    expect(route('consultar a agenda')).toMatchObject({ purpose: 'agendar', serviceId: null })
  })

  it('serviço inativo não é reconhecido', () => {
    expect(route('quero marcar peeling antigo')).toMatchObject({ purpose: 'agendar', serviceId: null })
  })

  it('remarcar e cancelar dependem de haver marcação futura', () => {
    expect(route('quero remarcar', true)).toEqual({ purpose: 'remarcar', serviceId: null, noUpcoming: false })
    expect(route('preciso cancelar minha marcação', true)).toEqual({ purpose: 'cancelar', serviceId: null, noUpcoming: false })
    expect(route('quero remarcar', false)).toEqual({ purpose: 'agendar', serviceId: null, noUpcoming: true })
    expect(route('quero cancelar', false)).toEqual({ purpose: 'agendar', serviceId: null, noUpcoming: true })
  })

  it('erros de escrita do cancelar e do remarcar não viram pedido de agendar', () => {
    expect(route('quero cancelra meu agendamento', true)).toMatchObject({ purpose: 'cancelar' })
    expect(route('queria reagendra a depilação', true)).toMatchObject({ purpose: 'remarcar' })
    expect(route('quero cancelra meu agendamento', false)).toMatchObject({ purpose: 'agendar', noUpcoming: true })
  })

  it('perguntas de informação não são pedido de marcar', () => {
    expect(route('quanto custa a massagem?')).toBeNull()
    expect(route('quanto tempo dura a limpeza de pele?')).toBeNull()
    expect(route('o que é peeling?')).toBeNull()
    expect(route('onde fica a clínica?')).toBeNull()
    expect(route('vocês fazem botox?')).toBeNull()
  })

  it('pergunta condicional sobre cancelamento é política, não cancelamento', () => {
    expect(route('Se eu precisar cancelar, tem multa?', true)).toBeNull()
    expect(route('Se eu remarcar em cima da hora, cobram alguma coisa?', true)).toBeNull()
  })

  it('verbo explícito de cancelar/remarcar + termo de custo ainda encaminha (DEC-202)', () => {
    expect(route('quero cancelar, cobram?', true)).toEqual({
      purpose: 'cancelar',
      serviceId: null,
      noUpcoming: false,
    })
    expect(route('preciso cancelar minha marcação, tem multa?', true)).toEqual({
      purpose: 'cancelar',
      serviceId: null,
      noUpcoming: false,
    })
    expect(route('quero remarcar, cobram taxa?', true)).toEqual({
      purpose: 'remarcar',
      serviceId: null,
      noUpcoming: false,
    })
    expect(route('quero cancelar, cobram?', false)).toEqual({
      purpose: 'agendar',
      serviceId: null,
      noUpcoming: true,
    })
  })

  it('turno misto: marcar e perguntar informação no mesmo texto', () => {
    expect(route('quanto custa a limpeza de pele e tem horário amanhã?')).toMatchObject({
      purpose: 'agendar',
      serviceId: 'lim',
      mixed: true,
    })
    expect(route('quero marcar limpeza de pele')?.mixed).toBeUndefined()
    expect(route('quanto custa a limpeza de pele?')).toBeNull()
  })

  it('início do nome com duas palavras reconhece o serviço único', () => {
    const longo: RouteServiceHint[] = [{ id: 'prof', name: 'Limpeza de pele profunda', active: true, zones: [] }]
    expect(servicesCitedInText(longo, 'quanto custa a limpeza de pele?').map((s) => s.id)).toEqual(['prof'])
    expect(servicesCitedInText(longo, 'quero uma limpeza').map((s) => s.id)).toEqual([])
    const dois: RouteServiceHint[] = [...longo, { id: 'sup', name: 'Limpeza de pele suave', active: true, zones: [] }]
    expect(servicesCitedInText(dois, 'limpeza de pele').map((s) => s.id)).toEqual([])
  })

  it('erro de escrita de uma letra no nome longo ainda reconhece o serviço', () => {
    expect(servicesCitedInText(services, 'quero marcar depilaçao').map((s) => s.id)).toEqual(['dep'])
    expect(servicesCitedInText(services, 'quero marcar despilação').map((s) => s.id)).toEqual(['dep'])
  })

  it('cumprimento puro', () => {
    expect(isGreetingOnly('Oi')).toBe(true)
    expect(isGreetingOnly('bom dia, tudo bem?')).toBe(true)
    expect(isGreetingOnly('oi, quero marcar')).toBe(false)
  })

  it('staging 05/12/2026: cumprimentos encadeados e apresentação continuam a ser só cumprimento', () => {
    for (const text of [
      'Oi, boa tarde',
      'Oi, boa tarde!',
      'Olá, bom dia, tudo bem?',
      'Boa noite, tudo bem?',
      'Oi, boa tarde! Sou a Carla',
      'Bom dia, aqui é a Ana',
      'Oi! Meu nome é Joana',
      'Oi, tudo bem? Sou a Maria Clara',
    ]) {
      expect(isGreetingOnly(text), text).toBe(true)
    }
    for (const text of [
      'Oi, boa tarde, quero marcar',
      'Boa tarde, limpeza de pele',
      'Oi, sou a Carla e quero saber o preço',
      'Oi, boa tarde, tem horário amanhã?',
      'Sou a Carla',
    ]) {
      expect(isGreetingOnly(text), text).toBe(false)
    }
  })

  it('resposta à lista «Temos:»: nome inteiro e início único resolvem; início partilhado pergunta', () => {
    const offered: RouteServiceHint[] = [
      { id: 'limp', name: 'Limpeza de pele profunda', active: true, zones: [] },
      { id: 'micro', name: 'Microagulhamento', active: true, zones: [] },
      { id: 'peel', name: 'Peeling químico', active: true, zones: [] },
    ]
    expect(isCatalogServiceListBody('Temos:\nLimpeza de pele profunda\nMicroagulhamento\nPeeling químico')).toBe(true)
    expect(isCatalogServiceListBody('Para agendar, toque em Abrir agenda.')).toBe(false)

    expect(pickServiceFromOfferedList(offered, 'limpeza de pele')).toMatchObject({
      kind: 'one',
      service: { id: 'limp' },
    })
    expect(pickServiceFromOfferedList(offered, 'Limpeza de pele profunda')).toMatchObject({
      kind: 'one',
      service: { id: 'limp' },
    })
    expect(pickServiceFromOfferedList(offered, 'Microagulhamento')).toMatchObject({
      kind: 'one',
      service: { id: 'micro' },
    })
    expect(pickServiceFromOfferedList(offered, 'microagulhamento.')).toMatchObject({
      kind: 'one',
      service: { id: 'micro' },
    })
    // Uma palavra solta não escolhe o serviço longo.
    expect(pickServiceFromOfferedList(offered, 'limpeza').kind).toBe('none')
    // Cumprimento + nome não é escolha da lista (TRE-60).
    expect(pickServiceFromOfferedList(offered, 'Boa tarde, limpeza de pele').kind).toBe('none')
    // Pergunta de preço continua no catálogo, não vira escolha.
    expect(pickServiceFromOfferedList(offered, 'quanto custa a limpeza de pele?').kind).toBe('none')

    const ambiguous: RouteServiceHint[] = [
      ...offered,
      { id: 'suave', name: 'Limpeza de pele suave', active: true, zones: [] },
    ]
    const many = pickServiceFromOfferedList(ambiguous, 'limpeza de pele')
    expect(many.kind).toBe('many')
    if (many.kind === 'many') {
      expect(many.services.map((service) => service.id).sort()).toEqual(['limp', 'suave'])
      expect(offeredServiceDisambiguation(many.services.map((service) => service.name))).toBe(
        'Qual serviço você quer? Temos Limpeza de pele profunda, Limpeza de pele suave.',
      )
    }
    // O nome curto exacto ganha; não se adivinha o longo.
    const withShort: RouteServiceHint[] = [
      { id: 'lim', name: 'Limpeza de pele', active: true, zones: [] },
      { id: 'limp', name: 'Limpeza de pele profunda', active: true, zones: [] },
    ]
    expect(pickServiceFromOfferedList(withShort, 'limpeza de pele')).toMatchObject({
      kind: 'one',
      service: { id: 'lim' },
    })
    // A mesma primeira palavra em dois nomes pergunta, não escolhe.
    expect(pickServiceFromOfferedList(ambiguous, 'limpeza').kind).toBe('many')
  })

  it('TRE-60: «Boa tarde» + serviço nomeado não é WHEN (não encaminha a agendar)', () => {
    expect(route('Boa tarde, limpeza de pele')).toBeNull()
    expect(route('Boa noite, massagem')).toBeNull()
    expect(route('Boa tarde, limpeza de pele amanhã')).toMatchObject({
      purpose: 'agendar',
      serviceId: 'lim',
    })
  })

  it('DEC-202: aceite de hora por texto reencaminha (não cai no LLM)', () => {
    expect(isSlotTimePickByText('Pode ser as 10:15')).toBe(true)
    expect(isSlotTimePickByText('às 10:45')).toBe(true)
    expect(isSlotTimePickByText('10:15')).toBe(true)
    expect(isSlotTimePickByText('pode ser 10h15')).toBe(true)
    expect(isSlotTimePickByText('quanto custa às 10:15?')).toBe(false)
    expect(route('Pode ser as 10:15', true)).toEqual({
      purpose: 'remarcar',
      serviceId: null,
      noUpcoming: false,
    })
    expect(route('Pode ser as 10:15', false)).toEqual({
      purpose: 'agendar',
      serviceId: null,
      noUpcoming: false,
    })
    expect(route('10:15', true)).toMatchObject({ purpose: 'remarcar' })
  })
})
