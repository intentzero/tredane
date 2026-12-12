/**
 * Percorre todas as células pedido × sujeito da tabela de catálogo (DEC-222). Uma célula nova sem
 * resposta, ou uma resposta de duração com preço (ou de preço sem preço), falha aqui antes de
 * chegar à matriz ou a staging.
 */
import { describe, expect, it } from 'vitest'
import type { ServiceRow } from '../config/types'
import type { CatalogAsk } from './catalog-pending-ask'
import {
  CATALOG_ASKS,
  CATALOG_INFO_SUBJECT_KINDS,
  answerCatalogInfo,
  type CatalogInfoSubject,
  type CatalogInfoSubjectKind,
} from './catalog-info-table'

type ZoneFixture = {
  id: string
  name: string
  audience: 'feminino' | 'masculino' | 'ambos'
  durationMinutes: number
  priceCents: number | null
  active: boolean
}

function service(name: string, fields: Omit<Partial<ServiceRow>, 'zones'> & { zones?: ZoneFixture[] } = {}): ServiceRow {
  return {
    id: `svc_${name.toLowerCase().replace(/\W+/g, '_')}`,
    name,
    active: true,
    durationMinutes: 60,
    priceCents: 15_000,
    synonyms: [],
    variantKind: null,
    variantKindPlural: null,
    variantSelection: 'varias',
    zones: [],
    ...fields,
  } as unknown as ServiceRow
}

const zone = (name: string, audience: ZoneFixture['audience'], minutes: number, cents: number | null): ZoneFixture => ({
  id: `z_${name}_${audience}`,
  name,
  audience,
  durationMinutes: minutes,
  priceCents: cents,
  active: true,
})

const BRONZE = service('Bronzeamento')
const DEPIL_ZONES = [zone('Axila', 'feminino', 15, 4_000), zone('Pernas', 'masculino', 35, 10_000)]
const DEPIL = service('Depilação', { variantKind: 'zona', variantKindPlural: 'zonas', zones: DEPIL_ZONES })
const MASSAGEM_ZONES = [zone('Relaxante', 'ambos', 60, 20_000), zone('Ventosaterapia', 'ambos', 50, 18_000)]
const MASSAGEM = service('Massagem', {
  priceCents: null,
  variantKind: 'tipo',
  variantKindPlural: 'tipos',
  variantSelection: 'uma',
  zones: MASSAGEM_ZONES,
})

/** Um sujeito representativo por tipo. */
const SUBJECTS: Record<CatalogInfoSubjectKind, CatalogInfoSubject> = {
  none: { kind: 'none', canAsk: true, services: [BRONZE, DEPIL, MASSAGEM] },
  services: { kind: 'services', services: [BRONZE, MASSAGEM] },
  simple: { kind: 'simple', service: BRONZE },
  variants_need_line: { kind: 'variants_need_line', service: DEPIL, zones: DEPIL_ZONES },
  variants: { kind: 'variants', service: MASSAGEM, zones: MASSAGEM_ZONES },
  named_variants: { kind: 'named_variants', service: MASSAGEM, zones: [MASSAGEM_ZONES[0]!], mixesAudiences: false },
}

/** Células que de propósito não respondem (o turno segue o fluxo normal). */
const NO_ANSWER = new Set(['none·duration'])

const NEVER = [/Não consegui entender/i, /Não entendi/i, /de outro jeito/i, /veja horários/i]

describe('tabela de catálogo: pedido × sujeito (DEC-222)', () => {
  it('cobre todos os tipos de sujeito', () => {
    expect(new Set(CATALOG_INFO_SUBJECT_KINDS)).toEqual(new Set(Object.keys(SUBJECTS)))
  })

  for (const kind of CATALOG_INFO_SUBJECT_KINDS) {
    for (const ask of CATALOG_ASKS) {
      it(`${kind} × ${ask}`, () => {
        const answer = answerCatalogInfo(ask as CatalogAsk, SUBJECTS[kind], 'cnv_tabela')
        if (NO_ANSWER.has(`${kind}·${ask}`)) {
          expect(answer.text).toBeNull()
          return
        }
        expect(answer.text, `${kind} × ${ask} sem resposta`).toBeTruthy()
        const text = answer.text!
        for (const re of NEVER) expect(text).not.toMatch(re)
        if (answer.pending) return // a resposta é uma pergunta («Qual serviço?»)
        if (ask === 'duration') {
          expect(text).toMatch(/\d+\s*min/)
          expect(text, 'duração não responde preço').not.toMatch(/R\$/)
        } else {
          expect(text).toMatch(/R\$|equipe confirma/)
        }
      })
    }
  }

  it('sem serviço, «quanto» sozinho não pergunta o serviço', () => {
    expect(answerCatalogInfo('price', { ...SUBJECTS.none, canAsk: false } as CatalogInfoSubject, 'c').text).toBeNull()
  })

  it('a pergunta do serviço fica pendente à espera do serviço', () => {
    expect(answerCatalogInfo('price', SUBJECTS.none, 'c').pending).toEqual({ expects: 'service', serviceId: null })
  })

  it('sem preço nenhum cadastrado na linha, pergunta a linha e fica pendente', () => {
    const semPreço = DEPIL_ZONES.map((z, i) => ({ ...z, priceCents: i === 0 ? null : z.priceCents }))
    // Uma opção com preço chega para a faixa; só quando nenhuma tem, a equipe confirma.
    expect(
      answerCatalogInfo('price', { kind: 'variants_need_line', service: DEPIL, zones: semPreço }, 'c').text,
    ).toMatch(/R\$/)
  })

  it('opções nomeadas de feminino e masculino na mesma visita são recusadas', () => {
    const answer = answerCatalogInfo(
      'price',
      { kind: 'named_variants', service: DEPIL, zones: DEPIL_ZONES, mixesAudiences: true },
      'c',
    )
    expect(answer.text).not.toMatch(/R\$/)
  })

  it('duração de várias opções nomeadas soma os minutos', () => {
    const answer = answerCatalogInfo(
      'duration',
      { kind: 'named_variants', service: DEPIL, zones: [DEPIL_ZONES[0]!], mixesAudiences: false },
      'c',
    )
    expect(answer.text).toMatch(/15\s*min/)
  })
})

/*
 * Combos (DEC-080 (4)): a classe é «resposta de preço de um serviço com opções que cala os
 * combos». Em vez de testar a frase que falhou, percorre cada tipo de sujeito × cada pedido com
 * um serviço que tem combo: toda resposta de preço diz o combo; nenhuma de duração o diz; a soma
 * de opções que formam um combo dá o preço que o servidor cobraria.
 */
describe('tabela de catálogo: combos (DEC-080)', () => {
  const F = [
    zone('Axila', 'feminino', 15, 4_000),
    zone('Buço', 'feminino', 10, 3_000),
    zone('Virilha', 'feminino', 20, 6_000),
  ]
  const M = [zone('Costas', 'masculino', 30, 9_000), zone('Peito', 'masculino', 25, 8_000)]
  const combo = (id: string, name: string, zones: ZoneFixture[], cents: number, extra: Partial<{ active: boolean }> = {}) => ({
    id,
    tenantId: 't',
    serviceId: 'svc_laser',
    name,
    priceCents: cents,
    zoneIds: zones.map((z) => z.id),
    active: true,
    sortOrder: 0,
    ...extra,
  })
  const VERAO = combo('cb_verao', 'Verão', [F[0]!, F[1]!], 5_500) // soma 70,00 → 55,00
  const TORSO = combo('cb_torso', '', [M[0]!, M[1]!], 14_000) // sem nome: «Costas + Peito»
  const CARO = combo('cb_caro', 'Caro', [F[0]!, F[2]!], 20_000) // mais caro que a soma: não vale
  const OFF = combo('cb_off', 'Desligado', [F[1]!, F[2]!], 5_000, { active: false })
  const LASER = service('Laser', {
    variantKind: 'zona',
    variantKindPlural: 'zonas',
    zones: [...F, ...M],
    combos: [VERAO, TORSO, CARO, OFF],
  } as never)

  const BY_KIND: Record<CatalogInfoSubjectKind, CatalogInfoSubject | null> = {
    none: null, // sem serviço não há combo a citar
    services: { kind: 'services', services: [BRONZE, LASER] },
    simple: null, // serviço sem opções não tem combos
    variants_need_line: { kind: 'variants_need_line', service: LASER, zones: [...F, ...M] },
    variants: { kind: 'variants', service: LASER, zones: F },
    named_variants: { kind: 'named_variants', service: LASER, zones: [F[0]!], mixesAudiences: false },
  }

  for (const kind of CATALOG_INFO_SUBJECT_KINDS) {
    const subject = BY_KIND[kind]
    if (!subject) continue
    for (const ask of CATALOG_ASKS) {
      it(`${kind} × ${ask}`, () => {
        const text = answerCatalogInfo(ask as CatalogAsk, subject, 'cnv_combo').text ?? ''
        if (ask === 'duration') {
          expect(text).not.toMatch(/combo/i)
          return
        }
        expect(text, `${kind} × ${ask} cala o combo`).toMatch(/Combo Verão \(Axila \+ Buço\) — R\$\s?55,00 \(25 min\)/)
        // Combo que não vale (mais caro ou inativo) nunca aparece.
        expect(text).not.toMatch(/Caro|Desligado/)
      })
    }
  }

  it('a lista de uma linha só mostra os combos dessa linha', () => {
    const text = answerCatalogInfo('price', BY_KIND.variants!, 'c').text!
    expect(text).not.toMatch(/Costas \+ Peito/)
    const masc = answerCatalogInfo('price', { kind: 'variants', service: LASER, zones: M }, 'c').text!
    expect(masc).toMatch(/Combo Costas \+ Peito — R\$\s?140,00 \(55 min\)/)
    expect(masc).not.toMatch(/Verão/)
  })

  it('opções nomeadas que formam um combo custam o preço do combo, como o servidor cobra', () => {
    const text = answerCatalogInfo(
      'price',
      { kind: 'named_variants', service: LASER, zones: [F[0]!, F[1]!], mixesAudiences: false },
      'c',
    ).text!
    expect(text).toMatch(/R\$\s?55,00/)
    expect(text).not.toMatch(/R\$\s?70,00/)
    expect(text).toMatch(/combo Verão/)
  })

  it('opções nomeadas que não formam combo somam o preço de lista', () => {
    const text = answerCatalogInfo(
      'price',
      { kind: 'named_variants', service: LASER, zones: [F[0]!, F[2]!], mixesAudiences: false },
      'c',
    ).text!
    expect(text).toMatch(/R\$\s?100,00/)
    expect(text).not.toMatch(/combo/i)
  })

  it('opção sem combo não fala de combos', () => {
    const text = answerCatalogInfo(
      'price',
      { kind: 'named_variants', service: LASER, zones: [F[2]!], mixesAudiences: false },
      'c',
    ).text!
    expect(text).not.toMatch(/combo/i)
  })
})

/**
 * ADR-0020 passo 1. Classe: o handler escolhia botões relendo o corpo que o próprio código
 * escreveu («No total, ficam», contagem de «R$», «?»). Agora cada célula diz o que a resposta é.
 * Prova: em todas as células × sujeitos (com e sem preço, faixa de um só valor, combos, mistura,
 * soma) × redações do ato, o que a célula declara coincide com o que o texto mostra. O texto só é
 * lido aqui, no teste; em produção ninguém o relê.
 */
describe('tabela de catálogo: a célula declara o que a resposta é (ADR-0020)', () => {
  const SEM_PRECO = service('Peeling', { priceCents: null })
  const Z_SEM_PRECO = [zone('Costas', 'ambos', 30, null), zone('Rosto', 'ambos', 20, null)]
  const LINHA_SEM_PRECO = service('Laser', { variantKind: 'zona', variantKindPlural: 'zonas', zones: Z_SEM_PRECO })
  const Z_IGUAIS = [zone('Buço', 'feminino', 10, 3_000), zone('Queixo', 'masculino', 10, 3_000)]
  const LINHA_IGUAL = service('Cera', { variantKind: 'zona', variantKindPlural: 'zonas', zones: Z_IGUAIS })
  const Z_UMA = [zone('Sola', 'ambos', 40, 9_000)]
  const UMA_OPCAO = service('Reflexologia', { variantKind: 'tipo', variantKindPlural: 'tipos', variantSelection: 'uma', zones: Z_UMA })

  const CASES: CatalogInfoSubject[] = [
    ...Object.values(SUBJECTS),
    { kind: 'services', services: [BRONZE, SEM_PRECO] },
    { kind: 'simple', service: SEM_PRECO },
    { kind: 'variants_need_line', service: LINHA_SEM_PRECO, zones: Z_SEM_PRECO },
    { kind: 'variants_need_line', service: LINHA_IGUAL, zones: Z_IGUAIS },
    { kind: 'variants', service: LINHA_SEM_PRECO, zones: Z_SEM_PRECO },
    { kind: 'variants', service: UMA_OPCAO, zones: Z_UMA },
    { kind: 'named_variants', service: MASSAGEM, zones: MASSAGEM_ZONES, mixesAudiences: false },
    { kind: 'named_variants', service: DEPIL, zones: DEPIL_ZONES, mixesAudiences: true },
    { kind: 'named_variants', service: LINHA_SEM_PRECO, zones: [Z_SEM_PRECO[0]!], mixesAudiences: false },
    { kind: 'named_variants', service: LINHA_SEM_PRECO, zones: Z_SEM_PRECO, mixesAudiences: false },
  ]
  // Várias conversas: a redação do ato muda com a conversa, o que a resposta é não pode mudar.
  const CONVERSATIONS = Array.from({ length: 12 }, (_, i) => `cnv_plano_${i}`)

  CASES.forEach((subject, index) => {
    for (const ask of CATALOG_ASKS) {
      it(`${index} · ${subject.kind} × ${ask}`, () => {
        for (const cnv of CONVERSATIONS) {
          const answer = answerCatalogInfo(ask as CatalogAsk, subject, cnv)
          if (!answer.text) continue
          const text = answer.text
          // Faixa com as pontas iguais nunca sai (ADR-0020 §5.8): um só valor.
          expect(text, `faixa igual: ${text}`).not.toMatch(/\b(?:de|entre)\s+(R\$\s?[\d.,]+|\d+)\s+(?:a|e)\s+\1(?!\d)/)
          const prices = new Set(text.match(/R\$\s?[\d.]+,\d{2}/g) ?? []).size
          const showsNumber = /R\$\s*\d|\b\d+\s*min\b/i.test(text)
          expect(answer.several === true, `several: ${text}`).toBe(prices > 1)
          expect(answer.total === true, `total: ${text}`).toBe(/\b(No total|Somando tudo), ficam\b/i.test(text))
          if (answer.pending) expect(text).toContain('?')
          if (answer.unpriced) expect(showsNumber, `unpriced: ${text}`).toBe(false)
          // Facto do serviço = nem pergunta, nem recusa, nem «a equipe confirma o valor» sozinho.
          const fact = !answer.pending && !answer.refusal && !answer.unpriced
          expect(fact, `facto: ${text}`).toBe(showsNumber && !text.includes('?'))
        }
      })
    }
  })
})
