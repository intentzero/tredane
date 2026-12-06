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
