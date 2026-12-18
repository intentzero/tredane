import { CalendarPlus, ChevronLeft, ChevronRight, Ellipsis, Eye, EyeOff, MessageCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { nextUpcoming, splitByNow } from '../../upcoming'
import { useAgendaChangedTick } from '../../agendaNovelties'
import { eventConcernsContact, useInboxRealtime } from '../../realtime/InboxRealtime'
import { requestAgendarOpen } from './agendarFocus'
import { Button, Menu, MenuItem, MenuTrigger, Popover, Switch } from 'react-aria-components'
import {
  PanelApiError,
  type InboxContactDetail,
  type PanelApi,
} from '../../api'
import { navigatePanel } from '../../routes'
import { fichaAfterDeleteRoute, fichaBackRoute } from './fichaBack'
import { forgetFicha, peekFicha, takeFicha } from './fichaPrefetch'
import { ErrorState, LoadingState } from '../../states/StatusScreens'
import { BlockContactDialog } from './BlockContactDialog'
import { ContactSexField } from './ContactProfileSection'
import { ContactHistorySheet } from './ContactHistorySheet'
import { FichaRow, FichaSheet } from './FichaSheet'
import { DeleteContactDialog } from './DeleteContactDialog'
import { contactLabel, conversationBadge, maskPhone, relativeTime } from './format'
import { friendlyError } from '../../copy/errors'
import { Badge } from '../../states/Badge'
import { BirthdaySheet, birthdayRowValue, deletionRequestText, useContactPhotoBirthday } from './ContactPhotoBirthday'
import { firstNameOf } from './contactIdentity'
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
  /** Aberta pela folha do contato em andamento: o «Voltar» devolve a essa folha. */
  fromOpportunityId?: string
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

/** «Contato novo · chegou em 13/12» ou «Cliente desde março de 2026» (DEC-358). */
export function contactSinceLine(createdAt: number, hasAppointments: boolean, nowMs = Date.now()): string {
  const d = new Date(createdAt)
  if (!hasAppointments) {
    const sameYear = d.getFullYear() === new Date(nowMs).getFullYear()
    const day = d.toLocaleString('pt-BR', sameYear ? { day: '2-digit', month: '2-digit' } : { dateStyle: 'short' })
    return `Contato novo · chegou em ${day}`
  }
  return `Cliente desde ${d.toLocaleString('pt-BR', { month: 'long', year: 'numeric' })}`
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many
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
  fromOpportunityId,
  onAgendar,
}: Props) {
  const backRoute = fichaBackRoute({ tenantId, origin, conversationId, fromOpportunityId })
  const staffName = useStaffLabel()
  // DEC-359 (ii): se o toque já trouxe a ficha, ela nasce com os dados e sem carregando.
  const [data, setData] = useState<InboxContactDetail | null>(() =>
    peekFicha(api, tenantId, generation, contactId),
  )
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(() => data === null)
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
  // DEC-358: cada assunto editável abre a sua folha; a ficha só mostra valores.
  type Sheet = 'history' | 'birthday' | 'sex' | 'signal' | 'others' | 'danger' | null
  const [sheet, setSheet] = useState<Sheet>(null)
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
    setSheet(null)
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
  // A primeira leitura deste contato (antes de qualquer releitura) pode usar o pedido do toque.
  const readKey = `${tenantId}|${generation}|${contactId}|${agendaTick}|${liveTick}`
  const firstRead = useRef<string | null>(readKey)
  const lastContact = useRef(contactId)
  if (lastContact.current !== contactId) {
    lastContact.current = contactId
    firstRead.current = readKey
  }
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const fetchNow = () =>
          api.getInboxContact(tenantId, contactId, {
            generation,
            expectGeneration: () => generation,
          })
        // O pedido feito ao tocar serve só a primeira leitura; se falhou, pede-se de novo aqui.
        const early = firstRead.current === readKey ? takeFicha(api, tenantId, generation, contactId) : null
        const res = early ? await early.catch(fetchNow) : await fetchNow()
        if (!cancelled) {
          forgetFicha(api, tenantId, generation, contactId)
          firstRead.current = null
        }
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
          navigatePanel(backRoute)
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
  // «Próximo horário» só o que ainda não começou, no relógio da tela (a ficha fica aberta).
  const { upcoming, past } = splitByNow(
    data.appointments?.upcoming ?? [],
    data.appointments?.past ?? [],
    Date.now(),
  )
  const focusConversation = data.conversations.find((c) => c.id === summaryConversationId) ?? null
  const otherConversations = data.conversations.filter((c) => c.id !== focusConversation?.id)
  const nextAppointment = nextUpcoming(upcoming, Date.now())
  const canEdit = data.contact.blockedAt == null
  const canBlock = data.contact.blockedAt == null
  const first = firstNameOf(label) ?? 'a cliente'
  // Sem nome, o rótulo já é o telefone: não se repete numa segunda linha (DEC-358).
  const noName = !data.contact.displayName?.trim()
  const birthdayValue = birthdayRowValue(data.details)
  const eyeButton = (
    <Button
      className="panel-icon-btn ic-eye"
      aria-label={showPhone ? 'Ocultar telefone' : 'Mostrar telefone'}
      onPress={() => setShowPhone((v) => !v)}
    >
      {showPhone ? <EyeOff aria-hidden size={16} /> : <Eye aria-hidden size={16} />}
    </Button>
  )
  const hasHistory = (data.profile?.booked ?? 0) > 0 || upcoming.length + past.length > 0
  const focusBadge = focusConversation ? conversationBadge(focusConversation) : null
  const focusAssigned =
    focusConversation != null &&
    focusConversation.status !== 'closed' &&
    (focusConversation.assigneeClerkUserId || focusConversation.assigneeDisplayName)
  // DEC-358: «Conversa» e «Atendendo» numa só linha. Pessoa → o nome; sem pessoa → o
  // estado da conversa (IA, precisa de alguém, encerrada) ou «Ninguém assumiu».
  const whoAttends = !focusConversation || !focusBadge ? null : focusAssigned ? (
    staffName(focusConversation.assigneeClerkUserId, focusConversation.assigneeDisplayName, 'Equipe')
  ) : focusBadge.kind === 'unassigned' || focusBadge.kind === 'new' ? (
    'Ninguém assumiu'
  ) : (
    <Badge tone={focusBadge.tone}>{focusBadge.label}</Badge>
  )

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
      navigatePanel(fichaAfterDeleteRoute({ tenantId, origin, conversationId, fromOpportunityId }))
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
            navigatePanel(backRoute)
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
        <div className="ic-id-text">
          <div className="ic-id-name">
            <h2 className="ic-name">{noName && showPhone ? formatPhone(data.contact.waId) : label}</h2>
            {noName ? eyeButton : null}
          </div>
          {noName ? null : (
            <span className="ic-phone">
              <span aria-live="polite">
                {showPhone ? formatPhone(data.contact.waId) : maskPhone(data.contact.waId)}
              </span>
              {eyeButton}
            </span>
          )}
          <span className="ic-since">
            {contactSinceLine(data.contact.createdAt, upcoming.length + past.length > 0)}
          </span>
        </div>
      </div>

      {(data.profile?.labels.length ?? 0) > 0 || data.contact.signalWaived ? (
        <ul className="ic-tags" aria-label="Etiquetas">
          {data.profile?.labels.map((l) => (
            <li key={l.id}>
              <Badge tone={l.id === 'frequente' ? 'open' : 'wait'}>{l.text}</Badge>
            </li>
          ))}
          {data.contact.signalWaived ? (
            <li>
              <span className="ic-signal-waived-pill">Sinal dispensado</span>
            </li>
          ) : null}
        </ul>
      ) : null}

      {data.details?.dataDeletionRequestedAt ? (
        <p className="inbox-notice ic-id-notice" role="status">
          {deletionRequestText(data.details.dataDeletionRequestedAt, Date.now(), (d) =>
            d.toLocaleDateString('pt-BR'),
          )}{' '}
          Confirme com {first} antes de excluir o contato.
        </p>
      ) : null}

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
              aria-label="Abrir conversa"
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
              Conversa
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

      <dl className="ic-card ic-now" aria-label="Agora">
        {focusConversation ? (
          <div>
            <dt>Quem atende</dt>
            <dd>{whoAttends}</dd>
          </div>
        ) : null}
        <div>
          <dt>Próximo horário</dt>
          <dd>
            {nextAppointment ? (
              <button
                type="button"
                className="ic-link ic-next"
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
                <span>{formatAppointmentWhen(nextAppointment.startsAt, nextAppointment.endsAt)}</span>
                <span className="ic-next-service">{nextAppointment.serviceName}</span>
              </button>
            ) : (
              <span className="ic-muted">Nenhum marcado</span>
            )}
          </dd>
        </div>
      </dl>

      {hasHistory ? (
        <section className="ic-sec" aria-labelledby="ic-hist">
          <h2 id="ic-hist" className="ic-h">
            Histórico
          </h2>
          <div className="ic-card ic-history-card">
            {data.profile && data.profile.booked > 0 ? (
              <dl className="ic-figures">
                <div>
                  <dt>{plural(data.profile.attended, 'vez veio', 'vezes veio')}</dt>
                  <dd>{data.profile.attended}</dd>
                </div>
                <div>
                  <dt>{plural(data.profile.noShows, 'falta', 'faltas')}</dt>
                  <dd>{data.profile.noShows}</dd>
                </div>
                {data.profile.spentCents != null ? (
                  <div>
                    <dt>gasto</dt>
                    <dd>
                      {(data.profile.spentCents / 100).toLocaleString('pt-BR', {
                        style: 'currency',
                        currency: 'BRL',
                        maximumFractionDigits: 0,
                      })}
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
            <FichaRow label="Ver horários e procedimentos" value="" onPress={() => setSheet('history')} />
          </div>
        </section>
      ) : otherConversations.length === 0 ? (
        <p className="inbox-contact-note">Primeira conversa com a clínica. O histórico aparece aqui depois do primeiro horário.</p>
      ) : null}

      <section className="ic-sec" aria-labelledby="ic-about">
        <h2 id="ic-about" className="ic-h">
          Sobre a cliente
        </h2>
        <div className="ic-card ic-rows">
          <FichaRow
            label="Aniversário"
            value={birthdayValue ?? (canEdit ? 'Adicionar' : 'Sem data')}
            emphasis={!birthdayValue && canEdit}
            onPress={() => setSheet('birthday')}
          />
          {data.details?.preferredName ? (
            <FichaRow label="Prefere ser chamada" value={data.details.preferredName} />
          ) : null}
          {data.profile ? (
            <FichaRow
              label="Sexo"
              value={
                data.profile.sex.value === 'feminino'
                  ? 'Feminino'
                  : data.profile.sex.value === 'masculino'
                    ? 'Masculino'
                    : canEdit
                      ? 'Escolher'
                      : 'Sem escolha'
              }
              emphasis={!data.profile.sex.value && canEdit}
              onPress={canEdit || data.profile.sex.value ? () => setSheet('sex') : undefined}
            />
          ) : null}
          {canEdit ? (
            <FichaRow
              label="Sinal Pix"
              value={data.contact.signalWaived ? 'Dispensado' : 'Regra da clínica'}
              onPress={() => setSheet('signal')}
            />
          ) : null}
          {otherConversations.length > 0 ? (
            <FichaRow
              label="Outras conversas"
              value={String(otherConversations.length)}
              onPress={() => setSheet('others')}
            />
          ) : null}
        </div>
      </section>

      {/*
        Bloquear / Excluir no fim (DEC-162, M-70; DEC-358): uma só linha discreta. Com as duas
        ações abre a folha com as duas; com uma só, a linha é a própria ação. No desktop o ⋮ do
        cabeçalho está oculto, por isso ficam aqui.
      */}
      {canBlock || isOwner ? (
        <section className="ic-danger-rows" aria-label="Ações sobre o contato">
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
          <Button
            className="ic-danger-row"
            onPress={() => {
              setBlockError(null)
              setDeleteError(null)
              if (canBlock && isOwner) setSheet('danger')
              else if (canBlock) setBlockOpen(true)
              else setConfirmOpen(true)
            }}
          >
            <span>{canBlock && isOwner ? 'Bloquear ou excluir contato' : canBlock ? 'Bloquear contato' : 'Excluir contato'}</span>
            <ChevronRight aria-hidden size={18} />
          </Button>
        </section>
      ) : null}

      {photoParts.dialogs}

      <ContactHistorySheet
        isOpen={sheet === 'history'}
        onClose={() => setSheet(null)}
        tenantId={tenantId}
        label={label}
        upcoming={upcoming}
        past={past}
        profile={data.profile}
      />

      <BirthdaySheet
        isOpen={sheet === 'birthday'}
        onClose={() => setSheet(null)}
        api={api}
        tenantId={tenantId}
        contactId={contactId}
        first={first}
        details={data.details}
        canEdit={canEdit}
        onDetails={(details) =>
          setData((prev) =>
            prev
              ? { ...prev, details, contact: { ...prev.contact, photoId: details.photo?.id ?? null } }
              : prev,
          )
        }
      />

      {data.profile ? (
        <FichaSheet isOpen={sheet === 'sex'} onClose={() => setSheet(null)} title="Sexo" subtitle={label}>
          <ContactSexField
            bare
            sex={data.profile.sex}
            canEdit={canEdit}
            onSetSex={async (sex) => {
              const res = await api.setContactSex(tenantId, contactId, sex, {
                generation,
                expectGeneration: () => generation,
              })
              setData((prev) => (prev ? { ...prev, profile: res.profile } : prev))
            }}
          />
        </FichaSheet>
      ) : null}

      <FichaSheet
        isOpen={sheet === 'signal'}
        onClose={() => {
          if (!waiveBusy) setSheet(null)
        }}
        isDismissable={!waiveBusy}
        title="Sinal Pix"
        subtitle={label}
      >
        <div className="ic-ficha-box ic-signal-waive-head">
          <div>
            <strong id="c-sinal">Dispensar sinal neste cliente</strong>
            <p className="ic-profile-note">O Agendar confirma sem pedir Pix, mesmo com o sinal da clínica ligado.</p>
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
          <div className="ic-signal-waive-reason">
            <span className="clinic-deadline-label">Motivo · fica no histórico</span>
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
          </div>
        ) : null}
        <p className="ic-profile-note">
          {data.contact.signalWaived && data.contact.signalWaivedAt
            ? `${data.contact.signalWaivedByDisplayName ?? 'Equipe'} · ${new Date(data.contact.signalWaivedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}. `
            : ''}
          Não cancela cobranças já enviadas nem muda as regras do Recebimento
          {isOwner ? ', que a responsável altera em Recebimento.' : ', que só a responsável altera.'}
        </p>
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
      </FichaSheet>

      <FichaSheet
        isOpen={sheet === 'others'}
        onClose={() => setSheet(null)}
        title="Outras conversas"
        subtitle={label}
      >
        <ul className="inbox-list ic-others">
          {otherConversations.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="inbox-row"
                onClick={() => {
                  setSheet(null)
                  navigatePanel({
                    kind: 'area',
                    area: 'conversas',
                    tenantId,
                    section: 'thread',
                    conversationId: c.id,
                  })
                }}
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
      </FichaSheet>

      <FichaSheet
        isOpen={sheet === 'danger'}
        onClose={() => setSheet(null)}
        title="Bloquear ou excluir"
        subtitle={label}
      >
        <div className="ic-card ic-danger-rows ic-danger-rows--sheet">
          <Button
            className="ic-danger-row"
            onPress={() => {
              setSheet(null)
              setBlockOpen(true)
            }}
          >
            <span>Bloquear contato</span>
            <ChevronRight aria-hidden size={18} />
          </Button>
          <Button
            className="ic-danger-row"
            onPress={() => {
              setSheet(null)
              setConfirmOpen(true)
            }}
          >
            <span>Excluir contato</span>
            <ChevronRight aria-hidden size={18} />
          </Button>
        </div>
      </FichaSheet>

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
