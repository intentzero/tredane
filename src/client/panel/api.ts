/** Cliente HTTP do painel — Bearer + cancelamento por geração de tenant (#22). */

import type { ClinicAccent } from '../../clinic-brand/accents'
import type { ClientesQueryFilter } from './areaQueries'

export type AuthMode = 'synthetic' | 'clerk'

export type ClientAuthConfig = {
  authMode: AuthMode
  clerkPublishableKey: string | null
}

export type MeResponse = {
  kind: string
  clerkUserId: string
  sessionId: string
  isSuperadmin: boolean
}

export type TenantSummary = {
  tenantId: string
  name: string
  role: 'owner' | 'attendant' | 'professional'
  status: 'active'
  /** Clínica de teste (`tenants.is_test`, DEC-269): o seletor mostra a etiqueta «Teste». */
  test?: boolean
  /** DEC-340: logotipo da clínica (`/marca/<id>.png`) no lugar das iniciais; null sem logotipo. */
  logoUrl?: string | null
}

/** DEC-340: identidade da clínica (Configurações › Identidade da clínica). */
export type ClinicBrandView = { accent: ClinicAccent; logoUrl: string | null }

export type TenantContextResponse = {
  tenantId: string
  name: string
  status: 'active'
  role: 'owner' | 'attendant' | 'professional'
  /** Ficha de agenda ligada a esta conta (DEC-204). */
  professionalResourceId?: string | null
  /**
   * O canal por onde a clínica atende, com o nome que a equipe lê (ADR-0024 F5, DEC-335 (5)).
   * Ausente em servidor antigo.
   */
  channel?: { id: string; name: string }
  /** Sessão de suporte só de leitura (ADR-0017): presente só quando o acesso é de uma superadmin em suporte. */
  support?: { sessionId: string; expiresAt: number }
}

export type ApiErrorCode =
  | 'unauthenticated'
  | 'session_expired'
  | 'tenant_access_denied'
  | 'permission_denied'
  | 'forged_role_rejected'
  | 'tenant_not_active'
  /** Sessão de suporte (ADR-0017 / Platform Admin PA-05). */
  | 'support_sessions_disabled'
  | 'support_request_not_approved'
  | 'support_request_expired'
  | 'support_request_not_cancellable'
  | 'not_request_actor'
  | 'not_session_actor'
  | 'support_actor_mismatch'
  | 'support_session_already_active'
  | 'support_session_not_active'
  | 'support_revoke_conflict'
  | 'handoff_invalid'
  | 'handoff_consume_conflict'
  | 'handoff_clerk_session_mismatch'
  | 'handoff_actor_mismatch'
  | 'superadmin_required'
  | 'internal'
  | 'network'
  | 'unknown'
  /** DEC-110 / #421 — validação de sinónimos (alinhado a BY_CODE). */
  | 'synonym_collision'
  | 'duplicate_synonym'
  | 'invalid_synonym_length'
  | 'synonym_list_too_long'
  | 'invalid_synonyms'

export class PanelApiError extends Error {
  readonly status: number
  readonly code: ApiErrorCode

  constructor(status: number, code: ApiErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'PanelApiError'
    this.status = status
    this.code = code
  }
}

export type TokenGetter = () => Promise<string | null>

type FetchOpts = {
  signal?: AbortSignal
  /** Geração do tenant ativo — resposta tardia de outra clínica é descartada. */
  generation?: number
  expectGeneration?: () => number
  /**
   * Pré-busca do arranque (`shell/prefetchAreas.ts`): o GET vai à rede e a resposta fica
   * guardada para o primeiro pedido igual de uma tela, uma vez só.
   */
  prefetch?: boolean
  /** Um POST que só lê (bilhete do tempo real, conferir horário): não apaga a pré-busca. */
  readOnly?: boolean
}

/** Uma resposta pré-buscada só serve dentro deste prazo; depois a tela pede de novo. */
export const PREFETCH_TTL_MS = 2 * 60_000

type Prefetched = { at: number; generation?: number; response: Promise<Response | null> }

async function parseError(res: Response): Promise<PanelApiError> {
  let code: ApiErrorCode = 'unknown'
  let message: string | undefined
  try {
    const body: unknown = await res.json()
    if (body && typeof body === 'object') {
      if ('error' in body && typeof body.error === 'string') {
        code = body.error as ApiErrorCode
      }
      // Frase da API (ex. synonym_collision) — friendlyError usa se for sentença.
      if ('message' in body && typeof body.message === 'string' && body.message.trim()) {
        message = body.message.trim()
      }
    }
  } catch {
    /* ignore */
  }
  if (res.status === 401 && code === 'unknown') code = 'unauthenticated'
  if (res.status === 403 && code === 'unknown') code = 'permission_denied'
  return new PanelApiError(res.status, code, message)
}

function assertGeneration(opts?: FetchOpts): void {
  if (
    opts?.generation !== undefined &&
    opts.expectGeneration &&
    opts.expectGeneration() !== opts.generation
  ) {
    throw new PanelApiError(0, 'network', 'stale_tenant_response')
  }
}

export async function fetchClientAuthConfig(signal?: AbortSignal): Promise<ClientAuthConfig> {
  const res = await fetch('/api/auth/client-config', { signal, credentials: 'same-origin' })
  if (!res.ok) throw await parseError(res)
  const data: unknown = await res.json()
  if (
    !data ||
    typeof data !== 'object' ||
    !('authMode' in data) ||
    (data.authMode !== 'synthetic' && data.authMode !== 'clerk')
  ) {
    throw new PanelApiError(500, 'unknown', 'client_config_invalid')
  }
  const key =
    'clerkPublishableKey' in data && typeof data.clerkPublishableKey === 'string'
      ? data.clerkPublishableKey
      : null
  return { authMode: data.authMode, clerkPublishableKey: key }
}

export function createPanelApi(getToken: TokenGetter) {
  /**
   * Respostas pré-buscadas por caminho (o caminho leva a clínica). Cada uma serve uma vez,
   * ao primeiro GET igual sem `prefetch`; uma escrita, um evento de tempo real ou o prazo
   * apagam-nas, para a tela nunca abrir com dados de antes de uma mudança conhecida.
   */
  const prefetched = new Map<string, Prefetched>()

  function takePrefetched(path: string, opts?: FetchOpts): Promise<Response | null> | null {
    const hit = prefetched.get(path)
    if (!hit) return null
    prefetched.delete(path)
    if (Date.now() - hit.at > PREFETCH_TTL_MS) return null
    if (opts?.generation !== undefined && hit.generation !== opts.generation) return null
    return hit.response
  }

  async function authFetch(path: string, init: RequestInit = {}, opts?: FetchOpts): Promise<Response> {
    const isGet = (init.method ?? 'GET').toUpperCase() === 'GET'
    // Uma escrita pode mudar o que foi pré-buscado.
    if (!isGet && !opts?.readOnly) prefetched.clear()
    // Tirado antes de qualquer `await`: a tela que monta leva a resposta já a caminho.
    const hit = isGet && !opts?.prefetch ? takePrefetched(path, opts) : null
    if (hit) {
      const res = await hit
      if (res?.ok) {
        assertGeneration(opts)
        return res
      }
    }
    if (isGet && opts?.prefetch) {
      const raw = authFetch(path, init, { ...opts, prefetch: false })
      // A tela lê uma cópia feita logo à chegada; quem pré-buscou lê o original.
      const response = raw.then(
        (r) => r.clone(),
        () => null,
      )
      prefetched.set(path, { at: Date.now(), generation: opts.generation, response })
      return raw
    }
    const token = await getToken()
    if (!token) throw new PanelApiError(401, 'unauthenticated')
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${token}`)
    headers.set('Accept', 'application/json')
    try {
      const res = await fetch(path, {
        ...init,
        headers,
        signal: opts?.signal,
        credentials: 'same-origin',
      })
      assertGeneration(opts)
      return res
    } catch (err) {
      if (err instanceof PanelApiError) throw err
      if (opts?.signal?.aborted) throw err
      throw new PanelApiError(0, 'network', err instanceof Error ? err.message : 'network')
    }
  }

  async function holdJson<T>(path: string, body: unknown, opts?: FetchOpts): Promise<T> {
    const res = await authFetch(
      path,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      opts,
    )
    assertGeneration(opts)
    if (!res.ok) throw await parseError(res)
    return (await res.json()) as T
  }

  return {
    /** Apaga as respostas pré-buscadas (evento de tempo real, troca de clínica). */
    dropPrefetched(): void {
      prefetched.clear()
    },

    async getPushVapidPublicKey(opts?: FetchOpts): Promise<{
      publicKey: string | null
      mode: string
      supported: boolean
    }> {
      const res = await authFetch('/api/push/vapid-public-key', {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        publicKey: string | null
        mode: string
        supported: boolean
      }
    },

    async subscribePush(
      tenantId: string,
      body: {
        subscription: {
          endpoint: string
          expirationTime?: number | null
          keys: { p256dh: string; auth: string }
        }
        notifyNewConversation?: boolean
      },
      opts?: FetchOpts,
    ): Promise<{ subscription: { id: string; endpoint: string; notifyNewConversation: boolean } }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/push/subscriptions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        subscription: { id: string; endpoint: string; notifyNewConversation: boolean }
      }
    },

    async unsubscribePush(
      tenantId: string,
      endpoint: string,
      opts?: FetchOpts,
    ): Promise<{ removed: boolean }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/push/subscriptions`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { removed: boolean }
    },

    /** Subscrições push do utilizador nesta clínica (DEC-248(1): reconciliar o aparelho). */
    async listPushSubscriptions(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<{ subscriptions: Array<{ endpoint: string }> }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/push/subscriptions`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { subscriptions: Array<{ endpoint: string }> }
    },

    /** «Enviar aviso de teste» a este aparelho (DEC-248(1)). */
    async sendTestPush(
      tenantId: string,
      endpoint: string,
      opts?: FetchOpts,
    ): Promise<{ found: boolean; delivered: boolean; gone?: boolean; error?: string }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/push/test`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        found: boolean
        delivered: boolean
        gone?: boolean
        error?: string
      }
    },

    /** Bilhete curto (uso único) para o WebSocket do inbox — o browser não envia Authorization no upgrade. */
    async getRealtimeTicket(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<{ ticket: string; expiresAt: number }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/realtime/ticket`,
        { method: 'POST' },
        { ...opts, readOnly: true },
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { ticket: string; expiresAt: number }
    },

    async getMe(opts?: FetchOpts): Promise<MeResponse> {
      const res = await authFetch('/api/me', {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as MeResponse
    },

    async listTenants(opts?: FetchOpts): Promise<TenantSummary[]> {
      const res = await authFetch('/api/me/tenants', {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { tenants: TenantSummary[] }
      assertGeneration(opts)
      return body.tenants
    },

    async getTenantContext(tenantId: string, opts?: FetchOpts): Promise<TenantContextResponse> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/context`, {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as TenantContextResponse
      assertGeneration(opts)
      return body
    },

    /** O actor encerra a sua sessão de suporte (DEC-034); o servidor limpa o cookie. */
    async endSupportSession(sessionId: string, opts?: FetchOpts): Promise<void> {
      const res = await authFetch(
        `/api/platform/support-sessions/${encodeURIComponent(sessionId)}/end`,
        { method: 'POST' },
        opts,
      )
      if (!res.ok) throw await parseError(res)
    },

    /** DEC-264: preferências da pessoa nesta clínica (hoje a vista da Agenda). */
    async getMemberPreferences(tenantId: string, opts?: FetchOpts): Promise<Record<string, string>> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/me/preferences`, {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { preferences: Record<string, string> }
      assertGeneration(opts)
      return body.preferences
    },

    async setMemberPreference(tenantId: string, key: string, value: string): Promise<void> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/me/preferences`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value }),
      })
      if (!res.ok) throw await parseError(res)
    },

    /** DEC-340: acento (só na página da cliente) e logotipo da clínica. */
    async getClinicBrand(tenantId: string, opts?: FetchOpts): Promise<ClinicBrandView> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/brand`, {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as ClinicBrandView
      assertGeneration(opts)
      return body
    },

    /** DEC-340: só a responsável (DEC-042). */
    async setClinicAccent(tenantId: string, accent: ClinicAccent): Promise<void> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/brand/accent`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accent }),
      })
      if (!res.ok) throw await parseError(res)
    },

    /** DEC-340: envia os bytes do ficheiro; o servidor recusa SVG e recodifica para PNG. */
    async uploadClinicLogo(tenantId: string, file: Blob): Promise<string> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/brand/logo`, {
        method: 'PUT',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
      })
      if (!res.ok) throw await parseError(res)
      return ((await res.json()) as { logoUrl: string }).logoUrl
    },

    async removeClinicLogo(tenantId: string): Promise<void> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/brand/logo`, { method: 'DELETE' })
      if (!res.ok) throw await parseError(res)
    },

    async getClinicConfig(tenantId: string, opts?: FetchOpts): Promise<ClinicConfigSnapshot> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as ClinicConfigSnapshot
      assertGeneration(opts)
      return body
    },

    /** Conferir configuração (DEC-085 / M-52): motivos e próximo horário vêm do servidor. */
    async getClinicConfigReview(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<ClinicConfigReview> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/review`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as ClinicConfigReview
      assertGeneration(opts)
      return body
    },

    async getWhatsappConnection(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<WhatsappConnection> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/whatsapp`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as WhatsappConnection
      assertGeneration(opts)
      return body
    },

    /** DEC-332: mensagens do WhatsApp no mês (só a responsável; a rota recusa os outros papéis). */
    async getWhatsappMonthUsage(tenantId: string, opts?: FetchOpts): Promise<WhatsappMonthUsage> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/whatsapp/month-usage`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as WhatsappMonthUsage
      assertGeneration(opts)
      return body
    },

    async startWhatsappSession(
      tenantId: string,
      purpose: WhatsappSignupPurpose,
      opts?: FetchOpts,
    ): Promise<WhatsappSignupSession> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/whatsapp/session`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ purpose }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as WhatsappSignupSession
    },

    async completeWhatsappSignup(
      tenantId: string,
      body: WhatsappCompleteBody,
      opts?: FetchOpts,
    ): Promise<WhatsappConnection> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/whatsapp/complete`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as WhatsappConnection
    },

    async disconnectWhatsapp(
      tenantId: string,
      clinicNameConfirmation: string,
      opts?: FetchOpts,
    ): Promise<WhatsappConnection> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/whatsapp/disconnect`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clinicNameConfirmation }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as WhatsappConnection
    },

    /** STAGING-ONLY: devolve status + corpo JSON sem lançar (a tela mostra o resultado). */
    async devSyncExistingWhatsappBinding(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<{ status: number; body: unknown }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/whatsapp/dev/sync-existing-binding`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        },
        opts,
      )
      assertGeneration(opts)
      const body: unknown = await res.json().catch(() => null)
      return { status: res.status, body }
    },

    /** STAGING-ONLY: apaga dados operacionais da clínica (servidor 404 fora de staging). */
    async resetClinicOperationalData(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<{ status: number; body: unknown }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/staging/reset-operational-data`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        },
        opts,
      )
      assertGeneration(opts)
      const body: unknown = await res.json().catch(() => null)
      return { status: res.status, body }
    },

    /** STAGING-ONLY: apaga todos os compromissos da clínica (servidor 404 fora de staging). */
    async clearClinicAppointments(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<{ status: number; body: unknown }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/staging/clear-appointments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        },
        opts,
      )
      assertGeneration(opts)
      const body: unknown = await res.json().catch(() => null)
      return { status: res.status, body }
    },

    /** Exportação JSON da configuração (owner; DEC-192, DEC-303). */
    async exportClinicCatalog(
      tenantId: string,
      scopes: ClinicCatalogScopes,
      opts?: FetchOpts,
    ): Promise<ClinicCatalogTransferDocument> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/catalog/export`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(scopes),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicCatalogTransferDocument
    },

    /** Importação do catálogo (owner). dryRun default true no servidor. */
    async importClinicCatalog(
      tenantId: string,
      input: {
        document: ClinicCatalogTransferDocument | Record<string, unknown>
        dryRun: boolean
      } & Partial<ClinicCatalogScopes>,
      opts?: FetchOpts,
    ): Promise<ClinicCatalogImportResult> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/catalog/import`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicCatalogImportResult
    },

    async interruptWhatsappDev(
      tenantId: string,
      reason?: string,
      opts?: FetchOpts,
    ): Promise<WhatsappConnection> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/whatsapp/dev/interrupt`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as WhatsappConnection
    },

    async getPix(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<PixSnapshot> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix`,
        { method: 'GET' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as PixSnapshot
    },

    async connectPix(
      tenantId: string,
      appId: string,
      opts?: FetchOpts,
    ): Promise<PixAccountPublic> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/connect`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appId }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { account: PixAccountPublic }
      return body.account
    },

    async disconnectPix(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<{ account: PixAccountPublic; chargesPreserved: number }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/disconnect`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        account: PixAccountPublic
        chargesPreserved: number
      }
    },

    async setClinicAiAssist(
      tenantId: string,
      enabled: boolean,
      opts?: FetchOpts,
    ): Promise<ClinicConfigSnapshot['settings']> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/ai-assist`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicConfigSnapshot['settings']
    },

    async getClinicAbuseLimits(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<AbuseLimitsDto> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/abuse-limits`,
        { method: 'GET' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AbuseLimitsDto
    },

    async patchClinicAbuseLimits(
      tenantId: string,
      body: AbuseLimitsPatchBody,
      opts?: FetchOpts,
    ): Promise<AbuseLimitsDto> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/abuse-limits`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AbuseLimitsDto
    },

    async setClinicAiProfile(
      tenantId: string,
      body: {
        googleBusinessUrl?: string
        reschedulePolicy?: string
      },
      opts?: FetchOpts,
    ): Promise<ClinicConfigSnapshot['settings']> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/ai-assist`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicConfigSnapshot['settings']
    },

    async updatePixSignalSettings(
      tenantId: string,
      body: {
        enabled?: boolean
        amountKind?: 'fixed' | 'percent'
        fixedCents?: number | null
        percent?: number | null
        deadlineSeconds?: number
        policyKind?: 'credit_next' | 'keep' | 'custom'
        creditWindowMinutes?: number | null
        creditWindowHours?: number | null
        bookingLeadMinutes?: number
        customPolicyText?: string
        cancellationPolicy?: string
      },
      opts?: FetchOpts,
    ): Promise<PixSignalSettings> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/signal-settings`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const data = (await res.json()) as { signalSettings: PixSignalSettings }
      return data.signalSettings
    },

    async upsertService(
      tenantId: string,
      body: ServiceUpsertBody,
      opts?: FetchOpts & { serviceId?: string },
    ): Promise<ClinicService> {
      const path = opts?.serviceId
        ? `/api/tenants/${encodeURIComponent(tenantId)}/config/services/${encodeURIComponent(opts.serviceId)}`
        : `/api/tenants/${encodeURIComponent(tenantId)}/config/services`
      const res = await authFetch(
        path,
        {
          method: opts?.serviceId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicService
    },

    async replaceServiceZones(
      tenantId: string,
      serviceId: string,
      zones: ServiceZoneInput[],
      opts?: FetchOpts,
    ): Promise<ClinicService> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/services/${encodeURIComponent(serviceId)}/zones`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ zones }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicService
    },

    async replaceServiceCombos(
      tenantId: string,
      serviceId: string,
      combos: ServiceComboInput[],
      opts?: FetchOpts,
    ): Promise<ClinicService> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/services/${encodeURIComponent(serviceId)}/combos`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ combos }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicService
    },

    async setServiceActive(
      tenantId: string,
      serviceId: string,
      active: boolean,
      opts?: FetchOpts,
    ): Promise<ClinicService> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/services/${encodeURIComponent(serviceId)}/active`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ active }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicService
    },

    async upsertResource(
      tenantId: string,
      body: ResourceUpsertBody,
      opts?: FetchOpts & { resourceId?: string },
    ): Promise<ClinicResource> {
      const path = opts?.resourceId
        ? `/api/tenants/${encodeURIComponent(tenantId)}/config/resources/${encodeURIComponent(opts.resourceId)}`
        : `/api/tenants/${encodeURIComponent(tenantId)}/config/resources`
      const res = await authFetch(
        path,
        {
          method: opts?.resourceId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicResource
    },

    async setResourceActive(
      tenantId: string,
      resourceId: string,
      active: boolean,
      opts?: FetchOpts,
    ): Promise<ClinicResource> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/resources/${encodeURIComponent(resourceId)}/active`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ active }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicResource
    },

    async listResourceFutureAppointments(
      tenantId: string,
      resourceId: string,
      opts?: FetchOpts,
    ): Promise<{ resource: ClinicResource; appointments: ResourceFutureAppointment[] }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/resources/${encodeURIComponent(resourceId)}/future-appointments`,
        { method: 'GET' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        resource: ClinicResource
        appointments: ResourceFutureAppointment[]
      }
    },

    async deactivateResource(
      tenantId: string,
      resourceId: string,
      reassignments: ResourceReassignmentInput[],
      opts?: FetchOpts,
    ): Promise<DeactivateResourceResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/resources/${encodeURIComponent(resourceId)}/deactivate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reassignments }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as DeactivateResourceResponse
    },

    async deleteService(
      tenantId: string,
      serviceId: string,
      opts?: FetchOpts,
    ): Promise<{ ok: true; id: string }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/services/${encodeURIComponent(serviceId)}`,
        { method: 'DELETE' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { ok: true; id: string }
    },

    /** DEC-141: termos que a assistente não reconheceu (só a responsável). */
    async listUnmatchedTerms(tenantId: string, opts?: FetchOpts): Promise<UnmatchedTermSuggestion[]> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/unmatched-terms`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { items: UnmatchedTermSuggestion[] }
      assertGeneration(opts)
      return body.items
    },

    async acceptUnmatchedTerm(
      tenantId: string,
      termId: string,
      serviceId: string,
      opts?: FetchOpts,
    ): Promise<ClinicService> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/unmatched-terms/${encodeURIComponent(termId)}/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serviceId }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicService
    },

    async dismissUnmatchedTerm(
      tenantId: string,
      termId: string,
      opts?: FetchOpts,
    ): Promise<{ ok: true; id: string }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/unmatched-terms/${encodeURIComponent(termId)}/dismiss`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { ok: true; id: string }
    },

    /** DEC-185: FAQ / conhecimento institucional (só owner). */
    async listKnowledgeCategories(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<KnowledgeCategoryDto[]> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/knowledge/categories`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { items: KnowledgeCategoryDto[] }
      assertGeneration(opts)
      return body.items
    },

    async listKnowledgeEntries(
      tenantId: string,
      opts?: FetchOpts & { status?: 'draft' | 'published' },
    ): Promise<KnowledgeEntryDto[]> {
      const q = opts?.status ? `?status=${encodeURIComponent(opts.status)}` : ''
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/knowledge/entries${q}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { items: KnowledgeEntryDto[] }
      assertGeneration(opts)
      return body.items
    },

    async upsertKnowledgeCategory(
      tenantId: string,
      input: { id?: string; name: string; sortOrder?: number },
      opts?: FetchOpts,
    ): Promise<KnowledgeCategoryDto> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/knowledge/categories`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as KnowledgeCategoryDto
    },

    async deleteKnowledgeCategory(
      tenantId: string,
      categoryId: string,
      opts?: FetchOpts,
    ): Promise<{ ok: true; id: string }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/knowledge/categories/${encodeURIComponent(categoryId)}`,
        { method: 'DELETE' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { ok: true; id: string }
    },

    async upsertKnowledgeEntry(
      tenantId: string,
      input: {
        id?: string
        categoryId: string
        question: string
        answer: string
        matchCues?: string[]
        status?: 'draft' | 'published'
      },
      opts?: FetchOpts,
    ): Promise<KnowledgeEntryDto> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/knowledge/entries`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as KnowledgeEntryDto
    },

    async deleteKnowledgeEntry(
      tenantId: string,
      entryId: string,
      opts?: FetchOpts,
    ): Promise<{ ok: true; id: string }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/knowledge/entries/${encodeURIComponent(entryId)}`,
        { method: 'DELETE' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { ok: true; id: string }
    },

    async deleteResource(
      tenantId: string,
      resourceId: string,
      opts?: FetchOpts,
    ): Promise<{ ok: true; id: string }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/resources/${encodeURIComponent(resourceId)}`,
        { method: 'DELETE' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { ok: true; id: string }
    },

    async setWeeklyWindows(
      tenantId: string,
      resourceId: string,
      windows: WeeklyWindowInput[],
      opts?: FetchOpts,
    ): Promise<{ windows: ClinicWeeklyWindow[] }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/resources/${encodeURIComponent(resourceId)}/weekly`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ windows }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { windows: ClinicWeeklyWindow[] }
    },

    /** DEC-369: horário diferente numa data; `windows: []` volta ao semanal; `dryRun` só pré-visualiza. */
    async setDateHours(
      tenantId: string,
      resourceId: string,
      civilDate: string,
      body: { windows: Array<{ startMinute: number; endMinute: number }>; dryRun?: boolean },
      opts?: FetchOpts,
    ): Promise<SetDateHoursResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/resources/${encodeURIComponent(resourceId)}/dates/${encodeURIComponent(civilDate)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as SetDateHoursResponse
    },

    async createBlock(
      tenantId: string,
      body: CreateBlockBody,
      opts?: FetchOpts,
    ): Promise<CreateBlockResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/blocks`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as CreateBlockResponse
    },

    async deleteBlock(tenantId: string, blockId: string, opts?: FetchOpts): Promise<void> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/blocks/${encodeURIComponent(blockId)}`,
        { method: 'DELETE' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
    },

    /** DEC-075 / S5 — «Permitir os dois» no bloco (só responsável). */
    async allowBothSexesInBlock(
      tenantId: string,
      roomResourceId: string,
      body: { startsAt: number; endsAt?: number },
      opts?: FetchOpts,
    ): Promise<{
      id: string
      roomResourceId: string
      startsAt: number
      endsAt: number
      actorClerkUserId: string
      createdAt: number
    }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/rooms/${encodeURIComponent(roomResourceId)}/allow-both-sexes`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        id: string
        roomResourceId: string
        startsAt: number
        endsAt: number
        actorClerkUserId: string
        createdAt: number
      }
    },

    async queryAvailability(
      tenantId: string,
      query: {
        serviceId: string
        date: string
        professionalId?: string
        excludeHoldId?: string
        /** Reserva por bloco: horários livres para a duração do bloco. */
        durationMinutes?: number
      },
      opts?: FetchOpts,
    ): Promise<AvailabilityResponse> {
      const params = new URLSearchParams()
      params.set('serviceId', query.serviceId)
      params.set('date', query.date)
      if (query.professionalId && query.professionalId !== 'any') {
        params.set('professionalId', query.professionalId)
      }
      if (query.excludeHoldId) params.set('excludeHoldId', query.excludeHoldId)
      if (query.durationMinutes) params.set('durationMinutes', String(query.durationMinutes))
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/availability?${params}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AvailabilityResponse
    },

    async checkAvailabilitySlot(
      tenantId: string,
      body: {
        serviceId: string
        professionalId: string
        roomResourceId?: string | null
        startsAt: number
        excludeAppointmentId?: string | null
        durationMinutes?: number | null
      },
      opts?: FetchOpts,
    ): Promise<AvailabilityCheckResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/availability/check`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        { ...opts, readOnly: true },
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AvailabilityCheckResponse
    },

    /** Resumo do Início (TEL-14 / DEC-240). */
    async getHomeSummary(tenantId: string, opts?: FetchOpts): Promise<HomeSummary> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/home`, {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as HomeSummary
    },

    async queryAgenda(
      tenantId: string,
      query: {
        date: string
        view: 'day' | 'week' | 'month'
        /** DEC-260: `date` = sete dias a contar de `date`; sem isto, segunda a domingo. */
        weekStart?: 'monday' | 'date'
        professionalId?: string
        roomResourceId?: string
        includeCancelled?: boolean
      },
      opts?: FetchOpts,
    ): Promise<AgendaViewResponse> {
      const params = new URLSearchParams()
      params.set('date', query.date)
      params.set('view', query.view)
      if (query.weekStart === 'date') params.set('weekStart', 'date')
      if (query.professionalId) params.set('professionalId', query.professionalId)
      if (query.roomResourceId) params.set('roomResourceId', query.roomResourceId)
      if (query.includeCancelled) params.set('includeCancelled', '1')
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/agenda?${params}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AgendaViewResponse
    },

    /** DEC-248(2): o que o cliente mudou na agenda e este membro ainda não viu. */
    async listAgendaNovelties(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<AgendaNoveltiesResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/agenda/novidades`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AgendaNoveltiesResponse
    },

    async markAgendaSeen(
      tenantId: string,
      input: { all: true } | { appointmentId: string },
      opts?: FetchOpts,
    ): Promise<{ ok: true }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/agenda/novidades/visto`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { ok: true }
    },

    async getAppointment(
      tenantId: string,
      appointmentId: string,
      opts?: FetchOpts,
    ): Promise<AppointmentDetailResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/${encodeURIComponent(appointmentId)}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AppointmentDetailResponse
    },

    /** DEC-205: chegou / não veio / limpar. */
    async setAppointmentAttendance(
      tenantId: string,
      appointmentId: string,
      attendance: 'arrived' | 'no_show' | null,
      opts?: FetchOpts,
    ): Promise<{
      appointmentId: string
      attendance: 'arrived' | 'no_show' | null
      version: number
      professionalId: string
    }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/${encodeURIComponent(appointmentId)}/attendance`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ attendance }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        appointmentId: string
        attendance: 'arrived' | 'no_show' | null
        version: number
        professionalId: string
      }
    },

    /** DEC-326 (6)(vi): a responsável registra (ou limpa) o valor cobrado. */
    async setAppointmentCharged(
      tenantId: string,
      appointmentId: string,
      chargedCents: number | null,
      opts?: FetchOpts,
    ): Promise<{ appointmentId: string; chargedCents: number | null }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/${encodeURIComponent(appointmentId)}/charged`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chargedCents }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { appointmentId: string; chargedCents: number | null }
    },

    /** DEC-234: a equipe regista a confirmação por outro meio ou pergunta de novo. */
    async setAppointmentPresence(
      tenantId: string,
      appointmentId: string,
      action: 'confirm' | 'reask',
      opts?: FetchOpts,
    ): Promise<{ appointmentId: string; presence: AppointmentPresence | null }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/${encodeURIComponent(appointmentId)}/presence`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { appointmentId: string; presence: AppointmentPresence | null }
    },

    /** DEC-252 (M-107): avaliações dos clientes nos últimos 30 dias e interruptor (só responsável). */
    async getClientFeedback(tenantId: string, opts?: FetchOpts): Promise<ClinicClientFeedback> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/client-feedback`,
        { method: 'GET' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicClientFeedback
    },

    async patchClientFeedback(tenantId: string, body: { enabled: boolean }, opts?: FetchOpts): Promise<{ enabled: boolean }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/client-feedback`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { enabled: boolean }
    },

    /** DEC-234: configuração da confirmação de presença (só responsável). */
    async getClinicPresence(tenantId: string, opts?: FetchOpts): Promise<ClinicPresenceSettings> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/presence`,
        { method: 'GET' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicPresenceSettings
    },

    async patchClinicPresence(
      tenantId: string,
      body: { enabled?: boolean; responseMinutes?: number },
      opts?: FetchOpts,
    ): Promise<ClinicPresenceSettings> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/config/presence`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ClinicPresenceSettings
    },

    async listAppointmentReasons(
      tenantId: string,
      opts?: FetchOpts,
    ): Promise<AppointmentReasonOption[]> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/reasons`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { reasons: AppointmentReasonOption[] }
      return body.reasons
    },

    async confirmAppointment(
      tenantId: string,
      body: {
        clientRequestId: string
        serviceId: string
        professionalId: string
        roomResourceId?: string | null
        startsAt: number
        contactLabel?: string | null
        contactId?: string | null
        conversationId?: string | null
        opportunityId?: string | null
        /** DEC-076: ignorado, salvo se repetir a duração do cadastro. */
        durationMinutes?: number | null
        /** DEC-078: zonas da visita. */
        zoneIds?: string[] | null
      },
      opts?: FetchOpts,
    ): Promise<AppointmentDetailResponse & { createdReservation: true; idempotentReplay: boolean }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AppointmentDetailResponse & {
        createdReservation: true
        idempotentReplay: boolean
      }
    },

    /**
     * DEC-202: a equipe envia o link «Abrir agenda» ao cliente. Não marca nada: o cliente escolhe
     * e confirma na página. `window_closed` = fora das 24 h; `unavailable` = sem link possível.
     */
    async sendClientWebLink(
      tenantId: string,
      body: {
        conversationId: string
        purpose?: 'home' | 'agendar' | 'remarcar' | 'cancelar'
        serviceId?: string | null
        appointmentId?: string | null
      },
      opts?: FetchOpts,
    ): Promise<{ status: 'sent' | 'window_closed' | 'unavailable' | 'not_found' }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/client-web-links`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { status: 'sent' | 'window_closed' | 'unavailable' | 'not_found' }
    },

    /**
     * DEC-304: avisa o cliente sobre um horário. Dentro da janela sai mensagem; fora dela, o
     * modelo aprovado. `no_template` = o modelo ainda não está aprovado nesta clínica.
     */
    async sendAppointmentNotice(
      tenantId: string,
      appointmentId: string,
      body: { clientRequestId: string; kind: 'reschedule_request' | 'talk' },
      opts?: FetchOpts,
    ): Promise<
      | { status: 'sent'; channel: 'text' | 'template'; noticeId: string }
      | { status: 'no_template' | 'failed' }
    > {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/${encodeURIComponent(appointmentId)}/notice`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as
        | { status: 'sent'; channel: 'text' | 'template'; noticeId: string }
        | { status: 'no_template' | 'failed' }
    },

    /** Reserva por bloco — quanto cabe no período (leitura). */
    async previewHold(
      tenantId: string,
      body: { professionalId: string; windowStartsAt: number; windowEndsAt: number; durationMinutes: number },
      opts?: FetchOpts,
    ): Promise<{ freeMinutes: number; fits: boolean; asOf: number }> {
      return holdJson(`/api/tenants/${encodeURIComponent(tenantId)}/holds/preview`, body, opts)
    },

    async createHold(
      tenantId: string,
      body: {
        clientRequestId: string
        conversationId: string
        serviceId: string
        professionalId: string
        windowStartsAt: number
        windowEndsAt: number
        durationMinutes: number
        startsAt: number
        roomResourceId?: string | null
      },
      opts?: FetchOpts,
    ): Promise<{ hold: ScheduleHold; appointment: AppointmentDetailResponse; idempotentReplay: boolean }> {
      return holdJson(`/api/tenants/${encodeURIComponent(tenantId)}/holds`, body, opts)
    },

    async listHolds(
      tenantId: string,
      query: { conversationId?: string; status?: ScheduleHoldStatus[] },
      opts?: FetchOpts,
    ): Promise<ScheduleHold[]> {
      const params = new URLSearchParams()
      if (query.conversationId) params.set('conversationId', query.conversationId)
      if (query.status?.length) params.set('status', query.status.join(','))
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/holds?${params}`, {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return ((await res.json()) as { holds: ScheduleHold[] }).holds
    },


    /** Cobrança Pix + sinal na conversa sem reservar (#38). */
    async createPixCharge(
      tenantId: string,
      body: {
        clientRequestId: string
        conversationId: string
        contactId?: string | null
        opportunityId?: string | null
        serviceId: string
        professionalId: string
        roomResourceId?: string | null
        startsAt: number
        authorDisplayName?: string | null
        zoneIds?: string[] | null
      },
      opts?: FetchOpts,
    ): Promise<PixChargeCreateResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/charges`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as PixChargeCreateResponse
    },

    async getPixCharge(
      tenantId: string,
      chargeId: string,
      opts?: FetchOpts,
    ): Promise<{ charge: PixChargeDetail; intent: SchedulingIntentView | null }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/charges/${encodeURIComponent(chargeId)}`,
        { method: 'GET' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        charge: PixChargeDetail
        intent: SchedulingIntentView | null
      }
    },

    async listConversationPixCharges(
      tenantId: string,
      conversationId: string,
      opts?: FetchOpts,
    ): Promise<PixChargeDetail[]> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/conversations/${encodeURIComponent(conversationId)}/pix-charges`,
        { method: 'GET' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { items: PixChargeDetail[] }
      return body.items
    },

    /** Alertas abertos «Pago sem horário» (M-32 / #39) — reconcilia após reconnect. */
    async listPixPaymentAlerts(
      tenantId: string,
      conversationId?: string,
      opts?: FetchOpts,
    ): Promise<PixPaymentAlert[]> {
      const q = conversationId
        ? `?conversationId=${encodeURIComponent(conversationId)}`
        : ''
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/alerts${q}`,
        { method: 'GET' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { alerts: PixPaymentAlert[] }
      return body.alerts
    },

    /** Confirmar horário alternativo com sinal já pago (#40). */
    async confirmPixAlertSlot(
      tenantId: string,
      alertId: string,
      body: {
        clientRequestId: string
        serviceId: string
        professionalId: string
        roomResourceId?: string | null
        startsAt: number
      },
      opts?: FetchOpts,
    ): Promise<{
      alert: PixPaymentAlert
      charge: PixChargeDetail
      appointmentId: string
      idempotentReplay: boolean
    }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/alerts/${encodeURIComponent(alertId)}/confirm-slot`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        alert: PixPaymentAlert
        charge: PixChargeDetail
        appointmentId: string
        idempotentReplay: boolean
      }
    },

    /** Devolver sinal a partir do alerta (#40). */
    async refundPixAlert(
      tenantId: string,
      alertId: string,
      body: { clientRequestId: string; reason?: string | null },
      opts?: FetchOpts,
    ): Promise<{
      charge: PixChargeDetail
      alert: PixPaymentAlert | null
      refundConfirmed: boolean
      uncertain: boolean
    }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/alerts/${encodeURIComponent(alertId)}/refund`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        charge: PixChargeDetail
        alert: PixPaymentAlert | null
        refundConfirmed: boolean
        uncertain: boolean
      }
    },

    async cancelPixCharge(
      tenantId: string,
      chargeId: string,
      body: { clientRequestId: string },
      opts?: FetchOpts,
    ): Promise<{ charge: PixChargeDetail; idempotentReplay: boolean }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/charges/${encodeURIComponent(chargeId)}/cancel`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        charge: PixChargeDetail
        idempotentReplay: boolean
      }
    },

    async requestPixRefund(
      tenantId: string,
      chargeId: string,
      body: { clientRequestId: string; reason?: string | null },
      opts?: FetchOpts,
    ): Promise<{
      charge: PixChargeDetail
      refundConfirmed: boolean
      uncertain: boolean
    }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/charges/${encodeURIComponent(chargeId)}/refund`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        charge: PixChargeDetail
        refundConfirmed: boolean
        uncertain: boolean
      }
    },

    async getAppointmentPaidSignal(
      tenantId: string,
      appointmentId: string,
      opts?: FetchOpts,
    ): Promise<PixChargeDetail | null> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/${encodeURIComponent(appointmentId)}/paid-signal`,
        { method: 'GET' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const body = (await res.json()) as { charge: PixChargeDetail | null }
      return body.charge
    },

    async cancelAppointmentWithSignal(
      tenantId: string,
      appointmentId: string,
      body: {
        clientRequestId: string
        reason: string
        signalDisposition: 'refund' | 'retain'
        expectedVersion?: number | null
        note?: string | null
        notifyContact?: boolean
      },
      opts?: FetchOpts,
    ): Promise<{
      appointment: AppointmentDetailResponse
      charge: PixChargeDetail | null
      refundConfirmed: boolean
      uncertain: boolean
      cancelNotice?: 'sent' | 'window_closed' | 'failed' | 'skipped'
    }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/${encodeURIComponent(appointmentId)}/cancel-with-signal`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        appointment: AppointmentDetailResponse
        charge: PixChargeDetail | null
        refundConfirmed: boolean
        uncertain: boolean
        cancelNotice?: 'sent' | 'window_closed' | 'failed' | 'skipped'
      }
    },

    /** Confirmar sem sinal com motivo (AC-51). */
    async confirmWithoutSignal(
      tenantId: string,
      body: {
        clientRequestId: string
        conversationId?: string | null
        contactId?: string | null
        opportunityId?: string | null
        serviceId: string
        professionalId: string
        roomResourceId?: string | null
        startsAt: number
        contactLabel?: string | null
        waiveReason: string
        supersedeChargeId?: string | null
        zoneIds?: string[] | null
      },
      opts?: FetchOpts,
    ): Promise<ConfirmWithoutSignalResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/confirm-without-signal`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as ConfirmWithoutSignalResponse
    },

    async cancelAppointment(
      tenantId: string,
      appointmentId: string,
      body: {
        clientRequestId: string
        reason: string
        expectedVersion?: number | null
        /** DEC-274(5): `false` = não avisar o contato pelo WhatsApp. */
        notifyContact?: boolean
      },
      opts?: FetchOpts,
    ): Promise<
      AppointmentDetailResponse & {
        idempotentReplay: boolean
        cancelNotice?: 'sent' | 'window_closed' | 'failed' | 'skipped'
      }
    > {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/${encodeURIComponent(appointmentId)}/cancel`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AppointmentDetailResponse & {
        idempotentReplay: boolean
      }
    },

    async rescheduleAppointment(
      tenantId: string,
      appointmentId: string,
      body: {
        clientRequestId: string
        reason: string
        professionalId: string
        roomResourceId?: string | null
        startsAt: number
        serviceId?: string
        expectedVersion?: number | null
        zoneIds?: string[]
      },
      opts?: FetchOpts,
    ): Promise<
      AppointmentDetailResponse & {
        idempotentReplay: boolean
        rescheduleNotice?: 'sent' | 'window_closed' | 'failed' | 'skipped'
      }
    > {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/appointments/${encodeURIComponent(appointmentId)}/reschedule`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AppointmentDetailResponse & {
        idempotentReplay: boolean
        rescheduleNotice?: 'sent' | 'window_closed' | 'failed' | 'skipped'
      }
    },

    async listInboxConversations(
      tenantId: string,
      query: {
        filter?: InboxFilter
        q?: string
        before?: number | null
        limit?: number
      } = {},
      opts?: FetchOpts,
    ): Promise<InboxListResponse> {
      const params = new URLSearchParams()
      if (query.filter && query.filter !== 'all') params.set('filter', query.filter)
      if (query.q) params.set('q', query.q)
      if (query.before != null) params.set('before', String(query.before))
      if (query.limit != null) params.set('limit', String(query.limit))
      const qs = params.toString()
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/conversations${qs ? `?${qs}` : ''}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as InboxListResponse
    },

    async getInboxConversation(
      tenantId: string,
      conversationId: string,
      query: { before?: number | null; messageLimit?: number } = {},
      opts?: FetchOpts,
    ): Promise<InboxConversationDetail> {
      const params = new URLSearchParams()
      if (query.before != null) params.set('before', String(query.before))
      if (query.messageLimit != null) params.set('messageLimit', String(query.messageLimit))
      const qs = params.toString()
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${encodeURIComponent(conversationId)}${qs ? `?${qs}` : ''}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as InboxConversationDetail
    },

    async listInboxContacts(
      tenantId: string,
      query: {
        q?: string
        filter?: ClientesQueryFilter
        limit?: number
      } = {},
      opts?: FetchOpts,
    ): Promise<InboxContactListResponse> {
      const params = new URLSearchParams()
      if (query.q?.trim()) params.set('q', query.q.trim())
      if (query.filter && query.filter !== 'all') params.set('filter', query.filter)
      if (query.limit != null) params.set('limit', String(query.limit))
      const qs = params.toString()
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts${qs ? `?${qs}` : ''}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as InboxContactListResponse
    },

    /** Busca única do painel (DEC-271(c)): pessoa + conversa, etapa e visitas. */
    async searchPeople(tenantId: string, q: string, opts?: FetchOpts): Promise<PeopleSearchResponse> {
      const params = new URLSearchParams({ q })
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/search?${params.toString()}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as PeopleSearchResponse
    },

    async getInboxContact(
      tenantId: string,
      contactId: string,
      opts?: FetchOpts,
    ): Promise<InboxContactDetail> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as InboxContactDetail
    },

    /**
     * Exclusão de contato pelo owner (#43 / REQ-071).
     * Resposta sem PII — só contagens e auditId.
     */
    async deleteContact(
      tenantId: string,
      contactId: string,
      opts?: FetchOpts,
    ): Promise<DeleteContactResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/contacts/${encodeURIComponent(contactId)}`,
        { method: 'DELETE' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as DeleteContactResponse
    },

    /** «Lembrar» da fila do Início (DEC-271(a)): reenvia a cobrança Pix à espera. */
    async remindPixCharge(
      tenantId: string,
      chargeId: string,
      body: { authorDisplayName?: string | null },
      opts?: FetchOpts,
    ): Promise<{ messageId: string; viaTemplate: boolean }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pix/charges/${encodeURIComponent(chargeId)}/remind`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body.authorDisplayName ? { authorDisplayName: body.authorDisplayName } : {}),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { messageId: string; viaTemplate: boolean }
    },

    async assignInboxConversation(
      tenantId: string,
      conversationId: string,
      body: {
        assigneeClerkUserId?: string | null
        assigneeDisplayName?: string | null
        expectedAssignmentVersion?: number | null
      },
      opts?: FetchOpts,
    ): Promise<InboxAssignResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${encodeURIComponent(conversationId)}/assign`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok && res.status !== 409) throw await parseError(res)
      return (await res.json()) as InboxAssignResponse
    },

    async resumeInboxAi(
      tenantId: string,
      conversationId: string,
      opts?: FetchOpts,
    ): Promise<{ aiReplyPause: null; handoverNotice?: HandoverNoticeStatus }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${encodeURIComponent(conversationId)}/resume-ai`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { aiReplyPause: null; handoverNotice?: HandoverNoticeStatus }
    },

    async markInboxRead(
      tenantId: string,
      conversationId: string,
      opts?: FetchOpts,
    ): Promise<{ conversation: InboxConversation }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${encodeURIComponent(conversationId)}/read`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { conversation: InboxConversation }
    },

    async closeInboxConversation(
      tenantId: string,
      conversationId: string,
      opts?: FetchOpts,
    ): Promise<InboxAssignResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${encodeURIComponent(conversationId)}/close`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as InboxAssignResponse
    },

    async flagInboxConversationForReview(
      tenantId: string,
      conversationId: string,
      opts?: FetchOpts,
    ): Promise<{ conversation: InboxConversation }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${encodeURIComponent(conversationId)}/review`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { conversation: InboxConversation }
    },

    async clearInboxConversationReviewFlag(
      tenantId: string,
      conversationId: string,
      opts?: FetchOpts,
    ): Promise<{ conversation: InboxConversation }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${encodeURIComponent(conversationId)}/review`,
        { method: 'DELETE' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { conversation: InboxConversation }
    },

    async listReviewConversations(
      tenantId: string,
      query: { before?: number | null; limit?: number } = {},
      opts?: FetchOpts,
    ): Promise<InboxListResponse> {
      const params = new URLSearchParams()
      if (query.before != null) params.set('before', String(query.before))
      if (query.limit != null) params.set('limit', String(query.limit))
      const qs = params.toString()
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/review/conversations${qs ? `?${qs}` : ''}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as InboxListResponse
    },

    async getReviewConversation(
      tenantId: string,
      conversationId: string,
      query: { before?: number | null; messageLimit?: number } = {},
      opts?: FetchOpts,
    ): Promise<InboxConversationDetail> {
      const params = new URLSearchParams()
      if (query.before != null) params.set('before', String(query.before))
      if (query.messageLimit != null) params.set('messageLimit', String(query.messageLimit))
      const qs = params.toString()
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/review/conversations/${encodeURIComponent(conversationId)}${qs ? `?${qs}` : ''}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as InboxConversationDetail
    },

    async getTeamMembers(tenantId: string, opts?: FetchOpts): Promise<{ members: TeamMemberLite[] }> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/team`, {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const data = (await res.json()) as { members?: TeamMemberLite[] }
      return { members: data.members ?? [] }
    },

    /** Equipe completa: membros (nome + e-mail) e convites pendentes (DEC-102 / #25). */
    async getTeam(tenantId: string, opts?: FetchOpts): Promise<TeamSnapshot> {
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/team`, {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const data = (await res.json()) as {
        tenantId?: string
        members?: TeamMemberLite[]
        invitations?: TeamInvitation[]
      }
      return {
        tenantId: data.tenantId ?? tenantId,
        members: data.members ?? [],
        invitations: data.invitations ?? [],
      }
    },

    async inviteAttendant(
      tenantId: string,
      email: string,
      opts?: FetchOpts & { role?: 'attendant' | 'owner' | 'professional' },
    ): Promise<{ invitation: TeamInvitation; emailSent: boolean }> {
      const role = opts?.role === 'owner' || opts?.role === 'professional' ? opts.role : 'attendant'
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/invitations`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, role }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { invitation: TeamInvitation; emailSent: boolean }
    },

    async getProfessionalLogin(
      tenantId: string,
      resourceId: string,
      opts?: FetchOpts,
    ): Promise<{ email: string; alsoAttendant: boolean; pending: boolean } | null> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/professional-logins/${encodeURIComponent(resourceId)}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const data = (await res.json()) as {
        login?: { email?: string; alsoAttendant?: boolean; clerkUserId?: string | null } | null
      }
      if (!data.login?.email) return null
      return {
        email: data.login.email,
        alsoAttendant: data.login.alsoAttendant === true,
        // DEC-371: ficha à espera de quem ainda não aceitou o convite.
        pending: !data.login.clerkUserId,
      }
    },

    async linkProfessionalLogin(
      tenantId: string,
      resourceId: string,
      input: { email: string; alsoAttendant: boolean; clerkUserId?: string },
      opts?: FetchOpts,
    ): Promise<{ invitationSent: boolean; pending: boolean }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/professional-logins/${encodeURIComponent(resourceId)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const data = (await res.json().catch(() => ({}))) as {
        invitationSent?: boolean
        login?: { clerkUserId?: string | null } | null
      }
      return {
        invitationSent: data.invitationSent === true,
        pending: data.login != null && !data.login.clerkUserId,
      }
    },

    async releaseProfessionalLogin(
      tenantId: string,
      resourceId: string,
      opts?: FetchOpts,
    ): Promise<void> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/professional-logins/${encodeURIComponent(resourceId)}/release`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
    },

    /** Pedidos de suporte do Tredane a esta clínica (DEC-029; só responsável). Sem nomes: ids do Clerk. */
    async listSupportRequests(
      tenantId: string,
      status?: SupportRequestStatus,
      opts?: FetchOpts,
    ): Promise<{ requests: SupportRequestLite[] }> {
      const q = status ? `?status=${encodeURIComponent(status)}` : ''
      const res = await authFetch(`/api/tenants/${encodeURIComponent(tenantId)}/support-requests${q}`, {}, opts)
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      const data = (await res.json()) as { requests?: SupportRequestLite[] }
      return { requests: data.requests ?? [] }
    },

    /** A primeira decisão vale (DEC-030); pedido expirado ou já decidido volta como erro. */
    async decideSupportRequest(
      tenantId: string,
      requestId: string,
      decision: 'approve' | 'reject',
      opts?: FetchOpts,
    ): Promise<void> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/support-requests/${encodeURIComponent(requestId)}/decision`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }) },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
    },

    /** DEC-103: promove attendant ativo → owner. */
    async promoteMember(
      tenantId: string,
      clerkUserId: string,
      opts?: FetchOpts,
    ): Promise<{ membership: { tenantId: string; clerkUserId: string; role: string; status: string } }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/members/${encodeURIComponent(clerkUserId)}/promote`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        membership: { tenantId: string; clerkUserId: string; role: string; status: string }
      }
    },

    /** DEC-103: despromove owner → attendant (`last_owner_protected`). */
    async demoteMember(
      tenantId: string,
      clerkUserId: string,
      opts?: FetchOpts,
    ): Promise<{ membership: { tenantId: string; clerkUserId: string; role: string; status: string } }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/members/${encodeURIComponent(clerkUserId)}/demote`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        membership: { tenantId: string; clerkUserId: string; role: string; status: string }
      }
    },

    async resendInvitation(
      tenantId: string,
      invitationId: string,
      opts?: FetchOpts,
    ): Promise<{ invitation: TeamInvitation; emailSent: boolean }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/invitations/${encodeURIComponent(invitationId)}/resend`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { invitation: TeamInvitation; emailSent: boolean }
    },

    async cancelInvitation(
      tenantId: string,
      invitationId: string,
      opts?: FetchOpts,
    ): Promise<{ invitation: TeamInvitation }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/invitations/${encodeURIComponent(invitationId)}/cancel`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { invitation: TeamInvitation }
    },

    /** Owner remove attendant ou outro owner (DEC-026 / DEC-103; `last_owner_protected`). */
    async revokeMember(
      tenantId: string,
      clerkUserId: string,
      opts?: FetchOpts,
    ): Promise<{
      tenantId: string
      clerkUserId: string
      status: string
      doNotified: boolean
      doError: string | null
      closedConnections: string[]
    }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/members/${encodeURIComponent(clerkUserId)}/revoke`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as {
        tenantId: string
        clerkUserId: string
        status: string
        doNotified: boolean
        doError: string | null
        closedConnections: string[]
      }
    },

    /**
     * Aceite do link de e-mail (S3 / #25). Body só com `token`; tenant/role do
     * cliente são ignorados no Worker. Nunca logar o token.
     */
    async acceptInvitation(
      token: string,
      opts?: FetchOpts,
    ): Promise<AcceptInvitationResult> {
      const res = await authFetch(
        '/api/invitations/accept',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as AcceptInvitationResult
    },

    async closeClientWebRequest(
      tenantId: string,
      contactId: string,
      requestId: string,
      opts?: FetchOpts,
    ): Promise<{ status: 'closed' }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}/client-web-requests/${encodeURIComponent(requestId)}/close`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { status: 'closed' }
    },

    async blockInboxContact(
      tenantId: string,
      contactId: string,
      body: { reason?: string | null },
      opts?: FetchOpts,
    ): Promise<{ contact: InboxContact; closedConversationIds: string[] }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}/block`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { contact: InboxContact; closedConversationIds: string[] }
    },

    async unblockInboxContact(
      tenantId: string,
      contactId: string,
      opts?: FetchOpts,
    ): Promise<{ contact: InboxContact }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}/unblock`,
        { method: 'POST' },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { contact: InboxContact }
    },

    /** DEC-281 — a equipe escolhe ou limpa (null) o sexo do contato. */
    async setContactSex(
      tenantId: string,
      contactId: string,
      sex: 'feminino' | 'masculino' | null,
      opts?: FetchOpts,
    ): Promise<{ profile: ContactProfile }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}/sex`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sex }),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { profile: ContactProfile }
    },

    /** DEC-349 — a equipe escreve ou apaga (null) o aniversário. */
    async setContactBirthday(
      tenantId: string,
      contactId: string,
      birthday: { day: number; month: number; year: number | null } | null,
    ): Promise<{ details: ContactDetails }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}/birthday`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ birthday }) },
      )
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { details: ContactDetails }
    },

    /** DEC-349 — envia a foto (já recortada no painel); o servidor recusa SVG e recodifica. */
    async uploadContactPhoto(
      tenantId: string,
      contactId: string,
      file: Blob,
      source: 'team' | 'chat',
    ): Promise<{ details: ContactDetails }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}/photo?source=${source}`,
        { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file },
      )
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { details: ContactDetails }
    },

    async removeContactPhoto(tenantId: string, contactId: string): Promise<{ details: ContactDetails }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}/photo`,
        { method: 'DELETE' },
      )
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { details: ContactDetails }
    },

    /** DEC-349 — imagem recebida no chat (para «Usar como foto»): o Blob pela rota autenticada. */
    async fetchAttachmentBlob(tenantId: string, attachmentId: string): Promise<Blob> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/attachments/${encodeURIComponent(attachmentId)}/content`,
      )
      if (!res.ok) throw await parseError(res)
      return res.blob()
    },

    /** DEC-349 — a foto pela sessão do painel (o `<img>` não manda o token): devolve o Blob. */
    async fetchContactPhoto(tenantId: string, contactId: string, photoId: string): Promise<Blob> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}/photo/${encodeURIComponent(photoId)}`,
        {},
        { readOnly: true },
      )
      if (!res.ok) throw await parseError(res)
      return res.blob()
    },

    /** DEC-180 — isenção durável do sinal no Contato. */
    async setContactSignalWaive(
      tenantId: string,
      contactId: string,
      body: { waived: boolean; reason?: string | null },
      opts?: FetchOpts,
    ): Promise<{ contact: InboxContact }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/contacts/${encodeURIComponent(contactId)}/signal-waive`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { contact: InboxContact }
    },

    async sendInboxMessage(
      tenantId: string,
      conversationId: string,
      body: {
        body?: string
        clientRequestId: string
        template?: {
          name: string
          language: string
          params: Record<string, string>
        }
        /** Origem assistiva — só após clique humano em Enviar (#41). */
        aiSuggestionId?: string | null
        /**
         * DEC-088: nome de apresentação da pessoa (Clerk firstName / display).
         * O servidor rejeita rótulos de papel e faz fallback para «Equipe».
         */
        authorDisplayName?: string | null
      },
      opts?: FetchOpts,
    ): Promise<InboxSendResponse> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${encodeURIComponent(conversationId)}/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as InboxSendResponse
    },

    async listWhatsappTemplates(
      tenantId: string,
      opts?: FetchOpts & { approvedOnly?: boolean },
    ): Promise<WhatsappTemplatesResponse> {
      const q =
        opts?.approvedOnly === false ? '?approvedOnly=0' : '?approvedOnly=1'
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/whatsapp/templates${q}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as WhatsappTemplatesResponse
    },

    async listPipelineOpportunities(
      tenantId: string,
      query: { stage?: OpportunityStage; includeClosed?: boolean; limit?: number } = {},
      opts?: FetchOpts,
    ): Promise<PipelineListResponse> {
      const params = new URLSearchParams()
      if (query.stage) params.set('stage', query.stage)
      if (query.includeClosed) params.set('includeClosed', '1')
      if (query.limit != null) params.set('limit', String(query.limit))
      const qs = params.toString()
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pipeline/opportunities${qs ? `?${qs}` : ''}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as PipelineListResponse
    },

    async getPipelineOpportunity(
      tenantId: string,
      opportunityId: string,
      opts?: FetchOpts,
    ): Promise<{ opportunity: PipelineOpportunityDetail }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pipeline/opportunities/${encodeURIComponent(opportunityId)}`,
        {},
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { opportunity: PipelineOpportunityDetail }
    },

    async movePipelineStage(
      tenantId: string,
      opportunityId: string,
      body: {
        toStage: OpportunityStage
        expectedUpdatedAt?: number | null
        note?: string | null
      },
      opts?: FetchOpts,
    ): Promise<{ opportunity: PipelineOpportunityDetail }> {
      const res = await authFetch(
        `/api/tenants/${encodeURIComponent(tenantId)}/pipeline/opportunities/${encodeURIComponent(opportunityId)}/move`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        opts,
      )
      assertGeneration(opts)
      if (!res.ok) throw await parseError(res)
      return (await res.json()) as { opportunity: PipelineOpportunityDetail }
    },
  }
}

export type TeamMemberLite = {
  clerkUserId: string
  /** DEC-102: nome de apresentação (Clerk / sintético); nunca o id como rótulo principal. */
  displayName?: string | null
  email?: string | null
  role: 'owner' | 'attendant' | 'professional' | string
  status: string
  /** Ficha de agenda ligada a esta conta (DEC-204). */
  professionalResourceId?: string | null
  /** Interruptor «Também atende no WhatsApp» na ficha; null se não há vínculo. */
  alsoAttendantFromFicha?: boolean | null
  manageActions?: {
    canRevoke: boolean
    canInvite: boolean
    canPromote?: boolean
    canDemote?: boolean
  }
}

export type TeamInvitation = {
  id: string
  tenantId: string
  email: string
  role: 'owner' | 'attendant' | string
  status: string
  issuedAt: number
  expiresAt: number
  lastResentAt: number | null
  manageActions: { canResend: boolean; canCancel: boolean }
  resend: {
    cooldownMs: number
    cooldownRemainingMs: number
    windowMs: number
    maxPerWindow: number
    usedInWindow: number
    remainingInWindow: number
  }
}

export type SupportRequestStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled'

export type SupportRequestLite = {
  id: string
  tenantId: string
  actorClerkUserId: string
  subjectClerkUserId: string
  reason: string
  scope: string
  status: SupportRequestStatus
  decidedByOwnerClerkUserId: string | null
  decidedAt: number | null
  createdAt: number
  expiresAt: number
}

export type TeamSnapshot = {
  tenantId: string
  members: TeamMemberLite[]
  invitations: TeamInvitation[]
}

export type AcceptInvitationResult = {
  invitation: TeamInvitation
  membership: {
    tenantId: string
    clerkUserId: string
    role: 'owner' | 'attendant' | string
    status: string
  }
  /** Fan-out `invitation.accepted` ao DO (DEC-038); false se o publish falhou. */
  realtimeNotified?: boolean
}

export type InboxFilter =
  | 'all'
  | 'new'
  | 'mine'
  | 'unassigned'
  | 'needs_person'
  | 'for_review'
  | 'closed'

export type InboxContact = {
  id: string
  waId: string
  displayName: string | null
  createdAt: number
  blockedAt?: number | null
  blockedByDisplayName?: string | null
  blockedReason?: string | null
  signalWaived?: boolean
  signalWaiveReason?: string | null
  signalWaivedByDisplayName?: string | null
  signalWaivedAt?: number | null
  /** DEC-349: id opaco da foto; o ficheiro só sai pela rota autenticada. */
  photoId?: string | null
  /** DEC-349 (ii): nome de tratamento; só no detalhe da conversa. */
  preferredName?: string | null
}

/** DEC-349: dados do contato fora das marcações. Não vão à IA. */
export type ContactDetails = {
  preferredName: string | null
  birthday: { day: number; month: number; year: number | null; source: 'team' | 'client'; setAt: number } | null
  offers: { accepted: boolean; at: number } | null
  photo: { id: string; source: 'team' | 'chat' | 'client'; setByDisplayName: string | null; setAt: number } | null
  dataDeletionRequestedAt: number | null
}

export type InboxConversation = {
  id: string
  tenantId: string
  contactId: string
  status: 'new' | 'open' | 'closed'
  /** DEC-254: motivo do encerramento (`null` aberta ou encerrada antes da migração 87). */
  closedReason?: 'idle' | 'client' | 'staff' | 'blocked' | null
  assigneeClerkUserId: string | null
  assigneeDisplayName: string | null
  assignmentVersion: number
  lastMessageAt: number | null
  lastMessagePreview: string | null
  lastMessageDirection: 'inbound' | 'outbound' | 'system' | null
  unreadCount: number
  createdAt: number
  updatedAt: number
  /** IA pausada ou alerta de equipe ainda aberto. */
  needsPerson?: boolean
  /** Rascunho automático em curso — spinner na lista (WS `conversation.ai_draft`). */
  aiDrafting?: boolean
  /** DEC-271(b): etapa do ciclo mais recente do cliente; null sem ciclo. */
  stage?: { stage: OpportunityStage; open: boolean } | null
  /** DEC-349 (REQ-133): próximo horário confirmado e última visita do contato. */
  nextVisit?: { startsAt: number; serviceName: string } | null
  lastVisit?: { startsAt: number; serviceName: string } | null
  /** DEC-157 — marcada para revisão humana. */
  forReview?: boolean
  reviewFlaggedAt?: number | null
  reviewFlaggedSource?: 'client' | 'staff' | 'auto' | null
  reviewFlagReason?: string | null
  /** DEC-231 (1): a espera fica em âmbar a partir deste instante (15 min de horário aberto). */
  waitAlertAt?: number | null
  /** Quem escreveu a mensagem enviada da prévia (o prefixo da lista vem daqui, não de quem atende). */
  lastOutboundAuthorClerkUserId?: string | null
  lastOutboundAuthorDisplayName?: string | null
  contact: InboxContact
}

export type InboxMessage = {
  id: string
  tenantId: string
  conversationId: string
  direction: 'inbound' | 'outbound' | 'system'
  body: string
  externalMessageId: string | null
  deliveryState: string
  authorClerkUserId: string | null
  authorDisplayName: string | null
  createdAt: number
  /** Mensagem do cliente lida pela equipa («Lida por Ana · 17:40»). */
  readByDisplayName?: string | null
  readAt?: number | null
  /** Anexos (metadados); o ficheiro só sai pela rota autenticada. */
  attachments?: Array<{
    id: string
    contentType: string | null
    byteSize: number | null
    filename: string | null
    status: 'pending' | 'ready' | 'unavailable' | 'failed' | 'deleted'
  }>
}

export type InboxCounts = {
  /** Chip «Todas»: dual-unread (humano + IA; DEC-160), não total de fios. */
  all: number
  /** Chip «Novas»: dual-unread com status new. */
  new: number
  /** Chip «Minhas»: dual-unread atribuídas ao viewer. */
  mine: number
  /** Chip «Sem responsável»: dual-unread sem assignee. */
  unassigned: number
  /** Dual-unread — badge do ícone (DEC-160). */
  unread?: number
  /** IA pausada ou alerta de equipe aberto. */
  needsPerson?: number
  forReview?: number
  closed: number
}

export type InboxListResponse = {
  conversations: InboxConversation[]
  nextBefore: number | null
  counts: InboxCounts
}

export type MessagingWindow = {
  open: boolean
  lastInboundAt: number | null
  closesAt: number | null
  remainingMs: number | null
}

export type InboxActiveProposal = {
  id: string
  version: number
  state: string
  serviceName: string
  startsAt: number
  endsAt: number
  expiresAt: number | null
  resultKind: string | null
  sendProviderMessageId: string | null
}

export type InboxPendingCommunication = {
  id: string
  kind: string
  status: string
  startedAt: number
  alertAfterAt: number
  alertedAt: number | null
  detailText: string
  proposalId: string | null
}

export type InboxConversationDetail = InboxConversation & {
  messages: InboxMessage[]
  messagesHasMore: boolean
  messagesNextBefore: number | null
  messagingWindow: MessagingWindow
  /** Contato tem Pix pendente (o bloqueio não cancela o Pix). */
  contactHasPendingPix?: boolean
  /** Oportunidade aberta da conversa (DEC-062); `null` ou ausente sem oportunidade. */
  opportunity?: { id: string; stage: string; label: string; updatedAt: number } | null
  /** S4 / #175 — proposta versionada (membros autorizados). */
  activeProposal?: InboxActiveProposal | null
  /** DEC-083 — IA pausada até Devolver à IA. */
  aiReplyPause?: { at: number; reason: string } | null
  /** Procedimento, dia e período já definidos na conversa (BookingFrame). */
  scheduleHint?: {
    serviceId: string
    dayLabel: string | null
    /** Data civil absoluta (YYYY-MM-DD); preferir a `dayLabel` órfã (#472). */
    date?: string | null
    period: 'manha' | 'tarde' | 'noite' | null
  } | null
  /** S4 / H7 — comunicação pendente visível na conversa. */
  pendingCommunications?: InboxPendingCommunication[]
}

export type WhatsappTemplateItem = {
  name: string
  language: string
  status: string
  category: string
  bodyPreview: string
  paramKeys: string[]
  pricingCategory: string | null
  pricingNote: string
  syncedAt: number
}

export type WhatsappTemplatesResponse = {
  items: WhatsappTemplateItem[]
  source: string
  note: string
}

/** DEC-165: o directório Clientes traz o próximo horário e a última visita. */
export type InboxContactVisit = { startsAt: number; serviceName: string }

export type InboxDirectoryContact = InboxContact & {
  nextVisit?: InboxContactVisit | null
  lastVisit?: InboxContactVisit | null
  /** DEC-349: dia e mês do aniversário (sem o ano) e o «sim» às ofertas. */
  birthday?: { day: number; month: number } | null
  offersAccepted?: boolean
  /** DEC-281 (M-121): só nos filtros por etiqueta, quantas vezes compareceu. */
  attended?: number
  /** DEC-281 (M-121): só nos filtros por etiqueta e só para a responsável. */
  spentCents?: number
}

export type PersonSearchConversation = {
  id: string
  status: 'new' | 'open' | 'closed'
  assigneeClerkUserId: string | null
  assigneeDisplayName: string | null
  lastMessageAt: number | null
  lastMessageDirection: 'inbound' | 'outbound' | 'system' | null
  unreadCount: number
  needsPerson: boolean
  /** DEC-231(1): a espera fica em âmbar a partir deste instante; `null` sem cliente à espera. */
  waitAlertAt: number | null
}

export type PersonSearchStage = {
  stage: 'novo_contato' | 'em_atendimento' | 'horario_proposto' | 'agendado' | 'concluido' | 'perdido'
  /** false = ciclo já fechado (Concluído ou Perdido). */
  open: boolean
}

export type PersonSearchItem = InboxDirectoryContact & {
  conversation: PersonSearchConversation | null
  stage: PersonSearchStage | null
}

export type PeopleSearchResponse = { people: PersonSearchItem[] }

export type InboxContactListResponse = {
  contacts: InboxDirectoryContact[]
  nextBefore: number | null
}

export type ContactAppointmentItem = {
  id: string
  serviceId: string
  serviceName: string
  professionalId: string
  professionalName: string
  roomResourceId: string | null
  roomResourceName: string | null
  startsAt: number
  endsAt: number
  occupiesUntil: number
  status: 'confirmed' | 'cancelled'
  contactLabel: string | null
  contactId: string | null
  conversationId: string | null
  opportunityId: string | null
  version: number
  changeReason: string | null
  durationAdjusted?: boolean
  bookedByAi?: boolean
  /** DEC-304: último aviso da clínica sobre este horário (só nos próximos). */
  lastNotice?: AppointmentNoticeSummary | null
  /** DEC-358: presença registada (só nos passados). */
  attendance?: 'arrived' | 'no_show' | null
}

/** DEC-304 — estado do último aviso sobre um horário. */
export type AppointmentNoticeSummary = {
  id: string
  kind: 'reschedule_request' | 'talk' | 'cancelled' | 'moved'
  channel: 'text' | 'template'
  sentAt: number
  answeredAt: number | null
  authorDisplayName: string | null
  deliveryState: string | null
}

/** DEC-281 — perfil do contato lido das marcações; só informa a equipe. */
export type ContactProfile = {
  booked: number
  attended: number
  noShows: number
  unrecorded: number
  cancelled: number
  cancelledByClient: number
  /** DEC-281 (ii): da pessoa (página ou equipe a pedido dela); só estes dão etiqueta. Ausente em respostas antigas. */
  cancelledByContact?: number
  rescheduled: number
  rescheduledByClient: number
  /** DEC-281 (ii): da pessoa (página ou equipe a pedido dela); só estas dão etiqueta. Ausente em respostas antigas. */
  rescheduledByContact?: number
  /** DEC-327 (6): `null` para quem não é a responsável. */
  spentCents: number | null
  attendedWithoutPrice: number | null
  lastAttendedAt: number | null
  /** Próximo horário confirmado por vir; ausente em respostas antigas. */
  nextAppointmentAt?: number | null
  procedures: Array<{ serviceId: string; name: string; count: number; lastAt: number }>
  labels: Array<{ id: 'frequente' | 'falta' | 'desmarca' | 'remarca' | 'semVoltar'; text: string; reason: string }>
  sex: {
    value: 'feminino' | 'masculino' | null
    source: 'team' | 'bookings' | null
    setByDisplayName: string | null
    setAt: number | null
  }
}

export type InboxContactDetail = {
  contact: InboxContact
  /** DEC-281; ausente em respostas antigas. */
  profile?: ContactProfile
  conversations: InboxConversation[]
  /** Contato tem Pix pendente (o bloqueio não cancela o Pix). */
  hasPendingPix?: boolean
  /**
   * DEC-310: modelo Meta de cada aviso aprovado na conta da clínica (fora das 24 h só sai
   * com o modelo aprovado). `null`/ausente em respostas antigas: tratar como não aprovado.
   */
  noticeTemplates?: Record<AppointmentNoticeSummary['kind'], boolean> | null
  /** DEC-323 (3): pedidos da página do cliente ainda abertos. */
  clientWebRequests?: ClientWebRequestItem[]
  /** DEC-349; ausente em respostas antigas. */
  details?: ContactDetails | null
  /** Horários do contacto (fase 1 Clientes / paridade Contato). */
  appointments?: {
    upcoming: ContactAppointmentItem[]
    past: ContactAppointmentItem[]
  }
}

/** DEC-323 (3): pedido da página do cliente à equipe (marcar com sinal pela equipe ou cancelar com sinal pago). */
export type ClientWebRequestItem = {
  id: string
  kind: 'book' | 'cancel'
  serviceName: string
  zoneNames: string[]
  startsAt: number
  endsAt: number
  professionalName: string | null
  appointmentId: string | null
  createdAt: number
}

/** Resposta de DELETE contato — sem nome, telefone ou wa_id. */
export type DeleteContactResponse = {
  deleted: boolean
  contactId: string
  deletedMessageCount: number
  deletedAttachmentCount: number
  r2Deleted: number
  anonymizedAppointmentCount: number
  auditId: string
}

/** DEC-274(6): aviso ao contato na troca de mãos. */
export type HandoverNoticeStatus = 'sent' | 'skipped' | 'window_closed' | 'failed'

export type InboxAssignResponse = {
  conversation: InboxConversation
  systemMessage: InboxMessage | null
  versionMatched?: boolean
  handoverNotice?: HandoverNoticeStatus
}

export type InboxSendResponse = {
  conversation: InboxConversation
  message: InboxMessage
  duplicate: boolean
}

export type OpportunityStage =
  | 'novo_contato'
  | 'em_atendimento'
  | 'horario_proposto'
  | 'agendado'
  | 'concluido'
  | 'perdido'

export type PipelineContact = {
  id: string
  waId: string
  displayName: string | null
  createdAt: number
  /** DEC-349: id opaco da foto; o ficheiro só sai pela rota autenticada. */
  photoId?: string | null
}

export type PipelineLinkedAppointment = {
  id: string
  startsAt: number
  endsAt: number
  status: 'confirmed' | 'cancelled'
  contactLabel: string | null
  serviceId: string
  professionalId: string
  changeReason?: string | null
  /** Falta, por cancelamento «não compareceu» ou comparecimento «não veio». */
  missed?: boolean
}

export type PipelineOpportunity = {
  id: string
  tenantId: string
  contactId: string
  conversationId: string
  stage: OpportunityStage
  status: 'open' | 'closed'
  cycleNumber: number
  assigneeClerkUserId: string | null
  assigneeDisplayName: string | null
  lastInteractionAt: number | null
  linkedAppointmentId: string | null
  createdAt: number
  updatedAt: number
  contact: PipelineContact
  missingAppointment: boolean
  linkedAppointment: PipelineLinkedAppointment | null
  /** Reserva por bloco em aberto (activa ou vencida sem hora). */
  /** DEC-187: ciclo real ou gémeo de atendimento com Agendado+atendimento aberto. */
  cardKind?: 'cycle' | 'open_attendance'
  /** Chave no quadro (gémeo = `${id}:attendance`). */
  boardKey?: string
  /** Horários futuros confirmados do contacto (badge no Agendado). */
  futureAppointmentCount?: number
  /** Conversação com sessão/proposta/quadro de marcação activo. */
  hasOpenAttendance?: boolean
  /** DEC-156 — mesmo critério do Conversas; chip no quadro Acompanhar. */
  needsPerson?: boolean
  /** DEC-228 — cobrança Pix pendente; chip em Em atendimento. */
  hasPendingPix?: boolean
  /** DEC-251 — quando entrou na etapa actual (agrupa Concluído por dia). */
  stageEnteredAt?: number
  /** DEC-251 — próximo horário confirmado do contato («Volta dd/mm»). */
  nextAppointmentStartsAt?: number | null
}

export type PipelineStageHistory = {
  id: string
  fromStage: OpportunityStage | null
  toStage: OpportunityStage
  actorClerkUserId: string | null
  actorDisplayName: string | null
  note: string | null
  createdAt: number
}

export type PipelineOpportunityDetail = PipelineOpportunity & {
  history: PipelineStageHistory[]
}

export type PipelineStageCount = {
  stage: OpportunityStage
  label: string
  count: number
  /** DEC-251: só Concluído e Perdido — ciclos que já saíram da janela do quadro. */
  archivedCount?: number
  /** Etapa inteira (o quadro carrega até 100 cartões): só Novo, Em atendimento e Agendado. */
  needsPersonCount?: number
  /** «Precisa de você» (âmbar, o mesmo de `isUrgent`): precisa de alguém ou Pix à espera. */
  needsYouCount?: number
  unassignedCount?: number
  mineCount?: number
}

export type PipelineListResponse = {
  opportunities: PipelineOpportunity[]
  counts: PipelineStageCount[]
  /** DEC-187: contatos distintos em andamento, contados no servidor (não nos cartões carregados). */
  activeContactCount?: number
}

/** DEC-082: salas do serviço, ou «Sem espaço definido». */
export type RoomRequirementDto =
  | { mode: 'none' }
  | { mode: 'rooms'; resourceIds: string[] }

export type ServiceWeeklyWindowSpec = {
  dayOfWeek: number
  startMinute: number
  endMinute: number
}

export type ClinicService = {
  id: string
  name: string
  durationMinutes: number
  bufferMinutes: number
  occupiedMinutes: number
  /** DEC-075 — audiência do serviço (não da pessoa). */
  audiencia?: 'feminino' | 'masculino' | 'qualquer'
  /** DEC-077. Omitidos = Tanto faz. */
  priceCents: number | null
  clientExplanation: string | null
  active: boolean
  requiresSignal: boolean
  signalKind: 'fixed' | 'percent' | null
  signalFixedCents: number | null
  signalPercent: number | null
  /** DEC-076: o servidor grava sempre falso. O campo antigo deixa de configurar o procedimento. */
  durationAdjustable?: boolean
  durationMinMinutes?: number | null
  durationMaxMinutes?: number | null
  professionalIds: string[]
  roomRequirement: RoomRequirementDto
  /** DEC-082 — equipamento exigido, à parte das salas. */
  equipmentResourceId?: string | null
  /** Horário de oferta do serviço; vazio = qualquer horário no expediente da profissional. */
  weeklyWindows?: ServiceWeeklyWindowSpec[]
  /** Nunca teve marcação, Pix ou proposta: pode ser apagado. */
  deletable?: boolean
  /** DEC-079 — singular do tipo. Nulo sem variantes. */
  variantKind?: string | null
  /** DEC-079 — plural do tipo. Nulo sem variantes. */
  variantKindPlural?: string | null
  /** DEC-145 — uma | varias por atendimento. Default varias. */
  variantSelection?: 'uma' | 'varias'
  /** DEC-110 — nomes populares (interpretação). */
  synonyms?: string[]
  /** DEC-078. Vazio: a linha do serviço vale. */
  zones?: ClinicServiceZone[]
  /** DEC-080. */
  combos?: ClinicServiceCombo[]
  createdAt: number
  updatedAt: number
}

export type ClinicServiceZone = {
  id: string
  name: string
  durationMinutes: number
  priceCents: number | null
  /** DEC-079. */
  audience: 'feminino' | 'masculino' | 'ambos'
  active: boolean
  sortOrder: number
  /** DEC-110 — sinónimos da variante. */
  synonyms?: string[]
  /** DEC-189 — explicação comum do nome (partilhada pelos géneros). */
  clientExplanation?: string | null
  /** DEC-189 — override opcional só deste género. */
  clientExplanationAudience?: string | null
}

export type ClinicServiceCombo = {
  id: string
  name: string
  priceCents: number
  zoneIds: string[]
  active: boolean
  sortOrder: number
}

export type ServiceComboInput = {
  id?: string
  name: string
  priceCents: number
  zoneIds: string[]
  active?: boolean
}

export type ServiceZoneInput = {
  id?: string
  name: string
  durationMinutes?: number
  priceCents?: number | null
  audience: 'feminino' | 'masculino' | 'ambos'
  active?: boolean
  /** DEC-110 — omitido mantém; array substitui. */
  synonyms?: string[]
  /** DEC-189 — texto comum: omitido mantém; null/vazio limpa. */
  clientExplanation?: string | null
  /** DEC-189 — override por género: omitido mantém; null/vazio limpa. */
  clientExplanationAudience?: string | null
}

export type ClinicResource = {
  id: string
  kind: 'professional' | 'room' | 'equipment'
  name: string
  category: string | null
  active: boolean
  /** Pessoas ao mesmo tempo (só sala; 1 nas demais). */
  capacity?: number
  sharedSpaceNotice?: string | null
  /** Profissional: segue o horário da clínica ou tem o próprio. */
  hoursMode?: 'clinic' | 'own'
  /** DEC-075 / S3 — sala da profissional (várias podem partilhar). */
  homeRoomId?: string | null
  /** DEC-075 — modo da sala; padrão cada_profissional. */
  attendanceMode?: 'cada_profissional' | 'uma_para_todas'
  /** DEC-075 / S5 — mesmo sexo neste horário; só salas com capacidade > 1. */
  sameSexInSlot?: boolean
  /** Horários acima da nova capacidade (só na resposta de editar). */
  overCapacity?: Array<{ startsAt: number; endsAt: number; count: number }>
  futureAppointmentCount: number
  /** Já teve compromisso (passado ou futuro): só pode ser desativado. */
  hasAppointmentHistory?: boolean
  servicesWithoutResource?: string[]
  createdAt: number
  updatedAt: number
}

export type ResourceFutureAppointment = {
  appointmentId: string
  serviceId: string
  serviceName: string | null
  contactLabel: string | null
  startsAt: number
  endsAt: number
  professionalId: string
  roomResourceId: string | null
  version: number
  candidates: Array<{ id: string; name: string }>
  suggestedResourceId: string | null
}

export type ResourceReassignmentInput = {
  appointmentId: string
  targetResourceId: string
  expectedVersion?: number
}

export type DeactivateResourceResponse = ClinicResource & {
  reassigned: Array<{ appointmentId: string; fromResourceId: string; toResourceId: string }>
  keptAppointmentIds: string[]
}

export type ClinicWeeklyWindow = {
  id: string
  resourceId: string
  dayOfWeek: number
  startMinute: number
  endMinute: number
}

/** DEC-369: uma janela de uma data com horário diferente (substitui o dia da semana). */
export type ClinicDateHours = {
  id: string
  resourceId: string
  /** AAAA-MM-DD no fuso da clínica. */
  civilDate: string
  startMinute: number
  endMinute: number
}

export type SetDateHoursResponse = {
  saved: boolean
  windows: ClinicDateHours[]
  /** Horários marcados nessa data que ficam fora das novas horas; continuam marcados. */
  appointmentsOutside: CreateBlockResponse['affectedAppointments']
  /** Só na clínica: ninguém da equipe ativa atende nesse dia. */
  nobodyAttends: boolean
}

export type ClinicBlock = {
  id: string
  resourceId: string
  startsAt: number
  endsAt: number
  reason: string
  note: string | null
  createdAt: number
}

/** Partes da configuração no ficheiro (DEC-192; clinicRules e knowledge pela DEC-303). */
export type ClinicCatalogScopes = {
  services: boolean
  professionals: boolean
  clinicRules: boolean
  knowledge: boolean
}

/** JSON portátil da configuração (export/import owner). */
export type ClinicCatalogTransferDocument = {
  format: 'tredane.clinic-catalog'
  version: number
  exportedAt: string
  sourceTenantId: string
  scopes: Partial<ClinicCatalogScopes>
  professionals: unknown[]
  services: unknown[]
  clinicRules?: unknown
  knowledge?: unknown
  personalDataNote: string
}

export type ClinicCatalogImportResult = {
  dryRun: boolean
  scopes: ClinicCatalogScopes
  items: Array<{
    scope: 'professionals' | 'services' | 'clinicRules' | 'knowledge'
    action: 'create' | 'update' | 'skip'
    sourceId: string
    targetId: string | null
    name: string
    detail?: string
  }>
  warnings: Array<{ code: string; message: string; sourceId?: string }>
  idMap: {
    professionals: Record<string, string>
    services: Record<string, string>
    zones: Record<string, string>
    knowledgeCategories?: Record<string, string>
    knowledgeEntries?: Record<string, string>
  }
}

export type ClinicConfigReadiness = {
  agendaConfigured: boolean
  readyToServe: boolean
  schedulingAllowed: boolean
  missing: string[]
  timezone: string
  counts: {
    servicesActive: number
    professionalsActive: number
    roomsActive: number
    resourcesWithWeekly: number
  }
}

export type ClinicConfigSnapshot = {
  settings: {
    tenantId: string
    timezone: string
    signalDeadlineSeconds?: number
    signalCancellationPolicy?: string
    /** Opt-in de IA da clínica (default false). */
    aiAssistEnabled?: boolean
    googleBusinessUrl?: string | null
    reschedulePolicy?: string | null
    updatedAt: number
  }
  services: ClinicService[]
  resources: ClinicResource[]
  weeklyWindows: ClinicWeeklyWindow[]
  /** DEC-369: datas com horário diferente, de hoje em diante (ausente em servidores antigos). */
  dateHours?: ClinicDateHours[]
  blocks: ClinicBlock[]
  readiness: ClinicConfigReadiness
}

/** Sugestão de sinónimo a partir de um termo não reconhecido (DEC-141). */
export type UnmatchedTermSuggestion = {
  id: string
  term: string
  hits: number
  firstSeenAt: number
  lastSeenAt: number
  suggestedServiceId: string | null
}

/** DEC-185: categoria FAQ / conhecimento institucional. */
export type KnowledgeCategoryDto = {
  id: string
  name: string
  sortOrder: number
  createdAt: number
  updatedAt: number
}

/** DEC-185: entrada Q&A publicada ou rascunho. */
export type KnowledgeEntryDto = {
  id: string
  categoryId: string
  categoryName: string
  question: string
  answer: string
  matchCues: string[]
  status: 'draft' | 'published'
  sourceKey: string | null
  version: number
  createdAt: number
  updatedAt: number
  publishedAt: number | null
}

/** Resposta de GET /config/review (DEC-085; DEC-112 avisos de conversa). */
export type ClinicConfigReview = {
  tenantId: string
  timezone: string
  asOf: number
  services: Array<{
    serviceId: string
    serviceName: string
    active: boolean
    who: string[]
    whereLabel: string
    ready: boolean
    blockReason: string | null
    nextSlotStartsAt: number | null
    /** DEC-112: aviso informativo; não bloqueia a IA. */
    conversationPathFindings: Array<{
      code:
        | 'no_professional'
        | 'line_without_variants'
        | 'percent_signal_without_price'
        | 'window_outside_hours'
        | 'room_without_hours'
      message: string
    }>
    fix: {
      section: 'servico' | 'profissional' | 'sala' | 'horarios'
      entityId?: string
      /** DEC-275(d): parte da ficha que falta. */
      part?: 'quem'
    }
  }>
}

export type AbuseLimitNumbersDto = {
  windowHours: number
  autoDraftsPerContact: number
  futureAppointmentsPerContact: number
  pendingPixPerContact: number
  pendingProposalsPerContact: number
  proposalsPerContact: number
  proposalsPerClinic: number
}

export type AbuseLimitsDto = {
  enabled: boolean
  autoBookPaused: boolean
  limits: AbuseLimitNumbersDto
  defaults: AbuseLimitNumbersDto
  caps: AbuseLimitNumbersDto
  platformCeilings: AbuseLimitNumbersDto
  effective: AbuseLimitNumbersDto & { enabled: boolean }
  updatedAt: number
}

export type AbuseLimitsPatchBody = Partial<AbuseLimitNumbersDto> & {
  enabled?: boolean
  autoBookPaused?: boolean
  resetToDefaults?: boolean
}

export type ServiceUpsertBody = {
  name: string
  durationMinutes: number
  bufferMinutes: number
  /** DEC-075 — omitido na criação = qualquer; omitido na edição = mantém. */
  audiencia?: 'feminino' | 'masculino' | 'qualquer'
  /** DEC-077 — omitir os três numa edição mantém o bloco. */
  priceCents?: number | null
  clientExplanation?: string | null
  active?: boolean
  professionalIds: string[]
  roomRequirement?: RoomRequirementDto
  equipmentResourceId?: string | null
  requiresSignal?: boolean
  signalKind?: 'fixed' | 'percent' | null
  signalFixedCents?: number | null
  signalPercent?: number | null
  durationAdjustable?: boolean
  durationMinMinutes?: number | null
  durationMaxMinutes?: number | null
  /** Omitido na atualização mantém faixas; array vazio remove filtro. */
  weeklyWindows?: ServiceWeeklyWindowSpec[]
  /** DEC-079 — omitido na edição mantém. Vazio limpa. Singular e plural juntos. */
  variantKind?: string | null
  variantKindPlural?: string | null
  /** DEC-145 — omitido na edição mantém. */
  variantSelection?: 'uma' | 'varias'
  /** DEC-110 — omitido na edição mantém; array (mesmo vazio) substitui. */
  synonyms?: string[]
}

export type PixAccountPublic = {
  provider: 'woovi'
  status: 'disconnected' | 'connected' | 'revoked'
  accountId: string | null
  appIdHint: string | null
  environment: 'synthetic' | 'sandbox' | 'live'
  credentialVersion: number
  connectedAt: number | null
  connectedByClerkUserId: string | null
  disconnectedAt: number | null
  revokedAt: number | null
  revokeReason: string | null
  updatedAt: number
  canCreateCharge: boolean
}

export type PixSignalPolicyPreview = {
  booking: string
  reschedule: string
  cancel: string
  combined: string
  generated: boolean
}

export type PixSignalSettings = {
  enabled: boolean
  amountKind: 'fixed' | 'percent'
  fixedCents: number | null
  percent: number | null
  deadlineSeconds: number
  policyKind: 'credit_next' | 'keep' | 'custom'
  /** Janela de crédito em minutos (DEC-182). */
  creditWindowMinutes: number | null
  /** Compat: horas inteiras se a janela for múltiplo de 60. */
  creditWindowHours: number | null
  /** Antecedência mínima do agendamento (0 = Desligado). */
  bookingLeadMinutes: number
  customPolicyText: string
  cancellationPolicy: string
  preview: PixSignalPolicyPreview
  updatedAt: number
}

export type PixSnapshot = {
  account: PixAccountPublic
  signalSettings: PixSignalSettings
  /** DEC-236 (3): Pix por pagar ainda válidos (aviso antes de desconectar). */
  pendingCharges?: { count: number; lastExpiresAt: number | null }
}

export type PixChargeDetail = {
  id: string
  accountId: string
  provider: string
  providerChargeId: string | null
  externalReference: string
  amountCents: number
  status: string
  /** UI: `paid_without_slot` quando pago sem compromisso (#39). */
  displayStatus?: string
  paymentResolution?: string | null
  appointmentId?: string | null
  paidWithoutSlotReason?: string | null
  signalDisposition?: string | null
  signalDispositionBy?: string | null
  signalDispositionAt?: number | null
  refundRequestedAt?: number | null
  refundCompletedAt?: number | null
  refundFailureReason?: string | null
  expiresAt: number | null
  paidAt: number | null
  cancelledAt: number | null
  serviceId: string | null
  schedulingIntentId: string | null
  conversationId: string | null
  contactId: string | null
  opportunityId: string | null
  messageId: string | null
  professionalId: string | null
  roomResourceId: string | null
  startsAt: number | null
  endsAt: number | null
  timezone: string | null
  deadlineSecondsSnapshot: number | null
  cancellationPolicySnapshot: string | null
  providerCreateState: string
  whatsappSendError: string | null
  pixCopyPaste?: string | null
  createdAt: number
  updatedAt: number
}

export type PixPaymentAlert = {
  id: string
  chargeId: string
  conversationId: string | null
  contactId: string | null
  opportunityId: string | null
  reason: string
  status: string
  createdAt: number
  updatedAt: number
  resolvedAt: number | null
  resolutionKind?: string | null
  resolvedByClerkUserId?: string | null
  resolvedAppointmentId?: string | null
}

export type SchedulingIntentView = {
  id: string
  conversationId: string
  contactId: string
  opportunityId: string | null
  serviceId: string
  professionalId: string
  roomResourceId: string | null
  startsAt: number
  endsAt: number
  occupiesUntil: number
  timezone: string
  status: string
  activeChargeId: string | null
  waivedReason: string | null
  waivedByClerkUserId: string | null
  waivedAt: number | null
  appointmentId: string | null
  createdAt: number
  updatedAt: number
}

export type PixChargeCreateResponse = {
  charge: PixChargeDetail
  intent: SchedulingIntentView
  messageId: string | null
  whatsappSendError: string | null
  idempotentReplay: boolean
}

export type ConfirmWithoutSignalResponse = {
  appointmentId: string
  supersededChargeId: string | null
  intent: SchedulingIntentView | null
  appointment: AppointmentDetailResponse
  idempotentReplay: boolean
}

export type ResourceUpsertBody = {
  kind: 'professional' | 'room' | 'equipment'
  name: string
  category?: string | null
  active?: boolean
  capacity?: number
  sharedSpaceNotice?: string | null
  hoursMode?: 'clinic' | 'own'
  /** Só profissional — sala da profissional (DEC-075). null limpa. */
  homeRoomId?: string | null
  /** Só sala — modo de atendimento (DEC-075). */
  attendanceMode?: 'cada_profissional' | 'uma_para_todas'
  /** Só sala — mesmo sexo neste horário (DEC-075 / S5). */
  sameSexInSlot?: boolean
}

export type WeeklyWindowInput = {
  dayOfWeek: number
  startMinute: number
  endMinute: number
}

export type CreateBlockBody = {
  resourceId: string
  startsAt: number
  endsAt: number
  reason: 'folga' | 'ferias' | 'feriado' | 'manutencao' | 'outro'
  note?: string | null
  dryRun?: boolean
}

export type CreateBlockResponse = {
  created: boolean
  block: ClinicBlock | null
  affectedAppointments: Array<{
    id: string
    contactLabel: string | null
    startsAt: number
    endsAt: number
    status: string
  }>
}

export type AvailabilitySlot = {
  startsAt: number
  endsAt: number
  occupiesUntil: number
  professionalId: string
  professionalName: string
  roomResourceId: string | null
  roomResourceName: string | null
  /** Frase fixa da sala (DEC-053); nunca diz quantas vagas restam. */
  roomSharedNotice?: string | null
  /** Sala compartilhada: capacidade e lugares livres (exibição). */
  roomCapacity?: number | null
  roomSeatsFree?: number | null
}

export type AvailabilityResponse = {
  tenantId: string
  timezone: string
  serviceId: string
  serviceName: string
  durationMinutes: number
  bufferMinutes: number
  occupiedMinutes: number
  date: string
  dayOfWeek: number
  dayStartsAt: number
  dayEndsAt: number
  schedulingAllowed: boolean
  asOf: number
  createdReservation: false
  slots: AvailabilitySlot[]
}

export type AvailabilityCheckResponse = {
  available: boolean
  reasons: string[]
  asOf: number
  createdReservation: false
  slot: AvailabilitySlot | null
}

export type AgendaAppointmentItem = {
  id: string
  serviceId: string
  serviceName: string
  professionalId: string
  professionalName: string
  roomResourceId: string | null
  roomResourceName: string | null
  startsAt: number
  endsAt: number
  occupiesUntil: number
  status: 'confirmed' | 'cancelled'
  contactLabel: string | null
  contactId: string | null
  /** DEC-349: id opaco da foto do contato; `null` sem foto ou na vista da profissional. */
  contactPhotoId?: string | null
  conversationId: string | null
  opportunityId: string | null
  version: number
  changeReason: string | null
  /** Compromisso antigo cuja duração gravada difere da do cadastro (DEC-076). */
  durationAdjusted?: boolean
  /** Criado pela IA após confirmação explícita do cliente. */
  bookedByAi?: boolean
  /** DEC-205: chegou / não veio. */
  attendance?: 'arrived' | 'no_show' | null
  /** DEC-327 (5)(b): valor cobrado em centavos; só vem para a responsável. */
  chargedCents?: number | null
  /** DEC-234: confirmação de presença pelo WhatsApp. */
  presence?: AppointmentPresence | null
}

/** DEC-234 / REQ-121: estado da confirmação de presença de um compromisso. */
export type AppointmentPresence = {
  state: 'scheduled' | 'asked' | 'confirmed' | 'no_reply' | 'undelivered' | 'skipped'
  skipReason:
    | 'recent'
    | 'disabled'
    | 'no_conversation'
    | 'blocked'
    | 'late'
    | 'no_template'
    | 'send_failed'
    | null
  bookedAt: number | null
  askAt: number | null
  deadlineAt: number | null
  askedAt: number | null
  answeredAt: number | null
  confirmedBy: 'client' | 'team' | null
  delivery: 'sent' | 'delivered' | 'read' | 'failed' | null
}

/** DEC-252: o que a responsável vê das avaliações (sem nome nem telefone). */
export type ClinicClientFeedback = {
  enabled: boolean
  periodDays: number
  total: number
  counts: { easy: number; medium: number; hard: number }
  minForRate: number
  comments: Array<{
    id: string
    choice: 'easy' | 'medium' | 'hard'
    purpose: 'book' | 'reschedule' | 'cancel'
    serviceName: string | null
    comment: string
    commentedAt: number
  }>
}

export type ClinicPresenceSettings = {
  enabled: boolean
  /** Tempo que o cliente tem para responder antes do prazo de cancelar (720, 1440 ou 2880). */
  responseMinutes: number
  /** Prazo de cancelar em vigor (janela do sinal; sem sinal, 24 h). */
  cancelWindowMinutes: number
  cancelWindowSource: 'signal' | 'default'
  /** DEC-310: o modelo da pergunta está aprovado na Meta. Ausente em servidor antigo. */
  templateApproved?: boolean
}

export type AgendaInterval = { startsAt: number; endsAt: number }

export type AgendaDayAvailability = {
  date: string
  /** Expediente do dia em minutos (0 = fechado). */
  openMinutes: number
  /** Minutos do expediente tomados por compromissos ou bloqueios. */
  busyMinutes: number
  /** DEC-260: expediente que ainda não passou (minutos); opcional para respostas antigas. */
  openMinutesAhead?: number
  /** DEC-260: desse expediente, minutos ocupados. */
  busyMinutesAhead?: number
  windows: AgendaInterval[]
  /** Blocos livres daqui para a frente (grade de 15 min). */
  free: AgendaInterval[]
  blocks: Array<AgendaInterval & { id: string; reason: string; scope: 'professional' | 'clinic' }>
}

export type AgendaProfessionalAvailability = {
  professionalId: string
  professionalName: string
  days: AgendaDayAvailability[]
}

/** Resumo do Início (TEL-14 / DEC-240); espelha `src/clinic/home/summary.ts`. */
export type HomeQueueItem =
  | {
      kind: 'unassigned'
      key: string
      conversationId: string
      contactLabel: string
      since: number
      waitAlertAt: number | null
      needsPerson: boolean
      assignmentVersion: number
    }
  | {
      kind: 'pix'
      key: string
      chargeId: string
      conversationId: string | null
      contactLabel: string
      amountCents: number
      startsAt: number | null
      expiresAt: number | null
    }
  | {
      kind: 'presence'
      key: string
      appointmentId: string
      contactLabel: string
      startsAt: number
      deadlineAt: number | null
    }
  | {
      /** DEC-372 (1): marcação de hoje já começada, sem «Chegou» nem «Não veio». */
      kind: 'attendance'
      key: string
      appointmentId: string
      contactLabel: string
      startsAt: number
    }
  | {
      kind: 'mine'
      key: 'mine'
      count: number
      since: number | null
      single: { conversationId: string; contactLabel: string } | null
    }

export type HomeSummary = {
  timezone: string
  today: string
  weekStart: string
  needsYou: {
    pendingPix: number
    /** O sinal que vence primeiro. */
    nextPix: { contactLabel: string; amountCents: number; startsAt: number | null; expiresAt: number | null } | null
    presenceAwaiting: number
    /** A presença com o prazo mais próximo. */
    nextPresence: { contactLabel: string; startsAt: number; deadlineAt: number | null } | null
    /** Fila única (DEC-271(a)): uma linha por pessoa, as mais urgentes primeiro. */
    queue?: HomeQueueItem[]
    /** Tudo o que precisa de alguém, também o que não cabe na fila. */
    total?: number
    /** Parte do `total` que não é conversa (Pix e presença): selo do Início (DEC-306). */
    nonConversationTotal?: number
    /** Conversas «Precisa de alguém», o mesmo número da faixa e do separador (DEC-156). */
    needsPersonCount?: number
  }
  assistantToday: {
    conversationsAnswered: number
    webBookings: number
    /** Conversas que a assistente atende agora; null com a IA desligada. */
    handlingNow: number | null
  }
  /** DEC-338 (1): `signalsPaidCents` é `null` para quem não é a responsável. */
  week: { signalsPaidCount: number; signalsPaidCents: number | null; noShows: number }
  clinic: {
    whatsapp: 'disconnected' | 'connected' | 'interrupted'
    pix: 'disconnected' | 'connected' | 'revoked'
    presenceAskEnabled: boolean
  }
  /** DEC-326 (3): sinais Pix pagos hoje; `null` para quem não é a responsável; ausente em servidor antigo. */
  todayPix?: { signalsPaidCount: number | null; signalsPaidCents: number | null }
  /** DEC-286: tendências em janelas de sete dias. Ausente em servidor antigo. */
  indicators?: HomeIndicators
}

/** Uma janela de sete dias dos indicadores do Início (DEC-286). */
export type HomeTrendWindow = {
  /** Primeiro dia civil da janela (AAAA-MM-DD). */
  startsOn: string
  arrived: number
  noShows: number
  /** Horários que já terminaram sem registro de presença. */
  unrecorded: number
  /** `null` para quem não é a responsável. */
  revenueCents: number | null
  arrivedWithoutPrice: number | null
  signalsPaidCents: number | null
  /** DEC-326 (6)(iv): ocupação dos dias fechados da janela (%); ausente em servidor antigo. */
  occupancyPct?: number | null
  /** DEC-326 (6)(vi): comparências com valor cobrado registrado; `null` sem dinheiro. */
  arrivedCharged?: number | null
}

export type HomeIndicators = {
  /** Da mais antiga para a atual; a última termina hoje. */
  windows: HomeTrendWindow[]
  baselineReady: boolean
  assistantDaily: Array<{ date: string; conversationsAnswered: number }>
}

/** DEC-248(2) — novidades da agenda por membro. */
export type AgendaNoveltyItem = {
  appointmentId: string
  kind: 'booked' | 'rescheduled' | 'cancelled'
  occurredAt: number
  startsAt: number
  previousStartsAt: number | null
  contactLabel: string | null
  serviceName: string | null
}
export type AgendaNoveltiesResponse = { count: number; items: AgendaNoveltyItem[] }

export type AgendaViewResponse = {
  tenantId: string
  timezone: string
  view: 'day' | 'week' | 'month'
  date: string
  rangeStartsAt: number
  rangeEndsAt: number
  asOf: number
  appointments: AgendaAppointmentItem[]
  /** Reservas por bloco activas (faixa «hora a definir»). */
  holds?: ScheduleHold[]
  /** Expediente, livres e bloqueios por profissional; ausente em respostas antigas. */
  availability?: AgendaProfessionalAvailability[]
  /** DEC-236: Pix de sinal por pagar com horário no intervalo; não reserva. Sem valor. */
  pendingPix?: AgendaPendingPix[]
  /**
   * DEC-372 (1): «Precisa de você» — a mesma lista que o Início conta (`src/clinic/scheduling/waits.ts`),
   * relativa a agora e não ao intervalo pedido. Ausente em respostas antigas e na vista da profissional.
   */
  waits?: AgendaWait[]
}

/** Espelha `AgendaWait` do servidor, sem o valor do Pix. */
export type AgendaWait =
  | {
      kind: 'attendance'
      key: string
      appointmentId: string
      contactLabel: string
      conversationId: string | null
      professionalId: string
      startsAt: number
    }
  | {
      kind: 'pix'
      key: string
      chargeId: string
      contactLabel: string
      conversationId: string | null
      professionalId: string | null
      startsAt: number | null
      expiresAt: number | null
    }
  | {
      kind: 'presence'
      key: string
      appointmentId: string
      contactLabel: string
      conversationId: string | null
      professionalId: string
      startsAt: number
      deadlineAt: number | null
    }

export type AgendaPendingPix = {
  id: string
  contactLabel: string
  conversationId: string | null
  professionalId: string
  roomResourceId: string | null
  startsAt: number
  endsAt: number
  expiresAt: number | null
}

export type ScheduleHoldStatus = 'active' | 'resolved' | 'expired' | 'cancelled'

export type ScheduleHold = {
  id: string
  status: ScheduleHoldStatus
  opportunityId: string | null
  conversationId: string
  contactId: string
  contactName: string | null
  serviceId: string
  serviceName: string
  professionalId: string
  professionalName: string
  durationMinutes: number
  windowStartsAt: number
  windowEndsAt: number
  confirmBy: number | null
  appointmentId: string | null
  responsibleClerkUserId: string | null
  responsibleDisplayName: string | null
  createdAt: number
  updatedAt: number
  resolvedAt: number | null
  expiredAt: number | null
  cancelledAt: number | null
  alertDismissedAt: number | null
}


export type AppointmentReasonOption = { code: string; label: string }

export type AppointmentDetailResponse = {
  id: string
  tenantId: string
  serviceId: string
  serviceName: string
  professionalId: string
  professionalName: string
  roomResourceId: string | null
  roomResourceName: string | null
  startsAt: number
  endsAt: number
  occupiesUntil: number | null
  defaultDurationMinutes?: number | null
  appliedDurationMinutes?: number | null
  status: 'confirmed' | 'cancelled'
  contactLabel: string | null
  contactId: string | null
  conversationId: string | null
  opportunityId: string | null
  version: number
  updatedAt: number | null
  confirmedBy: string | null
  confirmedAt: number | null
  changeReason: string | null
  cancelledBy: string | null
  cancelledAt: number | null
  /** DEC-205: chegou / não veio. */
  attendance?: 'arrived' | 'no_show' | null
  /** DEC-326 (6)(vi): valor cobrado em centavos; só vem para a responsável. */
  chargedCents?: number | null
  createdAt: number
  /** DEC-234: confirmação de presença pelo WhatsApp. */
  presence?: AppointmentPresence | null
  events: Array<{
    id: string
    operation: 'confirmed' | 'cancelled' | 'rescheduled'
    actorId: string | null
    reason: string | null
    previousJson: string | null
    newJson: string | null
    occurredAt: number
  }>
  zones?: Array<{
    zoneId: string | null
    name: string
    audience: string
    durationMinutes: number
    priceCents: number | null
  }>
}

export type WhatsappSignupPurpose = 'connect' | 'reconnect' | 'replace'

/** DEC-332: contagem do Tredane das mensagens do mês, no fuso da clínica. */
export type WhatsappMonthUsage = {
  /** AAAA-MM */
  month: string
  /** AAAA-MM-DD */
  today: string
  /** Respostas (mensagens de serviço) aceites pela Meta no mês. */
  replies: number
  /** Modelos (avisos automáticos) aceites pela Meta no mês. */
  templates: number
  freeServiceMessages: number
  /** DEC-332 (viii): a Meta recusou por pagamento (131042) e nada foi entregue depois. */
  paymentBlocked: boolean
  /** Respostas do mês recusadas com 131042. */
  undeliveredReplies: number
}

export type WhatsappConnection = {
  status: 'disconnected' | 'connected' | 'interrupted'
  phoneNumberId: string | null
  wabaId: string | null
  displayPhone: string | null
  displayName: string | null
  connectedAt: number | null
  connectedByClerkUserId: string | null
  interruptedAt: number | null
  interruptReason: string | null
  lastInboundAt: number | null
  messageTemplates: Array<{ name: string; status: string }>
  history: Array<{
    id: string
    action: string
    actorClerkUserId: string | null
    phoneNumberId: string | null
    occurredAt: number
    detail: Record<string, unknown> | null
  }>
  metaMode: 'synthetic' | 'live'
}

export type WhatsappSignupSession = {
  sessionId: string
  state: string
  purpose: WhatsappSignupPurpose
  expiresAt: number
  metaMode: 'synthetic' | 'live'
  metaAppId: string | null
  metaConfigId: string | null
  graphApiVersion: string
}

export type WhatsappCompleteBody = {
  state: string
  code: string
  phoneNumberId: string
  wabaId: string
  displayPhone?: string | null
  displayName?: string | null
}

export type PanelApi = ReturnType<typeof createPanelApi>
