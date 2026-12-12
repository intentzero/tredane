/**
 * Aceite do convite por e-mail (S3 / JRN-13 / AC-22).
 * Link `/invite/accept?token=…` → sessão → POST /api/invitations/accept.
 * O token nunca aparece na tela nem em logs do cliente.
 *
 * Cada causa de falha tem o seu título, o seu ícone e a sua saída (`reasonFor`): o ícone
 * diz a causa (e-mail errado, convite vencido, link inválido, sem rede), nunca uma causa
 * que a tela não conhece. Quando a saída é sair e entrar de novo (outro e-mail, sessão
 * encerrada), o convite fica guardado na aba para o Entrar voltar a ele (DEC-283).
 */
import {
  Link2Off,
  LogIn,
  MailWarning,
  MailX,
  TimerOff,
  TriangleAlert,
  WifiOff,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from 'react-aria-components'
import { useAuthSession } from '../auth/AuthContext'
import {
  clearPendingInviteToken,
  captureInviteTokenFromLocation,
  readPendingInviteToken,
} from '../auth/session'
import { SignOutButton } from '../auth/ClerkBridge'
import { useInviteEmailMask } from '../auth/invitePreview'
import { PanelApiError } from '../api'
import { errorCode, errorDetail, friendlyError } from '../copy/errors'
import { homeRoute, navigatePanel } from '../routes'
import { ErrorState } from '../states/StatusScreens'
import { useTenant } from '../tenant/TenantContext'
import { BrandHorizontal } from '../ui/Brand'
import { AppLoading, AuthAtmosphere } from '../ui/AuthAtmosphere'

/** Saída de cada falha: tentar de novo, sair e entrar de novo, ou ir às clínicas. */
type Exit = 'retry' | 'sign-out' | 'clinicas'

type Reason = {
  title: string
  icon: LucideIcon
  exit: Exit
  /** Texto do botão quando a saída é sair e entrar de novo. */
  signOutLabel?: string
}

const REASON_EXPIRED: Reason = { title: 'Convite expirado', icon: TimerOff, exit: 'clinicas' }
const REASON_INVALID: Reason = { title: 'Convite inválido', icon: Link2Off, exit: 'clinicas' }
const REASON_MISMATCH: Reason = {
  title: 'E-mail diferente',
  icon: MailX,
  exit: 'sign-out',
  signOutLabel: 'Sair e entrar com outro e-mail',
}
const REASON_UNVERIFIED: Reason = {
  title: 'E-mail não confirmado',
  icon: MailWarning,
  exit: 'clinicas',
}
const REASON_SESSION: Reason = {
  title: 'Sessão encerrada',
  icon: LogIn,
  exit: 'sign-out',
  signOutLabel: 'Entrar de novo',
}
const REASON_OFFLINE: Reason = { title: 'Sem conexão', icon: WifiOff, exit: 'retry' }
const REASON_RETRY: Reason = { title: 'Não foi possível aceitar', icon: TriangleAlert, exit: 'retry' }
const REASON_FAILED: Reason = { title: 'Não foi possível aceitar', icon: TriangleAlert, exit: 'clinicas' }

export function reasonFor(code: string, status: number): Reason {
  switch (code) {
    case 'invitation_expired':
      return REASON_EXPIRED
    case 'invitation_token_invalid':
    case 'invitation_not_pending':
    case 'invitation_not_found':
    case 'token_required':
      return REASON_INVALID
    case 'invitation_email_mismatch':
      return REASON_MISMATCH
    case 'invitation_email_unverified':
    case 'invitation_email_missing':
      return REASON_UNVERIFIED
    case 'unauthenticated':
    case 'session_expired':
      return REASON_SESSION
    case 'network':
      return status === 0 ? REASON_OFFLINE : REASON_RETRY
    case 'invitation_accept_conflict':
      return REASON_RETRY
    default:
      return status === 0 || status >= 500 ? REASON_RETRY : REASON_FAILED
  }
}

type Phase =
  | { kind: 'working' }
  | { kind: 'missing' }
  | { kind: 'error'; reason: Reason; description: string; detail: string | null }
  | { kind: 'done' }

export function AcceptInviteScreen() {
  const { api, signedIn } = useAuthSession()
  const { selectTenant, reloadTenants } = useTenant()
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<Phase>({ kind: 'working' })
  const inviteMask = useInviteEmailMask()

  useEffect(() => {
    if (!signedIn || !api) return
    let cancelled = false
    setPhase({ kind: 'working' })

    const token = captureInviteTokenFromLocation() ?? readPendingInviteToken()
    if (!token) {
      setPhase({ kind: 'missing' })
      return
    }

    void (async () => {
      try {
        const result = await api.acceptInvitation(token)
        if (cancelled) return
        clearPendingInviteToken()
        reloadTenants()
        const tenantId = result.membership.tenantId
        const ok = await selectTenant(tenantId)
        if (cancelled) return
        setPhase({ kind: 'done' })
        if (ok) {
          navigatePanel(homeRoute(tenantId, result.membership.role), true)
        } else {
          navigatePanel({ kind: 'clinicas' }, true)
        }
      } catch (err) {
        if (cancelled) return
        const status = err instanceof PanelApiError ? err.status : 0
        const reason = reasonFor(errorCode(err), status)
        // Só se guarda o convite quando a saída volta a ele (tentar ou entrar de novo).
        if (reason.exit === 'clinicas') clearPendingInviteToken()
        setPhase({
          kind: 'error',
          reason,
          description: friendlyError(err, 'Não foi possível aceitar o convite.'),
          detail: errorDetail(err),
        })
      }
    })()

    return () => {
      cancelled = true
    }
  }, [api, signedIn, reloadTenants, selectTenant, attempt])

  if (phase.kind === 'working' || phase.kind === 'done') {
    return <AppLoading label="Aceitando o convite…" />
  }

  const view =
    phase.kind === 'missing'
      ? {
          reason: { title: 'Link incompleto', icon: Link2Off, exit: 'clinicas' } as Reason,
          description:
            'Abra o convite pelo link do e-mail. Se o problema continuar, peça um novo convite ao responsável.',
          detail: null as string | null,
        }
      : phase
  const { reason } = view
  const goClinicas = () => navigatePanel({ kind: 'clinicas' }, true)

  return (
    <div className="panel-auth" lang="pt-BR">
      <AuthAtmosphere />
      <div className="panel-auth-stack">
        <div className="panel-auth-hero">
          <div className="panel-auth-brand">
            <BrandHorizontal height={48} />
          </div>
        </div>
        <ErrorState
          icon={reason.icon}
          title={reason.title}
          description={view.description}
          detail={view.detail}
          actionLabel={
            reason.exit === 'retry'
              ? 'Tentar de novo'
              : reason.exit === 'clinicas'
                ? 'Ir para clínicas'
                : undefined
          }
          onAction={reason.exit === 'retry' ? () => setAttempt((n) => n + 1) : goClinicas}
        />
        {reason === REASON_MISMATCH && inviteMask ? (
          <p className="panel-auth-note panel-auth-accept-mask" data-testid="accept-invite-mask">
            O convite foi enviado para <strong>{inviteMask}</strong>.
          </p>
        ) : null}
        {reason.exit === 'sign-out' ? (
          <div className="panel-auth-actions">
            <SignOutButton
              label={reason.signOutLabel}
              className="panel-btn-primary panel-status-action"
            />
            <Button className="panel-link-btn" onPress={goClinicas}>
              Ir para clínicas
            </Button>
          </div>
        ) : (
          <div className="panel-auth-foot">
            <SignOutButton />
          </div>
        )}
      </div>
    </div>
  )
}
