/**
 * Transporte de e-mail (#25 / #26).
 * Confirmado Paulo 2026-11-11: Cloudflare Email Sending em staging/prod;
 * `simulated` em development/CI. Nunca registar tokens, handoffs,
 * inviteUrl com segredo, nem PHI em logs.
 */

export type InvitationEmailPayload = {
  toEmail: string
  tenantId: string
  tenantName: string
  invitationId: string
  /** Token em claro — só para montar o link; nunca persistir/auditar. */
  rawToken: string
  expiresAt: number
  /** Base URL pública (ex.: http://localhost:5173). */
  appBaseUrl: string
}

/** E-mail informativo de pedido de suporte (DEC-030) — sem token/credencial. */
export type SupportAccessRequestEmailPayload = {
  toEmail: string
  tenantId: string
  tenantName: string
  supportRequestId: string
  actorClerkUserId: string
  subjectClerkUserId: string
  reason: string
  scope: string
  expiresAt: number
  appBaseUrl: string
}

/** E-mail de início de sessão (DEC-035) — sem token/credencial/PHI. */
export type SupportSessionStartedEmailPayload = {
  toEmail: string
  tenantId: string
  tenantName: string
  supportSessionId: string
  supportRequestId: string
  actorClerkUserId: string
  subjectClerkUserId: string
  reason: string
  scope: string
  activatedAt: number
  expiresAt: number
  appBaseUrl: string
}

/**
 * Aviso de gasto de IA ao superadmin (DEC-285, fase 2). Só quantidades e ids: sem conversa,
 * contato nem texto da clínica além do nome.
 */
export type SpendAlertEmailPayload = {
  /** De onde vem o gasto: modelo (fase 2, padrão) ou conta Cloudflare (fase 3, só aviso). */
  source?: 'ai' | 'cloudflare'
  toEmail: string
  level: 'warn' | 'cut'
  scope: 'tenant' | 'platform'
  tenantId: string | null
  tenantName: string | null
  /** US$ do dia (America/Sao_Paulo) com os preços em vigor; dias sem preço não entram. */
  todayUsd: number
  /** Chamadas ao provedor nos últimos 10 minutos (só clínica). */
  calls10m: number | null
  /** Motivos em texto curto, ex.: «US$ 5,20 hoje (teto US$ 5,00)». */
  reasons: string[]
  /** O modelo desta clínica foi desligado agora pelo teto automático. */
  cutApplied: boolean
  /** Modelos com uso hoje e sem preço na tabela: o custo acima fica por baixo. */
  unpricedModels: string[]
  appBaseUrl: string
}

/**
 * Aviso de erros do Worker de produção (DEC-355). Só contagens e texto de erro já passado por
 * `scrubLogDetail`: sem conversa, contato nem dados da clínica.
 */
export type ErrorAlertEmailPayload = {
  toEmail: string
  /** Nome do Worker (ex.: `tredane-dev-production`). */
  service: string
  /** Janela consultada, em minutos. */
  windowMinutes: number
  total: number
  /** Textos de erro mais frequentes, já limpos. */
  top: Array<{ message: string; count: number }>
  /** Algum erro fala de esquema ou migração: o aviso sai à parte e com o assunto marcado. */
  migration: boolean
  appBaseUrl: string
  /** O aviso é sobre o próprio vigia (não leu os erros), não sobre erros do Worker. */
  watchFailure?: { error: string; failedRuns: number }
  /** O aviso é de que o cron de 10 minutos parou: sem leitura de saúde há `minutes` minutos. */
  cronStalled?: { minutes: number }
  /** O aviso é de que o vigia externo (`tredane-uptime`, página de estado) parou. */
  uptimeStalled?: { reason: string }
}

export type EmailSendResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; error: string; retryable: boolean }

export type EmailTransport = {
  readonly name: string
  sendInvitation(payload: InvitationEmailPayload): Promise<EmailSendResult>
  sendSupportAccessRequest(
    payload: SupportAccessRequestEmailPayload,
  ): Promise<EmailSendResult>
  sendSupportSessionStarted(
    payload: SupportSessionStartedEmailPayload,
  ): Promise<EmailSendResult>
  /** DEC-285: aviso de gasto de IA ao superadmin. */
  sendSpendAlert(payload: SpendAlertEmailPayload): Promise<EmailSendResult>
  /** DEC-355: aviso de erros do Worker de produção ao superadmin. */
  sendErrorAlert(payload: ErrorAlertEmailPayload): Promise<EmailSendResult>
}

export type DeliveryJobRow = {
  id: string
  idempotencyKey: string
  template: 'tenant_invitation' | 'support_access_request' | 'support_session_started'
  toEmail: string
  tenantId: string
  invitationId: string | null
  supportRequestId: string | null
  supportSessionId: string | null
  status: 'pending' | 'sent' | 'failed' | 'abandoned'
  attemptCount: number
  maxAttempts: number
  nextAttemptAt: number
  lastError: string | null
  createdAt: number
  updatedAt: number
  sentAt: number | null
}

/** Mensagem entregue no mailbox simulado (só memória de teste/dev). */
export type SimulatedMailboxMessage =
  | {
      id: string
      toEmail: string
      template: 'ai_spend_alert'
      subject: string
      text: string
      tenantId: string | null
      sentAt: number
    }
  | {
      id: string
      toEmail: string
      template: 'worker_error_alert'
      subject: string
      text: string
      sentAt: number
    }
  | {
      id: string
      toEmail: string
      template: 'tenant_invitation'
      subject: string
      /** Contém o token — exclusivo do mailbox em memória; nunca serializar em audit. */
      inviteUrl: string
      tenantId: string
      invitationId: string
      sentAt: number
    }
  | {
      id: string
      toEmail: string
      template: 'support_access_request'
      subject: string
      /** Link autenticado — sem token de aprovação. */
      requestUrl: string
      tenantId: string
      supportRequestId: string
      sentAt: number
    }
  | {
      id: string
      toEmail: string
      template: 'support_session_started'
      subject: string
      /** Link autenticado ao painel de estado — sem credencial. */
      sessionUrl: string
      tenantId: string
      supportSessionId: string
      sentAt: number
    }
