import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/react'
import { ptBR } from '@clerk/localizations'
import { AccountMenu } from '../shell/AccountMenu'
import { useEffect, type ReactNode } from 'react'
import { useAuthSession, useClientConfig } from './AuthContext'
import {
  clerkProviderAppearance,
  clerkUserProfileAppearance,
} from './clerkAppearance'
import { ClerkLogin } from './ClerkLogin'
import { ClerkSignUp } from './ClerkSignUp'
import { SyntheticLogin } from './SyntheticLogin'
import { ErrorState } from '../states/StatusScreens'
import { AppLoading } from '../ui/AuthAtmosphere'
import { navigatePanel } from '../routes'

function ClerkSessionBridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth()
  const { bindClerkToken, setClerkSignedIn } = useAuthSession()

  useEffect(() => {
    bindClerkToken(async () => (await getToken()) ?? null)
    return () => bindClerkToken(null)
  }, [bindClerkToken, getToken])

  useEffect(() => {
    if (!isLoaded) return
    setClerkSignedIn(isSignedIn && userId ? userId : null)
  }, [isLoaded, isSignedIn, userId, setClerkSignedIn])

  return <>{children}</>
}

/** Envolve o painel: ClerkProvider quando AUTH_MODE=clerk; synthetic caso contrário. */
export function AuthModeGate({ children }: { children: ReactNode }) {
  const { status, authMode } = useAuthSession()
  const config = useClientConfig()

  if (status.phase === 'boot') {
    return <AppLoading label="Preparando autenticação…" />
  }
  if (status.phase === 'error') {
    return (
      <ErrorState
        title="Configuração indisponível"
        description={status.message}
        actionLabel="Recarregar"
        onAction={() => window.location.reload()}
      />
    )
  }

  if (authMode === 'clerk') {
    const pk = config?.clerkPublishableKey
    if (!pk) {
      return (
        <ErrorState
          title="Clerk não configurado"
          description="Defina CLERK_PUBLISHABLE_KEY e CLERK_SECRET_KEY no Worker e AUTH_MODE=clerk."
        />
      )
    }
    return (
      <ClerkProvider
        publishableKey={pk}
        afterSignOutUrl="/entrar"
        localization={ptBR}
        appearance={clerkProviderAppearance}
      >
        <ClerkSessionBridge>{children}</ClerkSessionBridge>
      </ClerkProvider>
    )
  }

  return <>{children}</>
}

export function LoginScreen() {
  const { authMode } = useAuthSession()
  if (authMode === 'clerk') return <ClerkLogin />
  return <SyntheticLogin />
}

/** Cadastro Clerk (DEC-021). Em synthetic reusa o seletor de personas. */
export function SignUpScreen() {
  const { authMode } = useAuthSession()
  if (authMode === 'clerk') return <ClerkSignUp />
  return <SyntheticLogin />
}

type AccountControlProps = {
  /** Posição do menu da conta (rail desktop abre para cima). */
  placement?: 'bottom end' | 'top' | 'top start' | 'top end'
  /** DEC-331: «Configurar a clínica» no menu da conta, só para a responsável. */
  onOpenClinic?: () => void
  /** DEC-338 (5): «Avisos» no menu da conta e o ponto âmbar com o push desligado. */
  onOpenAvisos?: () => void
  avisosOff?: boolean
  /** DEC-375 (6): nome e papel ao lado do avatar (fundo do menu lateral do desktop). */
  roleLabel?: string
}

function ClerkAccountControl({ placement, onOpenClinic, onOpenAvisos, avisosOff, roleLabel }: AccountControlProps) {
  const { signOut: clearLocal } = useAuthSession()
  const { signOut, openUserProfile } = useClerk()
  const { user } = useUser()
  return (
    <AccountMenu
      name={user?.fullName ?? user?.firstName ?? null}
      email={user?.primaryEmailAddress?.emailAddress ?? null}
      placement={placement}
      onOpenClinic={onOpenClinic}
      onOpenAvisos={onOpenAvisos}
      avisosOff={avisosOff}
      roleLabel={roleLabel}
      onOpenProfile={() => openUserProfile({ appearance: clerkUserProfileAppearance })}
      onSignOut={() => {
        void (async () => {
          await clearLocal()
          await signOut({ redirectUrl: '/entrar' })
        })()
      }}
    />
  )
}

function SyntheticAccountControl({ placement, onOpenClinic, onOpenAvisos, avisosOff, roleLabel }: AccountControlProps) {
  const { signOut } = useAuthSession()
  return (
    <AccountMenu
      placement={placement}
      onOpenClinic={onOpenClinic}
      onOpenAvisos={onOpenAvisos}
      avisosOff={avisosOff}
      roleLabel={roleLabel}
      onSignOut={() => {
        void signOut().then(() => navigatePanel({ kind: 'entrar' }, true))
      }}
    />
  )
}

/** Avatar com menu da conta (Sair dentro do menu). */
export function AccountControl(props: AccountControlProps = {}) {
  const { authMode } = useAuthSession()
  if (authMode === 'clerk') return <ClerkAccountControl {...props} />
  return <SyntheticAccountControl {...props} />
}

type SignOutProps = {
  /** Texto do botão; por defeito «Sair». */
  label?: string
  /** Classe do botão; por defeito o link discreto. */
  className?: string
}

/**
 * Sair volta ao `/entrar`. Não apaga o convite pendente da aba: quem sai por ter entrado
 * com outro e-mail volta ao Entrar com o aviso do e-mail do convite (DEC-283).
 */
function ClerkSignOutControl({ label = 'Sair', className = 'panel-link-btn' }: SignOutProps) {
  const { signOut: clearLocal } = useAuthSession()
  const { signOut } = useClerk()
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        void (async () => {
          await clearLocal()
          await signOut({ redirectUrl: '/entrar' })
        })()
      }}
    >
      {label}
    </button>
  )
}

function SyntheticSignOutControl({ label = 'Sair', className = 'panel-link-btn' }: SignOutProps) {
  const { signOut } = useAuthSession()
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        void signOut().then(() => navigatePanel({ kind: 'entrar' }, true))
      }}
    >
      {label}
    </button>
  )
}

export function SignOutButton(props: SignOutProps = {}) {
  const { authMode } = useAuthSession()
  if (authMode === 'clerk') return <ClerkSignOutControl {...props} />
  return <SyntheticSignOutControl {...props} />
}
