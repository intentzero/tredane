/**
 * Registo de modelos (ADR-0021 §4.1, DEC-271, passo 1).
 *
 * Uma entrada por modelo que o Tredane pode chamar: fornecedor, taxas e capacidades.
 * É a lista de «modelos disponíveis»: curta, escrita à mão, revista quando um preço muda.
 * Não se lê dos fornecedores em tempo de execução.
 *
 * Um identificador fora do registo é erro (`UnknownModelError`), nunca um preço adivinhado.
 */

/**
 * Fornecedores com adaptador. `openai` só em avaliação (DEC-271 (2)): nenhum modelo dele pode
 * ter `status: 'producao'` (DEC-271 (6) pede decisão própria que reveja a DEC-011).
 */
export type AiVendor = 'anthropic' | 'openai'

/** USD por milhão de tokens. */
export type ModelRates = {
  input: number
  output: number
  /** Tokens servidos da cache de prompt. */
  cacheRead: number
  /** Tokens escritos na cache de prompt (TTL de 5 min, o único que o Tredane usa). */
  cacheWrite: number
}

export type ModelEntry = {
  id: string
  vendor: AiVendor
  rates: ModelRates
  /**
   * Taxas acima de um tamanho de prompt (Haiku 5.5: acima de 100K tokens).
   * O tamanho conta a entrada inteira: sem cache, lida e escrita.
   */
  longPrompt?: { aboveInputTokens: number; rates: ModelRates }
  /** Quando e onde as taxas foram lidas. */
  ratesSource: string
  capabilities: {
    /** Ferramenta forçada (`tool_choice` tool). O classificador depende disto. */
    forcedToolChoice: boolean
    promptCache: boolean
    /** O raciocínio conta no limite de saída (por isso os 2048 de `budgets.ts`). */
    reasoningCountsInOutput: boolean
  }
  /** `producao` pode servir clientes; `avaliacao` só corre nas avaliações. */
  status: 'producao' | 'avaliacao'
}

const ANTHROPIC_RATES_SOURCE =
  'Tabela de modelos da referência Claude API (cache de 2026-11-03), lida a 10/12/2026. ' +
  'Leitura de cache sem preço publicado: 0,1× a entrada; escrita: 1,25× a entrada (TTL 5 min).'

export const AI_MODELS: readonly ModelEntry[] = [
  {
    id: 'claude-haiku-5-5',
    vendor: 'anthropic',
    rates: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    longPrompt: {
      aboveInputTokens: 100_000,
      rates: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
    },
    ratesSource: ANTHROPIC_RATES_SOURCE,
    capabilities: { forcedToolChoice: true, promptCache: true, reasoningCountsInOutput: true },
    status: 'producao',
  },
  {
    id: 'claude-sonnet-5-5',
    vendor: 'anthropic',
    // Leitura de cache publicada: US$ 0,10 (0,05× a entrada, não 0,1×).
    rates: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    ratesSource: ANTHROPIC_RATES_SOURCE,
    // A referência diz que a ferramenta forçada dá 400 no Sonnet 5.5. O classificador e, desde o
    // ADR-0020 §3.4, o redator forçam-na: o Sonnet só serve a sugestão do painel e o resumo.
    capabilities: { forcedToolChoice: false, promptCache: true, reasoningCountsInOutput: true },
    status: 'producao',
  },
  {
    id: 'claude-haiku-4-5',
    vendor: 'anthropic',
    rates: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
    ratesSource: ANTHROPIC_RATES_SOURCE,
    capabilities: { forcedToolChoice: true, promptCache: true, reasoningCountsInOutput: false },
    status: 'avaliacao',
  },
  {
    // ADR-0021 passo 6 (DEC-271 (2)): o candidato OpenAI, escolhido por ter as mesmas taxas do
    // Haiku 5.5 e ser o modelo pequeno atual da OpenAI (substitui gpt-5-nano, retirado a 11/12/2026).
    id: 'gpt-6-luna',
    vendor: 'openai',
    rates: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    // «2x input and cache rates and 1.5x output for the full request» acima de 272K de entrada.
    longPrompt: {
      aboveInputTokens: 272_000,
      rates: { input: 0.2, output: 0.75, cacheRead: 0.02, cacheWrite: 0.25 },
    },
    ratesSource:
      'developers.openai.com/api/docs/pricing e /models/gpt-6-luna, lidos a 11/12/2026 ' +
      '(cache de prompt automática; escrita a 1,25× com vida de 30 min).',
    // Raciocínio: com `reasoning_effort: none` a ferramenta forçada funciona nas Chat Completions
    // (página do modelo). A forma exata do `tool_choice` não foi lida na referência: confirma-a a
    // primeira corrida live.
    capabilities: { forcedToolChoice: true, promptCache: true, reasoningCountsInOutput: true },
    status: 'avaliacao',
  },
]

const BY_ID = new Map(AI_MODELS.map((m) => [m.id, m]))

export class UnknownModelError extends Error {
  readonly modelId: string
  constructor(modelId: string) {
    super(`Modelo fora do registo (src/ai/models.ts): ${modelId}`)
    this.name = 'UnknownModelError'
    this.modelId = modelId
  }
}

/** Tira o prefixo de fornecedor que aparece nas inspeções (`anthropic/…`, `synthetic/…`). */
export function bareModelId(id: string): string {
  return id.replace(/^(anthropic|openai|synthetic)\//, '')
}

export function findModel(id: string): ModelEntry | null {
  return BY_ID.get(bareModelId(id)) ?? null
}

export function requireModel(id: string): ModelEntry {
  const entry = findModel(id)
  if (!entry) throw new UnknownModelError(id)
  return entry
}

export type ModelUsage = {
  model: string
  /** Entrada sem cache (o `input_tokens` da Anthropic já exclui a cache). */
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number | null
  cacheWriteTokens?: number | null
}

/** Taxas que valem para este pedido (o escalão de prompt longo, se o houver). */
export function ratesFor(entry: ModelEntry, usage: ModelUsage): ModelRates {
  const promptTokens =
    usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
  if (entry.longPrompt && promptTokens > entry.longPrompt.aboveInputTokens) {
    return entry.longPrompt.rates
  }
  return entry.rates
}

/** Custo em USD de uma chamada. Modelo fora do registo: `UnknownModelError`. */
export function callCostUsd(usage: ModelUsage): number {
  const entry = requireModel(usage.model)
  const r = ratesFor(entry, usage)
  return (
    (usage.inputTokens * r.input +
      usage.outputTokens * r.output +
      (usage.cacheReadTokens ?? 0) * r.cacheRead +
      (usage.cacheWriteTokens ?? 0) * r.cacheWrite) /
    1_000_000
  )
}
