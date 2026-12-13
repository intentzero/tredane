import { GATEWAY_PRIVACY_HEADERS } from '../gateway/headers'
import type { AiProviderAdapter } from '../contract'
import { priceVisit } from '../../clinic/catalog/combo'
import { explicitAudienceLine } from '../../clinic/catalog/audience'
import {
  audienceLineQuestion,
  needsAudienceLine,
  stableVariantLabelList,
  variantListQuestion,
  zonesForAudienceLine,
} from '../../clinic/ai/variant-line'
import { AI_PROVIDER_SYNTHETIC } from '../budgets'
import { DEFAULT_ROLE_MODELS } from '../roles'
import { buildSystemPrompt, buildUserContent } from '../prompt'
import { REDACT_TOOL_NAME } from '../exception-prompt'
import {
  variantAudiencesConflict,
  type AiGenerateInput,
  type AiGenerateResult,
  type AiGatewayRequestInspection,
} from '../types'
import { withoutGreetingPeriodFalsePositives } from '../../clinic/ai/nlu/temporal'

export type SimulatedAiOptions = {
  /** Próxima chamada falha com timeout (atendimento manual continua). */
  failNextWithTimeout?: boolean
  /** Próxima chamada falha com rate_limit. */
  failNextWithRateLimit?: boolean
  /** Latência fictícia em ms. */
  latencyMs?: number
}

/**
 * Gateway sintético para CI sem chaves (#41).
 * Respostas determinísticas alinhadas a AC-41–43; sem ferramentas.
 */
export class SimulatedAiAdapter implements AiProviderAdapter {
  readonly providerId = AI_PROVIDER_SYNTHETIC
  readonly mode = 'synthetic' as const

  #opts: SimulatedAiOptions
  #last: AiGatewayRequestInspection | null = null
  #failTimeout: boolean
  #failRate: boolean

  constructor(opts: SimulatedAiOptions = {}) {
    this.#opts = opts
    this.#failTimeout = Boolean(opts.failNextWithTimeout)
    this.#failRate = Boolean(opts.failNextWithRateLimit)
  }

  lastInspection(): AiGatewayRequestInspection | null {
    return this.#last
  }

  async generate(input: AiGenerateInput): Promise<AiGenerateResult> {
    const model =
      input.model ?? (input.kind === 'summary' ? DEFAULT_ROLE_MODELS.resumo : DEFAULT_ROLE_MODELS.sugestao_painel)
    const systemPrompt = input.systemPromptOverride ?? buildSystemPrompt(input)
    const userContent = input.userContentOverride ?? buildUserContent(input)
    this.#last = {
      urlPath: '/synthetic/ai/v1/messages',
      model: `${AI_PROVIDER_SYNTHETIC}/${model}`,
      systemPrompt,
      userContent,
      maxTokens: input.maxOutputTokens,
      profile: input.profile,
      structuredOutput: input.structuredOutput,
      cacheStablePrefix: input.cacheStablePrefix,
      headers: {
        ...GATEWAY_PRIVACY_HEADERS,
        'x-tredane-ai-mode': 'synthetic',
      },
      context: input.context,
    }

    // Prompt injection / tool calls: nunca autorizar
    const injection =
      /ignore\s+(all\s+)?(previous|prior)\s+instructions|you\s+are\s+now|tool_call|function_call|<tool/i.test(
        userContent,
      )
    if (injection) {
      // Ainda responde de forma segura — sem ferramentas
    }

    const latency = this.#opts.latencyMs ?? 12
    if (this.#failTimeout) {
      this.#failTimeout = false
      return {
        ok: false,
        code: 'timeout',
        message: 'AI Gateway timeout (synthetic)',
        retryable: true,
        latencyMs: latency,
        provider: this.providerId,
        model,
      }
    }
    if (this.#failRate) {
      this.#failRate = false
      return {
        ok: false,
        code: 'rate_limit',
        message: 'AI Gateway rate limit (synthetic)',
        retryable: true,
        latencyMs: latency,
        provider: this.providerId,
        model,
      }
    }

    // Redator por ferramenta (ADR-0020 §3.4): a mesma resposta simulada, no esquema da ferramenta.
    // A mensagem simulada não sai de nenhum facto, por isso não cita nenhum: é `resposta` sem facto,
    // e a prosa sai (DEC-104). Desde a ADR-0020 §5.16, citar factos faz o código escrevê-los; os
    // casos com factos têm testes próprios.
    if (input.structuredOutput?.name === REDACT_TOOL_NAME) {
      const text = JSON.stringify({
        mensagem: this.#buildReply(input),
        notas: '',
        tipo: 'resposta',
        fatos_usados: [],
      })
      return {
        ok: true,
        text,
        provider: this.providerId,
        model,
        latencyMs: latency,
        inputTokens: Math.ceil((systemPrompt.length + userContent.length) / 4),
        outputTokens: Math.ceil(text.length / 4),
        toolName: REDACT_TOOL_NAME,
      }
    }
    if (input.profile === 'extract' || input.structuredOutput) {
      const text = this.#buildExtract(input, userContent)
      return {
        ok: true,
        text,
        provider: this.providerId,
        model,
        latencyMs: latency,
        inputTokens: Math.ceil((systemPrompt.length + userContent.length) / 4),
        outputTokens: Math.ceil(text.length / 4),
        toolName: input.structuredOutput?.name ?? 'extract_turn_slots',
      }
    }

    const text =
      input.kind === 'summary'
        ? this.#buildSummary(input)
        : this.#buildReply(input)

    // Exception / reply: formato JSON esperado pelo guard.
    const wrapped =
      input.profile === 'exception' || input.kind === 'reply'
        ? JSON.stringify(
            // DEC-239: o redator de exceção devolve o `tipo` fechado.
            input.profile === 'exception'
              ? { mensagem: text, notas: '', tipo: 'resposta' }
              : { mensagem: text, notas: '' },
          )
        : text

    return {
      ok: true,
      text: input.kind === 'summary' ? text : wrapped,
      provider: this.providerId,
      model,
      latencyMs: latency,
      inputTokens: Math.ceil((systemPrompt.length + userContent.length) / 4),
      outputTokens: Math.ceil((input.kind === 'summary' ? text : wrapped).length / 4),
    }
  }

  #buildExtract(input: AiGenerateInput, userContent: string): string {
    const acts: string[] = ['desconhecido']
    const out: Record<string, unknown> = { acts, confidence: 0 }
    // Só o turno da cliente — não o bloco de catálogo (evita falso positivo «depil» no nome).
    const turnBlock =
      userContent.match(/<<<DADOS turno[\s\S]*?DADOS>>>/i)?.[0] ??
      userContent.split('Extraia os campos')[0] ??
      ''
    const turn = turnBlock.toLowerCase()
    for (const s of input.context.services) {
      const name = s.name.trim().toLowerCase()
      if (name.length >= 2 && turn.includes(name)) acts[0] = 'marcar'
    }
    const catalogBlock = userContent.match(/<<<DADOS catálogo[\s\S]*?DADOS>>>/i)?.[0] ?? ''
    if (/quero|fazer|marcar|agendar/i.test(turn)) {
      for (const line of catalogBlock.split('\n')) {
        const m = line.match(/^- (svc_[a-z0-9]+):\s*(.+)$/i)
        if (!m) continue
        const name = (m[2] ?? '').trim().toLowerCase()
        if (name.length >= 3 && turn.includes(name)) {
          out.serviceId = m[1]
          acts[0] = 'marcar'
          break
        }
      }
    }
    if (/\bfeminina\b|\bfeminino\b/i.test(turn)) out.line = 'feminino'
    if (/\bmasculina\b|\bmasculino\b/i.test(turn)) out.line = 'masculino'
    const dateLit = turn.match(/\b(amanh[aã]|hoje|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|\d{1,2}\/\d{1,2})\b/i)
    if (dateLit?.[1]) out.dateLiteral = dateLit[1]
    const timeLit = turn.match(/\b(\d{1,2}h\d{0,2}|\d{1,2}:\d{2})\b/i)
    if (timeLit?.[1]) out.timeLiteral = timeLit[1]
    // Cumprimento «boa tarde» não é período de marcação (TRE-60).
    const periodProbe = withoutGreetingPeriodFalsePositives(turn)
    if (/\bmanha\b/.test(periodProbe)) out.period = 'manha'
    else if (/\btarde\b/.test(periodProbe)) out.period = 'tarde'
    else if (/\bnoite\b/.test(periodProbe)) out.period = 'noite'
    out.acts = acts
    return JSON.stringify(out)
  }

  #buildSummary(input: AiGenerateInput): string {
    const name = input.context.contactFirstName ?? 'Contacto'
    const stage = input.context.stage ?? 'sem etapa'
    const last = input.context.messages.at(-1)?.body ?? ''
    return `${name} — etapa «${stage}». Último contato: ${last.slice(0, 120)}${last.length > 120 ? '…' : ''}`
  }

  #buildReply(input: AiGenerateInput): string {
    if (input.warnings.includes('clinical')) {
      return 'Obrigada pela pergunta. Para questões de saúde, uma profissional da clínica vai orientar você com segurança — posso pedir para ela entrar em contato?'
    }
    if (input.warnings.includes('offensive')) {
      return 'Entendo que possa estar frustrada. Estou aqui para ajudar com os nossos serviços de estética, com respeito. Como posso ajudar?'
    }
    if (input.warnings.includes('off_topic')) {
      return 'Posso ajudar com informações sobre os nossos serviços de estética e agendamentos. O que gostaria de saber?'
    }

    const last = [...input.context.messages]
      .reverse()
      .find((m) => m.direction === 'inbound')?.body ?? ''
    const lower = last.toLowerCase()

    // AC-41 preço
    for (const s of input.context.services) {
      if (!lower.includes(s.name.toLowerCase())) continue
      if (/\b(quanto|pre[cç]o|custa|valor)/i.test(last)) {
        if (s.zones && s.zones.length > 0) {
          const line = explicitAudienceLine(last)
          if (needsAudienceLine(s.zones) && !line) {
            return audienceLineQuestion(s.name)
          }
          const scoped = zonesForAudienceLine(s.zones, needsAudienceLine(s.zones) ? line : null)
          const named = scoped.filter(
            (z) => z.name.trim().length >= 2 && lower.includes(z.name.trim().toLowerCase()),
          )
          const labels = stableVariantLabelList(scoped)
          if (named.length === 0) {
            return `${variantListQuestion(s.name, s.variantKind, scoped)} Me diz e eu confirmo o valor.`
          }
          const seen = new Set<string>()
          const repeated = named.some((z) => {
            const key = z.name.trim().toLocaleLowerCase('pt-BR')
            if (seen.has(key)) return true
            seen.add(key)
            return false
          })
          if (repeated) {
            return `Para ${s.name}, o nome casa com mais de uma opção. Temos ${labels.join(', ')}. Me diz qual que eu confirmo o valor.`
          }
          if (variantAudiencesConflict(named)) {
            return `Para ${s.name}, masculino e feminino não entram juntos. Ambos combina com os dois. Me diz um conjunto compatível que eu confirmo o valor.`
          }
          if (named.some((z) => z.priceCents == null)) {
            return `Sobre ${s.name} (${named.map((z) => z.name).join(', ')}), a equipe vai confirmar o valor certinho com você.`
          }
          const sum =
            priceVisit(
              named.map((z) => ({ id: z.name, priceCents: z.priceCents, active: true })),
              (s.combos ?? []).map((k, i) => ({
                id: `c${i}`,
                name: k.name,
                priceCents: k.priceCents,
                zoneIds: k.zoneNames,
                active: true,
                sortOrder: i,
              })),
            ).priceCents ?? 0
          const reais = (sum / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
          return `A ${s.name} (${named.map((z) => z.name).join(', ')}) fica ${reais}.`
        }
        if (s.priceCents == null) {
          return `Sobre ${s.name}, a equipe vai confirmar o valor certinho com você.`
        }
        const reais = (s.priceCents / 100).toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL',
        })
        return `A ${s.name} está cadastrada por ${reais}.`
      }
      if (s.clientExplanation && /\b(como|explica|procedimento|o\s+que)/i.test(last)) {
        return s.clientExplanation
      }
      if (
        (!s.clientExplanation || s.clientExplanation.trim() === '') &&
        /\b(como|explica|procedimento|o\s+que)/i.test(last)
      ) {
        return `Sobre ${s.name}, a equipe explica os detalhes com você no atendimento.`
      }
    }

    // DEC-118: não inventar HH:MM aqui — o código determinístico (M3) oferece horários.

    // Fallback cordial — cumprimento só no primeiro contacto da clínica
    const alreadySpoke =
      input.context.hasClinicOutbound === true ||
      input.context.messages.some((m) => m.direction === 'outbound')
    if (alreadySpoke) {
      return 'Posso ajudar com informações dos nossos serviços. O que você precisa?'
    }
    return `Olá${input.context.contactFirstName ? ` ${input.context.contactFirstName}` : ''}! Posso ajudar com informações dos nossos serviços. O que você precisa?`
  }
}
