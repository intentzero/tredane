import { Keyboard, MessageCircle, X } from 'lucide-react'
import { useUser } from '@clerk/react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Dialog, Modal, ModalOverlay } from 'react-aria-components'
import { useAuthSession } from '../../auth/AuthContext'
import {
  staffFirstNameFromDisplay,
  synthStaffFirstName,
} from '../../auth/staffDisplayName'
import { useTenant } from '../../tenant/TenantContext'
import { EmptyState, ErrorState, LoadingState } from '../../states/StatusScreens'
import type { ConversasSection } from '../../routes'
import { InboxContactScreen } from './InboxContact'
import { fichaContactOf } from './fichaPrefetch'
import { InboxList } from './InboxList'
import { InboxThread } from './InboxThread'
import { AgendarScreen, type AgendarDraft } from '../agenda/AgendarScreen'
import { AgendarMinimizeContext } from '../agenda/AgendarSteps'
import { ShellIdentity } from '../../shell/ShellIdentity'
import { InboxRealtimeProvider } from '../../realtime/InboxRealtime'
import { friendlyError } from '../../copy/errors'
import { useOutsideClose } from '../../ui/useOutsideClose'
import { MEDIA } from '../../ui/breakpoints'
import { useVisualViewportSheet } from '../../ui/useVisualViewportSheet'
import { consumeAgendarOpen } from './agendarFocus'
import { useDetailEntry } from '../../../ui/stepMotion'
import { ConversasShortcutsDialog, useConversasShortcuts } from './shortcuts'

type Props = {
  tenantId: string
  section: ConversasSection
  conversationId?: string
  contactId?: string
  /** `?filtro=minhas` (DEC-271(a)): a lista abre em «Minhas». */
  filter?: 'mine'
  /** Ficha aberta pela folha da etapa (`?etapa=`): o «Voltar» devolve a ela. */
  fromOpportunityId?: string
}

/** Quem vê, por sessão (o `api` muda quando a sessão muda). */
const viewerByApi = new WeakMap<object, string>()

/** Só montar dentro de ClerkProvider (AUTH_MODE=clerk). */
function ClerkStaffDisplayName({
  children,
}: {
  children: (name: string | null) => ReactNode
}) {
  const { user } = useUser()
  const name = staffFirstNameFromDisplay(user?.firstName, user?.fullName)
  return <>{children(name)}</>
}

/**
 * Área Conversas (#29): lista partilhada, thread e ficha do contato.
 * Sem Acompanhamento (#30) nem webhooks WhatsApp (F3).
 */
export function ConversasArea({
  tenantId,
  section,
  conversationId,
  contactId,
  filter,
  fromOpportunityId,
}: Props) {
  const { api, status, authMode } = useAuthSession()
  const { generation, active } = useTenant()
  const isOwner = active.phase === 'ready' && active.context.role === 'owner'
  // DEC-359: quem vê não muda com a sessão; guardado por sessão, a ficha e a conversa não
  // voltam a passar por «Identificando você…» cada vez que a área monta.
  const [viewerId, setViewerId] = useState<string | null>(() =>
    api ? (viewerByApi.get(api) ?? null) : null,
  )

  useEffect(() => {
    if (!api || status.phase !== 'ready') return
    const known = viewerByApi.get(api)
    if (known) {
      setViewerId(known)
      return
    }
    let cancelled = false
    void api.getMe({ generation, expectGeneration: () => generation }).then(
      (me) => {
        viewerByApi.set(api, me.clerkUserId)
        if (!cancelled) setViewerId(me.clerkUserId)
      },
      () => {
        if (!cancelled) setViewerId(null)
      },
    )
    return () => {
      cancelled = true
    }
  }, [api, status.phase, generation])

  if (!api || status.phase !== 'ready') {
    return <LoadingState label="Preparando sessão…" />
  }
  // DEC-359 (ii): a ficha não depende de quem vê; só a lista e a conversa esperam por isso.
  if (!viewerId && section !== 'contato') {
    return <LoadingState label="Identificando você…" />
  }
  const viewer = viewerId ?? ''

  const sectionView = (staffDisplayName: string | null) => (
    <ConversasSectionView
      tenantId={tenantId}
      section={section}
      conversationId={conversationId}
      contactId={contactId}
      filter={filter}
      fromOpportunityId={fromOpportunityId}
      api={api}
      generation={generation}
      viewerId={viewer}
      isOwner={isOwner}
      staffDisplayName={staffDisplayName}
    />
  )

  // Uma ligação WS por clínica enquanto a área Conversas está aberta.
  return (
    <InboxRealtimeProvider tenantId={tenantId} api={api} generation={generation}>
      {authMode === 'clerk' ? (
        <ClerkStaffDisplayName>
          {(clerkName) =>
            sectionView(clerkName ?? synthStaffFirstName(viewer))
          }
        </ClerkStaffDisplayName>
      ) : (
        sectionView(synthStaffFirstName(viewer))
      )}
    </InboxRealtimeProvider>
  )
}

function ConversasSectionView({
  tenantId,
  section,
  conversationId,
  contactId,
  filter,
  fromOpportunityId,
  api,
  generation,
  viewerId,
  isOwner,
  staffDisplayName,
}: Props & {
  api: NonNullable<ReturnType<typeof useAuthSession>['api']>
  generation: number
  viewerId: string
  isOwner: boolean
  staffDisplayName: string | null
}) {
  const wide = useWideLayout()
  if (section === 'thread' && conversationId) {
    if (!wide) {
      return (
        <MobileThread
          tenantId={tenantId}
          conversationId={conversationId}
          api={api}
          generation={generation}
          viewerId={viewerId}
          isOwner={isOwner}
          staffDisplayName={staffDisplayName}
        />
      )
    }
    return (
      <ConversasThreeCol
        tenantId={tenantId}
        conversationId={conversationId}
        api={api}
        generation={generation}
        viewerId={viewerId}
        isOwner={isOwner}
        staffDisplayName={staffDisplayName}
      />
    )
  }

  if (section === 'contato') {
    const resolvedContactId = contactId
    if (!resolvedContactId && conversationId) {
      return (
        <ContactViaConversation
          tenantId={tenantId}
          conversationId={conversationId}
          fromOpportunityId={fromOpportunityId}
          api={api}
          generation={generation}
          isOwner={isOwner}
        />
      )
    }
    if (!resolvedContactId) {
      return (
        <ErrorState
          title="Cliente em falta"
          description="Não foi possível abrir as informações do cliente."
        />
      )
    }
    return (
      <InboxContactScreen
        tenantId={tenantId}
        contactId={resolvedContactId}
        conversationId={conversationId}
        fromOpportunityId={fromOpportunityId}
        api={api}
        generation={generation}
        isOwner={isOwner}
      />
    )
  }

  if (wide) {
    return (
      <ConversasThreeCol
        tenantId={tenantId}
        api={api}
        generation={generation}
        viewerId={viewerId}
        isOwner={isOwner}
        staffDisplayName={staffDisplayName}
        filter={filter}
      />
    )
  }

  return (
    <InboxList
      tenantId={tenantId}
      api={api}
      generation={generation}
      viewerClerkUserId={viewerId}
      initialFilter={filter}
    />
  )
}

/** Abaixo disto o painel do contato abre fechado (acima, abre aberto). */
export const CONTACT_INLINE_QUERY = MEDIA.desktop

const PANEL_KEY = 'tredane.contactPanel'

function readPanelPref(): 'open' | 'closed' | null {
  try {
    const v = window.localStorage.getItem(PANEL_KEY)
    return v === 'open' || v === 'closed' ? v : null
  } catch {
    return null
  }
}

function writePanelPref(v: 'open' | 'closed') {
  try {
    window.localStorage.setItem(PANEL_KEY, v)
  } catch {
    /* sem armazenamento: a escolha vale só nesta sessão */
  }
}

/**
 * Desktop: lista · conversa · contato. A partir de 1280 px a ficha é uma coluna fixa de 300 px
 * (DEC-161, revista a 12/12/2026) e abre aberta; abaixo, desliza da direita por cima (380 px,
 * DEC-069) e abre fechada. A escolha da pessoa fica lembrada. A ficha só abre aberta onde é
 * coluna: por cima, tapava o campo de escrita (guarda em `useOutsideClose.test.tsx`).
 */
export function ConversasThreeCol({
  tenantId,
  conversationId,
  api,
  generation,
  viewerId,
  isOwner,
  staffDisplayName = null,
  filter,
}: {
  tenantId: string
  /** Sem conversa aberta (`/conversas`), a área de trabalho mostra um estado vazio. */
  conversationId?: string
  api: NonNullable<ReturnType<typeof useAuthSession>['api']>
  generation: number
  viewerId: string
  isOwner: boolean
  /** DEC-088: nome de apresentação para o prefixo WhatsApp. */
  staffDisplayName?: string | null
  /** `?filtro=minhas` (DEC-271(a)). */
  filter?: 'mine'
}) {
  const roomy = useMediaQuery(CONTACT_INLINE_QUERY)
  const [pref, setPref] = useState<'open' | 'closed' | null>(readPanelPref)
  const hasThread = Boolean(conversationId)
  // DEC-074: o Agendar ocupa o lugar do contato; ao fechar, o contato volta ao que a pessoa lembrou.
  // DEC-162: Contato focado pode pedir o Agendar ao voltar à conversa (consumeAgendarOpen).
  const [agendarOpen, setAgendarOpen] = useState(() => consumeAgendarOpen())
  /** DEC-231 (2): compromisso a remarcar quando o painel abre por «Remarcar por ela». */
  const [rescheduleId, setRescheduleId] = useState<string | null>(null)
  const panelOpen = hasThread && !agendarOpen && (pref ? pref === 'open' : roomy)
  // O conteúdo só é buscado na primeira abertura; depois fica montado (escondido).
  const [everOpened, setEverOpened] = useState(false)
  const asideRef = useRef<HTMLElement | null>(null)
  // DEC-324: trocar de conversa, a coluna da conversa esmaece e sobe 8 px.
  const threadColRef = useRef<HTMLDivElement | null>(null)
  useDetailEntry(threadColRef, conversationId ?? null)
  const agendarRef = useRef<HTMLElement | null>(null)
  useOutsideClose(asideRef, () => setOpen(false), hasThread && panelOpen)
  // DEC-344: o Agendar é coluna ao lado da conversa; clicar fora (escrever, ler) não o fecha.
  const returnFocus = useRef<HTMLElement | null>(null)
  const agendarReturnFocus = useRef<HTMLElement | null>(null)
  const userToggled = useRef(false)
  const agendarConversationId = useRef(conversationId)
  const listRef = useRef<HTMLDivElement | null>(null)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  // DEC-343: ↑ ↓ (e K J) passam à conversa anterior ou seguinte pela ordem da lista; o foco
  // segue a linha, para a tecla seguinte continuar dali.
  const moveRow = (dir: 1 | -1) => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('.inbox-row') ?? [])
    if (rows.length === 0) return
    const focused = rows.findIndex((r) => r === document.activeElement)
    const from = focused >= 0 ? focused : rows.findIndex((r) => r.classList.contains('inbox-row--active'))
    const to = from < 0 ? (dir === 1 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, from + dir))
    const row = rows[to]
    if (!row) return
    row.focus()
    if (to !== from || !row.classList.contains('inbox-row--active')) row.click()
  }
  useConversasShortcuts({
    next: () => moveRow(1),
    prev: () => moveRow(-1),
    help: () => setShortcutsOpen(true),
  })

  // Trocar de conversa fecha o Agendar: o painel nunca marca para a pessoa errada.
  // Não limpar no primeiro mount — senão apaga o pedido vindo do Contato (DEC-162).
  useEffect(() => {
    if (agendarConversationId.current === conversationId) return
    agendarConversationId.current = conversationId
    setAgendarOpen(false)
  }, [conversationId])

  const toggleAgendar = () => {
    setRescheduleId(null)
    if (agendarOpen) {
      setAgendarOpen(false)
    } else {
      agendarReturnFocus.current = document.activeElement as HTMLElement | null
      setAgendarOpen(true)
    }
  }

  useEffect(() => {
    if (agendarOpen) agendarRef.current?.focus({ preventScroll: true })
    else agendarReturnFocus.current?.focus?.({ preventScroll: true })
  }, [agendarOpen])

  useEffect(() => {
    if (!agendarOpen) return
    const onKey = (e: KeyboardEvent) => {
      // Esc dentro da folha de revisão fecha só a folha. DEC-344: Esc no campo de escrever não
      // fecha o Agendar que está ao lado; só com o foco no painel (ou em nada).
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"]')) return
      const active = document.activeElement
      const inPanel = !active || active === document.body || agendarRef.current?.contains(active)
      if (inPanel) setAgendarOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [agendarOpen])

  useEffect(() => {
    if (panelOpen) setEverOpened(true)
  }, [panelOpen])

  const setOpen = (next: boolean) => {
    userToggled.current = true
    returnFocus.current = next ? (document.activeElement as HTMLElement | null) : returnFocus.current
    setPref(next ? 'open' : 'closed')
    writePanelPref(next ? 'open' : 'closed')
  }

  // Foco: ao abrir pela pessoa vai para o painel; ao fechar volta ao controlo que o abriu.
  useEffect(() => {
    if (!userToggled.current) return
    if (panelOpen) {
      asideRef.current?.focus({ preventScroll: true })
    } else {
      returnFocus.current?.focus?.({ preventScroll: true })
    }
  }, [panelOpen])

  useEffect(() => {
    if (!panelOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panelOpen])

  return (
    <div
      className={`conversas-3col${hasThread ? '' : ' conversas-3col--empty'}`}
      data-contact={!hasThread ? 'none' : panelOpen ? 'open' : 'closed'}
      data-agendar={agendarOpen ? 'open' : undefined}
    >
      <div ref={listRef} className="conversas-3col-list">
        <ConversasListHead onShowShortcuts={() => setShortcutsOpen(true)} />
        <InboxList
          tenantId={tenantId}
          api={api}
          generation={generation}
          viewerClerkUserId={viewerId}
          activeConversationId={conversationId}
          initialFilter={filter}
        />
      </div>
      <div ref={threadColRef} className="conversas-3col-thread">
        {!hasThread ? <ConversasEmptyPane onShowShortcuts={() => setShortcutsOpen(true)} /> : null}
        <ConversasShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        {conversationId ? (
          <InboxThread
            tenantId={tenantId}
            conversationId={conversationId}
            api={api}
            generation={generation}
            viewerClerkUserId={viewerId}
            staffDisplayName={staffDisplayName}
            isOwner={isOwner}
            contactPanel={{
              open: panelOpen,
              controlsId: 'conversas-contact-panel',
              onToggle: () => {
                if (agendarOpen) {
                  setAgendarOpen(false)
                  setOpen(true)
                } else {
                  setOpen(!panelOpen)
                }
              },
            }}
            agendarPanel={{
              open: agendarOpen,
              controlsId: 'conversas-agendar-panel',
              onToggle: toggleAgendar,
              onReschedule: (id) => {
                if (!agendarOpen) agendarReturnFocus.current = document.activeElement as HTMLElement | null
                setRescheduleId(id)
                setAgendarOpen(true)
              },
              onShowShortcuts: () => setShortcutsOpen(true),
            }}
          />
        ) : null}
      </div>
      {hasThread && conversationId && (panelOpen || everOpened) ? (
        <aside
          id="conversas-contact-panel"
          ref={asideRef}
          tabIndex={-1}
          className="conversas-3col-contact"
          aria-label="Cliente"
          aria-hidden={panelOpen ? undefined : true}
          inert={!panelOpen}
        >
          <div className="conversas-contact-head">
            <button
              type="button"
              className="panel-icon-btn"
              aria-label="Fechar cliente"
              onClick={() => setOpen(false)}
            >
              <X aria-hidden size={20} strokeWidth={2} />
            </button>
          </div>
          <ContactViaConversation
            tenantId={tenantId}
            conversationId={conversationId}
            api={api}
            generation={generation}
            isOwner={isOwner}
            onAgendar={toggleAgendar}
          />
        </aside>
      ) : null}
      {hasThread && conversationId && agendarOpen ? (
        <ConversasAgendarPanel
          asideRef={agendarRef}
          tenantId={tenantId}
          conversationId={conversationId}
          api={api}
          generation={generation}
          onClose={() => setAgendarOpen(false)}
          rescheduleAppointmentId={rescheduleId}
        />
      ) : null}
    </div>
  )
}

/**
 * DEC-162 (M-69): no celular, Agendar abre em folha sobre a conversa — não troca de aba.
 * Fechar devolve à conversa no mesmo ponto.
 */
export function MobileThread({
  tenantId,
  conversationId,
  api,
  generation,
  viewerId,
  isOwner,
  staffDisplayName,
}: {
  tenantId: string
  conversationId: string
  api: NonNullable<ReturnType<typeof useAuthSession>['api']>
  generation: number
  viewerId: string
  isOwner: boolean
  staffDisplayName: string | null
}) {
  // DEC-162: Contato focado no celular pede a folha Agendar ao voltar à conversa.
  // DEC-345 (C): a folha pode ficar recolhida numa barra por cima do compositor ('min'),
  // com o fluxo montado: o que já foi escolhido não se perde enquanto se responde.
  const [mode, setMode] = useState<'closed' | 'open' | 'min'>(() => (consumeAgendarOpen() ? 'open' : 'closed'))
  const agendarOpen = mode === 'open'
  const [draft, setDraft] = useState<AgendarDraft | null>(null)
  /** DEC-231 (2): compromisso a remarcar quando a folha abre por «Remarcar por ela». */
  const [rescheduleId, setRescheduleId] = useState<string | null>(null)
  const sheetRef = useRef<HTMLElement | null>(null)
  const agendarConversationId = useRef(conversationId)
  // O fluxo vive num nó próprio, estável: entra na folha quando ela abre e passa ao
  // esconderijo quando ela recolhe (o React não o desmonta; só o nó muda de sítio).
  const hostRef = useRef<HTMLDivElement | null>(null)
  if (!hostRef.current && typeof document !== 'undefined') {
    hostRef.current = document.createElement('div')
    hostRef.current.className = 'conversas-agendar-host'
  }
  const parkRef = useRef<HTMLDivElement | null>(null)
  const slotRef = useCallback((el: HTMLDivElement | null) => {
    const host = hostRef.current
    if (!host) return
    if (el) el.appendChild(host)
    else parkRef.current?.appendChild(host)
  }, [])
  // iOS: a folha usa 100dvh; com teclado sobe e encolhe ao visualViewport (mantém o vão space-8).
  const lift = useVisualViewportSheet(agendarOpen, { mode: 'lift' })
  const modalStyle =
    typeof lift.maxHeight === 'number'
      ? ({
          position: 'fixed' as const,
          left: 0,
          right: 0,
          bottom: lift.bottom ?? 0,
          // --space-8: vão superior sobre a conversa (ver .conversas-agendar-sheet-modal).
          height: `calc(${lift.maxHeight}px - var(--space-8))`,
          maxHeight: `calc(${lift.maxHeight}px - var(--space-8))`,
        } as const)
      : undefined
  const close = useCallback(() => {
    setMode('closed')
    setDraft(null)
  }, [])
  const minimize = useCallback(() => setMode('min'), [])
  useEffect(() => {
    if (agendarConversationId.current === conversationId) return
    agendarConversationId.current = conversationId
    close()
  }, [conversationId, close])
  return (
    <>
      <InboxThread
        tenantId={tenantId}
        conversationId={conversationId}
        api={api}
        generation={generation}
        viewerClerkUserId={viewerId}
        staffDisplayName={staffDisplayName}
        isOwner={isOwner}
        agendarPanel={{
          open: agendarOpen,
          controlsId: 'conversas-agendar-sheet',
          onToggle: () => {
            if (mode === 'open') return close()
            if (mode === 'closed') setRescheduleId(null)
            setMode('open')
          },
          onReschedule: (id) => {
            setDraft(null)
            setRescheduleId(id)
            setMode('open')
          },
          minimized:
            mode === 'min'
              ? { draft, onResume: () => setMode('open'), onDiscard: close }
              : undefined,
        }}
      />
      <ModalOverlay
        isOpen={agendarOpen}
        // Tocar fora com algo escolhido recolhe (não perde o trabalho); sem nada, fecha.
        onOpenChange={(next) => {
          if (!next) (draft ? minimize : close)()
        }}
        isDismissable
        className="panel-overlay conversas-agendar-sheet-overlay"
      >
        <Modal className="conversas-agendar-sheet-modal" style={modalStyle}>
          <Dialog className="conversas-agendar-sheet" aria-label="Agendar horário">
            <div ref={slotRef} className="conversas-agendar-slot" />
          </Dialog>
        </Modal>
      </ModalOverlay>
      <div ref={parkRef} hidden className="conversas-agendar-park" />
      {mode !== 'closed' && hostRef.current
        ? createPortal(
            <AgendarMinimizeContext.Provider value={minimize}>
              <ConversasAgendarPanel
                asideRef={sheetRef}
                tenantId={tenantId}
                conversationId={conversationId}
                api={api}
                generation={generation}
                onClose={close}
                onDraftChange={setDraft}
                variant="sheet"
                rescheduleAppointmentId={rescheduleId}
              />
            </AgendarMinimizeContext.Provider>,
            hostRef.current,
          )
        : null}
    </>
  )
}

/** DEC-074: o contato da conversa vem da própria conversa; o Agendar não lê a URL. */
function ConversasAgendarPanel({
  asideRef,
  tenantId,
  conversationId,
  api,
  generation,
  onClose,
  onDraftChange,
  variant = 'aside',
  rescheduleAppointmentId,
}: {
  asideRef: React.MutableRefObject<HTMLElement | null>
  tenantId: string
  conversationId: string
  api: NonNullable<ReturnType<typeof useAuthSession>['api']>
  generation: number
  onClose: () => void
  /** DEC-345 (C): resumo do que já foi escolhido, para a barra do Agendar recolhido. */
  onDraftChange?: (draft: AgendarDraft | null) => void
  /** `sheet`: folha no celular, com a última mensagem do cliente citada (DEC-162). */
  variant?: 'aside' | 'sheet'
  /** DEC-231 (2): aberto por «Remarcar por ela». */
  rescheduleAppointmentId?: string | null
}) {
  const [contactId, setContactId] = useState<string | null>(null)
  const [quote, setQuote] = useState<{ body: string; at: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void api
      .getInboxConversation(tenantId, conversationId, { messageLimit: variant === 'sheet' ? 20 : 1 }, {
        generation,
        expectGeneration: () => generation,
      })
      .then((d) => {
        if (cancelled) return
        setContactId(d.contactId)
        const lastIn = [...d.messages].reverse().find((m) => m.direction === 'inbound')
        setQuote(lastIn ? { body: lastIn.body, at: lastIn.createdAt } : null)
      })
      .catch((err) => {
        if (!cancelled) setError(friendlyError(err, 'Não deu para abrir o Agendar agora. Tente de novo.'))
      })
    return () => {
      cancelled = true
    }
  }, [api, tenantId, conversationId, generation, variant])

  return (
    <aside
      id={variant === 'sheet' ? 'conversas-agendar-sheet' : 'conversas-agendar-panel'}
      ref={asideRef}
      tabIndex={-1}
      className={variant === 'sheet' ? 'conversas-agendar-sheet-body' : 'conversas-3col-agendar'}
      aria-label="Agendar horário"
    >

      {error ? (
        <ErrorState title="Agendar indisponível" description={error} actionLabel="Fechar" onAction={onClose} />
      ) : !contactId ? (
        <LoadingState label="Abrindo o Agendar…" />
      ) : (
        <AgendarScreen
          tenantId={tenantId}
          api={api}
          generation={generation}
          key={rescheduleAppointmentId ?? 'new'}
          embedded={{
            conversationId,
            contactId,
            onClose,
            quote: quote?.body ?? null,
            rescheduleAppointmentId: rescheduleAppointmentId ?? undefined,
            onDraftChange,
          }}
        />
      )}
    </aside>
  )
}

const WIDE_QUERY = MEDIA.wide

function useMediaQuery(query: string): boolean {
  const get = () =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false
  const [m, setM] = useState(get)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const on = () => setM(mq.matches)
    on()
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [query])
  return m
}

/** Desktop largo → 3 colunas. No celular nada muda (e não busca lista/contato a mais). */
function useWideLayout(): boolean {
  const get = () =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(WIDE_QUERY).matches
      : false
  const [wide, setWide] = useState(get)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(WIDE_QUERY)
    const on = () => setWide(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return wide
}

/** Resolve contactId a partir da conversa quando a rota é …/:id/contato. */
function ContactViaConversation({
  tenantId,
  conversationId,
  fromOpportunityId,
  api,
  generation,
  isOwner,
  onAgendar,
}: {
  tenantId: string
  conversationId: string
  fromOpportunityId?: string
  api: NonNullable<ReturnType<typeof useAuthSession>['api']>
  generation: number
  isOwner: boolean
  /** DEC-162 / DEC-074: Agendar no painel da conversa (desktop). */
  onAgendar?: () => void
}) {
  // DEC-359 (ii): quem abriu a ficha já disse o contato; sem isso, pergunta-se à conversa.
  const [contactId, setContactId] = useState<string | null>(() =>
    fichaContactOf(api, tenantId, generation, conversationId),
  )
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const told = fichaContactOf(api, tenantId, generation, conversationId)
    if (told) {
      setContactId(told)
      return
    }
    let cancelled = false
    void api
      .getInboxConversation(tenantId, conversationId, {}, {
        generation,
        expectGeneration: () => generation,
      })
      .then((d) => {
        if (!cancelled) setContactId(d.contactId)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(friendlyError(err, 'Não deu para concluir agora. Tente de novo.'))
        }
      })
    return () => {
      cancelled = true
    }
  }, [api, tenantId, conversationId, generation])

  if (error) {
    return <ErrorState title="Cliente indisponível" description={error} />
  }
  if (!contactId) return <LoadingState label="Abrindo cliente…" />
  return (
    <InboxContactScreen
      tenantId={tenantId}
      contactId={contactId}
      conversationId={conversationId}
      fromOpportunityId={fromOpportunityId}
      api={api}
      generation={generation}
      isOwner={isOwner}
      onAgendar={onAgendar}
    />
  )
}

/**
 * Topo da coluna da lista no desktop largo (≥ 1280 px): mesmo chrome do shell
 * (título + clínica com chevron + «Ao vivo»). Sino/conta ficam no rail.
 */
function ConversasListHead({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  const { active, listState } = useTenant()
  if (active.phase !== 'ready') return null
  const ctx = active.context
  return (
    <div className="conversas-list-head">
      <div className="panel-shell-titles">
        <h1 className="panel-title-lg">Conversas</h1>
        <ShellIdentity
          tenantId={ctx.tenantId}
          name={ctx.name}
          area="conversas"
          tenants={listState.phase === 'ready' ? listState.tenants : []}
        />
      </div>
      {/* DEC-343: a porta visível dos atalhos (também abre com ?). */}
      <button
        type="button"
        className="panel-icon-btn conversas-shortcuts-btn"
        aria-label="Atalhos de teclado"
        title="Atalhos de teclado (?)"
        onClick={onShowShortcuts}
      >
        <Keyboard aria-hidden size={20} strokeWidth={2} />
      </button>
    </div>
  )
}

/** Área de trabalho de `/conversas` sem conversa aberta: a moldura não muda ao abrir uma. */
function ConversasEmptyPane({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  return (
    <div className="conversas-3col-empty">
      <EmptyState
        icon={MessageCircle}
        title="Escolha uma conversa"
        description="A lista fica no mesmo lugar quando uma conversa abre."
      >
        <p className="conversas-empty-keys">
          <kbd className="panel-kbd">↓</kbd> abre a primeira · <kbd className="panel-kbd">?</kbd> mostra os atalhos
        </p>
        <button type="button" className="panel-link-btn" onClick={onShowShortcuts}>
          Ver atalhos de teclado
        </button>
      </EmptyState>
    </div>
  )
}
