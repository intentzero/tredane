import { CornerDownLeft, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, Input, Modal, ModalOverlay, SearchField } from 'react-aria-components'
import type { PanelApi, PersonSearchItem } from '../api'
import { useAuthSession } from '../auth/AuthContext'
import { getClinicTimezone } from '../clinicTimezone'
import { friendlyError } from '../copy/errors'
import { navigatePanel, panelHref, type PanelRoute } from '../routes'
import { contactLabel, maskPhone } from '../screens/inbox/format'
import { OPPORTUNITY_STAGE_LABELS } from '../../../clinic/constants'
import { matchScreens, searchScreens } from './searchScreens'
import { ContactAvatarMark } from '../ui/ContactPhoto'
import { useStaffLabel, type StaffLabel } from '../team/TeamDirectory'
import { useTenantGeneration } from '../tenant/TenantContext'
import { prefetchFicha } from '../screens/inbox/fichaPrefetch'

/** Igual ao servidor (`PEOPLE_SEARCH_MIN_CHARS`): uma letra acharia meia clínica. */
const MIN_CHARS = 2

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; q: string; people: PersonSearchItem[] }
  | { kind: 'error'; message: string }

/** Telefone com máscara conta pelos dígitos, como no servidor. */
function effectiveQuery(raw: string): string {
  const q = raw.trim()
  return /^[\d\s()+.-]+$/.test(q) ? q.replace(/\D/g, '') : q
}

function timeOf(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(ms))
}

function civil(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(ms))
}

/** «Hoje, 15:00», «Amanhã, 09:30», «sex 13, 09:30» ou «13/02/2027» no fuso da clínica. */
export function whenLabel(ms: number, now: number, timeZone: string): string {
  const day = civil(ms, timeZone)
  const today = civil(now, timeZone)
  const tomorrow = civil(now + 86_400_000, timeZone)
  const time = timeOf(ms, timeZone)
  if (day === today) return `Hoje, ${time}`
  if (day === tomorrow) return `Amanhã, ${time}`
  if (Math.abs(ms - now) < 7 * 86_400_000) {
    const wd = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'short', day: 'numeric' })
      .format(new Date(ms))
      .replace('.', '')
    return `${wd}, ${time}`
  }
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(ms))
}

/**
 * Uma linha sobre a conversa: o que a pessoa precisa da equipe agora.
 * `late` liga o âmbar (DEC-231(1)), nunca sozinho: o texto diz o mesmo.
 */
export function conversationLine(
  p: PersonSearchItem,
  now: number,
  timeZone: string,
  viewerId: string | null = null,
  staffName: StaffLabel = (_id, stored, fallback) => stored?.trim() || fallback,
): { text: string; late: boolean } {
  const c = p.conversation
  if (!c) return { text: 'Sem conversa', late: false }
  if (c.status === 'closed') return { text: 'Conversa encerrada', late: false }
  const who =
    viewerId != null && c.assigneeClerkUserId === viewerId
      ? 'com você'
      : c.assigneeClerkUserId || c.assigneeDisplayName?.trim()
        ? `com ${staffName(c.assigneeClerkUserId, c.assigneeDisplayName, 'a equipe')}`
        : 'sem responsável'
  if (c.needsPerson) return { text: `Precisa de alguém · ${who}`, late: true }
  if (c.lastMessageDirection === 'inbound' && c.lastMessageAt != null) {
    const late = c.waitAlertAt != null && now >= c.waitAlertAt
    return { text: `Espera resposta desde ${whenLabel(c.lastMessageAt, now, timeZone)} · ${who}`, late }
  }
  return { text: `Em dia · ${who}`, late: false }
}

function stageLabel(p: PersonSearchItem): string | null {
  if (!p.stage) return null
  return OPPORTUNITY_STAGE_LABELS[p.stage.stage] ?? null
}

/**
 * Busca única do painel (DEC-271(c)): uma lupa em todas as áreas; o resultado é a
 * pessoa, com conversa, próxima marcação, última visita e etapa, e três caminhos:
 * Conversa, Agendar e Ficha. Só para quem lê Conversas (a profissional não vê).
 * DEC-271(f): a mesma busca acha telas («Ir para») e abre com ⌘K / Ctrl+K; sem ações.
 */
export function PeopleSearchButton({
  tenantId,
  isOwner = false,
  variant = 'icon',
}: {
  tenantId: string
  isOwner?: boolean
  /** DEC-284: no desktop a busca é um campo em cápsula no cabeçalho; no resto, a lupa. */
  variant?: 'icon' | 'field'
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        className={variant === 'field' ? 'panel-search-field' : 'panel-icon-btn'}
        aria-label="Buscar cliente ou tela"
        aria-keyshortcuts="Meta+K Control+K"
        onPress={() => setOpen(true)}
      >
        <Search aria-hidden="true" size={variant === 'field' ? 18 : 20} strokeWidth={2} />
        {variant === 'field' ? <span aria-hidden="true">Buscar cliente ou tela</span> : null}
      </Button>
      {/* DEC-324: fica montado para a busca poder sair com movimento. */}
      <PeopleSearchDialog isOpen={open} tenantId={tenantId} isOwner={isOwner} onClose={() => setOpen(false)} />
    </>
  )
}

/** ⌘K no Mac, Ctrl+K no resto; sem Shift nem Alt, para não roubar outros atalhos. */
export function isSearchShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean {
  return (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k'
}

/**
 * DEC-271(f): um só dono do atalho em todo o painel (a lupa existe duas vezes, no
 * cabeçalho e no menu lateral). Com a busca já aberta, o atalho volta a pôr o cursor no campo.
 */
export function SearchShortcut({ tenantId, isOwner }: { tenantId: string; isOwner: boolean }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e)) return
      e.preventDefault()
      const field = document.querySelector<HTMLInputElement>('.people-search-input')
      if (field) {
        field.focus()
        field.select()
        return
      }
      setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return <PeopleSearchDialog isOpen={open} tenantId={tenantId} isOwner={isOwner} onClose={() => setOpen(false)} />
}

export function PeopleSearchDialog({
  isOpen = true,
  tenantId,
  isOwner = false,
  onClose,
}: {
  /** Fechada, a busca sai com movimento antes de desmontar (DEC-324). */
  isOpen?: boolean
  tenantId: string
  isOwner?: boolean
  onClose: () => void
}) {
  const { api, clerkUserId } = useAuthSession()
  return (
    <ModalOverlay
      isOpen={isOpen}
      isDismissable
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
      className="people-search-overlay"
    >
      <Modal className="people-search-modal">
        <Dialog className="people-search" aria-label="Buscar cliente ou tela">
          {api ? (
            <PeopleSearchBody
              api={api}
              tenantId={tenantId}
              isOwner={isOwner}
              viewerId={clerkUserId ?? null}
              onClose={onClose}
            />
          ) : null}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

function PeopleSearchBody({
  api,
  tenantId,
  isOwner,
  viewerId,
  onClose,
}: {
  api: PanelApi
  tenantId: string
  isOwner: boolean
  viewerId: string | null
  onClose: () => void
}) {
  const staffName = useStaffLabel()
  const generation = useTenantGeneration()
  const [text, setText] = useState('')
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [retry, setRetry] = useState(0)
  const seq = useRef(0)
  const q = effectiveQuery(text)

  useEffect(() => {
    const mine = ++seq.current
    if (q.length < MIN_CHARS) {
      setPhase({ kind: 'idle' })
      return
    }
    setPhase((prev) => (prev.kind === 'ready' ? prev : { kind: 'loading' }))
    const handle = window.setTimeout(() => {
      void api
        .searchPeople(tenantId, q)
        .then((res) => {
          if (seq.current === mine) setPhase({ kind: 'ready', q, people: res.people })
        })
        .catch((err) => {
          if (seq.current === mine) {
            setPhase({ kind: 'error', message: friendlyError(err, 'Não foi possível buscar agora.') })
          }
        })
    }, 200)
    return () => window.clearTimeout(handle)
  }, [api, tenantId, q, retry])

  const go = (route: PanelRoute) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    onClose()
    navigatePanel(route)
  }

  const now = Date.now()
  const timeZone = getClinicTimezone()
  const screens = matchScreens(searchScreens(tenantId, isOwner), text)
  const goScreen = (route: PanelRoute) => {
    onClose()
    navigatePanel(route)
  }

  return (
    <>
      <div className="people-search-head">
        <SearchField
          className="people-search-field"
          aria-label="Buscar cliente ou tela"
          value={text}
          onChange={setText}
          // Enter vai à primeira tela de «Ir para»; clientes abrem-se pelos botões.
          onSubmit={() => {
            if (screens[0]) goScreen(screens[0].route)
          }}
          autoFocus
        >
          <Search aria-hidden size={18} strokeWidth={2} className="people-search-icon" />
          <Input
            className="people-search-input"
            placeholder="Cliente ou tela"
            maxLength={100}
            autoComplete="off"
            enterKeyHint="search"
          />
        </SearchField>
        <Button className="panel-icon-btn" aria-label="Fechar busca" onPress={onClose}>
          <X aria-hidden size={20} strokeWidth={2} />
        </Button>
      </div>

      <div className="people-search-body">
        {screens.length > 0 ? (
          <section className="people-search-goto" aria-labelledby="people-search-goto-t">
            <h2 id="people-search-goto-t" className="people-search-group">
              Ir para
            </h2>
            <ul className="people-search-goto-list">
              {screens.map((sc, i) => (
                <li key={sc.id}>
                  <a
                    className="people-search-goto-link"
                    href={panelHref(sc.route)}
                    onClick={go(sc.route)}
                    aria-keyshortcuts={i === 0 ? 'Enter' : undefined}
                  >
                    <span className="people-search-goto-label">{sc.label}</span>
                    {sc.where ? <span className="people-search-goto-where">{sc.where}</span> : null}
                    {i === 0 ? (
                      <CornerDownLeft
                        aria-hidden="true"
                        size={16}
                        className="people-search-goto-enter"
                      />
                    ) : null}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {phase.kind === 'idle' ? (
          <p className="people-search-hint">
            {text.trim()
              ? 'Para achar um cliente, escreva pelo menos 2 letras do nome ou números do telefone.'
              : 'Escreva pelo menos 2 letras do nome ou números do telefone de um cliente, ou o nome de uma tela.'}
          </p>
        ) : null}
        {phase.kind === 'loading' ? (
          <p className="people-search-hint" role="status">
            Buscando…
          </p>
        ) : null}
        {phase.kind === 'error' ? (
          <div className="people-search-hint" role="alert">
            <p>{phase.message}</p>
            <Button className="panel-btn-secondary" onPress={() => setRetry((n) => n + 1)}>
              Tentar de novo
            </Button>
          </div>
        ) : null}
        {/* Sem clientes mas com telas, «Ninguém encontrado» seria ruído: a tela é a resposta. */}
        {phase.kind === 'ready' && (phase.people.length > 0 || screens.length === 0) ? (
          <>
            <h2 className="people-search-count" role="status">
              {phase.people.length === 0
                ? `Ninguém encontrado para «${text.trim()}».`
                : phase.people.length === 1
                  ? '1 cliente'
                  : `${phase.people.length} clientes`}
            </h2>
            <ul className="people-search-list">
              {phase.people.map((p) => {
                const label = contactLabel(p)
                const conv = conversationLine(p, now, timeZone, viewerId, staffName)
                const stage = stageLabel(p)
                const blocked = p.blockedAt != null
                const thread: PanelRoute | null = p.conversation
                  ? {
                      kind: 'area',
                      area: 'conversas',
                      tenantId,
                      section: 'thread',
                      conversationId: p.conversation.id,
                    }
                  : null
                const schedule: PanelRoute = {
                  kind: 'area',
                  area: 'agenda',
                  tenantId,
                  section: 'agendar',
                  contactId: p.id,
                  conversationId: p.conversation?.id,
                }
                const ficha: PanelRoute = {
                  kind: 'area',
                  area: 'clientes',
                  tenantId,
                  section: 'ficha',
                  contactId: p.id,
                }
                return (
                  <li key={p.id} className="people-search-card">
                    <div className="people-search-who">
                      <span className="people-search-avatar" aria-hidden="true">
                        <ContactAvatarMark api={api} tenantId={tenantId} contactId={p.id} photoId={p.photoId} label={label} />
                      </span>
                      <div className="people-search-name">
                        <h3>{label}</h3>
                        <span>{maskPhone(p.waId)}</span>
                      </div>
                      {blocked ? (
                        <span className="people-search-stage">Bloqueado</span>
                      ) : stage ? (
                        <span className="people-search-stage">{stage}</span>
                      ) : null}
                    </div>
                    <dl className="people-search-facts">
                      <dt>Conversa</dt>
                      <dd data-late={conv.late ? 'true' : undefined}>{conv.text}</dd>
                      <dt>Agenda</dt>
                      <dd>
                        {p.nextVisit
                          ? `${whenLabel(p.nextVisit.startsAt, now, timeZone)} · ${p.nextVisit.serviceName}`
                          : 'Nada marcado'}
                      </dd>
                      <dt>Última visita</dt>
                      <dd>
                        {p.lastVisit
                          ? `${whenLabel(p.lastVisit.startsAt, now, timeZone)} · ${p.lastVisit.serviceName}`
                          : 'Ainda não veio'}
                      </dd>
                    </dl>
                    <div className="people-search-actions">
                      {thread ? (
                        <a
                          className="panel-btn-primary"
                          href={panelHref(thread)}
                          onClick={go(thread)}
                          aria-label={`Conversa com ${label}`}
                        >
                          Conversa
                        </a>
                      ) : null}
                      {!blocked ? (
                        <a
                          className="panel-btn-secondary"
                          href={panelHref(schedule)}
                          onClick={go(schedule)}
                          aria-label={`Agendar para ${label}`}
                        >
                          Agendar
                        </a>
                      ) : null}
                      <a
                        className="panel-btn-secondary"
                        href={panelHref(ficha)}
                        onPointerDown={() => {
                          if (generation != null) {
                            prefetchFicha({ api, tenantId, generation, contactId: p.id })
                          }
                        }}
                        onClick={go(ficha)}
                        aria-label={`Ficha de ${label}`}
                      >
                        Ficha
                      </a>
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        ) : null}
      </div>
    </>
  )
}
