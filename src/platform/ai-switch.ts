/**
 * Rotas do interruptor de emergência do modelo (DEC-285, **Proposto**, fase 1), sem Hono:
 * recebem o D1 da plataforma e o corpo e devolvem o JSON. `src/platform/routes.ts` só verifica o
 * superadmin e liga estes handlers.
 */
import {
  AI_SWITCH_CACHE_MS,
  AI_SWITCH_PLATFORM_SCOPE,
  AiSwitchInputError,
  listAiSwitches,
  setAiSwitch,
  validateAiSwitchInput,
  type AiSwitchRow,
} from '../ai/switch'
import type { AsyncAdminDb } from '../db/admin/async-store'

type Result = { status: 200 | 400 | 404; body: Record<string, unknown> }
type Ctx = { actorClerkUserId: string; nowMs: number; newId: () => string }

const view = (row: AiSwitchRow | undefined) =>
  row
    ? { level: row.level, reason: row.reason, actorClerkUserId: row.actorClerkUserId, updatedAt: row.updatedAt }
    : { level: 'on' as const, reason: null, actorClerkUserId: null, updatedAt: null }

/** Estado da plataforma e das clínicas com linha gravada (desligadas ou religadas). */
export async function getAiSwitches(db: AsyncAdminDb): Promise<Result> {
  const rows = await listAiSwitches(db)
  return {
    status: 200,
    body: {
      platform: view(rows.find((r) => r.scope === AI_SWITCH_PLATFORM_SCOPE)),
      tenants: rows
        .filter((r) => r.scope !== AI_SWITCH_PLATFORM_SCOPE)
        .map((r) => ({ tenantId: r.scope, ...view(r) })),
      /** Até quando uma chamada já em curso num isolate quente ainda pode sair depois da mudança. */
      appliesWithinMs: AI_SWITCH_CACHE_MS,
    },
  }
}

/** `tenantId` nulo = plataforma inteira. */
export async function putAiSwitch(
  db: AsyncAdminDb,
  tenantId: string | null,
  body: unknown,
  ctx: Ctx,
): Promise<Result> {
  let input: ReturnType<typeof validateAiSwitchInput>
  try {
    input = validateAiSwitchInput(body)
  } catch (err) {
    if (err instanceof AiSwitchInputError) return { status: 400, body: { error: 'invalid_ai_switch', message: err.message } }
    throw err
  }
  if (tenantId != null) {
    const tenant = await db.get<{ id: string }>('SELECT id FROM tenants WHERE id = ?', tenantId)
    if (!tenant) return { status: 404, body: { error: 'tenant_not_found' } }
  }
  const out = await setAiSwitch(db, {
    scope: tenantId ?? AI_SWITCH_PLATFORM_SCOPE,
    level: input.level,
    reason: input.reason,
    actorClerkUserId: ctx.actorClerkUserId,
    nowMs: ctx.nowMs,
    newId: ctx.newId,
  })
  return { status: 200, body: { ...view(out.row), changed: out.changed, appliesWithinMs: AI_SWITCH_CACHE_MS } }
}
