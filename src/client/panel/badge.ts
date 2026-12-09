/**
 * Badge do ícone da app (Badging API). iOS 16.4+: só PWA instalada com
 * permissão de notificações; noutros casos é no-op (feature-detect).
 * Conta conversas dual-unread (DEC-160: humano + IA) — nunca conteúdo.
 */
type BadgeNavigator = {
  setAppBadge?: (n?: number) => Promise<void>
  clearAppBadge?: () => Promise<void>
}

export function applyAppBadge(count: number, nav?: BadgeNavigator): void {
  const n: BadgeNavigator | undefined =
    nav ?? (typeof navigator !== 'undefined' ? (navigator as unknown as BadgeNavigator) : undefined)
  if (!n || !Number.isFinite(count)) return
  try {
    if (count > 0 && typeof n.setAppBadge === 'function') {
      void n.setAppBadge(Math.floor(count)).catch(() => undefined)
    } else if (count <= 0 && typeof n.clearAppBadge === 'function') {
      void n.clearAppBadge().catch(() => undefined)
    }
  } catch {
    /* sem suporte */
  }
}

/**
 * DEC-248(2): o ícone soma o que pede atenção — conversas (máx. de não lidas e
 * «Precisa de alguém») e novidades da agenda deste membro. Cada parte atualiza
 * só o seu valor; o ícone mostra a soma.
 */
export type AppBadgePart = 'inbox' | 'agenda'
const parts: Record<AppBadgePart, number> = { inbox: 0, agenda: 0 }

export function setAppBadgePart(part: AppBadgePart, count: number, nav?: BadgeNavigator): void {
  parts[part] = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  applyAppBadge(parts.inbox + parts.agenda, nav)
}
