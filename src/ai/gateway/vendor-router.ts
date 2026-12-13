/**
 * ADR-0021 §4.3: a fábrica escolhe o adaptador pelo `vendor` do modelo no registo.
 *
 * Um pedido sem modelo segue para o fornecedor por omissão (o adaptador escolhe o modelo
 * do papel). Um modelo fora do registo falha sem rede: os papéis já o recusam ao arrancar,
 * e aqui não se adivinha o fornecedor pelo nome.
 */
import type { AiProviderAdapter } from '../contract'
import { findModel, type AiVendor } from '../models'
import type { AiGatewayRequestInspection, AiGenerateInput, AiGenerateResult } from '../types'

export class VendorRouterAdapter implements AiProviderAdapter {
  readonly providerId: string
  readonly mode = 'gateway' as const
  #adapters: Record<AiVendor, AiProviderAdapter>
  #defaultVendor: AiVendor
  #last: AiProviderAdapter | null = null

  constructor(adapters: Record<AiVendor, AiProviderAdapter>, defaultVendor: AiVendor) {
    this.#adapters = adapters
    this.#defaultVendor = defaultVendor
    this.providerId = adapters[defaultVendor].providerId
  }

  lastInspection(): AiGatewayRequestInspection | null {
    return this.#last?.lastInspection() ?? null
  }

  async generate(input: AiGenerateInput): Promise<AiGenerateResult> {
    let vendor = this.#defaultVendor
    if (input.model) {
      const entry = findModel(input.model)
      if (!entry) {
        return {
          ok: false,
          code: 'provider_error',
          message: 'Modelo fora do registo (src/ai/models.ts)',
          retryable: false,
          latencyMs: 0,
          provider: this.providerId,
          model: input.model,
        }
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
    this.#last = adapter
    return adapter.generate(input)
  }
}
