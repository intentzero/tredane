/**
 * Orçamentos de contexto/timeout/custo (#41).
 * Limite de 20 mensagens = **Proposto** (DEC-011), não aprovado como hard product limit.
 */

/** Proposto — medir e rever com clínica piloto. */
export const AI_CONTEXT_MESSAGE_LIMIT_PROPOSED = 20

/** Timeout por chamada (ms). */
export const AI_TIMEOUT_MS = 25_000

// Os modelos 5-5 pensam antes de responder e os tokens de thinking contam no
// max_tokens: com 512/256 a resposta saía cortada (reply) ou vazia (resumo).
export const AI_MAX_OUTPUT_TOKENS_REPLY = 2048
export const AI_MAX_OUTPUT_TOKENS_SUMMARY = 1536

/** Espera para juntar mensagens seguidas antes do rascunho automático (5–10 s aprovado). */
// Os modelos por papel vivem em `roles.ts` (ADR-0021 passo 2); os preços em `models.ts`.
export const AI_AUTODRAFT_DEBOUNCE_MS = 7_000
/** Limite diário de rascunhos por clínica (aprovado). */
export const AI_DAILY_DRAFT_CAP = 300

export const AI_PROVIDER_ANTHROPIC = 'anthropic'
export const AI_PROVIDER_SYNTHETIC = 'synthetic'
