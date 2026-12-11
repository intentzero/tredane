/**
 * Registo de modelos (ADR-0021 §4.1, DEC-271, passo 1).
 *
 * Uma entrada por modelo que o Tredane pode chamar: fornecedor, capacidades e se pode
 * servir clientes. É a lista de «modelos disponíveis»: curta, escrita à mão.
 *
 * **Sem preços.** O preço de cada modelo vive só na tabela de preços do admin (DEC-269,
 * PA-25, D1 `cost_rates`), que o Paulo muda sem deploy (DEC-271 revista, Paulo 13/12/2026).
 * As avaliações, que correm sem D1, usam a cópia fixa de `evals/l2/eval-rates.ts`.
 *
 * Um identificador fora do registo é erro (`UnknownModelError`).
 */

/**
 * Fornecedores com adaptador. `openai` só em avaliação (DEC-271 (2)): nenhum modelo dele pode
 * ter `status: 'producao'` (DEC-271 (6) pede decisão própria que reveja a DEC-011).
 */
export type AiVendor = 'anthropic' | 'openai'

export type ModelEntry = {
  id: string
  vendor: AiVendor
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

export const AI_MODELS: readonly ModelEntry[] = [
  {
    id: 'claude-haiku-5-5',
    vendor: 'anthropic',
    capabilities: { forcedToolChoice: true, promptCache: true, reasoningCountsInOutput: true },
    status: 'producao',
  },
  {
    id: 'claude-sonnet-5-5',
    vendor: 'anthropic',
    // A referência diz que a ferramenta forçada dá 400 no Sonnet 5.5. O classificador e, desde o
    // ADR-0020 §3.4, o redator forçam-na: o Sonnet só serve a sugestão do painel e o resumo.
    capabilities: { forcedToolChoice: false, promptCache: true, reasoningCountsInOutput: true },
    status: 'producao',
  },
  {
    id: 'claude-haiku-4-5',
    vendor: 'anthropic',
    capabilities: { forcedToolChoice: true, promptCache: true, reasoningCountsInOutput: false },
    status: 'avaliacao',
  },
  {
    // ADR-0021 passo 6 (DEC-271 (2)): o candidato OpenAI, escolhido por ter as mesmas taxas do
    // Haiku 5.5 (preço em `evals/l2/eval-rates.ts`) e ser o modelo pequeno atual da OpenAI (substitui gpt-5-nano, retirado a 11/12/2026).
    id: 'gpt-6-luna',
    vendor: 'openai',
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
