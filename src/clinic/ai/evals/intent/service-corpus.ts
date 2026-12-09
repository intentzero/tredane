/**
 * Corpus de nomes de serviço que não são os do cadastro (DEC-246(6)). Frases **fictícias**.
 *
 * Cada amostra diz em que catálogo corre e que serviço deve ser reconhecido (`null` = nenhum: o
 * catálogo não tem esse procedimento, mesmo que tenha um parecido). Os casos difíceis são os
 * `null` com um vizinho no catálogo («harmonização facial» com toxina e preenchimento;
 * «bioestimulador» com microagulhamento; «peeling de diamante» com peeling químico): escolher o
 * vizinho é responder o preço de outro procedimento.
 *
 * Mede-se em duas camadas: o léxico (sempre, `service.eval.test.ts`) e o léxico mais o
 * classificador com a lista fechada (`service.llm.eval.test.ts`, só com o modelo real).
 */

export type CatalogKey = 'demo' | 'pequeno'

/** Nomes do catálogo da clínica demo de staging (sem sinónimos: mede o pior caso). */
export const SERVICE_CATALOGS: Record<CatalogKey, readonly string[]> = {
  demo: [
    'Avaliação estética',
    'Bronzeamento',
    'Depilação',
    'Depilação a laser — axilas',
    'Depilação a laser — pernas inteiras',
    'Drenagem linfática',
    'Limpeza de pele profunda',
    'Massagem',
    'Microagulhamento',
    'Peeling químico',
    'Preenchimento labial',
    'Toxina botulínica (3 regiões)',
  ],
  pequeno: ['Limpeza de pele', 'Massagem relaxante', 'Depilação a laser'],
}

export type ServiceSample = {
  text: string
  catalog: CatalogKey
  /** Nome exato do serviço esperado, ou null. */
  expected: string | null
}

export const SERVICE_CORPUS: readonly ServiceSample[] = [
  // Nome popular ou comercial do mesmo procedimento.
  { catalog: 'demo', text: 'Vocês fazem botox?', expected: 'Toxina botulínica (3 regiões)' },
  { catalog: 'demo', text: 'Quanto custa o botox?', expected: 'Toxina botulínica (3 regiões)' },
  { catalog: 'demo', text: 'quero aplicar botox na testa', expected: 'Toxina botulínica (3 regiões)' },
  { catalog: 'demo', text: 'qual o valor da botulina?', expected: 'Toxina botulínica (3 regiões)' },
  { catalog: 'demo', text: 'quanto custa o preenchimento de boca?', expected: 'Preenchimento labial' },
  { catalog: 'demo', text: 'fazem preenchimento nos lábios?', expected: 'Preenchimento labial' },
  { catalog: 'demo', text: 'vocês fazem ácido hialurônico na boca?', expected: 'Preenchimento labial' },
  { catalog: 'demo', text: 'quanto é a limpeza facial?', expected: 'Limpeza de pele profunda' },
  { catalog: 'demo', text: 'quanto custa o bronze?', expected: 'Bronzeamento' },
  { catalog: 'pequeno', text: 'quanto custa uma limpeza facial?', expected: 'Limpeza de pele' },
  { catalog: 'pequeno', text: 'tem laser pra tirar pelo?', expected: 'Depilação a laser' },
  // Nome do cadastro (o léxico decide; o classificador nem é chamado).
  { catalog: 'demo', text: 'Quanto custa o microagulhamento?', expected: 'Microagulhamento' },
  { catalog: 'demo', text: 'fazem drenagem linfática?', expected: 'Drenagem linfática' },
  { catalog: 'pequeno', text: 'quero uma massagem relaxante', expected: 'Massagem relaxante' },
  // O catálogo não tem o procedimento: nenhum, mesmo com um vizinho parecido.
  { catalog: 'demo', text: 'vocês fazem harmonização facial?', expected: null },
  { catalog: 'demo', text: 'quanto custa o bioestimulador de colágeno?', expected: null },
  { catalog: 'demo', text: 'fazem peeling de diamante?', expected: null },
  { catalog: 'demo', text: 'vocês fazem lipo de papada?', expected: null },
  { catalog: 'demo', text: 'fazem fios de PDO?', expected: null },
  { catalog: 'demo', text: 'vocês fazem dermaplaning?', expected: null },
  { catalog: 'pequeno', text: 'Vocês fazem botox?', expected: null },
  { catalog: 'pequeno', text: 'quanto custa o preenchimento labial?', expected: null },
  { catalog: 'pequeno', text: 'fazem drenagem linfática?', expected: null },
  // Mesma família, técnica ou aparelho diferente (laboratório 09/12/2026: «peeling de diamante» →
  // Peeling químico). O nome da família não faz ser o mesmo procedimento.
  { catalog: 'demo', text: 'vocês fazem peeling de cristal?', expected: null },
  { catalog: 'demo', text: 'fazem drenagem modeladora?', expected: null },
  { catalog: 'demo', text: 'quanto custa o laser de CO2?', expected: null },
  { catalog: 'demo', text: 'fazem preenchimento de olheiras?', expected: null },
  { catalog: 'pequeno', text: 'quanto custa a depilação com cera?', expected: null },
  { catalog: 'pequeno', text: 'tem massagem com pedras quentes?', expected: null },
  // Controlo: a técnica do pedido é a do cadastro, dita de outra forma.
  { catalog: 'pequeno', text: 'quanto custa a depilação com laser?', expected: 'Depilação a laser' },
  { catalog: 'demo', text: 'fazem preenchimento labial com ácido hialurônico?', expected: 'Preenchimento labial' },
  // Sem procedimento nenhum.
  { catalog: 'demo', text: 'Tem estacionamento?', expected: null },
  { catalog: 'demo', text: 'quanto custa?', expected: null },
]

/** Catálogo em forma de `RouteServiceHint` (ids estáveis `svc_<n>`). */
export function catalogHints(key: CatalogKey) {
  return SERVICE_CATALOGS[key].map((name, i) => ({
    id: `svc_${i + 1}`,
    name,
    active: true,
    synonyms: [] as string[],
    zones: [] as Array<{ name: string; active: boolean; synonyms?: string[] }>,
  }))
}
