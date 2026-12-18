import type { ClinicDurableObject } from './clinic-do'
import type { TenantPurgeWorkflowParams } from '../retention/workflow-params'

/** Bindings partilhados Worker ↔ Clinic DO (evita ciclo app ↔ clinic-do). */
export type WorkerBindings = {
  DB: D1Database
  CLINIC: DurableObjectNamespace<ClinicDurableObject>
  ATTACHMENTS: R2Bucket
  /**
   * DEC-340 — binding Images: recodifica o logotipo da clínica antes de ir para o R2.
   * Sem ele, o envio do logotipo responde 503 (`logo_unavailable`).
   */
  IMAGES?: ImagesBinding
  INBOUND_EVENTS: Queue
  /**
   * DEC-188 — fila dedicada Claude autodraft (extrator/redator).
   * Não reutiliza INBOUND_EVENTS. Omisso em testes unitários sem binding.
   */
  LLM_JOBS?: Queue
  /**
   * DEC-159 — KV do Workers OAuth Provider (MCP review-central).
   * Sem este binding, o MCP aceita só Bearer Clerk de superadmin.
   */
  OAUTH_KV?: KVNamespace
  /**
   * Workflow de expurgo de tenant (#43 polish).
   * Opcional em testes unitários sem binding; declarado em wrangler.jsonc.
   */
  TENANT_PURGE?: Workflow<TenantPurgeWorkflowParams>
  ENVIRONMENT?: string
  /** DEC-252: versão do Worker em produção (`version_metadata`); ausente em testes e no dev. */
  CF_VERSION_METADATA?: { id: string; tag?: string; timestamp?: string }
  CLERK_SECRET_KEY?: string
  CLERK_PUBLISHABLE_KEY?: string
  CLERK_JWT_KEY?: string
  CLERK_AUTHORIZED_PARTIES?: string
  AUTH_MODE?: string
  /** Base URL pública para links de convite (#25). Obrigatória com transporte cloudflare. */
  APP_BASE_URL?: string
  /** Assets estáticos (SPA). Usado pela casca da página da cliente (`/c/*`), que leva o token no URL. */
  ASSETS?: Fetcher
  /**
   * Transporte de e-mail: `simulated` (dev/CI) | `cloudflare` (Workers Email Sending).
   * Com binding `EMAIL` presente e var vazia, resolve para cloudflare.
   */
  EMAIL_TRANSPORT?: string
  /**
   * Remetente do Email Sending (var, não secret). Confirmado: `noreply@tredane.com`.
   * Domínio tem de estar onboarded no Email Service antes do Deploy live.
   */
  EMAIL_FROM?: string
  /** DEC-285 (fase 2): limiares do vigia de gasto; ausentes ou inválidos = os padrões de `spend-watch.ts`. */
  AI_SPEND_CLINIC_WARN_USD?: string
  AI_SPEND_CLINIC_CUT_USD?: string
  AI_SPEND_CLINIC_WARN_CALLS_10M?: string
  AI_SPEND_CLINIC_CUT_CALLS_10M?: string
  AI_SPEND_PLATFORM_WARN_USD?: string
  /**
   * DEC-285 (fase 3): token da Cloudflare só com «Account Analytics: Read», para medir o uso da
   * conta (`src/costs/cf-usage.ts`). Secret. Sem ele (ou sem `CF_ACCOUNT_ID`), a medição não corre.
   */
  CF_ANALYTICS_TOKEN?: string
  /** US$ por dia acima do incluído no plano que dispara o aviso da Cloudflare (padrão 5, provisório). */
  CF_SPEND_PLATFORM_WARN_USD?: string
  /**
   * DEC-355 (**Confirmado**): token da Cloudflare só com leitura do Workers Observability, para o vigia
   * dos erros do Worker (`src/ops/error-watch.ts`). Secret. Sem ele (ou sem `CF_ACCOUNT_ID` e
   * `ERROR_WATCH_SERVICE`) o vigia não corre.
   */
  CF_OBSERVABILITY_TOKEN?: string
  /** Nome do Worker a vigiar (produção: `tredane-dev-production`). Vazio = vigia desligado. */
  ERROR_WATCH_SERVICE?: string
  /** Erros na janela que disparam o aviso (inteiro, padrão 1). */
  ERROR_WATCH_MIN?: string
  /** DEC-355: `status.json` do vigia externo; só em produção. Sem ela, o vigia do vigia não corre. */
  UPTIME_STATUS_URL?: string
  /**
   * Binding Wrangler `send_email` nomeado `EMAIL` (Cloudflare Email Sending).
   * Ausente em development local — aí o transporte fica `simulated`.
   */
  EMAIL?: {
    send(message: {
      to: string
      from: string
      subject: string
      html?: string
      text?: string
    }): Promise<{ messageId: string }>
  }
  /** WhatsApp Embedded Signup (#31): `synthetic` (default) | `live`. */
  META_MODE?: string
  META_APP_ID?: string
  META_APP_SECRET?: string
  META_CONFIG_ID?: string
  META_GRAPH_API_VERSION?: string
  /** Segredo para selar tokens Meta em D1 (opcional; fallback META_APP_SECRET). */
  META_TOKEN_SECRET?: string
  /** A2: chave AES-GCM de tokens Meta / App ID Woovi em repouso (obrigatória em staging/production). */
  TOKEN_ENCRYPTION_KEY?: string
  /** Token do challenge GET webhook (#32). Synthetic default se ausente. */
  META_VERIFY_TOKEN?: string
  /** STAGING-ONLY: `true` habilita POST .../whatsapp/dev/sync-existing-binding (exige ENVIRONMENT=staging). */
  WHATSAPP_DEV_SYNC_ENABLED?: string
  /** STAGING-ONLY: `true` habilita POST /api/ops/demo-clinic/seed (exige ENVIRONMENT=staging + DEMO_SEED_TOKEN). */
  DEMO_SEED_ENABLED?: string
  /** wrangler secret (staging) — bearer do seed da clínica demo; nunca versionar. */
  DEMO_SEED_TOKEN?: string
  /** ADR-0017 §7: ligar ativar/handoff de sessões de suporte em produção (`"true"`). Fora de produção está sempre ligado. */
  SUPPORT_SESSIONS_ENABLED?: string
  /** STAGING-ONLY (DEC-186): `true` habilita o MCP de laboratório (exige ENVIRONMENT=staging + OAUTH_KV; auth OAuth de superadmin). */
  LAB_ENABLED?: string
  /** Staging: waIds extra protegidos em `lab_reset` (Teste Paulo), lista separada por vírgulas. */
  LAB_RESET_PROTECTED_WAIDS?: string
  /** Teto diário de turnos do laboratório (padrão 400; proxy do orçamento de LLM, DEC-186). */
  LAB_MAX_TURNS_DAILY?: string
  /** Segredo HMAC para tokens efémeros de download de anexos (#34). */
  ATTACHMENT_TOKEN_SECRET?: string
  /**
   * Pix / Woovi (#37): `synthetic` (default) | `sandbox` | `live`.
   * Live/sandbox reais exigem GATE-08 (DPA) + App ID da clínica; CI usa synthetic.
   */
  PIX_MODE?: string
  /** Segredo para cifrar App ID Woovi em repouso (opcional em synthetic). */
  PIX_TOKEN_SECRET?: string
  /**
   * IA assistiva (#41): `synthetic` (default) | `gateway`.
   * Gateway real exige GATE-06 + chaves; CI usa synthetic / mock.
   */
  AI_MODE?: string
  /** P4 / DEC-221: classe de intenção por LLM antes do redator. Staging = `1`; produção omisso até D5. */
  INTENT_LLM_ENABLED?: string
  /**
   * Sombra do classificador (Proposto, F4): classifica e loga `ai.intent_llm` sem desviar
   * o redator. Útil em produção antes de `INTENT_LLM_ENABLED`. Ver intent-llm-producao.md.
   */
  INTENT_LLM_SHADOW?: string
  /**
   * DEC-188: Claude autodraft fora do Clinic DO.
   * `off` (omisso) | `demo` (só tenant demo) | `on` (todos os tenants do env).
   */
  LLM_OUT_OF_DO?: string
  /**
   * DEC-295 (opção A): `1` liga a resposta da FAQ da clínica redigida segundo a conversa (o modelo
   * escolhe unidades e abertura; o código escreve). Só staging até o Paulo decidir a produção.
   */
  FAQ_FRAMING_ENABLED?: string
  /** S7 (#178): «on» liga os limites de abuso (padrão desligado). Valores: ABUSE_LIMIT_* (Proposto). */
  ABUSE_LIMITS?: string
  CF_ACCOUNT_ID?: string
  AI_GATEWAY_ID?: string
  /** Token do AI Gateway — wrangler secret; nunca versionar. */
  AI_GATEWAY_TOKEN?: string
  /** BYOK Anthropic opcional. */
  ANTHROPIC_API_KEY?: string
  /** Alias da chave Anthropic guardada no AI Gateway (BYOK). Opcional; omisso = `default`. */
  AI_GATEWAY_BYOK_ALIAS?: string
  /**
   * ADR-0021: modelo de um papel (`AI_MODEL_CLASSIFICADOR`, `AI_MODEL_REDATOR`,
   * `AI_MODEL_SUGESTAO_PAINEL`, `AI_MODEL_RESUMO`). Omisso = o modelo por omissão de
   * `src/ai/roles.ts`. Valor fora do registo ou só de avaliação: ignorado, com aviso no log.
   */
  AI_MODEL_CLASSIFICADOR?: string
  AI_MODEL_REDATOR?: string
  AI_MODEL_SUGESTAO_PAINEL?: string
  AI_MODEL_RESUMO?: string
  /**
   * Web Push / PWA (#42): `synthetic` (default) | `live`.
   * Live exige VAPID_*; CI e local usam synthetic sem HTTP a FCM/APNs.
   */
  PUSH_MODE?: string
  VAPID_PUBLIC_KEY?: string
  /** wrangler secret — nunca versionar. */
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
}
