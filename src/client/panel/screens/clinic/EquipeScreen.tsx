/**
 * Equipe (M-18 / S1–S3 + DEC-103): membros + convites; convidar attendant/owner;
 * promover / despromover / remover (último owner protegido).
 * Aceite de convite noutra sessão invalida a lista via WS (DEC-038 / invitation.accepted).
 */
import { Mail, MoreVertical, Plus, UserRound } from 'lucide-react'
import { avatarInitials } from '../../../ui/avatarInitials'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  Dialog,
  Heading,
  Input,
  Label,
  Modal,
  ModalOverlay,
  Radio,
  RadioGroup,
  TextField,
} from 'react-aria-components'
import type { PanelApi, TeamInvitation, TeamMemberLite, TeamSnapshot } from '../../api'
import { PanelApiError } from '../../api'
import { friendlyError } from '../../copy/errors'
import {
  InboxRealtimeProvider,
  isTeamEvent,
  useInboxRealtime,
} from '../../realtime/InboxRealtime'
import { Badge } from '../../states/Badge'
import { Banner } from '../../states/Banner'
import { ClinicSkeleton } from './ClinicSkeleton'
import { ClinicPageHeader } from './ClinicPageHeader'
import { ErrorState } from '../../states/StatusScreens'
import { ClinicSheet } from './ClinicSheet'
import { SupportRequestsPanel } from '../../support/SupportRequestsPanel'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { MEDIA } from '../../ui/breakpoints'
import { navigatePanel } from '../../routes'
import { writeProfessionalInviteDraft } from './professionalDraft'
import { memberLabel } from '../../team/memberLabel'
import { useChannelName } from '../../tenant/TenantContext'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  viewerClerkUserId: string | null
  /** DEC-175: enquanto não se sabe quem vê, a lista espera (o «(você)» não aparece depois). */
  viewerPending?: boolean
  /** Pedido de suporte do link do e-mail (`/t/:clínica/support-requests/:id`, #897). */
  supportRequestId?: string
}

type MemberAction = 'promote' | 'demote' | 'revoke'

function roleLabel(role: string): string {
  if (role === 'owner') return 'Responsável'
  if (role === 'professional') return 'Profissional'
  return 'Atendente'
}

/** DEC-175: sem nome no cadastro, o e-mail faz de nome e as iniciais saem dele. */
function memberInitials(m: TeamMemberLite): string {
  const name = m.displayName?.trim()
  if (name) return avatarInitials(name)
  const local = m.email?.trim().split('@')[0] ?? ''
  return avatarInitials(local.replace(/[._+-]+/g, ' '))
}

function memberDisplayName(m: TeamMemberLite, viewerId: string | null): string {
  const base = memberLabel(m)
  if (viewerId && m.clerkUserId === viewerId) return `${base} (você)`
  return base
}

function memberEmail(m: TeamMemberLite): string {
  if (!m.displayName?.trim() && m.email?.trim()) return 'Ainda sem nome no cadastro'
  return m.email?.trim() || 'Sem e-mail'
}

// Prazo restante arredondado à unidade mais próxima, nunca para cima: o relógio da
// tela anda de 15 em 15 s e pode diferir do servidor, e um convite de 7 dias acabado
// de criar mostrava «expira em 8 dias» com Math.ceil (12/12/2026).
export function expiresInLabel(expiresAt: number, nowMs: number): string {
  const ms = expiresAt - nowMs
  if (ms <= 0) return 'expirado'
  const hourMs = 60 * 60 * 1000
  if (ms < 36 * hourMs) {
    const hours = Math.max(1, Math.round(ms / hourMs))
    return hours === 1 ? 'expira em 1 hora' : `expira em ${hours} horas`
  }
  return `expira em ${Math.round(ms / (24 * hourMs))} dias`
}

function cooldownLeftMs(inv: TeamInvitation, nowMs: number): number {
  if (inv.lastResentAt != null) {
    return Math.max(0, inv.resend.cooldownMs - (nowMs - inv.lastResentAt))
  }
  return Math.max(0, inv.resend.cooldownRemainingMs)
}

function resendButtonLabel(inv: TeamInvitation, nowMs: number): string {
  const left = cooldownLeftMs(inv, nowMs)
  if (left > 0) {
    const mins = Math.max(1, Math.ceil(left / 60_000))
    return mins === 1 ? 'Reenviar em 1 min' : `Reenviar em ${mins} min`
  }
  if (inv.resend.remainingInWindow <= 0) return 'Limite de reenvios'
  return 'Reenviar'
}

function canResendNow(inv: TeamInvitation, nowMs: number): boolean {
  if (!inv.manageActions.canCancel) return false
  if (inv.resend.remainingInWindow <= 0) return false
  return cooldownLeftMs(inv, nowMs) === 0
}

function hasLinkedFicha(m: TeamMemberLite): boolean {
  return Boolean(m.professionalResourceId)
}

function canShowPromote(m: TeamMemberLite, viewerId: string | null): boolean {
  if (!m.manageActions?.canPromote) return false
  if (m.role !== 'attendant') return false
  if (viewerId && m.clerkUserId === viewerId) return false
  return m.status === 'active'
}

function canShowDemote(m: TeamMemberLite): boolean {
  if (!m.manageActions?.canDemote) return false
  if (m.role !== 'owner') return false
  return m.status === 'active'
}

function canShowRevoke(m: TeamMemberLite, viewerId: string | null): boolean {
  if (!m.manageActions?.canRevoke) return false
  if (viewerId && m.clerkUserId === viewerId) return false
  return m.status === 'active'
}

/** DEC-204: abrir ficha já ligada (inclui profissional puro). */
function canShowOpenFicha(m: TeamMemberLite): boolean {
  return m.status === 'active' && hasLinkedFicha(m)
}

/** DEC-204 revista: membro da Equipe sem ficha → atalho para criar ficha. */
function canShowAlsoExecutes(m: TeamMemberLite): boolean {
  if (m.status !== 'active') return false
  if (hasLinkedFicha(m)) return false
  if (m.role !== 'attendant' && m.role !== 'owner') return false
  return Boolean(m.email?.trim())
}

function hasMemberMenu(m: TeamMemberLite, viewerId: string | null): boolean {
  return (
    canShowOpenFicha(m)
    || canShowAlsoExecutes(m)
    || canShowPromote(m, viewerId)
    || canShowDemote(m)
    || canShowRevoke(m, viewerId)
  )
}

export function EquipeScreen(props: Props) {
  // DEC-038: WebSocket da clínica invalida Equipe quando um convite é aceite noutro browser.
  return (
    <InboxRealtimeProvider
      tenantId={props.tenantId}
      api={props.api}
      generation={props.generation}
      acceptEvent={isTeamEvent}
    >
      <EquipeScreenInner {...props} />
    </InboxRealtimeProvider>
  )
}

function EquipeScreenInner({
  tenantId,
  api,
  generation,
  viewerClerkUserId,
  viewerPending = false,
  supportRequestId,
}: Props) {
  const channel = useChannelName()
  const [supportTick, setSupportTick] = useState(0)
  const [snap, setSnap] = useState<TeamSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<'attendant' | 'owner'>('attendant')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionOk, setActionOk] = useState<string | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [menuMember, setMenuMember] = useState<TeamMemberLite | null>(null)
  // Revisão da Equipe (DEC-171): no celular as ações do convite vão para uma folha;
  // cancelar pede sempre confirmação.
  const [menuInvite, setMenuInvite] = useState<TeamInvitation | null>(null)
  const [cancelInvite, setCancelInvite] = useState<TeamInvitation | null>(null)
  const narrow = useMediaQuery(MEDIA.phone)
  const [pendingAction, setPendingAction] = useState<{
    member: TeamMemberLite
    action: MemberAction
  } | null>(null)

  // Só a resposta do pedido mais recente vale: uma releitura mais antiga que chegue depois
  // (o GET demora 1–2 s, os nomes vêm do Clerk) não repõe a lista de antes da ação.
  const latestReload = useRef(0)
  const reload = useCallback(async () => {
    const ticket = ++latestReload.current
    setLoading(true)
    setError(null)
    try {
      const next = await api.getTeam(tenantId, {
        generation,
        expectGeneration: () => generation,
      })
      if (ticket !== latestReload.current) return
      setSnap(next)
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      if (ticket !== latestReload.current) return
      setError(friendlyError(err, 'Não foi possível carregar a equipe.'))
    } finally {
      if (ticket === latestReload.current) setLoading(false)
    }
  }, [api, tenantId, generation])

  useEffect(() => {
    void reload()
  }, [reload])

  // Uma ação da equipe só mostra a confirmação com a lista já relida. A releitura
  // demora (os nomes vêm do Clerk) e, até 12/12/2026, «Acesso removido» aparecia
  // por cima da lista antiga durante 1–2 s. O botão continua ocupado até aqui.
  // Se a releitura falhar, a ação continua feita, mas a lista à vista é a de antes:
  // a tela diz isso (aviso «A lista não foi atualizada») em vez de a mostrar como atual.
  const reloadThen = useCallback(
    async (show: () => void) => {
      await reload()
      show()
    },
    [reload],
  )

  // Aceite / resync → refetch GET /team (WS não é fonte de verdade; DEC-038).
  useInboxRealtime(() => {
    void reload()
    setSupportTick((n) => n + 1)
  })

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000)
    return () => window.clearInterval(id)
  }, [])

  const members = useMemo(() => {
    const list = (snap?.members ?? []).filter((m) => m.status === 'active')
    return [...list].sort((a, b) => {
      if (a.role !== b.role) return a.role === 'owner' ? -1 : 1
      return memberDisplayName(a, viewerClerkUserId).localeCompare(
        memberDisplayName(b, viewerClerkUserId),
        'pt-BR',
      )
    })
  }, [snap, viewerClerkUserId])

  const invitations = useMemo(() => {
    const list = (snap?.invitations ?? []).filter((i) => i.status === 'pending')
    return [...list].sort((a, b) => a.expiresAt - b.expiresAt)
  }, [snap])

  function openNewProfessionalFicha(member: TeamMemberLite) {
    const email = member.email?.trim()
    if (!email) return
    writeProfessionalInviteDraft({
      email,
      alsoAttendant: member.role !== 'owner',
      clerkUserId: member.clerkUserId,
    })
    setMenuMember(null)
    navigatePanel({
      kind: 'area',
      area: 'clinica',
      tenantId,
      section: 'profissional',
      entityId: 'novo',
    })
  }

  function openExistingProfessionalFicha(member: TeamMemberLite) {
    const resourceId = member.professionalResourceId
    if (!resourceId) return
    setMenuMember(null)
    navigatePanel({
      kind: 'area',
      area: 'clinica',
      tenantId,
      section: 'profissional',
      entityId: resourceId,
    })
  }

  async function onInvite() {
    const email = inviteEmail.trim()
    if (!email) {
      setActionError('Informe o e-mail da pessoa.')
      return
    }
    setBusyId('invite')
    setActionError(null)
    setActionOk(null)
    try {
      const result = await api.inviteAttendant(tenantId, email, {
        role: inviteRole,
        generation,
        expectGeneration: () => generation,
      })
      setInviteOpen(false)
      setInviteEmail('')
      setInviteRole('attendant')
      // Não mostrar «Pronto» quando o e-mail não saiu (RCA invite-email-not-sent).
      const invitedOwner = inviteRole === 'owner'
      await reloadThen(() => {
        if (result.emailSent) {
          setActionOk(
            invitedOwner
              ? 'Convite de responsável enviado por e-mail. A pessoa tem 7 dias para aceitar. Depois, no ⋮, use «Também executa serviços…» se ela atender na agenda.'
              : 'Convite enviado por e-mail. A pessoa tem 7 dias para aceitar. Depois, no ⋮, use «Também executa serviços…» se ela atender na agenda.',
          )
        } else {
          setActionError(
            'Convite criado e ficou pendente, mas o e-mail não saiu. Use Reenviar ou peça ajuda ao suporte.',
          )
        }
      })
    } catch (err) {
      setActionError(friendlyError(err, 'Não foi possível enviar o convite.'))
    } finally {
      setBusyId(null)
    }
  }

  async function onResend(inv: TeamInvitation) {
    setBusyId(inv.id)
    setActionError(null)
    setActionOk(null)
    try {
      const result = await api.resendInvitation(tenantId, inv.id, {
        generation,
        expectGeneration: () => generation,
      })
      await reloadThen(() => {
        if (result.emailSent) {
          setActionOk(
            'Convite reenviado por e-mail. O link anterior deixa de valer. Dá para reenviar de novo daqui a 10 min, até 5 vezes em 24 h.',
          )
        } else {
          setActionError(
            'O convite continua pendente, mas o e-mail de reenvio não saiu. Tente de novo ou peça ajuda ao suporte.',
          )
        }
      })
    } catch (err) {
      await reloadThen(() =>
        setActionError(friendlyError(err, 'Não foi possível reenviar o convite.')),
      )
    } finally {
      setBusyId(null)
    }
  }

  async function onCancel(inv: TeamInvitation) {
    setBusyId(`cancel:${inv.id}`)
    setActionError(null)
    setActionOk(null)
    try {
      await api.cancelInvitation(tenantId, inv.id, {
        generation,
        expectGeneration: () => generation,
      })
      setCancelInvite(null)
      await reloadThen(() => setActionOk('Convite cancelado. O link deixa de funcionar.'))
    } catch (err) {
      setActionError(friendlyError(err, 'Não foi possível cancelar o convite.'))
      setCancelInvite(null)
    } finally {
      setBusyId(null)
    }
  }

  async function onConfirmAction() {
    if (!pendingAction) return
    const { member, action } = pendingAction
    const label = memberLabel(member, 'a pessoa')
    setBusyId(`${action}:${member.clerkUserId}`)
    setActionError(null)
    setActionOk(null)
    try {
      let ok: string
      if (action === 'promote') {
        await api.promoteMember(tenantId, member.clerkUserId, {
          generation,
          expectGeneration: () => generation,
        })
        ok = `${label} agora é responsável nesta clínica.`
      } else if (action === 'demote') {
        await api.demoteMember(tenantId, member.clerkUserId, {
          generation,
          expectGeneration: () => generation,
        })
        ok = `${label} passou a ser atendente nesta clínica.`
      } else {
        await api.revokeMember(tenantId, member.clerkUserId, {
          generation,
          expectGeneration: () => generation,
        })
        ok = `Acesso removido. ${label} não entra mais nesta clínica. Outras clínicas dela não mudam.`
      }
      setPendingAction(null)
      await reloadThen(() => setActionOk(ok))
    } catch (err) {
      setPendingAction(null)
      await reloadThen(() =>
        setActionError(
          friendlyError(
            err,
            action === 'promote'
              ? 'Não foi possível promover a responsável.'
              : action === 'demote'
                ? 'Não foi possível despromover.'
                : 'Não foi possível remover o acesso.',
          ),
        ),
      )
    } finally {
      setBusyId(null)
    }
  }

  if ((loading && !snap) || (viewerPending && !error)) {
    return <ClinicSkeleton shape="list" label="Carregando Equipe" />
  }
  if (error && !snap) {
    return (
      <ErrorState
        title="Não foi possível carregar a equipe"
        description={error}
        actionLabel="Tentar de novo"
        onAction={() => void reload()}
      />
    )
  }
  if (!snap) return <ClinicSkeleton shape="list" label="Carregando Equipe" />

  const confirmBusy =
    pendingAction != null && busyId === `${pendingAction.action}:${pendingAction.member.clerkUserId}`
  const confirmName = pendingAction
    ? pendingAction.member.displayName?.trim()
      || pendingAction.member.email?.trim()
      || 'esta pessoa'
    : ''

  const cancelBusy = cancelInvite != null && busyId === `cancel:${cancelInvite.id}`
  const memberCount = members.length
  const inviteCount = invitations.length

  return (
    <div className="clinic-stack equipe-screen">
      <ClinicPageHeader
        tenantId={tenantId}
        title="Equipe"
        state={loading ? null : `${memberCount} ${memberCount === 1 ? 'pessoa' : 'pessoas'}`}
        description="Quem entra no painel e o que pode fazer. Para quem executa serviços, depois do convite use «Também executa serviços…» no membro (abre a ficha em Profissionais)."
        action={
          <Button
            className="panel-btn panel-btn-primary equipe-invite-cta"
            onPress={() => {
              setActionError(null)
              setInviteRole('attendant')
              setInviteOpen(true)
            }}
          >
            <Plus aria-hidden size={18} strokeWidth={2} />
            Convidar pessoa
          </Button>
        }
      />

      <SupportRequestsPanel
        tenantId={tenantId}
        api={api}
        generation={generation}
        members={members}
        openRequestId={supportRequestId}
        refreshKey={supportTick}
        onDecided={(message) => {
          setActionError(null)
          setActionOk(message)
        }}
      />

      {error ? (
        <Banner
          tone="error"
          title="A lista não foi atualizada"
          action={
            <Button className="panel-btn" onPress={() => void reload()} isDisabled={loading}>
              Tentar de novo
            </Button>
          }
        >
          <p>{error} O que aparece abaixo pode estar desatualizado.</p>
        </Banner>
      ) : null}
      {actionError ? (
        <Banner tone="error" title="Não deu certo">
          <p>{actionError}</p>
        </Banner>
      ) : null}
      {actionOk ? (
        <Banner tone="ok" title="Pronto">
          <p>{actionOk}</p>
        </Banner>
      ) : null}

      <div className="equipe-layout">
        <div className="equipe-main">
          <section className="equipe-section" aria-labelledby="equipe-membros-t">
            <h3 id="equipe-membros-t" className="equipe-section-title">
              Membros · {memberCount}
            </h3>
            {members.length === 0 ? (
              <p className="panel-subtitle">Nenhum membro ativo nesta clínica.</p>
            ) : (
              <ul className="equipe-list">
                {members.map((m) => {
                  const name = memberDisplayName(m, viewerClerkUserId)
                  const showMenu = hasMemberMenu(m, viewerClerkUserId)
                  return (
                    <li key={m.clerkUserId} className="equipe-row">
                      <span
                        className={`equipe-avatar${m.role === 'owner' ? ' equipe-avatar--owner' : ''}`}
                        aria-hidden
                      >
                        {memberInitials(m) || <UserRound aria-hidden="true" size="1.15em" strokeWidth={2} />}
                      </span>
                      <span className="equipe-copy">
                        <strong>{name}</strong>
                        <span>{memberEmail(m)}</span>
                      </span>
                      <span className="equipe-role">
                        <Badge tone={m.role === 'owner' ? 'new' : 'closed'}>
                          {roleLabel(m.role)}
                        </Badge>
                        {hasLinkedFicha(m) ? (
                          <Badge tone="open">Executa serviços</Badge>
                        ) : null}
                      </span>
                      {showMenu ? (
                        <Button
                          className="equipe-row-menu"
                          aria-label={`Ações para ${memberLabel(m)}`}
                          isDisabled={busyId !== null}
                          onPress={() => {
                            setActionError(null)
                            setActionOk(null)
                            setMenuMember(m)
                          }}
                        >
                          <MoreVertical aria-hidden size={20} strokeWidth={2} />
                        </Button>
                      ) : (
                        <span className="equipe-row-menu-spacer" aria-hidden />
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className="equipe-section" aria-labelledby="equipe-convites-t">
            <h3 id="equipe-convites-t" className="equipe-section-title">
              Convites pendentes{inviteCount > 0 ? ` · ${inviteCount}` : ''}
            </h3>
            {invitations.length === 0 ? (
              <p className="panel-subtitle">Nenhum convite pendente.</p>
            ) : (
              <div className="equipe-invite-box">
                <ul className="equipe-invite-list">
                  {invitations.map((inv) => {
                    const resendEnabled = canResendNow(inv, nowMs) && busyId !== inv.id
                    return (
                      <li key={inv.id} className="equipe-invite">
                        <span className="equipe-avatar equipe-avatar--invite" aria-hidden>
                          <Mail size={18} strokeWidth={1.8} />
                        </span>
                        <span className="equipe-copy">
                          <strong>{inv.email}</strong>
                          <span>
                            {roleLabel(inv.role)} · {expiresInLabel(inv.expiresAt, nowMs)}
                          </span>
                        </span>
                        {narrow ? (
                          <Button
                            className="equipe-row-menu"
                            aria-label={`Ações do convite para ${inv.email}`}
                            isDisabled={busyId !== null}
                            onPress={() => {
                              setActionError(null)
                              setActionOk(null)
                              setMenuInvite(inv)
                            }}
                          >
                            <MoreVertical aria-hidden size={20} strokeWidth={2} />
                          </Button>
                        ) : (
                          <div className="equipe-invite-actions">
                            <Button
                              className="panel-btn panel-btn-ghost equipe-action-btn"
                              isDisabled={!resendEnabled || busyId !== null}
                              onPress={() => void onResend(inv)}
                            >
                              {resendButtonLabel(inv, nowMs)}
                            </Button>
                            <Button
                              className="panel-btn panel-btn-ghost equipe-action-btn equipe-cancel-btn"
                              isDisabled={!inv.manageActions.canCancel || busyId !== null}
                              onPress={() => {
                                setActionError(null)
                                setActionOk(null)
                                setCancelInvite(inv)
                              }}
                            >
                              Cancelar…
                            </Button>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </section>
        </div>

        <details className="equipe-roles">
          <summary>O que cada papel pode fazer</summary>
          <dl className="equipe-roles-grid">
            <div>
              <dt>Responsável</dt>
              <dd>
                Papel do painel: faz tudo o que a atendente faz e ainda configura a clínica, convida
                pessoas, muda papéis e remove acessos. A clínica fica sempre com pelo menos um
                responsável. Se também executa serviços, liga a ficha no ⋮ (mantém responsável).
              </dd>
            </div>
            <div>
              <dt>Atendente</dt>
              <dd>
                Papel do painel: atende conversas, marca e remarca horários e vê clientes. Não entra
                em Clínica nem convida pessoas. Não precisa executar serviços — se executar, use
                «Também executa serviços…» depois do convite.
              </dd>
            </div>
            <div>
              <dt>Profissional</dt>
              <dd>
                Não se cria neste ⋮: primeiro o convite na Equipe, depois a ficha em Profissionais
                (atalho «Também executa serviços…»). Vê o dia inteiro da agenda, com a coluna dela em
                destaque. Não vê conversas nem marca horários. Com «Também atende no {channel}» na
                ficha, a conta continua de atendente.
              </dd>
            </div>
          </dl>
        </details>
      </div>

      <ClinicSheet
        isOpen={inviteOpen}
        onOpenChange={(open) => {
          if (busyId === 'invite') return
          setInviteOpen(open)
          if (!open) {
            setInviteEmail('')
            setInviteRole('attendant')
          }
        }}
        title="Convidar pessoa"
      >
        <p className="panel-subtitle">
          A pessoa recebe um e-mail com link válido por 7 dias. Escolha se entra como atendente ou
          responsável. Se também executar serviços, depois de aceitar use «Também executa
          serviços…» no ⋮ do membro.
        </p>
        <RadioGroup
          className="clinic-field"
          value={inviteRole}
          onChange={(v) => setInviteRole(v === 'owner' ? 'owner' : 'attendant')}
          aria-label="Papel do convite"
        >
          <Label>Papel</Label>
          <div className="vc-seg">
            <Radio value="attendant" className="vc-seg-item">
              Atendente
            </Radio>
            <Radio value="owner" className="vc-seg-item">
              Responsável
            </Radio>
          </div>
        </RadioGroup>
        <TextField className="clinic-field" value={inviteEmail} onChange={setInviteEmail} type="email">
          <Label>E-mail</Label>
          <Input placeholder="nome@clinica.example" autoComplete="email" inputMode="email" />
        </TextField>
        {actionError && inviteOpen ? (
          <p className="clinic-form-error" role="alert">
            {actionError}
          </p>
        ) : null}
        <div className="clinic-footer-actions">
          <Button
            className="panel-btn panel-btn-secondary"
            isDisabled={busyId === 'invite'}
            onPress={() => setInviteOpen(false)}
          >
            Cancelar
          </Button>
          <Button
            className="panel-btn panel-btn-primary"
            isDisabled={busyId === 'invite' || !inviteEmail.trim()}
            onPress={() => void onInvite()}
          >
            {busyId === 'invite' ? 'Enviando…' : 'Enviar convite'}
          </Button>
        </div>
      </ClinicSheet>

      <ModalOverlay
        isOpen={menuMember !== null}
        onOpenChange={(open) => {
          if (!open) setMenuMember(null)
        }}
        isDismissable
        className="panel-overlay panel-choice-overlay"
      >
        <Modal className="panel-choice-modal">
          <Dialog
            className="panel-sheet panel-choice-sheet"
            aria-labelledby="equipe-actions-title"
          >
            <span className="panel-sheet-handle" aria-hidden="true" />
            <Heading
              slot="title"
              id="equipe-actions-title"
              className="panel-title panel-choice-title"
            >
              {menuMember
                ? memberLabel(menuMember, 'Membro')
                : 'Ações'}
            </Heading>
            <div className="clinic-footer-actions" style={{ flexDirection: 'column', gap: 8 }}>
              {menuMember && canShowOpenFicha(menuMember) ? (
                <>
                  <Button
                    className="panel-btn panel-btn-secondary"
                    onPress={() => openExistingProfessionalFicha(menuMember)}
                  >
                    Abrir ficha na agenda
                  </Button>
                  {menuMember.role === 'professional' ? (
                    <p className="clinic-footnote">
                      O acesso desta conta é gerenciado na ficha; desativar a profissional corta o login
                      se não for também atendente ou responsável.
                    </p>
                  ) : null}
                </>
              ) : null}
              {menuMember && canShowAlsoExecutes(menuMember) ? (
                <Button
                  className="panel-btn panel-btn-secondary"
                  onPress={() => openNewProfessionalFicha(menuMember)}
                >
                  Também executa serviços…
                </Button>
              ) : null}
              {menuMember && canShowPromote(menuMember, viewerClerkUserId) ? (
                <Button
                  className="panel-btn panel-btn-secondary"
                  onPress={() => {
                    setPendingAction({ member: menuMember, action: 'promote' })
                    setMenuMember(null)
                  }}
                >
                  Tornar responsável
                </Button>
              ) : null}
              {menuMember && canShowDemote(menuMember) ? (
                <Button
                  className="panel-btn panel-btn-secondary"
                  onPress={() => {
                    setPendingAction({ member: menuMember, action: 'demote' })
                    setMenuMember(null)
                  }}
                >
                  Tornar atendente
                </Button>
              ) : null}
              {menuMember && canShowRevoke(menuMember, viewerClerkUserId) ? (
                <Button
                  className="panel-btn panel-btn-danger"
                  onPress={() => {
                    setPendingAction({ member: menuMember, action: 'revoke' })
                    setMenuMember(null)
                  }}
                >
                  Remover acesso
                </Button>
              ) : null}
              <Button className="panel-btn panel-btn-ghost" onPress={() => setMenuMember(null)}>
                Fechar
              </Button>
            </div>
          </Dialog>
        </Modal>
      </ModalOverlay>

      <ModalOverlay
        isOpen={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open && !confirmBusy) setPendingAction(null)
        }}
        isDismissable={!confirmBusy}
        className="panel-overlay panel-choice-overlay"
      >
        <Modal className="panel-choice-modal">
          <Dialog
            className="panel-sheet panel-choice-sheet"
            aria-labelledby="equipe-confirm-title"
            aria-describedby="equipe-confirm-desc"
            role="alertdialog"
          >
            <span className="panel-sheet-handle" aria-hidden="true" />
            <Heading
              slot="title"
              id="equipe-confirm-title"
              className="panel-title panel-choice-title"
            >
              {pendingAction?.action === 'promote'
                ? `Tornar ${confirmName} responsável?`
                : pendingAction?.action === 'demote'
                  ? `Tornar ${confirmName} atendente?`
                  : `Remover acesso de ${confirmName}?`}
            </Heading>
            <p id="equipe-confirm-desc" className="clinic-footnote">
              {(() => {
                if (!pendingAction) return ''
                if (pendingAction.action === 'promote') {
                  return 'A pessoa passa a configurar a clínica, convidar equipe e gerenciar responsáveis.'
                }
                if (pendingAction.action === 'demote') {
                  return hasLinkedFicha(pendingAction.member)
                    ? 'A pessoa deixa de ser responsável e fica só como atendente. Continua aparecendo na agenda pela ficha. A clínica precisa manter pelo menos um responsável.'
                    : 'A pessoa deixa de ser responsável e fica só como atendente. A clínica precisa manter pelo menos um responsável.'
                }
                return hasLinkedFicha(pendingAction.member)
                  ? 'A pessoa perde o acesso a esta clínica na hora — inclusive conversas e agenda em tempo real. A ficha de profissional não é apagada; horários futuros mantêm-se. A conta no Tredane e outras clínicas não mudam.'
                  : 'A pessoa perde o acesso a esta clínica na hora — inclusive conversas e agenda em tempo real. A conta dela no Tredane e o acesso a outras clínicas não mudam. Você pode convidar de novo depois.'
              })()}
            </p>
            <div className="clinic-footer-actions" style={{ flexDirection: 'column', gap: 8 }}>
              {pendingAction?.action === 'revoke' && hasLinkedFicha(pendingAction.member) ? (
                <Button
                  className="panel-btn panel-btn-secondary"
                  isDisabled={confirmBusy}
                  onPress={() => {
                    const member = pendingAction.member
                    setPendingAction(null)
                    openExistingProfessionalFicha(member)
                  }}
                >
                  Abrir ficha na agenda
                </Button>
              ) : null}
              <div className="clinic-footer-actions">
                <Button
                  className="panel-btn panel-btn-ghost"
                  isDisabled={confirmBusy}
                  onPress={() => setPendingAction(null)}
                >
                  Cancelar
                </Button>
                <Button
                  className={
                    pendingAction?.action === 'revoke'
                      ? 'panel-btn panel-btn-danger'
                      : 'panel-btn panel-btn-primary'
                  }
                  isDisabled={confirmBusy}
                  onPress={() => void onConfirmAction()}
                >
                  {confirmBusy
                    ? pendingAction?.action === 'revoke'
                      ? 'Removendo…'
                      : 'Salvando…'
                    : pendingAction?.action === 'promote'
                      ? 'Tornar responsável'
                      : pendingAction?.action === 'demote'
                        ? 'Tornar atendente'
                        : 'Remover acesso'}
                </Button>
              </div>
            </div>
          </Dialog>
        </Modal>
      </ModalOverlay>

      <ModalOverlay
        isOpen={menuInvite !== null}
        onOpenChange={(open) => {
          if (!open) setMenuInvite(null)
        }}
        isDismissable
        className="panel-overlay panel-choice-overlay"
      >
        <Modal className="panel-choice-modal">
          <Dialog
            className="panel-sheet panel-choice-sheet"
            aria-labelledby="equipe-invite-actions-title"
          >
            <span className="panel-sheet-handle" aria-hidden="true" />
            <Heading
              slot="title"
              id="equipe-invite-actions-title"
              className="panel-title panel-choice-title"
            >
              {menuInvite?.email ?? 'Convite'}
            </Heading>
            {menuInvite ? (
              <p className="clinic-footnote">
                Convite de {roleLabel(menuInvite.role).toLowerCase()} ·{' '}
                {expiresInLabel(menuInvite.expiresAt, nowMs)}
              </p>
            ) : null}
            <div className="clinic-footer-actions" style={{ flexDirection: 'column', gap: 8 }}>
              {menuInvite ? (
                <>
                  <Button
                    className="panel-btn panel-btn-secondary"
                    isDisabled={!canResendNow(menuInvite, nowMs) || busyId !== null}
                    onPress={() => {
                      const inv = menuInvite
                      setMenuInvite(null)
                      void onResend(inv)
                    }}
                  >
                    {resendButtonLabel(menuInvite, nowMs) === 'Reenviar'
                      ? 'Reenviar convite'
                      : resendButtonLabel(menuInvite, nowMs)}
                  </Button>
                  <p className="clinic-footnote">
                    Um link novo substitui o anterior. Até 5 reenvios em 24 h, com 10 min entre
                    eles.
                  </p>
                  <Button
                    className="panel-btn panel-btn-danger"
                    isDisabled={!menuInvite.manageActions.canCancel || busyId !== null}
                    onPress={() => {
                      setCancelInvite(menuInvite)
                      setMenuInvite(null)
                    }}
                  >
                    Cancelar convite…
                  </Button>
                </>
              ) : null}
              <Button className="panel-btn panel-btn-ghost" onPress={() => setMenuInvite(null)}>
                Fechar
              </Button>
            </div>
          </Dialog>
        </Modal>
      </ModalOverlay>

      <ModalOverlay
        isOpen={cancelInvite !== null}
        onOpenChange={(open) => {
          if (!open && !cancelBusy) setCancelInvite(null)
        }}
        isDismissable={!cancelBusy}
        className="panel-overlay panel-choice-overlay"
      >
        <Modal className="panel-choice-modal">
          <Dialog
            className="panel-sheet panel-choice-sheet"
            aria-labelledby="equipe-cancel-title"
            aria-describedby="equipe-cancel-desc"
            role="alertdialog"
          >
            <span className="panel-sheet-handle" aria-hidden="true" />
            <Heading
              slot="title"
              id="equipe-cancel-title"
              className="panel-title panel-choice-title"
            >
              {`Cancelar o convite de ${cancelInvite?.email ?? 'esta pessoa'}?`}
            </Heading>
            <p id="equipe-cancel-desc" className="clinic-footnote">
              O link do e-mail deixa de funcionar. Para a pessoa entrar depois, é preciso um
              convite novo.
            </p>
            <div className="clinic-footer-actions">
              <Button
                className="panel-btn panel-btn-ghost"
                isDisabled={cancelBusy}
                onPress={() => setCancelInvite(null)}
              >
                Manter convite
              </Button>
              <Button
                className="panel-btn panel-btn-danger"
                isDisabled={cancelBusy}
                onPress={() => {
                  if (cancelInvite) void onCancel(cancelInvite)
                }}
              >
                {cancelBusy ? 'Cancelando…' : 'Cancelar convite'}
              </Button>
            </div>
          </Dialog>
        </Modal>
      </ModalOverlay>
    </div>
  )
}
