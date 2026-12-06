/**
 * Fotografia do catálogo da clínica demo de staging (05/12/2026, `lab_config_get`). Dados
 * fictícios. O seed em `src/clinic/demo/seed.ts` não tem Depilação, Bronzeamento nem Massagem
 * (foram acrescentados à mão em staging); a matriz corre sobre o catálogo que as clientes de teste
 * realmente encontram. Atualizar quando o catálogo de staging mudar.
 */
export type MatrixAudience = 'feminino' | 'masculino' | 'ambos'

export type MatrixZone = {
  name: string
  audience: MatrixAudience
  durationMinutes: number
  priceCents: number | null
}

export type MatrixService = {
  name: string
  durationMinutes: number
  priceCents: number | null
  clientExplanation: string | null
  synonyms?: string[]
  variantKind?: string
  variantKindPlural?: string
  variantSelection?: 'uma' | 'varias'
  zones?: MatrixZone[]
}

export const STAGING_DEMO_CATALOG: readonly MatrixService[] = [
  {
    name: 'Avaliação estética',
    durationMinutes: 30,
    priceCents: 0,
    clientExplanation: 'Conversa inicial para entender seus objetivos e indicar o melhor tratamento.',
  },
  { name: 'Bronzeamento', durationMinutes: 60, priceCents: 15_000, clientExplanation: null },
  {
    name: 'Depilação',
    durationMinutes: 30,
    priceCents: 8_000,
    clientExplanation: 'Depilação a laser por zonas.',
    variantKind: 'zona',
    variantKindPlural: 'zonas',
    variantSelection: 'varias',
    zones: [
      { name: 'Axila', audience: 'feminino', durationMinutes: 15, priceCents: 4_000 },
      { name: 'Pernas', audience: 'feminino', durationMinutes: 30, priceCents: 9_000 },
      { name: 'Intima', audience: 'feminino', durationMinutes: 20, priceCents: 15_000 },
      { name: 'Braços', audience: 'feminino', durationMinutes: 20, priceCents: 8_000 },
      { name: 'Axila', audience: 'masculino', durationMinutes: 15, priceCents: 4_500 },
      { name: 'Pernas', audience: 'masculino', durationMinutes: 35, priceCents: 10_000 },
      { name: 'Peito', audience: 'masculino', durationMinutes: 25, priceCents: 12_000 },
    ],
  },
  {
    name: 'Depilação a laser — axilas',
    durationMinutes: 30,
    priceCents: 15_000,
    clientExplanation: 'Laser de diodo. Recomendamos de 8 a 10 sessões.',
  },
  {
    name: 'Depilação a laser — pernas inteiras',
    durationMinutes: 45,
    priceCents: 48_000,
    clientExplanation: 'Laser de diodo, pernas completas.',
  },
  {
    name: 'Drenagem linfática',
    durationMinutes: 45,
    priceCents: 16_000,
    clientExplanation: 'Massagem corporal para reduzir inchaço e retenção.',
  },
  {
    name: 'Limpeza de pele profunda',
    durationMinutes: 60,
    priceCents: 18_000,
    clientExplanation: 'Higienização, esfoliação, extração e máscara calmante.',
  },
  {
    name: 'Massagem',
    durationMinutes: 60,
    priceCents: null,
    clientExplanation: null,
    variantKind: 'tipo',
    variantKindPlural: 'tipos',
    variantSelection: 'uma',
    zones: [
      { name: 'Liberação miofascial', audience: 'ambos', durationMinutes: 60, priceCents: 20_000 },
      { name: 'Massagem relaxante', audience: 'ambos', durationMinutes: 60, priceCents: 20_000 },
      { name: 'Ventosaterapia', audience: 'ambos', durationMinutes: 60, priceCents: 18_000 },
      { name: 'Drenagem linfática', audience: 'ambos', durationMinutes: 60, priceCents: 20_000 },
    ],
  },
  {
    name: 'Microagulhamento',
    durationMinutes: 60,
    priceCents: 45_000,
    clientExplanation: 'Estimula colágeno; indicado para cicatrizes de acne.',
  },
  {
    name: 'Peeling químico',
    durationMinutes: 45,
    priceCents: 35_000,
    clientExplanation: 'Renovação da pele para manchas e textura.',
  },
  {
    name: 'Preenchimento labial',
    durationMinutes: 45,
    priceCents: 150_000,
    clientExplanation: 'Ácido hialurônico, 1 ml. Inclui anestesia tópica.',
  },
  {
    name: 'Toxina botulínica (3 regiões)',
    durationMinutes: 30,
    priceCents: 120_000,
    clientExplanation: 'Testa, glabela e pés de galinha. Retorno em 15 dias incluso.',
  },
]
