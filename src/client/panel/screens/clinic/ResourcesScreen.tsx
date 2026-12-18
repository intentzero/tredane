import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Label, Switch, TextField } from 'react-aria-components'
import { ChevronRight } from 'lucide-react'
import { Badge } from '../../states/Badge'
import { ClinicCheck } from './ClinicCheck'
import { ClinicListHeader } from './ClinicListHeader'
import { professionalRow, roomRow } from './resourceRows'
import type {
  ClinicConfigSnapshot,
  PanelApi,
  ResourceFutureAppointment,
  TeamInvitation,
  TeamMemberLite,
} from '../../api'
import { PanelApiError } from '../../api'
import { friendlyError } from '../../copy/errors'
import { navigatePanel } from '../../routes'
import { PanelSelect } from '../../ui/PanelSelect'
import { avatarTone } from '../inbox/format'
import {
  ProfessionalExtras,
  RoomExtras,
  professionalEffectNames,
  roomEffectNames,
  serviceBody,
  fromWeekDraft,
  toWeekDraft,
  windowsOf,
  type WeekDraft,
} from './ResourceExtras'
import { DraftSaveBar } from './DraftSaveBar'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { useClinicPanelCloseGuard } from './ClinicPanel'
import { Segmented } from './Segmented'
import {
  DeleteResourceDialog,
  FutureAppointmentsDialog,
  KEEP,
  defaultChoices,
  type FutureChoice,
} from './ResourceLifecycleDialogs'
import { takeProfessionalInviteDraft } from './professionalDraft'
import {
  emailLooksValid,
  ProfessionalQuickStart,
  type QuickStartSave,
} from './ProfessionalQuickStart'
import { InlineLoading } from '../../states/InlineLoading'
import { afterProfessionalSaved, setupNextLabel, setupTarget } from './setupSteps'
import { AvatarMark } from '../../ui/AvatarMark'
import { memberLabel } from '../../team/memberLabel'
import { useChannelName } from '../../tenant/TenantContext'
import { SetupTop } from './SetupTop'
import { canResendNow, pendingInvitationFor, resendButtonLabel } from './inviteResend'

type ListProps = {
  tenantId: string
  snap: ClinicConfigSnapshot
  /** Aba ativa — vem sempre da rota (/recursos = profissionais, /recursos/salas = salas). */
  tab?: 'professional' | 'room'
}

export function ResourcesList({ tenantId, snap, tab = 'professional' }: ListProps) {
  // Sem estado local para a aba: a rota é a única fonte (separador e conteúdo).
  const setTab = (next: 'professional' | 'room') =>
    navigatePanel({
      kind: 'area',
      area: 'clinica',
      tenantId,
      section: 'recursos',
      ...(next === 'room' ? { entityId: 'salas' } : {}),
    })
  const [showInactive, setShowInactive] = useState(false)
  const professionals = snap.resources.filter((r) => r.kind === 'professional')
  const rooms = snap.resources.filter(
    (r) => r.kind === 'room' || r.kind === 'equipment',
  )
  const all = tab === 'professional' ? professionals : rooms
  const inactiveCount = all.filter((r) => !r.active).length
  const activeCount = all.length - inactiveCount
  const items = showInactive ? all : all.filter((r) => r.active)
  const now = useMemo(() => Date.now(), [snap])

  return (
    <div className="clinic-stack">
      <div className="clinic-toolbar clinic-desktop-hide">
        <Button
          className="panel-btn panel-btn-ghost"
          onPress={() =>
            navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'hub' })
          }
        >
          Voltar
        </Button>
      </div>
      <div className="clinic-tabs clinic-desktop-hide" role="group" aria-label="Tipo de recurso">
        <Button
          className={tab === 'professional' ? 'clinic-tab clinic-tab-active' : 'clinic-tab'}
          aria-pressed={tab === 'professional'}
          onPress={() => setTab('professional')}
        >
          Profissionais
        </Button>
        <Button
          className={tab === 'room' ? 'clinic-tab clinic-tab-active' : 'clinic-tab'}
          aria-pressed={tab === 'room'}
          onPress={() => setTab('room')}
        >
          Salas e equipamentos
        </Button>
      </div>
      <ClinicListHeader
        count={
          tab === 'professional'
            ? `${activeCount} ${activeCount === 1 ? 'profissional ativa' : 'profissionais ativas'}`
            : `${activeCount} ${activeCount === 1 ? 'sala ativa' : 'salas ativas'}`
        }
        state={`${activeCount} ${activeCount === 1 ? 'ativa' : 'ativas'}`}
        switchLabel={`Mostrar inativas${inactiveCount > 0 ? ` (${inactiveCount})` : ''}`}
        showInactive={showInactive}
        onShowInactive={setShowInactive}
        addLabel={tab === 'professional' ? 'Adicionar profissional' : 'Adicionar sala'}
        onAdd={() =>
          navigatePanel({
            kind: 'area',
            area: 'clinica',
            tenantId,
            section: tab === 'professional' ? 'profissional' : 'sala',
            entityId: 'novo',
          })
        }
      />
      <ul className="clinic-nav-list">
        {items.map((r) => {
          const pro = r.kind === 'professional' ? professionalRow(snap, r, now) : null
          const room = r.kind !== 'professional' ? roomRow(snap, r) : null
          return (
            <li key={r.id}>
              <Button
                className="clinic-nav-row"
                onPress={() =>
                  navigatePanel({
                    kind: 'area',
                    area: 'clinica',
                    tenantId,
                    section: r.kind === 'professional' ? 'profissional' : 'sala',
                    entityId: r.id,
                  })
                }
              >
                {pro ? (
                  // M-20: avatar com iniciais nas pessoas (as mesmas cores de Conversas).
                  <span className={`inbox-avatar inbox-avatar--${avatarTone(r.name)}`} aria-hidden>
                    <AvatarMark label={r.name} />
                  </span>
                ) : null}
                <span className="clinic-nav-copy">
                  <strong>{r.name}</strong>
                  {pro ? (
                    <>
                      <span>{pro.services}</span>
                      {pro.today ? <span>{pro.today}</span> : null}
                    </>
                  ) : null}
                  {room ? (
                    <>
                      <span>{room.capacity}</span>
                      <span>{room.usage}</span>
                    </>
                  ) : null}
                  {r.futureAppointmentCount > 0 ? (
                    <span>
                      {r.futureAppointmentCount}{' '}
                      {r.futureAppointmentCount === 1 ? 'horário marcado' : 'horários marcados'}
                    </span>
                  ) : null}
                </span>
                {!r.active ? <Badge tone="closed">Inativa</Badge> : null}
                {r.active && pro?.missingHours ? <Badge tone="wait">Falta horário</Badge> : null}
                <ChevronRight aria-hidden size={18} />
              </Button>
            </li>
          )
        })}
        {items.length === 0 ? (
          <li className="clinic-empty">
            {inactiveCount > 0 && !showInactive
              ? `${tab === 'professional' ? 'Nenhuma profissional ativa' : 'Nenhuma sala ativa'}. Ligue «Mostrar inativas» para ver o histórico.`
              : tab === 'professional'
                ? 'Nenhuma profissional cadastrada ainda.'
                : 'Nenhuma sala cadastrada ainda.'}
          </li>
        ) : null}
      </ul>
    </div>
  )
}

type FormProps = {
  tenantId: string
  kind: 'professional' | 'room'
  entityId: string
  snap: ClinicConfigSnapshot
  api: PanelApi
  generation: number
  onSaved: () => Promise<void>
}

function initialProServiceIds(snap: ClinicConfigSnapshot, resourceId: string): string[] {
  return snap.services.filter((s) => s.active && s.professionalIds.includes(resourceId)).map((s) => s.id)
}

function initialRoomServiceIds(snap: ClinicConfigSnapshot, resourceId: string): string[] {
  return snap.services
    .filter(
      (s) =>
        s.active &&
        s.roomRequirement.mode === 'rooms' &&
        s.roomRequirement.resourceIds.includes(resourceId),
    )
    .map((s) => s.id)
}

export function ResourceForm({
  tenantId,
  kind,
  entityId,
  snap,
  api,
  generation,
  onSaved,
}: FormProps) {
  const channel = useChannelName()
  const existing = entityId === 'novo' ? null : snap.resources.find((r) => r.id === entityId)
  const [name, setName] = useState(existing?.name ?? '')
  const [category, setCategory] = useState(existing?.category ?? '')
  const [capacity, setCapacity] = useState(existing?.capacity ?? 1)
  const [sharedNotice, setSharedNotice] = useState(existing?.sharedSpaceNotice ?? '')
  const [attendanceMode, setAttendanceMode] = useState<'cada_profissional' | 'uma_para_todas'>(
    existing?.attendanceMode === 'uma_para_todas' ? 'uma_para_todas' : 'cada_profissional',
  )
  const [sameSexInSlot, setSameSexInSlot] = useState(Boolean(existing?.sameSexInSlot))
  const [resourceKind, setResourceKind] = useState<'room' | 'equipment'>(
    existing?.kind === 'equipment' ? 'equipment' : 'room',
  )
  const active = existing?.active ?? true
  const [draftServiceIds, setDraftServiceIds] = useState<string[]>(() => {
    if (!existing) return []
    return kind === 'professional'
      ? initialProServiceIds(snap, existing.id)
      : initialRoomServiceIds(snap, existing.id)
  })
  const [hoursMode, setHoursMode] = useState<'clinic' | 'own'>(
    existing?.hoursMode === 'own' ? 'own' : 'clinic',
  )
  const [ownDraft, setOwnDraft] = useState<WeekDraft>(() =>
    existing ? toWeekDraft(windowsOf(snap, existing.id)) : toWeekDraft([]),
  )
  const [moreOpen, setMoreOpen] = useState(false)
  const [unsavedOpen, setUnsavedOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [lifecycleBusy, setLifecycleBusy] = useState(false)
  const [futureApts, setFutureApts] = useState<ResourceFutureAppointment[] | null>(null)
  const [choices, setChoices] = useState<FutureChoice>({})
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [inviteDraft] = useState(() =>
    kind === 'professional' && entityId === 'novo' ? takeProfessionalInviteDraft() : null,
  )
  const [email, setEmail] = useState(inviteDraft?.email ?? '')
  const [alsoAttendant, setAlsoAttendant] = useState(inviteDraft?.alsoAttendant ?? false)
  const [boundClerkUserId, setBoundClerkUserId] = useState<string | null>(
    inviteDraft?.clerkUserId ?? null,
  )
  const [teamMembers, setTeamMembers] = useState<TeamMemberLite[] | null>(null)
  // DEC-371: os convites pendentes, para a ficha à espera saber se o dela ainda vale e reenviá-lo.
  const [teamInvitations, setTeamInvitations] = useState<TeamInvitation[] | null>(null)
  const [teamReload, setTeamReload] = useState(0)
  const [resendBusy, setResendBusy] = useState(false)
  const [resendNote, setResendNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  // DEC-371: convidar pela ficha quem ainda não está na Equipe. null: decide-se pela Equipe.
  const [inviteChoice, setInviteChoice] = useState<boolean | null>(inviteDraft ? false : null)
  // A ficha guardada espera o aceite do convite (o e-mail guardado ainda não tem conta).
  const [pendingInvite, setPendingInvite] = useState(false)
  // Primeira profissional da clínica: «Eu atendo» num toque (proposta do passo «Quem atende»).
  const firstProfessional =
    kind === 'professional'
    && entityId === 'novo'
    && !inviteDraft
    && !snap.resources.some((r) => r.kind === 'professional' && r.active)
  // undefined: ainda a perguntar quem está a configurar; null: não se soube.
  const [meId, setMeId] = useState<string | null | undefined>(undefined)
  const [fullForm, setFullForm] = useState(false)
  const [continueAfterSave, setContinueAfterSave] = useState(false)
  const [teamLoadError, setTeamLoadError] = useState<string | null>(null)
  const [savedLogin, setSavedLogin] = useState<{
    email: string
    alsoAttendant: boolean
    clerkUserId: string | null
  }>({
    email: inviteDraft?.email ?? '',
    alsoAttendant: inviteDraft?.alsoAttendant ?? false,
    clerkUserId: inviteDraft?.clerkUserId ?? null,
  })
  useEffect(() => {
    if (kind !== 'professional') return
    let cancelled = false
    void api
      .getTeam(tenantId, { generation, expectGeneration: () => generation })
      .then((snap) => {
        if (cancelled) return
        setTeamMembers(snap.members.filter((m) => m.status === 'active'))
        setTeamInvitations(snap.invitations ?? [])
        setTeamLoadError(null)
      })
      .catch((err) => {
        if (cancelled) return
        setTeamLoadError(friendlyError(err, 'Não foi possível carregar a Equipe.'))
      })
    return () => {
      cancelled = true
    }
  }, [api, generation, kind, tenantId, teamReload])
  useEffect(() => {
    if (!firstProfessional || !api.getMe) return
    let cancelled = false
    void api
      .getMe({ generation, expectGeneration: () => generation })
      .then((me) => {
        if (!cancelled) setMeId(me.clerkUserId)
      })
      .catch(() => {
        if (!cancelled) setMeId(null)
      })
    return () => {
      cancelled = true
    }
  }, [api, firstProfessional, generation])
  useEffect(() => {
    if (kind !== 'professional' || !existing || !api.getProfessionalLogin) return
    let cancelled = false
    const load = api.getProfessionalLogin.bind(api)
    void load(tenantId, existing.id, {
      generation,
      expectGeneration: () => generation,
    })
      .then((login) => {
        if (cancelled || !login) return
        setEmail(login.email)
        setAlsoAttendant(login.alsoAttendant)
        setPendingInvite(login.pending)
        if (login.pending) setInviteChoice(true)
        setSavedLogin({
          email: login.email,
          alsoAttendant: login.alsoAttendant,
          clerkUserId: null,
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [api, existing, generation, kind, tenantId])
  // Quando a Equipe chega, resolve o membro do draft / e-mail já ligado.
  useEffect(() => {
    if (kind !== 'professional' || !teamMembers) return
    if (boundClerkUserId && teamMembers.some((m) => m.clerkUserId === boundClerkUserId)) return
    const byEmail = email.trim().toLowerCase()
    if (!byEmail) return
    const match = teamMembers.find((m) => m.email?.trim().toLowerCase() === byEmail)
    if (match) {
      setBoundClerkUserId(match.clerkUserId)
      if (!email.trim()) setEmail(match.email?.trim() ?? '')
    }
  }, [boundClerkUserId, email, kind, teamMembers])

  const eligibleMembers = useMemo(() => {
    if (!teamMembers) return []
    return teamMembers.filter((m) => {
      // Quem entrou pelo convite da ficha (papel `professional`) aparece na própria ficha.
      if (m.role === 'professional') return existing != null && m.professionalResourceId === existing.id
      if (m.role !== 'attendant' && m.role !== 'owner') return false
      if (!m.email?.trim()) return false
      if (!m.professionalResourceId) return true
      return existing != null && m.professionalResourceId === existing.id
    })
  }, [existing, teamMembers])
  // Sem ninguém na Equipe por ligar, a ficha nova abre já no convite por e-mail.
  const inviting =
    inviteChoice ?? (teamMembers !== null && eligibleMembers.length === 0 && !existing)
  // O convite já saiu para o e-mail que está no campo: diz-se uma vez, por cima do interruptor.
  const invitePending = inviting && pendingInvite && email.trim() === savedLogin.email.trim()
  // O convite que vale para o e-mail guardado (o da ficha ou um da Equipe); null: expirou ou foi
  // cancelado; undefined: a Equipe ainda não chegou.
  const liveInvitation =
    !invitePending || teamInvitations === null
      ? undefined
      : pendingInvitationFor(teamInvitations, savedLogin.email)
  const inviteCooling = liveInvitation != null && !canResendNow(liveInvitation, nowMs)
  useEffect(() => {
    if (!inviteCooling) return
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000)
    return () => window.clearInterval(id)
  }, [inviteCooling])

  async function resendInvite() {
    if (!existing || resendBusy) return
    const fo = { generation, expectGeneration: () => generation }
    setResendBusy(true)
    setResendNote(null)
    try {
      if (liveInvitation) {
        const result = await api.resendInvitation(tenantId, liveInvitation.id, fo)
        setResendNote(
          result.emailSent
            ? { ok: true, text: 'Convite reenviado. O link anterior deixa de valer.' }
            : { ok: false, text: 'O convite continua pendente, mas o e-mail não saiu. Tente de novo daqui a pouco.' },
        )
      } else {
        // Expirou ou foi cancelado na Equipe: a ficha manda um convite novo para o mesmo e-mail.
        const linked = await api.linkProfessionalLogin?.(
          tenantId,
          existing.id,
          { email: savedLogin.email.trim(), alsoAttendant: savedLogin.alsoAttendant },
          fo,
        )
        setPendingInvite(linked?.pending ?? false)
        setResendNote({ ok: true, text: `Convite novo enviado para ${savedLogin.email.trim()}.` })
      }
    } catch (err) {
      setResendNote({ ok: false, text: friendlyError(err, 'Não foi possível reenviar o convite.') })
    } finally {
      setNowMs(Date.now())
      setTeamReload((n) => n + 1)
      setResendBusy(false)
    }
  }
  const timeZone = snap.settings?.timezone ?? 'America/Sao_Paulo'
  const label = kind === 'professional' ? 'profissional' : 'sala ou equipamento'
  const showCategory = category.trim() !== ''
  const capacityValid = Number.isInteger(capacity) && capacity >= 1 && capacity <= 50

  const savedFingerprint = useMemo(() => {
    if (!existing) {
      return JSON.stringify({
        name: '',
        category: '',
        capacity: 1,
        sharedNotice: '',
        attendanceMode: 'cada_profissional',
        sameSexInSlot: false,
        resourceKind: 'room',
        draftServiceIds: [] as string[],
        hoursMode: 'clinic',
        ownDraft: toWeekDraft([]),
      })
    }
    return JSON.stringify({
      name: existing.name,
      category: existing.category ?? '',
      capacity: existing.capacity ?? 1,
      sharedNotice: existing.sharedSpaceNotice ?? '',
      attendanceMode:
        existing.attendanceMode === 'uma_para_todas' ? 'uma_para_todas' : 'cada_profissional',
      sameSexInSlot: Boolean(existing.sameSexInSlot),
      resourceKind: existing.kind === 'equipment' ? 'equipment' : 'room',
      draftServiceIds:
        kind === 'professional'
          ? initialProServiceIds(snap, existing.id)
          : initialRoomServiceIds(snap, existing.id),
      hoursMode: existing.hoursMode === 'own' ? 'own' : 'clinic',
      ownDraft: toWeekDraft(windowsOf(snap, existing.id)),
    })
  }, [existing, kind, snap])

  // Contagem simples de campos que divergem (DEC-105).
  const changeCount = (() => {
    if (!existing && !name.trim() && draftServiceIds.length === 0) return 0
    let n = 0
    const saved = JSON.parse(savedFingerprint) as {
      name: string
      category: string
      capacity: number
      sharedNotice: string
      attendanceMode: string
      sameSexInSlot: boolean
      resourceKind: string
      draftServiceIds: string[]
      hoursMode: string
      ownDraft: WeekDraft
    }
    if (name !== saved.name) n++
    if (kind !== 'professional') {
      if (resourceKind !== saved.resourceKind) n++
      if (category !== saved.category) n++
      if (resourceKind === 'room') {
        if (capacity !== saved.capacity) n++
        if (attendanceMode !== saved.attendanceMode) n++
        if (sameSexInSlot !== saved.sameSexInSlot) n++
        if (sharedNotice !== saved.sharedNotice) n++
      }
    }
    const a = [...draftServiceIds].sort().join(',')
    const b = [...saved.draftServiceIds].sort().join(',')
    if (a !== b) n++
    if (kind === 'professional') {
      if (hoursMode !== saved.hoursMode) n++
      if (hoursMode === 'own' && JSON.stringify(ownDraft) !== JSON.stringify(saved.ownDraft)) n++
      if (email.trim() !== savedLogin.email.trim()) n++
      if (alsoAttendant !== savedLogin.alsoAttendant) n++
      if ((boundClerkUserId ?? null) !== (savedLogin.clerkUserId ?? null) && !existing) n++
    }
    return n
  })()

  const effectNames =
    kind === 'professional'
      ? existing
        ? professionalEffectNames(snap, existing.id, draftServiceIds)
        : []
      : existing
        ? roomEffectNames(snap, existing.id, draftServiceIds)
        : []
  const effect =
    effectNames.length === 0
      ? null
      : kind === 'professional'
        ? `muda Quem faz em ${effectNames.slice(0, 3).join(', ')}${effectNames.length > 3 ? '…' : ''}`
        : `muda Onde acontece em ${effectNames.slice(0, 3).join(', ')}${effectNames.length > 3 ? '…' : ''}`

  function backToList() {
    navigatePanel({
      kind: 'area',
      area: 'clinica',
      tenantId,
      section: 'recursos',
      ...(kind === 'professional' ? {} : { entityId: 'salas' }),
    })
  }

  function requestLeave() {
    if (changeCount > 0) setUnsavedOpen(true)
    else backToList()
  }

  function discardDraft() {
    // Tudo o que `changeCount` conta tem de voltar aqui, senão a barra fica com alterações
    // que já não existem. Os campos de acesso voltam ao último valor gravado ou carregado.
    setEmail(savedLogin.email)
    setAlsoAttendant(savedLogin.alsoAttendant)
    setBoundClerkUserId(savedLogin.clerkUserId)
    if (!existing) {
      setName('')
      setCategory('')
      setCapacity(1)
      setSharedNotice('')
      setAttendanceMode('cada_profissional')
      setSameSexInSlot(false)
      setResourceKind('room')
      setDraftServiceIds([])
      setHoursMode('clinic')
      setOwnDraft(toWeekDraft([]))
      return
    }
    setName(existing.name)
    setCategory(existing.category ?? '')
    setCapacity(existing.capacity ?? 1)
    setSharedNotice(existing.sharedSpaceNotice ?? '')
    setAttendanceMode(
      existing.attendanceMode === 'uma_para_todas' ? 'uma_para_todas' : 'cada_profissional',
    )
    setSameSexInSlot(Boolean(existing.sameSexInSlot))
    setResourceKind(existing.kind === 'equipment' ? 'equipment' : 'room')
    setDraftServiceIds(
      kind === 'professional'
        ? initialProServiceIds(snap, existing.id)
        : initialRoomServiceIds(snap, existing.id),
    )
    setHoursMode(existing.hoursMode === 'own' ? 'own' : 'clinic')
    setOwnDraft(toWeekDraft(windowsOf(snap, existing.id)))
  }

  function errorText(err: unknown, fallback: string): string | null {
    if (err instanceof PanelApiError) {
      if (err.message === 'stale_tenant_response') return null
      const code = err.code as string
      if (code === 'resource_has_history') {
        return 'Não é possível excluir: este item já teve compromissos. Desative-o para manter o histórico.'
      }
      if (code === 'resource_required_by_service') {
        return 'Não é possível excluir: um serviço exige esta sala ou equipamento. Altere o serviço antes.'
      }
      if (
        code === 'reassign_conflict' ||
        code === 'appointment_not_on_resource' ||
        code === 'appointment_version_conflict'
      ) {
        return 'A agenda mudou e um destino deixou de estar livre. Nada foi alterado — revise as escolhas.'
      }
    }
    return fallback
  }

  async function reactivate() {
    if (!existing) return
    setLifecycleBusy(true)
    setFormError(null)
    setNotice(null)
    try {
      await api.setResourceActive(tenantId, existing.id, true, {
        generation,
        expectGeneration: () => generation,
      })
      await onSaved()
      setNotice(`${existing.name} voltou a aceitar novos agendamentos.`)
    } catch (err) {
      const msg = errorText(err, 'Não foi possível reativar. Tente de novo.')
      if (msg) setFormError(msg)
    } finally {
      setLifecycleBusy(false)
    }
  }

  async function submitDeactivate(selected: FutureChoice, apts: ResourceFutureAppointment[]) {
    if (!existing) return
    setLifecycleBusy(true)
    setDialogError(null)
    setFormError(null)
    setNotice(null)
    try {
      const reassignments = apts
        .filter((a) => selected[a.appointmentId] && selected[a.appointmentId] !== KEEP)
        .map((a) => ({
          appointmentId: a.appointmentId,
          targetResourceId: selected[a.appointmentId] as string,
          expectedVersion: a.version,
        }))
      const row = await api.deactivateResource(tenantId, existing.id, reassignments, {
        generation,
        expectGeneration: () => generation,
      })
      if (kind === 'professional') {
        await api.releaseProfessionalLogin?.(tenantId, existing.id, {
          generation,
          expectGeneration: () => generation,
        })
      }
      setFutureApts(null)
      await onSaved()
      // Sem particípio a concordar com o nome: profissional, sala ou equipamento, de qualquer género.
      const parts = [`${existing.name} já não recebe novos agendamentos. O histórico foi mantido.`]
      if (row.reassigned.length > 0) parts.push(`${row.reassigned.length} compromisso(s) remanejado(s).`)
      if (row.keptAppointmentIds.length > 0) {
        parts.push(
          `${row.keptAppointmentIds.length} compromisso(s) mantido(s) — trate-os na agenda se precisar.`,
        )
      }
      if (row.servicesWithoutResource && row.servicesWithoutResource.length > 0) {
        parts.push(
          'Alguns serviços ficaram sem recurso ativo nesta categoria e deixam de oferecer novos horários.',
        )
      }
      setNotice(parts.join(' '))
    } catch (err) {
      const msg = errorText(err, 'Não foi possível desativar. Nada foi alterado.')
      if (msg) {
        if (apts.length > 0) setDialogError(msg)
        else setFormError(msg)
      }
    } finally {
      setLifecycleBusy(false)
    }
  }

  async function startDeactivate() {
    if (!existing) return
    setFormError(null)
    setNotice(null)
    if (existing.futureAppointmentCount === 0) {
      await submitDeactivate({}, [])
      return
    }
    setLifecycleBusy(true)
    try {
      const out = await api.listResourceFutureAppointments(tenantId, existing.id, {
        generation,
        expectGeneration: () => generation,
      })
      if (out.appointments.length === 0) {
        setLifecycleBusy(false)
        await submitDeactivate({}, [])
        return
      }
      setChoices(defaultChoices(out.appointments))
      setDialogError(null)
      setFutureApts(out.appointments)
    } catch (err) {
      const msg = errorText(err, 'Não foi possível carregar os compromissos futuros.')
      if (msg) setFormError(msg)
    } finally {
      setLifecycleBusy(false)
    }
  }

  async function confirmDelete() {
    if (!existing) return
    setLifecycleBusy(true)
    setDialogError(null)
    try {
      if (kind === 'professional') {
        await api.releaseProfessionalLogin?.(tenantId, existing.id, {
          generation,
          expectGeneration: () => generation,
        })
      }
      await api.deleteResource(tenantId, existing.id, {
        generation,
        expectGeneration: () => generation,
      })
      setDeleteOpen(false)
      await onSaved()
      backToList()
    } catch (err) {
      const msg = errorText(err, 'Não foi possível excluir. Tente de novo.')
      if (msg) setDialogError(msg)
    } finally {
      setLifecycleBusy(false)
    }
  }

  const nameState = name
  const boundState = boundClerkUserId
  const emailState = email
  const alsoAttendantState = alsoAttendant
  async function save(self?: { name: string; clerkUserId: string; email: string }) {
    setFormError(null)
    setNotice(null)
    const name = self?.name ?? nameState
    const boundClerkUserId = self?.clerkUserId ?? boundState
    const email = self?.email ?? emailState
    const alsoAttendant = self ? false : alsoAttendantState
    // «Convidar por e-mail» vale só na ficha completa; o «Eu atendo» liga sempre à conta.
    const invitingNow = !self && inviting
    if (kind === 'professional') {
      if (invitingNow) {
        if (!emailLooksValid(email)) {
          setFormError('Escreva um e-mail válido para o convite.')
          return
        }
      } else if (!boundClerkUserId) {
        setFormError('Escolha um membro da Equipe ou convide a pessoa por e-mail.')
        return
      } else if (!email.trim()) {
        setFormError('O membro escolhido precisa de e-mail no cadastro.')
        return
      }
    }
    if (kind !== 'professional' && resourceKind === 'room' && !capacityValid) {
      setFormError('A sala atende de 1 a 50 pessoas ao mesmo tempo.')
      return
    }
    setSaving(true)
    const fo = { generation, expectGeneration: () => generation }
    try {
      const row = await api.upsertResource(
        tenantId,
        {
          kind: kind === 'professional' ? 'professional' : resourceKind,
          name,
          category: kind === 'professional' ? null : category || null,
          active,
          ...(kind === 'professional' ? { hoursMode } : {}),
          ...(kind !== 'professional' && resourceKind === 'room'
            ? {
                capacity,
                sharedSpaceNotice: sharedNotice.trim() || null,
                attendanceMode: capacity > 1 ? attendanceMode : 'cada_profissional',
                sameSexInSlot: capacity > 1 ? sameSexInSlot : false,
              }
            : {}),
        },
        {
          resourceId: existing?.id,
          ...fo,
        },
      )

      const resourceId = row.id

      if (kind === 'professional') {
        for (const s of snap.services.filter((x) => x.active)) {
          const want = draftServiceIds.includes(s.id)
          const had = s.professionalIds.includes(resourceId)
          if (want === had) continue
          const next = want
            ? [...s.professionalIds, resourceId]
            : s.professionalIds.filter((id) => id !== resourceId)
          await api.upsertService(tenantId, serviceBody(s, { professionalIds: next }), {
            serviceId: s.id,
            ...fo,
          })
        }
        if (hoursMode === 'own') {
          await api.setWeeklyWindows(tenantId, resourceId, fromWeekDraft(ownDraft), fo)
        }
        // Ao convidar, o servidor liga a um membro só se o e-mail já for de alguém da Equipe.
        const linked = await api.linkProfessionalLogin?.(
          tenantId,
          resourceId,
          {
            email: email.trim(),
            alsoAttendant,
            clerkUserId: invitingNow ? undefined : (boundClerkUserId ?? undefined),
          },
          fo,
        )
        setPendingInvite(linked?.pending ?? false)
        setTeamReload((n) => n + 1)
        setSavedLogin({
          email: email.trim(),
          alsoAttendant,
          clerkUserId: invitingNow ? null : boundClerkUserId,
        })
      } else if (resourceKind === 'room') {
        for (const s of snap.services.filter((x) => x.active)) {
          const want = draftServiceIds.includes(s.id)
          const current =
            s.roomRequirement.mode === 'rooms' ? s.roomRequirement.resourceIds : []
          const had = current.includes(resourceId)
          if (want === had) continue
          const nextIds = want
            ? [...current, resourceId]
            : current.filter((id) => id !== resourceId)
          if (nextIds.length === 0 && had) {
            throw new PanelApiError(
              400,
              'unknown',
              'Este era o único lugar do serviço. Na ficha do serviço, escolha outra sala ou Sem espaço definido.',
            )
          }
          await api.upsertService(
            tenantId,
            serviceBody(s, { roomRequirement: { mode: 'rooms', resourceIds: nextIds } }),
            { serviceId: s.id, ...fo },
          )
        }
      }

      const notes: string[] = []
      if (row.servicesWithoutResource && row.servicesWithoutResource.length > 0) {
        notes.push(
          'Alguns serviços ficaram sem recurso ativo nesta categoria e deixam de oferecer novos horários. Compromissos futuros permanecem.',
        )
      }
      if (row.overCapacity && row.overCapacity.length > 0) {
        const fmt = new Intl.DateTimeFormat('pt-BR', {
          timeZone,
          weekday: 'short',
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
        const list = row.overCapacity
          .slice(0, 10)
          .map((o) => `${fmt.format(o.startsAt)} (${o.count} pessoas)`)
          .join('; ')
        const more = row.overCapacity.length > 10 ? ` e mais ${row.overCapacity.length - 10}` : ''
        notes.push(
          `Capacidade salva. Estes horários já têm mais pessoas marcadas do que a nova capacidade, e nada foi desmarcado: ${list}${more}.`,
        )
      }
      await onSaved()
      if (notes.length > 0) {
        setNotice(notes.join(' '))
        return
      }
      if (self) {
        // Segue para o passo que falta quando o servidor já devolveu a ficha nova.
        setContinueAfterSave(true)
        return
      }
      if (!existing) {
        navigatePanel({
          kind: 'area',
          area: 'clinica',
          tenantId,
          section: kind === 'professional' ? 'profissional' : 'sala',
          entityId: row.id,
        })
        return
      }
      backToList()
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setFormError(
        friendlyError(err, 'Não foi possível salvar. Os dados do formulário foram mantidos.'),
      )
    } finally {
      setSaving(false)
    }
  }

  /**
   * «Quem atende» de uma vez (DEC-363 e DEC-371): a ficha de quem configura, ligada à conta dela,
   * e uma ficha por pessoa convidada, à espera do aceite; o convite sai no mesmo pedido. Um erro a
   * meio não repete o que já foi criado: o salvar seguinte salta essas pessoas.
   */
  const quickCreated = useRef(new Map<string, string>())
  const quickLinked = useRef(new Set<string>())
  async function saveQuick(input: QuickStartSave, self: { clerkUserId: string; email: string }) {
    setFormError(null)
    setNotice(null)
    setSaving(true)
    const fo = { generation, expectGeneration: () => generation }
    const people: Array<{ key: string; name: string; email: string; clerkUserId?: string }> = [
      ...(input.self
        ? [{ key: 'self', name: input.self, email: self.email, clerkUserId: self.clerkUserId }]
        : []),
      ...input.invites.map((i) => ({ key: i.email.toLowerCase(), name: i.name, email: i.email })),
    ]
    try {
      for (const p of people) {
        if (quickLinked.current.has(p.key)) continue
        let resourceId = quickCreated.current.get(p.key)
        if (!resourceId) {
          const row = await api.upsertResource(
            tenantId,
            { kind: 'professional', name: p.name, category: null, active: true, hoursMode: 'clinic' },
            fo,
          )
          resourceId = row.id
          quickCreated.current.set(p.key, resourceId)
        }
        await api.linkProfessionalLogin?.(
          tenantId,
          resourceId,
          { email: p.email, alsoAttendant: false, clerkUserId: p.clerkUserId },
          fo,
        )
        quickLinked.current.add(p.key)
      }
      await onSaved()
      setContinueAfterSave(true)
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setFormError(
        friendlyError(err, 'Não foi possível salvar. Os nomes e e-mails foram mantidos.'),
      )
    } finally {
      setSaving(false)
    }
  }

  const changeCountRef = useRef(changeCount)
  changeCountRef.current = changeCount
  const saveRef = useRef(save)
  saveRef.current = save
  const closeGuard = useMemo(
    () => ({
      isDirty: () => changeCountRef.current > 0,
      save: async () => {
        await saveRef.current()
      },
    }),
    [],
  )
  useClinicPanelCloseGuard(closeGuard)

  const me =
    firstProfessional && meId
      ? eligibleMembers.find((m) => m.clerkUserId === meId && m.role === 'owner')
      : undefined
  const savedSelf = continueAfterSave
    ? snap.resources.find((r) => r.kind === 'professional' && r.active)
    : undefined
  useEffect(() => {
    if (!savedSelf) return
    setContinueAfterSave(false)
    const step = setupTarget(snap, 'profissionais')
    navigatePanel(
      step
        ? { kind: 'area', area: 'clinica', tenantId, ...step }
        : { kind: 'area', area: 'clinica', tenantId, section: 'profissional', entityId: savedSelf.id },
    )
  }, [savedSelf, snap, tenantId])

  // Sem isto, a ficha completa aparecia por um instante e era trocada pelo «Eu atendo».
  const waitingForMe =
    firstProfessional
    && !fullForm
    && api.getMe != null
    && (meId === undefined || (teamMembers === null && !teamLoadError))
  if (waitingForMe) return <InlineLoading label="Carregando…" />

  if (me && !fullForm) {
    const nextLabel = setupNextLabel(afterProfessionalSaved(snap), 'profissionais', snap)
    return (
      <div className="clinic-stack clinic-form">
        <header className="clinic-page-head clinic-desktop-hide">
          <Button className="panel-icon-btn" aria-label="Voltar" onPress={backToList}>
            ‹
          </Button>
          <div className="clinic-page-head-copy">
            <h1 className="panel-title">Profissionais</h1>
            <span className="panel-subtitle">Clínica</span>
          </div>
        </header>
        <SetupTop tenantId={tenantId} snap={snap} current="profissionais" />
        <ProfessionalQuickStart
          myName={me.displayName?.trim() ?? ''}
          saving={saving}
          error={formError}
          nextLabel={nextLabel}
          myEmail={me.email?.trim() ?? ''}
          onSave={(input) =>
            void saveQuick(input, { clerkUserId: me.clerkUserId, email: me.email?.trim() ?? '' })
          }
          onFullForm={() => setFullForm(true)}
        />
      </div>
    )
  }

  return (
    <div className="clinic-stack clinic-form">
      <header className="clinic-page-head clinic-desktop-hide">
        <Button className="panel-icon-btn" aria-label="Voltar" onPress={requestLeave}>
          ‹
        </Button>
        <div className="clinic-page-head-copy">
          <h1 className="panel-title">
            {kind === 'professional'
              ? existing
                ? 'Editar profissional'
                : 'Nova profissional'
              : existing
                ? resourceKind === 'equipment'
                  ? 'Editar equipamento'
                  : 'Editar sala'
                : 'Nova sala'}
          </h1>
          <span className="panel-subtitle">Profissionais e salas</span>
        </div>
      </header>

      <TextField className="clinic-field">
        <Label>
          {kind === 'professional' ? 'Nome na agenda' : 'Nome da sala ou equipamento'}
        </Label>
        <Input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
      </TextField>

      {kind === 'professional' ? (
        <>
          {teamLoadError ? (
            <p className="clinic-form-error" role="alert">
              {teamLoadError}
            </p>
          ) : null}
          <Segmented
            label="Quem é"
            role="radio"
            value={inviting ? 'invite' : 'member'}
            onChange={(v) => {
              const next = v === 'invite'
              if (next === inviting) return
              setInviteChoice(next)
              setBoundClerkUserId(null)
              // O e-mail guardado volta quando se regressa ao modo em que foi guardado.
              setEmail(next === pendingInvite ? savedLogin.email : '')
            }}
            options={[
              { id: 'member' as const, label: 'Já está na Equipe' },
              { id: 'invite' as const, label: 'Convidar por e-mail' },
            ]}
          />
          {inviting ? (
            <TextField className="clinic-field" type="email" isRequired>
              <Label>E-mail, para o convite</Label>
              <Input
                autoComplete="off"
                inputMode="email"
                placeholder="nome@clinica.com.br"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </TextField>
          ) : eligibleMembers.length === 0 && !teamLoadError ? (
            <p className="clinic-footnote">
              Não há membros da Equipe sem ficha. Escolha «Convidar por e-mail».
            </p>
          ) : (
            <PanelSelect
              label="Membro da Equipe"
              placeholder={teamMembers ? 'Escolher pessoa' : 'Carregando Equipe…'}
              value={boundClerkUserId}
              isDisabled={!teamMembers || eligibleMembers.length === 0}
              options={eligibleMembers.map((m) => ({
                id: m.clerkUserId,
                label:
                  memberLabel(m)
                  + (m.email?.trim() ? ` · ${m.email.trim()}` : ''),
              }))}
              onChange={(id) => {
                const member = eligibleMembers.find((m) => m.clerkUserId === id)
                setBoundClerkUserId(id)
                setEmail(member?.email?.trim() ?? '')
                if (member?.role === 'owner') setAlsoAttendant(false)
                else if (member?.role === 'attendant') setAlsoAttendant(true)
              }}
            />
          )}
          {!inviting && email.trim() ? (
            <p className="clinic-footnote">Acesso: {email.trim()}</p>
          ) : null}
          {invitePending ? (
            <div className="pro-invite-state">
              {liveInvitation === null ? (
                <p className="clinic-footnote pro-invite-lapsed" role="status">
                  O convite para {savedLogin.email.trim()} já não vale: expirou ou foi cancelado.
                  A linha continua na agenda.
                </p>
              ) : (
                <p className="clinic-footnote pro-invite-pending" role="status">
                  Convite enviado para {savedLogin.email.trim()}. A linha já aparece na agenda; a
                  pessoa entra quando aceitar.
                </p>
              )}
              {liveInvitation !== undefined ? (
                <Button
                  className="panel-btn panel-btn-secondary pro-invite-resend"
                  isDisabled={resendBusy || inviteCooling}
                  onPress={() => void resendInvite()}
                >
                  {resendBusy
                    ? 'Enviando…'
                    : liveInvitation
                      ? resendButtonLabel(liveInvitation, nowMs, 'Reenviar convite')
                      : 'Enviar convite novo'}
                </Button>
              ) : null}
              {resendNote ? (
                <p
                  className={resendNote.ok ? 'clinic-footnote pro-invite-pending' : 'clinic-form-error'}
                  role={resendNote.ok ? 'status' : 'alert'}
                >
                  {resendNote.text}
                </p>
              ) : null}
            </div>
          ) : null}
          <Switch className="clinic-switch" isSelected={alsoAttendant} onChange={setAlsoAttendant}>
            <span className="clinic-switch-track" aria-hidden>
              <span className="clinic-switch-thumb" />
            </span>
            Também atende no {channel}
          </Switch>
          <p className="clinic-footnote">
            {invitePending
              ? ''
              : inviting
                ? 'O convite sai ao salvar. A linha já aparece na agenda; a pessoa entra quando aceitar. '
                : 'Ao salvar, ligamos esta ficha à conta da pessoa. '}
            A profissional vê o dia inteiro da agenda. Com o interruptor ligado, a mesma conta
            também atende no {channel}.
          </p>
        </>
      ) : (
        <>
          <Segmented
            label="Tipo"
            role="radio"
            value={resourceKind}
            onChange={(v) => {
              if (!existing) setResourceKind(v)
            }}
            options={[
              { id: 'room' as const, label: 'Sala' },
              { id: 'equipment' as const, label: 'Equipamento' },
            ]}
          />
          {showCategory ? (
            <TextField className="clinic-field">
              <Label>Categoria (opcional)</Label>
              <Input
                autoComplete="off"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Ex.: Sala com laser"
              />
            </TextField>
          ) : null}
          {resourceKind === 'room' ? (
            <>
              <div className="clinic-section">
                <h2 className="clinic-section-title">Atende ao mesmo tempo</h2>
                <div className="capacity-stepper" role="group" aria-label="Capacidade">
                  <Button
                    className="panel-btn panel-btn-ghost"
                    aria-label="Diminuir"
                    isDisabled={capacity <= 1}
                    onPress={() => setCapacity((c) => Math.max(1, c - 1))}
                  >
                    −
                  </Button>
                  <output aria-live="polite">{capacity}</output>
                  <Button
                    className="panel-btn panel-btn-ghost"
                    aria-label="Aumentar"
                    isDisabled={capacity >= 50}
                    onPress={() => setCapacity((c) => Math.min(50, c + 1))}
                  >
                    +
                  </Button>
                </div>
                <p className="clinic-footnote">
                  De 1 a 50. Com 1, a sala atende uma pessoa de cada vez — sem perguntas de modo nem
                  de sexo.
                </p>
              </div>
              {capacityValid && capacity > 1 ? (
                <>
                  <div className="clinic-section" role="radiogroup" aria-label="Modo de atendimento">
                    <h2 className="clinic-section-title">Modo de atendimento</h2>
                    <div className="mode-cards">
                      <button
                        type="button"
                        className="mode-card"
                        aria-pressed={attendanceMode === 'cada_profissional'}
                        onClick={() => setAttendanceMode('cada_profissional')}
                      >
                        <strong>Cada profissional com a seu cliente</strong>
                        <span>Cada profissional trava só a si. A sala recusa quando chega à capacidade.</span>
                      </button>
                      <button
                        type="button"
                        className="mode-card"
                        aria-pressed={attendanceMode === 'uma_para_todas'}
                        onClick={() => setAttendanceMode('uma_para_todas')}
                      >
                        <strong>Uma profissional para todas</strong>
                        <span>
                          A mesma profissional pode atender várias clientes nesta sala, até à
                          capacidade. Não fica noutra sala no mesmo horário.
                        </span>
                      </button>
                    </div>
                  </div>
                  <ClinicCheck isSelected={sameSexInSlot} onChange={setSameSexInSlot}>
                    Mesmo sexo neste horário
                  </ClinicCheck>
                  <p className="clinic-footnote">
                    Ligado, o bloco fica com o sexo da primeira marcação feminina ou masculina.
                    «Permitir os dois» naquele horário é só da responsável, na agenda.
                  </p>
                </>
              ) : null}
            </>
          ) : null}
        </>
      )}

      {existing && kind === 'professional' ? (
        <ProfessionalExtras
          resource={existing}
          tenantId={tenantId}
          snap={snap}
          api={api}
          generation={generation}
          onSaved={onSaved}
          draftServiceIds={draftServiceIds}
          onToggleService={(id) =>
            setDraftServiceIds((prev) =>
              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
            )
          }
          hoursMode={hoursMode}
          onHoursMode={setHoursMode}
          ownDraft={ownDraft}
          onOwnDraft={setOwnDraft}
        />
      ) : null}
      {existing && kind !== 'professional' ? (
        <RoomExtras
          resource={existing}
          tenantId={tenantId}
          snap={snap}
          api={api}
          generation={generation}
          onSaved={onSaved}
          draftServiceIds={draftServiceIds}
          onToggleService={(id) =>
            setDraftServiceIds((prev) =>
              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
            )
          }
          moreOpen={moreOpen}
          onMoreOpen={setMoreOpen}
          sharedNotice={sharedNotice}
          onSharedNotice={setSharedNotice}
        />
      ) : null}

      {existing ? (
        <section className="clinic-stack" aria-label="Situação">
          <p className="clinic-nav-copy">
            <strong>{active ? 'Ativo' : 'Inativo'}</strong>
            <span>
              {active
                ? existing.futureAppointmentCount > 0
                  ? `Recebe novos agendamentos · ${existing.futureAppointmentCount} futuro(s)`
                  : 'Recebe novos agendamentos'
                : 'Não recebe novos agendamentos. O histórico continua disponível.'}
            </span>
          </p>
          {active ? (
            <Button
              className="panel-btn panel-btn-ghost"
              isDisabled={lifecycleBusy || saving || changeCount > 0}
              onPress={() => void startDeactivate()}
            >
              {lifecycleBusy ? 'Aguarde…' : 'Desativar'}
            </Button>
          ) : (
            <Button
              className="panel-btn panel-btn-primary"
              isDisabled={lifecycleBusy || saving}
              onPress={() => void reactivate()}
            >
              {lifecycleBusy ? 'Aguarde…' : 'Reativar'}
            </Button>
          )}
          <p className="clinic-footnote">
            Desativar retira de novos agendamentos e mantém o histórico. Compromissos futuros
            nunca são cancelados automaticamente: você escolhe remanejar ou manter cada um.
          </p>
          {existing.hasAppointmentHistory === false ? (
            <Button
              className="panel-btn-danger"
              isDisabled={lifecycleBusy || saving}
              onPress={() => {
                setDialogError(null)
                setDeleteOpen(true)
              }}
            >
              {`Excluir ${label}`}
            </Button>
          ) : (
            <p className="clinic-footnote">
              Já teve compromissos, por isso não pode ser excluído — só desativado.
            </p>
          )}
        </section>
      ) : null}

      {notice ? (
        <p className="clinic-banner clinic-banner-inline" role="status">
          {notice}
        </p>
      ) : null}
      {formError ? (
        <p className="clinic-form-error" role="alert">
          {formError}
        </p>
      ) : null}

      <DraftSaveBar
        count={changeCount}
        effect={effect}
        saving={saving}
        onDiscard={discardDraft}
        onSave={() => void save()}
      />
      {changeCount === 0 && !existing ? (
        <div className="clinic-footer-actions">
          <Button
            className="panel-btn panel-btn-primary"
            isDisabled={saving || !name.trim()}
            onPress={() => void save()}
          >
            {saving ? 'Salvando…' : 'Salvar'}
          </Button>
        </div>
      ) : null}
      {notice ? (
        <Button
          className="panel-btn panel-btn-ghost"
          onPress={() =>
            navigatePanel({
              kind: 'area',
              area: 'clinica',
              tenantId,
              section: 'recursos',
            })
          }
        >
          Voltar à lista
        </Button>
      ) : null}
      {existing ? (
        <>
          <FutureAppointmentsDialog
            open={futureApts !== null}
            resourceName={existing.name}
            kind={kind}
            timeZone={timeZone}
            appointments={futureApts ?? []}
            choices={choices}
            busy={lifecycleBusy}
            error={dialogError}
            onChange={setChoices}
            onClose={() => setFutureApts(null)}
            onConfirm={() => void submitDeactivate(choices, futureApts ?? [])}
          />
          <DeleteResourceDialog
            open={deleteOpen}
            resourceName={existing.name}
            busy={lifecycleBusy}
            error={dialogError}
            onClose={() => setDeleteOpen(false)}
            onConfirm={() => void confirmDelete()}
          />
        </>
      ) : null}
      <UnsavedChangesDialog
        open={unsavedOpen}
        busy={saving}
        onContinue={() => setUnsavedOpen(false)}
        onDiscard={() => {
          discardDraft()
          setUnsavedOpen(false)
          backToList()
        }}
        onSave={() => {
          void (async () => {
            await save()
            setUnsavedOpen(false)
          })()
        }}
      />
    </div>
  )
}
