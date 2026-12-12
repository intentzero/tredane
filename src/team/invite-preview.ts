/**
 * Leitura pública e mínima de um convite pelo token (DEC-283, **Confirmado**).
 *
 * Serve só para o Entrar e o Criar conta avisarem para que e-mail o convite foi enviado,
 * antes de a pessoa pedir o código com outro e-mail (teste em staging, 12/12/2026).
 *
 * Regras (o token é o segredo):
 * - devolve só o e-mail **mascarado** (`maskInviteEmail`), nunca a clínica, o papel, o prazo
 *   nem o estado do convite;
 * - token inválido, expirado, já usado ou cancelado recebem a mesma resposta (`email: null`);
 * - o token não entra em logs nem na URL (vai no corpo do POST); a consulta é pelo hash.
 */
import type { AdminDb } from '../db/admin/store'
import { hashToken } from '../db/tokens'

/** Casas fixas no meio: o comprimento real do e-mail não transparece. */
const MASK = '•••'

/**
 * `paulo+convite-1212@lucimark.com` → `pa•••2@lucimark.com`.
 * Mostra as duas primeiras e a última letra do nome e o domínio inteiro (o domínio diz
 * em que conta procurar; as pontas bastam para distinguir `paulo@` de `paulo+convite@`).
 * Nomes curtos mostram menos: 1–3 letras → só a primeira.
 */
export function maskInviteEmail(normalizedEmail: string): string | null {
  const at = normalizedEmail.lastIndexOf('@')
  if (at <= 0 || at === normalizedEmail.length - 1) return null
  const local = normalizedEmail.slice(0, at)
  const domain = normalizedEmail.slice(at + 1)
  if (local.length <= 3) return `${local[0]}${MASK}@${domain}`
  return `${local.slice(0, 2)}${MASK}${local.slice(-1)}@${domain}`
}

type PreviewRow = { normalized_email: string; status: string; expires_at: number }

const PREVIEW_SQL = `SELECT normalized_email, status, expires_at
  FROM tenant_invitations WHERE token_hash = ?`

function toMasked(row: PreviewRow | null | undefined, now: number): string | null {
  if (!row || row.status !== 'pending' || now >= row.expires_at) return null
  return maskInviteEmail(row.normalized_email)
}

export async function previewInviteEmail(
  db: AdminDb,
  rawToken: string,
  now: number,
): Promise<string | null> {
  const row = db.get<PreviewRow>(PREVIEW_SQL, await hashToken(rawToken))
  return toMasked(row, now)
}

export async function d1PreviewInviteEmail(
  db: D1Database,
  rawToken: string,
  now: number,
): Promise<string | null> {
  const row = await db.prepare(PREVIEW_SQL).bind(await hashToken(rawToken)).first<PreviewRow>()
  return toMasked(row, now)
}
