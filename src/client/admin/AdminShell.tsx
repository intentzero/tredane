import { Activity, Building2, CircleDollarSign, LayoutDashboard, LifeBuoy, Search, Smile, Sparkles, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ClinicJump, useJumpShortcut } from './ClinicJump'
import { environmentLabel } from './format'
import { useNavCounts } from './useNavCounts'
import { SignOutButton } from '../panel/auth/ClerkBridge'
import { ADMIN_AREAS, navigateAdmin, resolveAdminRoute, type AdminArea, type AdminRoute } from './routes'
import { AdminNotFound } from './AdminStates'
import { ClinicaDetalhe } from './clinicas/ClinicaDetalhe'
import { ClinicasList } from './clinicas/ClinicasList'
import { NovaClinica } from './clinicas/NovaClinica'
import { SaudeGlobal } from './saude/SaudeGlobal'
import { VisaoGeral } from './saude/VisaoGeral'
import { QualidadeIA } from './qualidade/QualidadeIA'
import { AvaliacoesClientes } from './avaliacoes/AvaliacoesClientes'
import { SuporteGlobal } from './suporte/SuporteGlobal'
import { CustosGlobal } from './custos/CustosGlobal'
import { PrecosCambio } from './custos/PrecosCambio'
import { CustosAgora } from './custos/CustosAgora'

const ICONS: Record<AdminArea, LucideIcon> = {
  'visao-geral': LayoutDashboard,
  clinicas: Building2,
  suporte: LifeBuoy,
  saude: Activity,
  'qualidade-ia': Sparkles,
  avaliacoes: Smile,
  custos: CircleDollarSign,
}

function useAdminRoute(): AdminRoute {
  const [route, setRoute] = useState<AdminRoute>(
    () => resolveAdminRoute(window.location.pathname) ?? { kind: 'not-found' },
  )
  useEffect(() => {
    const onPop = () =>
      setRoute(resolveAdminRoute(window.location.pathname) ?? { kind: 'not-found' })
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return route
}

export default function AdminShell() {
  const route = useAdminRoute()
  const [jumpOpen, setJumpOpen] = useState(false)
  useJumpShortcut(setJumpOpen)
  const navCounts = useNavCounts()
  const env = environmentLabel(window.location.hostname)
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
  const current: AdminArea | null =
    route.kind === 'area'
      ? route.area
      : route.kind === 'clinica' || route.kind === 'clinica-nova'
        ? 'clinicas'
        : route.kind === 'custos-precos' || route.kind === 'custos-agora'
          ? 'custos'
          : null

  return (
    <div className="admin-shell">
      <nav className="admin-nav" aria-label="Platform Admin">
        <div className="admin-brand">
          <span className="admin-brand-mark" aria-hidden="true">T</span>
          <span className="admin-brand-text">
            <strong>Tredane</strong>
            <span>Platform Admin</span>
          </span>
        </div>
        {env ? (
          <span className="admin-env" title="Este não é o ambiente de produção">
            <i aria-hidden="true" />
            {env}
          </span>
        ) : null}
        <button type="button" className="admin-jump-btn" onClick={() => setJumpOpen(true)} aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}>
          <Search aria-hidden="true" size={16} strokeWidth={2} />
          <span>Ir para clínica…</span>
          <kbd aria-hidden="true">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        <ul className="admin-nav-list">
          {ADMIN_AREAS.map(({ area, label, href }) => {
            const Icon = ICONS[area]
            const count = navCounts && area in navCounts ? navCounts[area as keyof typeof navCounts] : 0
            return (
              <li key={area}>
                <a
                  href={href}
                  aria-current={current === area ? 'page' : undefined}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                    e.preventDefault()
                    navigateAdmin(href)
                  }}
                >
                  <span className="admin-nav-icon">
                    <Icon aria-hidden="true" size={20} strokeWidth={2} />
                    {count > 0 ? (
                      <b className="admin-nav-count" aria-hidden="true">{count > 99 ? '99+' : count}</b>
                    ) : null}
                  </span>
                  {label}
                  {count > 0 ? (
                    <span className="admin-visually-hidden">
                      {`, ${count} ${count === 1 ? 'pede' : 'pedem'} ação`}
                    </span>
                  ) : null}
                </a>
              </li>
            )
          })}
        </ul>
        <div className="admin-nav-foot">
          <span>Operador Tredane</span>
          <span className="admin-nav-note">superadmin · sem acesso a conversas</span>
          <SignOutButton />
        </div>
      </nav>
      <main className="admin-main">
        {route.kind === 'not-found' ? (
          <AdminNotFound />
        ) : route.kind === 'clinica-nova' ? (
          <NovaClinica />
        ) : route.kind === 'custos-precos' ? (
          <PrecosCambio />
        ) : route.kind === 'custos-agora' ? (
          <CustosAgora />
        ) : route.kind === 'clinica' ? (
          <ClinicaDetalhe key={route.tenantId} tenantId={route.tenantId} tab={route.tab} />
        ) : route.area === 'clinicas' ? (
          <ClinicasList />
        ) : route.area === 'visao-geral' ? (
          <VisaoGeral />
        ) : route.area === 'saude' ? (
          <SaudeGlobal />
        ) : route.area === 'suporte' ? (
          <SuporteGlobal />
        ) : route.area === 'avaliacoes' ? (
          <AvaliacoesClientes />
        ) : route.area === 'custos' ? (
          <CustosGlobal />
        ) : (
          <QualidadeIA />
        )}
      </main>
      <ClinicJump open={jumpOpen} onOpenChange={setJumpOpen} />
    </div>
  )
}
