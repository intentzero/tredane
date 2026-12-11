import { describe, expect, it } from 'vitest'
import type { ServiceRow, ServiceZoneRow } from '../config/types'
import {
  answerFaqFromCatalog,
  FAQ_MISSING_DETAIL_BODY,
  FAQ_WHICH_SERVICE_BODY,
  handleFaqCatalog,
  isCatalogClarificationAsk,
  isCatalogOfferAsk,
  normalizeInclusionAskText,
} from './faq-clarification'

const intima: ServiceZoneRow = {
  id: 'z_int',
  tenantId: 't',
  serviceId: 'svc_d',
  name: 'Intima',
  audience: 'feminino',
  durationMinutes: 20,
  priceCents: 15000,
  active: true,
  sortOrder: 0,
  synonyms: ['anus'],
  clientExplanation: null,
}

const axila: ServiceZoneRow = {
  id: 'z_ax',
  tenantId: 't',
  serviceId: 'svc_d',
  name: 'Axila',
  audience: 'feminino',
  durationMinutes: 15,
  priceCents: 4000,
  active: true,
  sortOrder: 1,
  synonyms: [],
  clientExplanation: null,
}

const service = {
  id: 'svc_d',
  name: 'Depilação',
  clientExplanation: null,
  zones: [intima, axila],
  synonyms: [],
  variantSelection: 'varias',
} as unknown as ServiceRow

describe('isCatalogOfferAsk (TRE-112)', () => {
  it('reconhece existência/oferta', () => {
    expect(isCatalogOfferAsk('Fazem depilação íntima?')).toBe(true)
    expect(isCatalogOfferAsk('Vocês fazem depilação íntima?')).toBe(true)
    expect(isCatalogOfferAsk('Tem depilação íntima?')).toBe(true)
    expect(isCatalogOfferAsk('Vocês têm massagem?')).toBe(true)
    expect(isCatalogOfferAsk('Oferecem peeling?')).toBe(true)
  })

  it('não rouba clarificação nem vaga/política', () => {
    expect(isCatalogOfferAsk('O que inclui a íntima?')).toBe(false)
    expect(isCatalogOfferAsk('Como é a depilação íntima?')).toBe(false)
    expect(isCatalogOfferAsk('faz parte da íntima o ânus?')).toBe(false)
    expect(isCatalogOfferAsk('Tem horário amanhã?')).toBe(false)
    expect(isCatalogOfferAsk('Tem multa se cancelar?')).toBe(false)
    expect(isCatalogOfferAsk('Vocês têm estacionamento?')).toBe(false)
    expect(isCatalogOfferAsk('axila e pernas')).toBe(false)
  })
})

describe('isCatalogClarificationAsk (DEC-177)', () => {
  it('detecta inclui / o que é / cobre', () => {
    expect(isCatalogClarificationAsk('A íntima inclui anus?')).toBe(true)
    expect(isCatalogClarificationAsk('o que é íntima?')).toBe(true)
    expect(isCatalogClarificationAsk('íntima cobre ânus?')).toBe(true)
    expect(isCatalogClarificationAsk('faz parte da íntima o ânus?')).toBe(true)
  })

  it('rsamp_fa7f138: «Como é a íntima?» / «quero saber como é o bronzeamento»', () => {
    expect(isCatalogClarificationAsk('Como é a íntima?')).toBe(true)
    expect(isCatalogClarificationAsk('Quero saber como é o bronzeamento')).toBe(true)
  })

  it('lab: «é o que?» / «como é feita» são clarificação (não leftover de zona)', () => {
    expect(isCatalogClarificationAsk('A depilação íntima é o que?')).toBe(true)
    expect(isCatalogClarificationAsk('A íntima é o quê?')).toBe(true)
    expect(isCatalogClarificationAsk('Como é feita a depilação íntima?')).toBe(true)
    expect(isCatalogClarificationAsk('Como se faz a íntima?')).toBe(true)
    expect(isCatalogClarificationAsk('O que inclui a íntima?')).toBe(true)
  })

  it('não trata escolha de zona como pergunta', () => {
    expect(isCatalogClarificationAsk('axila e pernas')).toBe(false)
    expect(isCatalogClarificationAsk('Intima')).toBe(false)
    expect(isCatalogClarificationAsk('todas')).toBe(false)
  })

  it('P1 rsamp_fa7f138: pergunta de abrangência («é a perna inteira?») é clarificação', () => {
    expect(isCatalogClarificationAsk('Pernas é a perna inteira?')).toBe(true)
    expect(isCatalogClarificationAsk('Braços é o braço todo?')).toBe(true)
    expect(isCatalogClarificationAsk('A axila é só a axila completa?')).toBe(true)
  })

  it('P1 rsamp_fa7f138: escolha de zona com «?» ou «e» conjunção não é clarificação', () => {
    expect(isCatalogClarificationAsk('pernas e axila?')).toBe(false)
    expect(isCatalogClarificationAsk('axila e pernas inteiras?')).toBe(false)
    expect(isCatalogClarificationAsk('Pernas inteiras')).toBe(false)
    expect(isCatalogClarificationAsk('Pernas é a perna inteira')).toBe(false)
    expect(isCatalogClarificationAsk('Na terça?')).toBe(false)
    expect(isCatalogClarificationAsk('todas?')).toBe(false)
  })
})

describe('answerFaqFromCatalog (DEC-177)', () => {
  it('«inclui virilha» com explicação cadastrada → covered (determinístico)', () => {
    const withExplain = {
      ...intima,
      synonyms: [],
      clientExplanation: 'Inclui virilha e ânus no feminino.',
    }
    const r = answerFaqFromCatalog({
      text: 'A íntima inclui a virilha?',
      conversationId: 'cnv',
      service,
      zones: [withExplain, axila],
    })
    expect(r.kind).toBe('covered')
    if (r.kind === 'covered') {
      expect(r.replyText).toMatch(/virilha/i)
      expect(r.replyText).toMatch(/faz parte de Intima/i)
    }
  })

  it('sinónimo sob íntima → resposta afirmativa de cadastro', () => {
    const r = answerFaqFromCatalog({
      text: 'A íntima inclui anus?',
      conversationId: 'cnv',
      service,
      zones: [intima, axila],
    })
    expect(r.kind).toBe('covered')
    if (r.kind === 'covered') {
      expect(r.replyText).toMatch(/faz parte de Intima/i)
      expect(r.replyText).toMatch(/anus|ânus/i)
    }
  })

  it('sem sinónimo nem explicação → missing', () => {
    const bare = { ...intima, synonyms: [] }
    const r = answerFaqFromCatalog({
      text: 'A íntima inclui anus?',
      conversationId: 'cnv',
      service: { ...service, clientExplanation: null } as ServiceRow,
      zones: [bare, axila],
    })
    expect(r).toMatchObject({ kind: 'missing', replyText: FAQ_MISSING_DETAIL_BODY })
  })

  it('cobertura sem prova não usa Explicação geral do serviço (Bugbot / DEC-177)', () => {
    const bare = { ...intima, synonyms: [] }
    const r = answerFaqFromCatalog({
      text: 'A íntima inclui anus?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Retirada de pelos com cera em várias zonas.',
      } as ServiceRow,
      zones: [bare, axila],
    })
    expect(r).toMatchObject({ kind: 'missing', replyText: FAQ_MISSING_DETAIL_BODY })
    expect(r.replyText).not.toMatch(/Retirada de pelos/)
  })

  it('Explicação para clientes → informar_explicacao', () => {
    const r = answerFaqFromCatalog({
      text: 'o que é depilação?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Retirada de pelos com cera.',
      } as ServiceRow,
      zones: [intima, axila],
    })
    expect(r.kind).toBe('explanation')
    if (r.kind === 'explanation') {
      expect(r.replyText).toMatch(/Retirada de pelos com cera/)
    }
  })

  it('explicação da variante prevalece sobre a do serviço', () => {
    const withZone = {
      ...intima,
      clientExplanation: 'Inclui virilha e ânus no feminino.',
    }
    const r = answerFaqFromCatalog({
      text: 'o que é íntima?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Retirada de pelos com cera em várias zonas.',
      } as ServiceRow,
      zones: [withZone, axila],
    })
    expect(r.kind).toBe('explanation')
    if (r.kind === 'explanation') {
      expect(r.replyText).toMatch(/Inclui virilha e ânus/)
      expect(r.replyText).not.toMatch(/várias zonas/)
    }
  })

  it('DEC-189: override por género prevalece sobre a explicação comum', () => {
    const withZone = {
      ...intima,
      clientExplanation: 'Zona íntima com cera.',
      clientExplanationAudience: 'Inclui virilha e ânus no feminino.',
    }
    const r = answerFaqFromCatalog({
      text: 'o que é íntima?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Retirada de pelos com cera em várias zonas.',
      } as ServiceRow,
      zones: [withZone, axila],
    })
    expect(r.kind).toBe('explanation')
    if (r.kind === 'explanation') {
      expect(r.replyText).toMatch(/Inclui virilha e ânus/)
      expect(r.replyText).not.toMatch(/Zona íntima com cera|várias zonas/)
    }
  })

  it('DEC-189: sem override, usa a explicação comum do nome', () => {
    const withZone = {
      ...intima,
      clientExplanation: 'Zona íntima com cera.',
      clientExplanationAudience: null,
    }
    const r = answerFaqFromCatalog({
      text: 'o que é íntima?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Retirada de pelos com cera em várias zonas.',
      } as ServiceRow,
      zones: [withZone, axila],
    })
    expect(r.kind).toBe('explanation')
    if (r.kind === 'explanation') {
      expect(r.replyText).toMatch(/Zona íntima com cera/)
      expect(r.replyText).not.toMatch(/várias zonas/)
    }
  })

  it('zona nomeada sem explicação não cai na prosa do serviço («O que inclui a íntima?»)', () => {
    const r = answerFaqFromCatalog({
      text: 'O que inclui a íntima?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation:
          'Remoção dos pelos pela raiz utilizando cera depilatória, proporcionando uma pele mais lisa.',
      } as ServiceRow,
      zones: [intima, axila],
    })
    expect(r).toMatchObject({ kind: 'missing', replyText: FAQ_MISSING_DETAIL_BODY })
    expect(r.replyText).not.toMatch(/Remoção dos pelos|Sobre isso/i)
  })

  it('«o que é íntima?» sem explicação da zona → missing (mesmo com serviço preenchido)', () => {
    const r = answerFaqFromCatalog({
      text: 'o que é íntima?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Retirada de pelos com cera em várias zonas.',
      } as ServiceRow,
      zones: [intima, axila],
    })
    expect(r).toMatchObject({ kind: 'missing', replyText: FAQ_MISSING_DETAIL_BODY })
    expect(r.replyText).not.toMatch(/Retirada de pelos/)
  })

  it('«A depilação íntima é o que?» com explicação da zona → variante (não prosa do serviço)', () => {
    const withZone = {
      ...intima,
      clientExplanation: 'Inclui virilha e ânus no feminino.',
    }
    const r = answerFaqFromCatalog({
      text: 'A depilação íntima é o que?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Remoção dos pelos pela raiz utilizando cera depilatória.',
      } as ServiceRow,
      zones: [withZone, axila],
    })
    expect(r.kind).toBe('explanation')
    if (r.kind === 'explanation') {
      expect(r.replyText).toMatch(/Inclui virilha e ânus/)
      expect(r.replyText).not.toMatch(/Remoção dos pelos/)
    }
  })

  it('cnv_b8df6c59165f4668 seq28: «A íntima inclui o que?» → explicação (não «que faz parte»)', () => {
    const withZone = {
      ...intima,
      clientExplanation: 'Inclui virilha e ânus no feminino.',
    }
    const r = answerFaqFromCatalog({
      text: 'A íntima inclui o que?',
      conversationId: 'cnv_b8df6c59165f4668',
      service,
      zones: [withZone, axila],
    })
    expect(r.kind).toBe('explanation')
    if (r.kind === 'explanation') {
      expect(r.replyText).toMatch(/Inclui virilha e ânus/)
      expect(r.replyText).not.toMatch(/que faz parte/i)
    }
  })

  it('«Como é feita a depilação íntima?» sem explicação da zona → missing (não cobertura «feita»)', () => {
    const r = answerFaqFromCatalog({
      text: 'Como é feita a depilação íntima?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Remoção dos pelos pela raiz utilizando cera depilatória.',
      } as ServiceRow,
      zones: [intima, axila],
    })
    expect(r).toMatchObject({ kind: 'missing', replyText: FAQ_MISSING_DETAIL_BODY })
    expect(r.replyText).not.toMatch(/Remoção dos pelos|faz parte/i)
  })

  it('TRE-100: «O que inclui a depilação íntima?» com texto na variante → variante (não prosa do serviço)', () => {
    const zoneText = 'Inclui virilha e genital no feminino.'
    const r = answerFaqFromCatalog({
      text: 'O que inclui a depilação íntima?',
      conversationId: 'cnv_b8df6c59165f4668',
      service: {
        ...service,
        name: 'Depilação',
        clientExplanation:
          'A depilação íntima com cera remove os pelos pelas regiões íntimas, virilha e períneo.',
      } as ServiceRow,
      zones: [
        { ...intima, name: 'Íntima', clientExplanation: zoneText },
        axila,
      ],
    })
    expect(r.kind).toBe('explanation')
    if (r.kind === 'explanation') {
      expect(r.replyText).toMatch(/virilha e genital no feminino/i)
      expect(r.replyText).not.toMatch(/períneo|cera remove/i)
    }
  })

  it('TRE-100: «o que vem / faz parte da depilação íntima?» sem texto na variante → missing', () => {
    for (const text of [
      'o que vem na depilação íntima?',
      'o que faz parte da depilação íntima?',
    ]) {
      const r = answerFaqFromCatalog({
        text,
        conversationId: 'cnv',
        service: {
          ...service,
          name: 'Depilação',
          clientExplanation: 'Inclui virilha, genital e perianal conforme cadastro.',
        } as ServiceRow,
        zones: [{ ...intima, name: 'Íntima' }, axila],
      })
      expect(r).toMatchObject({ kind: 'missing', replyText: FAQ_MISSING_DETAIL_BODY })
      expect(r.replyText).not.toMatch(/virilha|perianal/i)
    }
  })

  it('cobertura usa nome do catálogo, não termo dobrado («anus» → cadastro)', () => {
    const withSyn = { ...intima, name: 'Íntima', synonyms: ['ânus'] }
    const r = answerFaqFromCatalog({
      text: 'A íntima inclui anus?',
      conversationId: 'cnv',
      service,
      zones: [withSyn, axila],
    })
    expect(r.kind).toBe('covered')
    if (r.kind === 'covered') {
      expect(r.replyText).toMatch(/ânus/)
      expect(r.replyText).not.toMatch(/\banus faz parte\b/i)
    }
  })

  it('TRE-112: «Fazem depilação íntima?» com explicação → variante (não missing)', () => {
    const zoneText =
      'A depilação íntima com cera é um procedimento de remoção dos pelos pela raiz.'
    const r = answerFaqFromCatalog({
      text: 'Fazem depilação íntima?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Prosa do serviço — não deve sair.',
      } as ServiceRow,
      zones: [{ ...intima, name: 'íntima', clientExplanation: zoneText }, axila],
      mode: 'offer',
    })
    expect(r.kind).toBe('explanation')
    if (r.kind === 'explanation') {
      expect(r.replyText).toMatch(/depilação íntima com cera/i)
      expect(r.replyText).not.toMatch(/Prosa do serviço|não tenho/i)
    }
  })

  it('TRE-112: oferta com zona no cadastro sem explicação → Sim, fazemos (não missing)', () => {
    const r = answerFaqFromCatalog({
      text: 'Fazem íntima?',
      conversationId: 'cnv',
      service: {
        ...service,
        clientExplanation: 'Prosa do serviço.',
      } as ServiceRow,
      zones: [{ ...intima, name: 'íntima', clientExplanation: null }, axila],
      mode: 'offer',
    })
    expect(r.kind).toBe('explanation')
    if (r.kind === 'explanation') {
      expect(r.replyText).toMatch(/^Sim, fazemos íntima\.$/i)
      expect(r.replyText).not.toMatch(/Prosa do serviço|Não tenho esse detalhe/i)
    }
  })
})

describe('handleFaqCatalog (TRE-113)', () => {
  const zoneText = 'Inclui virilha e genital no feminino.'
  const svcWithZone = {
    ...service,
    clientExplanation: 'Prosa do serviço — não deve sair.',
    zones: [{ ...intima, name: 'íntima', clientExplanation: zoneText }, axila],
  } as ServiceRow

  it('force sem cue («Sobre a íntima») → client_explanation', () => {
    const r = handleFaqCatalog({
      text: 'Sobre a íntima',
      conversationId: 'cnv',
      namedServices: [],
      zoneService: svcWithZone,
      allowSoleServiceFallback: false,
      mode: 'clarification',
      force: true,
    })
    expect(r.handled).toBe(true)
    if (r.handled) {
      expect(r.replyText).toMatch(/virilha e genital/i)
      expect(r.replyText).not.toMatch(/Prosa do serviço|Não tenho esse detalhe/i)
    }
  })

  it('vários serviços nomeados → De qual serviço?', () => {
    const other = { ...service, id: 'svc_m', name: 'Massagem' } as ServiceRow
    const r = handleFaqCatalog({
      text: 'Como é a depilação e a massagem?',
      conversationId: 'cnv',
      namedServices: [svcWithZone, other],
      allowSoleServiceFallback: false,
      mode: 'clarification',
      force: true,
    })
    expect(r).toMatchObject({ handled: true, replyText: FAQ_WHICH_SERVICE_BODY, clearSubject: true })
  })

  it('force sem serviço → missing (gate redator)', () => {
    const r = handleFaqCatalog({
      text: 'Me conta mais',
      conversationId: 'cnv',
      namedServices: [],
      allowSoleServiceFallback: false,
      mode: 'clarification',
      force: true,
    })
    expect(r).toEqual({ handled: true, replyText: FAQ_MISSING_DETAIL_BODY, replyKind: 'missing' })
  })

  it('oferta sem serviço → handled false (caminho inexistente)', () => {
    const r = handleFaqCatalog({
      text: 'Vocês fazem botox?',
      conversationId: 'cnv',
      namedServices: [],
      allowSoleServiceFallback: false,
      mode: 'offer',
      force: false,
    })
    expect(r.handled).toBe(false)
  })
})

describe('normalizeInclusionAskText (typos)', () => {
  it('«Íntima incluinnariz?» normaliza para leitura de inclusão', () => {
    expect(normalizeInclusionAskText('Íntima incluinnariz?')).toBe('Íntima inclui nariz?')
    expect(isCatalogClarificationAsk('Íntima incluinnariz?')).toBe(true)
  })
})
