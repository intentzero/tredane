import { useEffect, useState } from 'react'
import { AuthProvider, useAuthSession } from './auth/AuthContext'
import { AuthModeGate, LoginScreen, SignUpScreen } from './auth/ClerkBridge'
import {
  captureInviteTokenFromLocation,
  captureOAuthReturnFromLocation,
  clearPendingOAuthAuthorize,
  readPendingInviteToken,
  readPendingOAuthAuthorize,
} from './auth/session'
import { AcceptInviteScreen } from './screens/AcceptInviteScreen'
import { ClinicSelector } from './screens/ClinicSelector'
import { ClinicArea } from './screens/clinic/ClinicArea'
import { usePanelDocumentTitle } from './shell/documentTitle'
import { ConversasArea } from './screens/inbox/ConversasArea'
import { AcompanhamentoArea } from './screens/acompanhamento/AcompanhamentoArea'
import { AgendaArea } from './screens/agenda/AgendaArea'
import { ClientesArea } from './screens/clientes/ClientesArea'
import { AvisosScreen } from './screens/AvisosScreen'
import { InicioScreen } from './screens/inicio/InicioScreen'
import { PanelShell } from './shell/PanelShell'
import { KeptAreas, type ShellAreaRoute } from './shell/KeptAreas'
import { SupportView } from './support/SupportView'
import { ErrorState, NotFoundState } from './states/StatusScreens'
import { AppLoading } from './ui/AuthAtmosphere'
import { activeTenantIdOf, TenantProvider, useTenant } from './tenant/TenantContext'
import { captureInstallPrompt, registerServiceWorker } from './pwa'
import { takeAdminReturn } from '../admin/routes'
import {
  fallbackPanelRoute,
  navigatePanel,
  resolvePanelRoute,
  type PanelRoute,
} from './routes'

function usePanelPath(): PanelRoute | null {
  const [route, setRoute] = useState<PanelRoute | null>(() =>
    resolvePanelRoute(window.location.pathname, window.location.search),
  )
  useEffect(() => {
    const onPop = () =>
      setRoute(resolvePanelRoute(window.location.pathname, window.location.search))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return route
}

function PanelRouter() {
  const route = usePanelPath()
  const { signedIn, status, authResolved, api } = useAuthSession()
  const { selectTenant, active, generation } = useTenant()
  // O título do separador sai daqui, da rota, para todas as telas (`shell/documentTitle.ts`).
  usePanelDocumentTitle(
    route,
    route?.kind === 'area' && active.phase === 'ready' && active.context.tenantId === route.tenantId
      ? active.context.name
      : null,
  )
  const role = active.phase === 'ready' ? active.context.role : ''
  // Clerk que não responde (sem rede, script bloqueado) não pode deixar a tela em «Abrindo…» para sempre.
  const [authSlow, setAuthSlow] = useState(false)
  useEffect(() => {
    if (authResolved) {
      setAuthSlow(false)
      return
    }
    const id = window.setTimeout(() => setAuthSlow(true), 10_000)
    return () => window.clearTimeout(id)
  }, [authResolved])

  useEffect(() => {
    if (status.phase !== 'ready') return
    if (!authResolved) return
    if (!route) return

    // Link do e-mail: guarda o token e manda para Entrar — DEC-021, DEC-280. O e-mail
    // decide: com conta, recebe o código; sem conta, o Entrar segue ao cadastro.
    if (route.kind === 'invite-accept') {
      captureInviteTokenFromLocation()
      if (!signedIn) {
        navigatePanel({ kind: 'entrar' }, true)
        return
      }
    }

    // OAuth MCP: captura return_to=/authorize?… enquanto ainda em /entrar (Clerk path routing).
    if (route.kind === 'entrar' || route.kind === 'cadastro') {
      captureOAuthReturnFromLocation()
    }

    if (!signedIn && route.kind !== 'entrar' && route.kind !== 'cadastro') {
      navigatePanel({ kind: 'entrar' }, true)
      return
    }

    // Após login/cadastro (Clerk forceRedirect / synthetic), retoma o aceite se houver token.
    // OAuth: retoma /authorize (navegação completa) antes de /clinicas — senão Declined.
    if (
      signedIn
      && (route.kind === 'entrar' || route.kind === 'cadastro' || route.kind === 'clinicas')
    ) {
      if (readPendingInviteToken()) {
        navigatePanel({ kind: 'invite-accept' }, true)
        return
      }
      const oauthReturn = readPendingOAuthAuthorize()
      if (oauthReturn) {
        clearPendingOAuthAuthorize()
        window.location.assign(oauthReturn)
        return
      }
      // Platform Admin (#828): sessão expirada em /admin volta a /admin depois do login.
      const adminReturn = takeAdminReturn()
      if (adminReturn) {
        window.location.assign(adminReturn)
        return
      }
      if (route.kind === 'entrar' || route.kind === 'cadastro') {
        navigatePanel({ kind: 'clinicas' }, true)
      }
    }
  }, [signedIn, route, status.phase, authResolved])

  useEffect(() => {
    if (!route || route.kind !== 'area') return
    if (!signedIn) return
    // Uma vez por clínica do endereço: falha, sem acesso ou encerrada ficam na tela de estado.
    if (activeTenantIdOf(active) === route.tenantId) return
    void selectTenant(route.tenantId)
  }, [route, signedIn, active, selectTenant])

  if (!route) {
    return (
      <NotFoundState
        title="Esta página não existe"
        description="O endereço não leva a nenhuma tela do painel."
        actionLabel="Ir para o painel"
        onAction={() => navigatePanel(fallbackPanelRoute(window.location.pathname, signedIn))}
      />
    )
  }

  if (route.kind === 'entrar') {
    return <LoginScreen />
  }

  if (route.kind === 'cadastro') {
    return <SignUpScreen />
  }

  if (!authResolved) {
    if (authSlow) {
      return (
        <ErrorState
          title="Não foi possível abrir o painel"
          description="Verifique a internet e tente de novo."
          actionLabel="Tentar de novo"
          onAction={() => window.location.reload()}
        />
      )
    }
    return <AppLoading label="Abrindo o painel…" />
  }

  if (!signedIn) {
    return <AppLoading label="Abrindo a entrada…" />
  }

  if (route.kind === 'invite-accept') {
    return <AcceptInviteScreen />
  }

  if (route.kind === 'clinicas') {
    return <ClinicSelector />
  }

  // Sessão de suporte (ADR-0017): vista própria só de leitura; nenhuma área normal do painel é montada.
  if (active.phase === 'ready' && active.context.support && api) {
    return (
      <SupportView
        context={active.context as typeof active.context & { support: { sessionId: string; expiresAt: number } }}
        api={api}
      />
    )
  }

  if (route.area === 'avisos') {
    const clinicName =
      active.phase === 'ready' ? active.context.name : 'clínica'
    return (
      <PanelShell area="avisos" tenantId={route.tenantId} hideNav>
        <AvisosScreen tenantId={route.tenantId} clinicName={clinicName} />
      </PanelShell>
    )
  }

  return (
    <PanelShell
      area={route.area}
      tenantId={route.tenantId}
      immersiveOnPhone={route.area === 'conversas' && route.section === 'thread'}
      route={route}
    >
      <KeptAreas
        route={route}
        scope={`${route.tenantId}:${generation}:${role}`}
        allowed={(area) =>
          role === 'professional' ? area === 'agenda' : area !== 'clinica' || role === 'owner'
        }
        render={renderArea}
      />
    </PanelShell>
  )
}

/** Uma área do painel com a última rota que ela teve (ver `KeptAreas`). */
function renderArea(route: ShellAreaRoute) {
  switch (route.area) {
    case 'inicio':
      return <InicioScreen tenantId={route.tenantId} />
    case 'clinica':
      return (
        <ClinicArea
          tenantId={route.tenantId}
          section={route.section}
          entityId={route.entityId}
          part={route.part}
        />
      )
    case 'conversas':
      return (
        <ConversasArea
          tenantId={route.tenantId}
          section={route.section}
          conversationId={route.conversationId}
          contactId={route.contactId}
          filter={route.filter}
          fromOpportunityId={route.fromOpportunityId}
        />
      )
    case 'acompanhamento':
      return (
        <AcompanhamentoArea
          tenantId={route.tenantId}
          section={route.section}
          opportunityId={route.opportunityId}
        />
      )
    case 'clientes':
      return (
        <ClientesArea
          tenantId={route.tenantId}
          section={route.section}
          contactId={route.contactId}
          filter={route.filter}
        />
      )
    case 'agenda':
      return (
        <AgendaArea
          tenantId={route.tenantId}
          section={route.section}
          appointmentId={route.appointmentId}
          focusDate={route.date}
          fromWeek={route.fromWeek}
        />
      )
    case 'avisos':
      return null
  }
}

/**
 * Clinic App — login, seletor e navegação mobile first (#22).
 * Platform Admin permanece superfície separada.
 */
export function PanelApp() {
  useEffect(() => {
    void registerServiceWorker()
    const onBip = (e: Event) => captureInstallPrompt(e)
    window.addEventListener('beforeinstallprompt', onBip)
    return () => window.removeEventListener('beforeinstallprompt', onBip)
  }, [])

  return (
    <div className="panel-root">
      <AuthProvider>
        <AuthModeGate>
          <TenantProvider>
            <PanelRouter />
          </TenantProvider>
        </AuthModeGate>
      </AuthProvider>
    </div>
  )
}
