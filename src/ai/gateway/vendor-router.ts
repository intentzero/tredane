/**
 * ADR-0021 §4.3: a fábrica escolhe o adaptador pelo `vendor` do modelo no registo.
 *
 * Um pedido sem modelo segue para o fornecedor por omissão (o adaptador escolhe o modelo
 * do papel). Um modelo fora do registo falha sem rede: os papéis já o recusam ao arrancar,
 * e aqui não se adivinha o fornecedor pelo nome.
 *
 * Um modelo `status: 'avaliacao'` (todos os da OpenAI, DEC-271 (2)) só passa quando quem
 * constrói o roteador o permite: as avaliações. Em produção falha sem rede, mesmo que um
 * local de chamada escreva o modelo à mão.
 */
import type { AiProviderAdapter } from '../contract'
import { findModel, type AiVendor } from '../models'
import type { AiGatewayRequestInspection, AiGenerateInput, AiGenerateResult } from '../types'

export class VendorRouterAdapter implements AiProviderAdapter {
  readonly providerId: string
  readonly mode = 'gateway' as const
  #adapters: Partial<Record<AiVendor, AiProviderAdapter>>
  #defaultVendor: AiVendor
  #allowEvaluation: boolean
  #last: AiProviderAdapter | null = null

  constructor(
    adapters: Partial<Record<AiVendor, AiProviderAdapter>> & Record<'anthropic', AiProviderAdapter>,
    defaultVendor: 'anthropic',
    opts: { allowEvaluation?: boolean } = {},
  ) {
    this.#adapters = adapters
    this.#defaultVendor = defaultVendor
    this.#allowEvaluation = opts.allowEvaluation === true
    this.providerId = adapters[defaultVendor].providerId
  }

  #refuse(model: string, message: string): AiGenerateResult {
    return {
      ok: false,
      code: 'provider_error',
      message,
      retryable: false,
      latencyMs: 0,
      provider: this.providerId,
      model,
    }
  }

  lastInspection(): AiGatewayRequestInspection | null {
    return this.#last?.lastInspection() ?? null
  }

  async generate(input: AiGenerateInput): Promise<AiGenerateResult> {
    let vendor = this.#defaultVendor
    if (input.model) {
      const entry = findModel(input.model)
      if (!entry) return this.#refuse(input.model, 'Modelo fora do registo (src/ai/models.ts)')
      if (entry.status === 'avaliacao' && !this.#allowEvaluation) {
        return this.#refuse(input.model, 'Modelo só de avaliação (DEC-271)')
      }
      // A lista de exigências dos papéis (roles.ts) é escrita à mão e fica velha quando um local
      // de chamada passa a forçar a saída (ADR-0020 §3.4 fez isso ao redator). Aqui decide o
      // próprio pedido: saída forçada num modelo sem a capacidade não sai, em vez de um 400.
      if (input.structuredOutput?.forced && !entry.capabilities.forcedToolChoice) {
        return {
          ok: false,
          code: 'provider_error',
          message: 'Modelo sem saída forçada (src/ai/models.ts)',
          retryable: false,
          latencyMs: 0,
          provider: this.providerId,
          model: input.model,
        }
      }
      vendor = entry.vendor
    }
    const adapter = this.#adapters[vendor]
    if (!adapter) return this.#refuse(input.model ?? vendor, `Sem adaptador para ${vendor}`)
    this.#last = adapter
    return adapter.generate(input)
  }
}
