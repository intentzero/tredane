import { CalendarPlus, ChevronLeft, ChevronRight, Ellipsis, Eye, EyeOff, MessageCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useAgendaChangedTick } from '../../agendaNovelties'
import { eventConcernsContact, useInboxRealtime } from '../../realtime/InboxRealtime'
import { requestAgendarOpen } from './agendarFocus'
import { Button, Menu, MenuItem, MenuTrigger, Popover, Switch } from 'react-aria-components'
import {
  PanelApiError,
  type ContactAppointmentItem,
  type InboxContactDetail,
  type PanelApi,
} from '../../api'
import { navigatePanel } from '../../routes'
import { ErrorState, LoadingState } from '../../states/StatusScreens'
import { BlockContactDialog } from './BlockContactDialog'
import { ContactProfileSection, ContactSexField } from './ContactProfileSection'
import { DeleteContactDialog } from './DeleteContactDialog'
import { contactLabel, conversationBadge, maskPhone, relativeTime } from './format'
import { friendlyError } from '../../copy/errors'
import { Badge } from '../../states/Badge'
import { useContactPhotoBirthday } from './ContactPhotoBirthday'
import { useStaffLabel } from '../../team/TeamDirectory'
import { useContentEntry } from '../../../ui/stepMotion'

type Props = {
  tenantId: string
  contactId: string
  conversationId?: string
  api: PanelApi
  generation: number
  /** Só owner vê e executa exclusão (clinic.contacts.delete). */
  isOwner: boolean
  /**
   * Origem da ficha: Conversas (sidepane / Contato) ou Clientes (directório).
   * Mesmo conteúdo canónico (Opção C Confirmada).
   */
  origin?: 'conversas' | 'clientes'
  /**
   * DEC-162 / DEC-074: quando o Contato está no contexto da conversa (painel desktop),
   * Agendar abre o fluxo in-context do pai em vez de ir para a área Agenda.
   */
  onAgendar?: () => void
}

function formatPhone(waId: string): string {
  const d = waId.replace(/\D/g, '')
  if (d.length === 13 && d.startsWith('55')) return `+55 ${d.slice(2, 4)} ${d.slice(4, 9)}-${d.slice(9)}`
  if (d.length === 12 && d.startsWith('55')) return `+55 ${d.slice(2, 4)} ${d.slice(4, 8)}-${d.slice(8)}`
  return `+${d}`
}

function formatAppointmentWhen(startsAt: number, endsAt: number): string {
  const start = new Date(startsAt)
  const end = new Date(endsAt)
  const day = start.toLocaleString('pt-BR', { dateStyle: 'short' })
  const from = start.toLocaleString('pt-BR', { timeStyle: 'short' })
  const to = end.toLocaleString('pt-BR', { timeStyle: 'short' })
  return `${day}, ${from}–${to}`
}

function AppointmentBlock({
  title,
  items,
  tenantId,
}: {
  title: string
  items: ContactAppointmentItem[]
  tenantId: string
}) {
  if (items.length === 0) return null
  return (
    <div className="inbox-contact-appts">
      {title ? <h3 className="inbox-contact-h3">{title}</h3> : null}
      <ul className="inbox-contact-appt-list">
        {items.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              className="inbox-contact-appt"
              onClick={() =>
                navigatePanel({
                  kind: 'area',
                  area: 'agenda',
                  tenantId,
                  section: 'compromisso',
                  appointmentId: a.id,
                })
              }
            >
              <strong>
                {formatAppointmentWhen(a.startsAt, a.endsAt)} · {a.serviceName}
              </strong>
              <span>
                {a.status === 'confirmed' ? 'Confirmado' : 'Cancelado'}
                {a.professionalName ? ` · ${a.professionalName}` : ''}
                {a.roomResourceName ? ` · ${a.roomResourceName}` : ''}
                {a.changeReason ? ` · ${a.changeReason}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function deleteErrorMessage(err: unknown): string {
  if (err instanceof PanelApiError) {
    if (err.code === 'permission_denied' || err.status === 403) {
      return 'Só o responsável pode excluir contatos.'
    }
    if (err.status === 404) {
      return 'Contato já não está disponível.'
    }
    if (err.status === 409) {
      return 'Não foi possível excluir agora. Tente de novo.'
    }
  }
  return 'Não foi possível excluir o contato. Tente de novo.'
}

export function InboxContactScreen({
  tenantId,
  contactId,
  conversationId,
  api,
  generation,
  isOwner,
  origin = 'conversas',
  onAgendar,
}: Props) {
  const staffName = useStaffLabel()
  const [data, setData] = useState<InboxContactDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  // DEC-356: a ficha sobe como folha com o carregando; o conteúdo entra quando chega.
  const contentEntry = useContentEntry(data !== null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteSuccess, setDeleteSuccess] = useState<string | null>(null)
  const [blockOpen, setBlockOpen] = useState(false)
  const [blockBusy, setBlockBusy] = useState(false)
  const [blockError, setBlockError] = useState<string | null>(null)
  const [showPhone, setShowPhone] = useState(false)
  const [showPast, setShowPast] = useState(false)
  const [signalWaivedDraft, setSignalWaivedDraft] = useState(false)
  const [waiveChip, setWaiveChip] = useState<string | null>(null)
  const [waiveBusy, setWaiveBusy] = useState(false)
  const [waiveError, setWaiveError] = useState<string | null>(null)
  const [waiveNotice, setWaiveNotice] = useState<string | null>(null)

  const WAIVE_CHIPS = [
    'Cliente frequente',
    'Indicação da owner',
    'Pacote / cortesia',
    'Outro',
  ] as const

  // A ficha reusa a mesma instância ao trocar de cliente (Clientes 2 colunas /
  // sidepane). Sem reset, «Mostrar telefone» e o resumo da IA vazavam.
  useEffect(() => {
    setShowPhone(false)
    setShowPast(false)
    setConfirmOpen(false)
    setDeleteError(null)
    setBlockOpen(false)
    setBlockError(null)
    setWaiveChip(null)
    setWaiveError(null)
    setWaiveNotice(null)
  }, [contactId])

  // Relê a ficha quando a agenda muda (próximo horário, horários do contato).
  const agendaTick = useAgendaChangedTick()
  // Relê a ficha no tempo real: (re)ligação ou evento deste contato ou de uma das
  // conversas dele (assumir, transferir, devolver à IA, etapa, encerrar). Até
  // 12/12/2026 só relia ao trocar de contato e a situação «Atendendo» ficava velha.
  // Fora de um InboxRealtimeProvider (Clientes) não faz nada.
  const [liveTick, setLiveTick] = useState(0)
  const knownConversations = useRef<string[]>([])
  knownConversations.current = [
    ...(conversationId ? [conversationId] : []),
    ...(data?.contact.id === contactId ? data.conversations.map((c) => c.id) : []),
  ]
  useInboxRealtime((signals) => {
    const relevant = signals.some(
      (s) =>
        s.kind === 'resync' ||
        eventConcernsContact(s.event, contactId, knownConversations.current),
    )
    if (relevant) setLiveTick((n) => n + 1)
  })
  // A releitura pela agenda não apaga o que a pessoa está a editar (isenção do sinal).
  const draftsFor = useRef<string | null>(null)
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const res = await api.getInboxContact(tenantId, contactId, {
          generation,
          expectGeneration: () => generation,
        })
        if (!cancelled) {
          setData(res)
          if (draftsFor.current !== contactId) {
            draftsFor.current = contactId
            setSignalWaivedDraft(res.contact.signalWaived === true)
            setWaiveChip(res.contact.signalWaiveReason ?? null)
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(friendlyError(err, 'Não foi possível abrir este contato.'))
          setData(null)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [api, tenantId, contactId, generation, agendaTick, liveTick])

  // DEC-349: foto, tela cheia e aniversário. Hook antes dos retornos antecipados.
  const photoParts = useContactPhotoBirthday({
    api,
    tenantId,
    contactId,
    label: data ? contactLabel(data.contact) : '',
    address: data?.contact.waId ?? '',
    details: data?.details,
    conversations: data?.conversations ?? [],
    canEdit: data?.contact.blockedAt == null,
    onDetails: (details) =>
      setData((prev) =>
        prev
          ? { ...prev, details, contact: { ...prev.contact, photoId: details.photo?.id ?? null } }
          : prev,
      ),
  })

  if (deleteSuccess) {
    return (
      <div className="inbox-contact">
        <p className="inbox-notice inbox-notice-ok" role="status">
          {deleteSuccess}
        </p>
        <LoadingState label="A voltar à lista…" />
      </div>
    )
  }

  if (loading && !data) return <LoadingState label="Carregando contato…" />
  if (error && !data) {
    return (
      <ErrorState
        title="Contato indisponível"
        description={error}
        actionLabel="Voltar"
        onAction={() =>
          navigatePanel(
            origin === 'clientes'
              ? { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
              : conversationId
                ? {
                    kind: 'area',
                    area: 'conversas',
                    tenantId,
                    section: 'thread',
                    conversationId,
                  }
                : { kind: 'area', area: 'conversas', tenantId, section: 'lista' },
          )
        }
      />
    )
  }
  if (!data) return null

  const label = contactLabel(data.contact)
  const summaryConversationId =
    conversationId ??
    data.conversations.find((c) => c.status !== 'closed')?.id ??
    data.conversations[0]?.id
  const upcoming = data.appointments?.upcoming ?? []
  const past = data.appointments?.past ?? []
  const focusConversation = data.conversations.find((c) => c.id === summaryConversationId) ?? null
  const otherConversations = data.conversations.filter((c) => c.id !== focusConversation?.id)
  const nextAppointment = upcoming[0] ?? null

  async function handleBlock(reason: string | null) {
    setBlockBusy(true)
    setBlockError(null)
    try {
      const res = await api.blockInboxContact(
        tenantId,
        contactId,
        { reason },
        { generation, expectGeneration: () => generation },
      )
      setData((prev) => (prev ? { ...prev, contact: { ...prev.contact, ...res.contact } } : prev))
      setBlockOpen(false)
    } catch {
      setBlockError('Não foi possível bloquear agora. Tente de novo.')
    } finally {
      setBlockBusy(false)
    }
  }

  async function handleUnblock() {
    setBlockBusy(true)
    setBlockError(null)
    try {
      const res = await api.unblockInboxContact(tenantId, contactId, {
        generation,
        expectGeneration: () => generation,
      })
      setData((prev) => (prev ? { ...prev, contact: { ...prev.contact, ...res.contact } } : prev))
    } catch {
      setBlockError('Não foi possível desbloquear agora. Tente de novo.')
    } finally {
      setBlockBusy(false)
    }
  }

  async function handleSaveSignalWaive() {
    if (signalWaivedDraft && !waiveChip?.trim()) {
      setWaiveError('Escolha o motivo da isenção.')
      return
    }
    setWaiveBusy(true)
    setWaiveError(null)
    setWaiveNotice(null)
    try {
      const res = await api.setContactSignalWaive(
        tenantId,
        contactId,
        {
          waived: signalWaivedDraft,
          reason: signalWaivedDraft ? waiveChip : null,
        },
        { generation, expectGeneration: () => generation },
      )
      setData((prev) => (prev ? { ...prev, contact: { ...prev.contact, ...res.contact } } : prev))
      setSignalWaivedDraft(res.contact.signalWaived === true)
      setWaiveChip(res.contact.signalWaiveReason ?? null)
      setWaiveNotice(
        res.contact.signalWaived
          ? 'Isenção salva. O Agendar confirma sem pedir Pix.'
          : 'Isenção removida. Volta a valer o sinal da clínica.',
      )
    } catch (err) {
      setWaiveError(friendlyError(err, 'Não foi possível salvar a isenção.'))
    } finally {
      setWaiveBusy(false)
    }
  }

  async function handleDelete() {
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      const result = await api.deleteContact(tenantId, contactId, {
        generation,
        expectGeneration: () => generation,
      })
      // Sem PII — só contagens e id de auditoria.
      setDeleteSuccess(
        `Contato excluído. ${result.deletedMessageCount} mensagem(ns) e ${result.deletedAttachmentCount} anexo(s) removidos` +
          (result.anonymizedAppointmentCount > 0
            ? `; ${result.anonymizedAppointmentCount} compromisso(s) anonimizado(s)`
            : '') +
          '.',
      )
      setConfirmOpen(false)
      setData(null)
      // Voltar já à lista — evita thread/pipeline em cache com o contato ainda aberto.
      navigatePanel(
        origin === 'clientes'
          ? { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
          : { kind: 'area', area: 'conversas', tenantId, section: 'lista' },
      )
    } catch (err) {
      // Não registar nome/telefone no console — mensagem genérica ao usuário.
      setDeleteError(deleteErrorMessage(err))
      setConfirmOpen(false)
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <div className="inbox-contact" data-content-entry={contentEntry ? '' : undefined}>
      <header className="inbox-thread-header">
        <Button
          className="panel-icon-btn"
          aria-label="Voltar"
          onPress={() =>
            navigatePanel(
              origin === 'clientes'
                ? { kind: 'area', area: 'clientes', tenantId, section: 'lista' }
                : conversationId
                  ? {
                      kind: 'area',
                      area: 'conversas',
                      tenantId,
                      section: 'thread',
                      conversationId,
                    }
                  : { kind: 'area', area: 'conversas', tenantId, section: 'lista' },
            )
          }
        >
          <ChevronLeft aria-hidden size={22} strokeWidth={2} />
        </Button>
        <div className="inbox-thread-title">
          <span className="inbox-thread-name">{label}</span>
          <span className="inbox-thread-sub">Informações do contato</span>
        </div>
        <MenuTrigger>
          <Button className="panel-icon-btn" aria-label="Mais ações">
            <Ellipsis aria-hidden size={22} strokeWidth={2} />
          </Button>
          <Popover className="panel-popover" placement="bottom end">
            <Menu
              className="panel-menu"
              aria-label="Mais ações do contato"
              onAction={(key) => {
                if (key === 'acomp') {
                  navigatePanel({
                    kind: 'area',
                    area: 'acompanhamento',
                    tenantId,
                    section: 'quadro',
                  })
                }
              }}
            >
              <MenuItem id="acomp" className="panel-menu-item">
                Ver no Acompanhamento
                <ChevronRight aria-hidden size={16} />
              </MenuItem>
            </Menu>
          </Popover>
        </MenuTrigger>
      </header>

      <div className="ic-id">
        {photoParts.hero}
        <h2 className="ic-name">{label}</h2>
        <span className="ic-phone">
          <span aria-live="polite">
            {showPhone ? formatPhone(data.contact.waId) : maskPhone(data.contact.waId)}
          </span>
          <Button
            className="panel-icon-btn ic-eye"
            aria-label={showPhone ? 'Ocultar telefone' : 'Mostrar telefone'}
            onPress={() => setShowPhone((v) => !v)}
          >
            {showPhone ? <EyeOff aria-hidden size={16} /> : <Eye aria-hidden size={16} />}
          </Button>
        </span>
        <span className="ic-since">
          Primeiro contato{' '}
          {new Date(data.contact.createdAt).toLocaleString('pt-BR', {
            dateStyle: 'short',
            timeStyle: 'short',
          })}
        </span>
        {data.contact.signalWaived ? (
          <span className="ic-signal-waived-pill">Sinal dispensado</span>
        ) : null}
      </div>

      {/* DEC-162 / Clientes: atalhos para agendar e abrir a conversa, sem passar pelo ⋮. */}
      {data.contact.blockedAt == null ? (
        <div className="ic-shortcuts">
          <Button
            className="panel-btn-primary panel-btn-accent ic-shortcut"
            onPress={() => {
              // DEC-162: Contato aberto numa conversa ativa — Agendar no contexto da conversa
              // (painel desktop / folha no celular), sem abandonar a thread pela área Agenda.
              if (onAgendar) {
                onAgendar()
                return
              }
              if (origin === 'conversas' && conversationId) {
                requestAgendarOpen()
                navigatePanel({
                  kind: 'area',
                  area: 'conversas',
                  tenantId,
                  section: 'thread',
                  conversationId,
                })
                return
              }
              navigatePanel({
                kind: 'area',
                area: 'agenda',
                tenantId,
                section: 'agendar',
                contactId,
                conversationId: summaryConversationId,
              })
            }}
          >
            <CalendarPlus aria-hidden size={18} strokeWidth={2} />
            Agendar
          </Button>
          {summaryConversationId && origin === 'clientes' ? (
            <Button
              className="panel-btn-secondary ic-shortcut"
              onPress={() =>
                navigatePanel({
                  kind: 'area',
                  area: 'conversas',
                  tenantId,
                  section: 'thread',
                  conversationId: summaryConversationId,
                })
              }
            >
              <MessageCircle aria-hidden size={18} strokeWidth={2} />
              Abrir conversa
            </Button>
          ) : null}
        </div>
      ) : null}

      {data.contact.blockedAt != null ? (
        <div className="ic-card ic-blocked" role="status">
          <p className="ic-blocked-text">
            <strong>Contato bloqueado.</strong> Bloqueado por{' '}
            {data.contact.blockedByDisplayName ?? 'uma pessoa da equipe'}. Mensagens novas não
            aparecem e ninguém consegue responder.
          </p>
          {blockError ? (
            <p className="inbox-notice" role="alert">
              {blockError}
            </p>
          ) : null}
          <Button
            className="panel-btn-secondary"
            isDisabled={blockBusy}
            onPress={() => void handleUnblock()}
          >
            {blockBusy ? 'Desbloqueando…' : 'Desbloquear contato'}
          </Button>
        </div>
      ) : null}

      <dl className="ic-card ic-now" aria-label="Situação">
        {focusConversation ? (
          <>
            <div>
              <dt>Conversa</dt>
              <dd>
                <Badge tone={conversationBadge(focusConversation).tone}>
                  {conversationBadge(focusConversation).label}
                </Badge>
              </dd>
            </div>
            {focusConversation.status !== 'closed' ? (
              <div>
                <dt>Atendendo</dt>
                <dd>
                  {focusConversation.assigneeClerkUserId || focusConversation.assigneeDisplayName
                    ? staffName(focusConversation.assigneeClerkUserId, focusConversation.assigneeDisplayName, 'Equipe')
                    : 'Ninguém assumiu'}
                </dd>
              </div>
            ) : null}
          </>
        ) : null}
        <div>
          <dt>Próximo horário</dt>
          <dd>
            {nextAppointment ? (
              <button
                type="button"
                className="ic-link"
                onClick={() =>
                  navigatePanel({
                    kind: 'area',
                    area: 'agenda',
                    tenantId,
                    section: 'compromisso',
                    appointmentId: nextAppointment.id,
                  })
                }
              >
                {formatAppointmentWhen(nextAppointment.startsAt, nextAppointment.endsAt)}
              </button>
            ) : (
              <span className="ic-muted">Nenhum marcado</span>
            )}
          </dd>
        </div>
      </dl>

      {photoParts.photoCard}
      {photoParts.birthdayCard}
      {photoParts.dialogs}

      {data.profile ? (
        <ContactSexField
          sex={data.profile.sex}
          canEdit={data.contact.blockedAt == null}
          onSetSex={async (sex) => {
            const res = await api.setContactSex(tenantId, contactId, sex, {
              generation,
              expectGeneration: () => generation,
            })
            setData((prev) => (prev ? { ...prev, profile: res.profile } : prev))
          }}
        />
      ) : null}

      {data.contact.blockedAt == null ? (
        <section className="ic-card ic-signal-waive" aria-labelledby="c-sinal">
          <div className="ic-signal-waive-head">
            <div>
              <h3 id="c-sinal">Dispensar sinal neste cliente</h3>
              <p className="clinic-footnote" style={{ margin: '6px 0 0' }}>
                Com isto ligado, o Agendar confirma sem pedir Pix — mesmo com o sinal global ativo na
                clínica.
              </p>
            </div>
            <Switch
              className="clinic-switch"
              isSelected={signalWaivedDraft}
              onChange={(v) => {
                setSignalWaivedDraft(v)
                setWaiveError(null)
                setWaiveNotice(null)
              }}
              aria-label="Dispensar sinal"
            >
              <span className="clinic-switch-track" aria-hidden>
                <span className="clinic-switch-thumb" />
              </span>
            </Switch>
          </div>
          {signalWaivedDraft ? (
            <div>
              <span className="clinic-deadline-label">Motivo (obrigatório · histórico)</span>
              <div className="ic-signal-waive-pills" role="group" aria-label="Motivo">
                {WAIVE_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    className="ic-signal-waive-pill"
                    aria-pressed={waiveChip === chip}
                    onClick={() => setWaiveChip(chip)}
                  >
                    {chip}
                  </button>
                ))}
              </div>
              {data.contact.signalWaived && data.contact.signalWaivedAt ? (
                <p className="clinic-footnote">
                  {data.contact.signalWaivedByDisplayName ?? 'Equipe'}
                  {' · '}
                  {new Date(data.contact.signalWaivedAt).toLocaleString('pt-BR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                  . Não cancela cobranças já enviadas. Não altera as regras globais do Recebimento.
                </p>
              ) : (
                <p className="clinic-footnote">
                  Não cancela cobranças já enviadas. Não altera as regras globais do Recebimento.
                </p>
              )}
            </div>
          ) : null}
          {waiveError ? (
            <p className="inbox-notice" role="alert">
              {waiveError}
            </p>
          ) : null}
          {waiveNotice ? (
            <p className="inbox-notice inbox-notice-ok" role="status">
              {waiveNotice}
            </p>
          ) : null}
          <Button
            className="panel-btn-primary"
            isDisabled={waiveBusy || (signalWaivedDraft && !waiveChip)}
            onPress={() => void handleSaveSignalWaive()}
          >
            {waiveBusy ? 'Salvando…' : 'Salvar isenção'}
          </Button>
          <p className="clinic-footnote" style={{ margin: 0 }}>
            {isOwner
              ? 'Responsável: também as regras em Recebimento (valor, prazo, política gerada).'
              : 'Atendente: só esta isenção. A responsável altera as regras em Recebimento.'}
          </p>
        </section>
      ) : null}

      {data.profile ? <ContactProfileSection profile={data.profile} /> : null}

      {upcoming.length > 1 || past.length > 0 ? (
        <section className="ic-sec" aria-labelledby="ic-hor">
          <h2 id="ic-hor" className="ic-h">
            Horários
          </h2>
          <AppointmentBlock title="" items={upcoming.slice(1)} tenantId={tenantId} />
          {past.length > 0 ? (
            // DEC-162: poucos horários anteriores aparecem logo; muitos ficam atrás do botão.
            showPast || past.length <= 3 ? (
              <AppointmentBlock title="Anteriores" items={past} tenantId={tenantId} />
            ) : (
              <Button className="ic-more" onPress={() => setShowPast(true)}>
                Ver {past.length} {past.length === 1 ? 'anterior' : 'anteriores'}
              </Button>
            )
          ) : null}
        </section>
      ) : null}

      {otherConversations.length > 0 ? (
        <section className="ic-sec" aria-labelledby="ic-conv">
          <h2 id="ic-conv" className="ic-h">
            Outras conversas
          </h2>
          <ul className="inbox-list">
            {otherConversations.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="inbox-row"
                  onClick={() =>
                    navigatePanel({
                      kind: 'area',
                      area: 'conversas',
                      tenantId,
                      section: 'thread',
                      conversationId: c.id,
                    })
                  }
                >
                  <span className="inbox-row-main">
                    <span className="inbox-row-top">
                      <Badge tone={conversationBadge(c).tone}>{conversationBadge(c).label}</Badge>
                      <span className="inbox-row-time">{relativeTime(c.lastMessageAt)}</span>
                    </span>
                    <span className="inbox-row-preview">{c.lastMessagePreview ?? '—'}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {upcoming.length === 0 && past.length === 0 && otherConversations.length === 0 ? (
        <p className="inbox-contact-note">Primeira conversa com a clínica. Sem horários anteriores.</p>
      ) : null}

      {/*
        Bloquear / Excluir ficam no rodapé do painel (ConversasControlesContato), não no ⋮
        do header: no desktop o .inbox-thread-header está display:none no sidepane e na
        ficha Clientes, então o menu «Mais ações» do #610 tornava as ações invisíveis.
      */}
      {/*
        Bloquear / Excluir no fim, em linhas (DEC-162, M-70): a explicação fica no diálogo
        de confirmação. No desktop o ⋮ do cabeçalho está oculto, por isso ficam aqui.
      */}
      {data.contact.blockedAt == null || isOwner ? (
        <section className="ic-card ic-danger-rows" aria-label="Ações sobre o contato">
          {blockError && data.contact.blockedAt == null ? (
            <p className="inbox-notice" role="alert">
              {blockError}
            </p>
          ) : null}
          {deleteError ? (
            <p className="inbox-notice" role="alert">
              {deleteError}
            </p>
          ) : null}
          {data.contact.blockedAt == null ? (
            <Button
              className="ic-danger-row"
              onPress={() => {
                setBlockError(null)
                setBlockOpen(true)
              }}
            >
              <span>Bloquear contato</span>
              <ChevronRight aria-hidden size={18} />
            </Button>
          ) : null}
          {isOwner ? (
            <Button
              className="ic-danger-row"
              onPress={() => {
                setDeleteError(null)
                setConfirmOpen(true)
              }}
            >
              <span>Excluir contato</span>
              <ChevronRight aria-hidden size={18} />
            </Button>
          ) : null}
        </section>
      ) : null}

      <BlockContactDialog
        open={blockOpen}
        contactLabel={label}
        busy={blockBusy}
        hasPendingPix={data?.hasPendingPix === true}
        error={blockError}
        onClose={() => setBlockOpen(false)}
        onConfirm={(reason) => {
          void handleBlock(reason)
        }}
      />

      <DeleteContactDialog
        open={confirmOpen}
        contactLabel={label}
        busy={deleteBusy}
        onClose={() => {
          if (!deleteBusy) setConfirmOpen(false)
        }}
        onConfirm={() => {
          void handleDelete()
        }}
      />
    </div>
  )
}
