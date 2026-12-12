/** Sessão por aba: synthetic Bearer e clínica ativa em sessionStorage (#22). */

const SYNTH_USER_KEY = 'tredane.synthUserId'
const ACTIVE_TENANT_KEY = 'tredane.activeTenantId'
/** Token de aceite pós-login. Nunca logar nem mostrar o valor completo. */
const PENDING_INVITE_TOKEN_KEY = 'tredane.pendingInviteToken'
/**
 * Retorno OAuth MCP (`/authorize?…`) após login Clerk.
 * Sem isto, forceRedirect do painel manda para /clinicas e o Cursor fica Declined.
 */
const PENDING_OAUTH_AUTHORIZE_KEY = 'tredane.pendingOauthAuthorize'

export function readSynthUserId(): string | null {
  try {
    return sessionStorage.getItem(SYNTH_USER_KEY)
  } catch {
    return null
  }
}

export function writeSynthUserId(userId: string | null): void {
  try {
    if (userId) sessionStorage.setItem(SYNTH_USER_KEY, userId)
    else sessionStorage.removeItem(SYNTH_USER_KEY)
  } catch {
    /* private mode */
  }
}

export function synthBearer(userId: string): string {
  return `synth:${userId}`
}

export function readActiveTenantId(): string | null {
  try {
    return sessionStorage.getItem(ACTIVE_TENANT_KEY)
  } catch {
    return null
  }
}

export function writeActiveTenantId(tenantId: string | null): void {
  try {
    if (tenantId) sessionStorage.setItem(ACTIVE_TENANT_KEY, tenantId)
    else sessionStorage.removeItem(ACTIVE_TENANT_KEY)
  } catch {
    /* private mode */
  }
}

const LAST_TENANT_KEY = 'tredane.lastTenantId'
const PICKING_KEY = 'tredane.pickingClinic'

/**
 * Última clínica aberta neste aparelho (localStorage, sobrevive a fechar o app).
 * Só guarda o identificador: ao reabrir, o vínculo é sempre revalidado no servidor
 * (DEC-017) e o id só vale se estiver na lista de clínicas da pessoa logada.
 */
export function readLastTenantId(): string | null {
  try {
    return localStorage.getItem(LAST_TENANT_KEY)
  } catch {
    return null
  }
}

export function writeLastTenantId(tenantId: string | null): void {
  try {
    if (tenantId) localStorage.setItem(LAST_TENANT_KEY, tenantId)
    else localStorage.removeItem(LAST_TENANT_KEY)
  } catch {
    /* private mode */
  }
}

/** A pessoa tocou em «Trocar clínica»: o seletor não pode reabrir a última sozinho. */
export function markPickingClinic(): void {
  try {
    sessionStorage.setItem(PICKING_KEY, '1')
  } catch {
    /* private mode */
  }
}

export function isPickingClinic(): boolean {
  try {
    return sessionStorage.getItem(PICKING_KEY) === '1'
  } catch {
    return false
  }
}

export function clearPickingClinic(): void {
  try {
    sessionStorage.removeItem(PICKING_KEY)
  } catch {
    /* private mode */
  }
}

export function readPendingInviteToken(): string | null {
  try {
    return sessionStorage.getItem(PENDING_INVITE_TOKEN_KEY)
  } catch {
    return null
  }
}

export function writePendingInviteToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(PENDING_INVITE_TOKEN_KEY, token)
    else sessionStorage.removeItem(PENDING_INVITE_TOKEN_KEY)
  } catch {
    /* private mode */
  }
}

export function clearPendingInviteToken(): void {
  writePendingInviteToken(null)
}

const AUTH_EMAIL_HINT_KEY = 'tredane.authEmailHint'
const AUTH_EMAIL_OTHER_OK_KEY = 'tredane.authEmailOtherOk'

/**
 * E-mail já digitado, levado entre Entrar e Criar conta quando o convite segue de uma
 * tela à outra (DEC-280). Lê uma vez e apaga. `otherEmailConfirmed`: a pessoa já disse
 * «mesmo assim» a este e-mail, que não é o do convite (DEC-283); a outra tela não avisa de novo.
 */
export function writeAuthEmailHint(email: string, opts: { otherEmailConfirmed?: boolean } = {}): void {
  try {
    sessionStorage.setItem(AUTH_EMAIL_HINT_KEY, email)
    if (opts.otherEmailConfirmed) sessionStorage.setItem(AUTH_EMAIL_OTHER_OK_KEY, '1')
    else sessionStorage.removeItem(AUTH_EMAIL_OTHER_OK_KEY)
  } catch {
    /* private mode */
  }
}

/** O e-mail levado entre as telas e se a pessoa já confirmou que não é o do convite. */
export function takeAuthEmailHintWithConfirmation(): {
  email: string | null
  otherEmailConfirmed: boolean
} {
  try {
    const email = sessionStorage.getItem(AUTH_EMAIL_HINT_KEY)
    const ok = sessionStorage.getItem(AUTH_EMAIL_OTHER_OK_KEY) === '1'
    sessionStorage.removeItem(AUTH_EMAIL_HINT_KEY)
    sessionStorage.removeItem(AUTH_EMAIL_OTHER_OK_KEY)
    return { email, otherEmailConfirmed: Boolean(email) && ok }
  } catch {
    return { email: null, otherEmailConfirmed: false }
  }
}

export function takeAuthEmailHint(): string | null {
  return takeAuthEmailHintWithConfirmation().email
}

/**
 * Só caminhos relativos `/authorize` ou `/authorize?…` (mesmo origin).
 * Recusa open redirects (`//`, esquemas, outros paths).
 */
export function sanitizeOAuthAuthorizeReturn(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > 4096) return null
  if (trimmed.startsWith('//') || trimmed.includes('://')) return null
  if (/[\r\n\0]/.test(trimmed)) return null
  if (trimmed !== '/authorize' && !trimmed.startsWith('/authorize?')) return null
  return trimmed
}

export function readPendingOAuthAuthorize(): string | null {
  try {
    return sanitizeOAuthAuthorizeReturn(
      sessionStorage.getItem(PENDING_OAUTH_AUTHORIZE_KEY),
    )
  } catch {
    return null
  }
}

export function writePendingOAuthAuthorize(pathWithQuery: string | null): void {
  try {
    const safe = sanitizeOAuthAuthorizeReturn(pathWithQuery)
    if (safe) sessionStorage.setItem(PENDING_OAUTH_AUTHORIZE_KEY, safe)
    else sessionStorage.removeItem(PENDING_OAUTH_AUTHORIZE_KEY)
  } catch {
    /* private mode */
  }
}

export function clearPendingOAuthAuthorize(): void {
  writePendingOAuthAuthorize(null)
}

/**
 * Lê `?return_to=` de `/entrar` (link da página de login do /authorize),
 * guarda na sessão e devolve o caminho seguro. Convite continua a ter prioridade
 * no redirect pós-login.
 */
export function captureOAuthReturnFromLocation(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '',
  search = typeof window !== 'undefined' ? window.location.search : '',
): string | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path !== '/entrar' && !path.startsWith('/entrar/')) {
    return readPendingOAuthAuthorize()
  }

  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const fromUrl = sanitizeOAuthAuthorizeReturn(q.get('return_to'))
  if (fromUrl) {
    writePendingOAuthAuthorize(fromUrl)
    return fromUrl
  }
  return readPendingOAuthAuthorize()
}

/**
 * Lê `?token=` do link de e-mail, guarda na sessão e tira o token da barra de
 * endereço. Devolve o token (URL ou sessão). Nunca logar o valor.
 */
export function captureInviteTokenFromLocation(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '',
  search = typeof window !== 'undefined' ? window.location.search : '',
): string | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path !== '/invite/accept') return readPendingInviteToken()

  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const fromUrl = q.get('token')?.trim() || null
  if (fromUrl) {
    writePendingInviteToken(fromUrl)
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const next = '/invite/accept'
      if (`${window.location.pathname}${window.location.search}` !== next) {
        window.history.replaceState(null, '', next)
      }
    }
    return fromUrl
  }
  return readPendingInviteToken()
}

/** Personas sintéticas fictícias alinhadas a db/seed.sql — só development. */
export const SYNTH_PERSONAS = [
  {
    clerkUserId: 'user_synth_multi',
    label: 'Renata (multi-clínica)',
    detail: 'Owner em Aurora · Atendente em Horizonte',
  },
  {
    clerkUserId: 'user_synth_owner_a',
    label: 'Bruno (responsável Aurora)',
    detail: 'Owner · Clínica Aurora (fictícia)',
  },
  {
    clerkUserId: 'user_synth_attendant_a',
    label: 'Carla (atendente Aurora)',
    detail: 'Atendente · sem aba Clínica',
  },
  {
    clerkUserId: 'user_synth_owner_b',
    label: 'Diego (responsável Horizonte)',
    detail: 'Owner · Estúdio Horizonte (fictício)',
  },
  {
    clerkUserId: 'user_synth_invitee',
    label: 'Elena (convite pendente)',
    detail: 'Sem clínica · e-mail invitee@example.test',
  },
  {
    clerkUserId: 'user_synth_no_access',
    label: 'Sem membership',
    detail: 'Login ok · nenhuma clínica (REQ-005)',
  },
] as const
