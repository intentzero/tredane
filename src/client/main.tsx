import { StrictMode, lazy, Suspense, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { resolveProvaRoute } from './prova/routes'
import { resolveRootRedirect } from './panel/routes'
import { isAdminPath } from './admin/routes'
import { isClientWebPath } from './clientweb/routes'
import './styles.css'
import { initTheme } from './panel/theme'
import { OpeningOverlay, settleOpening, useOpeningHold } from './ui/opening'

initTheme()

const root = document.getElementById('root')
if (!root) throw new Error('Root element not found')

const pathname = window.location.pathname
const provaRoute = resolveProvaRoute(pathname)
// DEC-380: o Platform Admin fica na densidade compacta (DEC-081); o resto cresce no desktop.
if (isAdminPath(pathname)) document.documentElement.dataset.density = 'compact'
const rootRedirect = resolveRootRedirect(pathname)
if (rootRedirect) window.location.replace(rootRedirect)

const ProvaApp = lazy(async () => {
  await import('./ui/panel.css')
  const mod = await import('./prova/ProvaApp')
  return { default: mod.ProvaApp }
})

const AdminApp = lazy(async () => {
  await import('./ui/panel.css')
  const mod = await import('./admin/AdminApp')
  return { default: mod.AdminApp }
})

// Página pública do cliente (DEC-196): sem Clerk nem painel.
const ClientWebApp = lazy(async () => {
  await import('./ui/tokens.css')
  await import('./ui/fonts.css')
  const mod = await import('./clientweb/ClientWebApp')
  return { default: mod.ClientWebApp }
})

const PanelApp = lazy(async () => {
  await import('./ui/panel.css')
  const mod = await import('./panel/PanelApp')
  return { default: mod.PanelApp }
})

/** DEC-316: enquanto o código da área chega, a abertura do `index.html` fica por cima. */
function BootHold() {
  useOpeningHold()
  return null
}

function Settle() {
  useEffect(() => settleOpening(), [])
  return null
}

createRoot(root).render(
  <StrictMode>
    <Settle />
    <OpeningOverlay />
    <Suspense fallback={<BootHold />}>
      {provaRoute ? (
        <div className="panel-root">
          <ProvaApp route={provaRoute} />
        </div>
      ) : rootRedirect ? null : isClientWebPath(pathname) ? (
        <ClientWebApp />
      ) : isAdminPath(pathname) ? (
        <AdminApp />
      ) : (
        <PanelApp />
      )}
    </Suspense>
  </StrictMode>,
)
