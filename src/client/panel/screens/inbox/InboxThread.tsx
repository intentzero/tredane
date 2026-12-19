import {
  Ban,
  BellRing,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  CircleAlert,
  Clock,
  EllipsisVertical,
  Info,
  MousePointerClick,
  SendHorizontal,
  X,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import { upcomingOnly } from "../../upcoming";
import {
  eventContactId,
  eventConversationId,
  eventDeletesConversation,
  useInboxRealtime,
} from "../../realtime/InboxRealtime";
import {
  Button,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
  Separator,
  TextArea,
  TextField,
} from "react-aria-components";
import type {
  ClientWebRequestItem,
  ContactAppointmentItem,
  HandoverNoticeStatus,
  InboxContactDetail,
  InboxConversationDetail,
  InboxMessage,
  PanelApi,
  PixChargeDetail,
  PixPaymentAlert,
} from "../../api";
import { PanelApiError } from "../../api";
import { getClinicTimezone, useClinicTimezone } from "../../clinicTimezone";
import { formatDateTimeInSentence, formatShortDate, formatWhenInSentence, clockTime, spokenTime } from "../../format/dates";
import { formatMoney } from "../../format/money";
import { BlockContactDialog } from "./BlockContactDialog";
import { DeleteContactDialog } from "./DeleteContactDialog";
import {
  ThreadActionsSheet,
  startsGroup,
  type ThreadAction,
} from "./ThreadActionsSheet";
import { TransferSheet } from "./TransferSheet";
import { CLIENT_WEB_CTA_TEXT } from "../../../../clientweb/offer";
import { ConversasShortcuts } from "./shortcuts";
import {
  ContactAgendaSheet,
  NOTICE_WAITING_META,
  type ContactAgendaView,
  type NoticeTemplateApprovals,
} from "./ContactAgendaSheet";
import { PixPendingBar, PixPendingSheet } from "./PixPendingSheet";
import { useMediaQuery } from "../../ui/useMediaQuery";
import { MEDIA } from "../../ui/breakpoints";
import { navigatePanel } from "../../routes";
import { ErrorState } from "../../states/StatusScreens";
import { pruneOutboxAgainstMessages } from "./outboxReconcile";
import {
  assigneeLine,
  avatarTone,
  contactLabel,
  dayLabel,
  deliveryLabel,
  sameDay,
  conversationBadge,
} from "./format";
import { elapsedLabel, waitingLabel } from "./urgency";
import { friendlyError } from "../../copy/errors";
import { HANDOVER_NOTICE_ACTOR } from "../../../../clinic/inbox/handover-notice";
import { useAgendaChangedTick } from "../../agendaNovelties";
import { Badge } from "../../states/Badge";
import { Banner, type Notice } from "../../states/Banner";
import {
  staffFirstNameFromDisplay,
  synthStaffFirstName,
} from "../../auth/staffDisplayName";
import { ContactAvatarMark } from "../../ui/ContactPhoto"
import { QuemE } from "./QuemE"
import { prefetchFicha } from "./fichaPrefetch";
import { contactCallName, phoneTail } from "./contactIdentity"
import { useStaffLabel } from '../../team/TeamDirectory'
import { useChannelName } from "../../tenant/TenantContext";
import { displaySignalWaiveReason } from "../../../../clinic/pix/signal-waive-reasons";

type Props = {
  tenantId: string;
  conversationId: string;
  api: PanelApi;
  generation: number;
  viewerClerkUserId: string;
  /**
   * DEC-088: primeiro nome / apresentação (Clerk). Se omitido, usa persona sintética.
   * Nunca passar o rótulo do papel.
   */
  staffDisplayName?: string | null;
  /** Só owner vê e executa exclusão (clinic.contacts.delete / REQ-071). */
  isOwner?: boolean;
  /** Desktop: o contato é um painel que desliza por cima (abre e fecha por este controlo). */
  contactPanel?: { open: boolean; controlsId: string; onToggle: () => void };
  /** Desktop (DEC-074): «Agendar» abre um painel ao lado da conversa em vez de trocar de área. */
  agendarPanel?: {
    open: boolean;
    controlsId: string;
    onToggle: () => void;
    /** DEC-274(3): «Remarcar» na agenda do contato abre a mesma folha em modo remarcar. */
    onReschedule?: (appointmentId: string) => void;
    /**
     * DEC-345 (C), celular: o Agendar está recolhido com o fluxo montado. A conversa mostra uma
     * barra por cima do compositor com o que já foi escolhido; tocar continua no mesmo passo.
     */
    minimized?: {
      draft: { service: string; when: string | null; who: string | null } | null;
      onResume: () => void;
      onDiscard: () => void;
    };
    /** DEC-343: «Atalhos de teclado» no ⋮ (a folha vive na área, ao lado da lista). */
    onShowShortcuts?: () => void;
  };
};

/** DEC-274(6): a troca de mãos aconteceu; diz só quando o aviso ao contato não saiu. */
function handoverNoticeMessage(
  status: HandoverNoticeStatus | undefined,
  channel: string,
): Notice | null {
  if (status === "window_closed") {
    return { text: "Passaram 24 horas: o aviso da troca não foi enviado ao cliente.", tone: "warn" };
  }
  if (status === "failed") return { text: `O aviso da troca não saiu no ${channel}.`, tone: "warn" };
  return null;
}

function deleteContactErrorMessage(err: unknown): string {
  if (err instanceof PanelApiError) {
    if (err.code === "permission_denied" || err.status === 403) {
      return "Só o responsável pode excluir clientes.";
    }
    if (err.status === 404) {
      return "Cliente já não está disponível.";
    }
    if (err.status === 409) {
      return "Não foi possível excluir agora. Tente de novo.";
    }
  }
  return "Não foi possível excluir o cliente. Tente de novo.";
}

/** Remetente na primeira bolha enviada de um grupo; a IA aparece como «Assistente IA». */
function senderLabel(author: string | null): string | null {
  if (!author) return null;
  return author === "IA" ? "Assistente IA" : author;
}

/** Mesma sequência: mesmo lado, mesmo autor e mesmo dia, sem aviso de sistema no meio. */
function continuesGroup(prev: InboxMessage | undefined, m: InboxMessage): boolean {
  if (!prev || prev.direction === "system" || m.direction === "system") return false;
  if (prev.direction !== m.direction) return false;
  if (!sameDay(prev.createdAt, m.createdAt)) return false;
  return m.direction === "inbound" || prev.authorDisplayName === m.authorDisplayName;
}

/** Texto sempre como nó React — nunca HTML (XSS / conteúdo externo). */
function PlainText({ text }: { text: string }) {
  return <>{text}</>;
}

/** DEC-161: «[Botão] Confirmar» do cliente vira evento discreto. */
const BUTTON_TAP = /^\[Botão\]\s*(.+)$/;
/** DEC-161: confirmação de marcação enviada pelo sistema vira cartão «Agendado». */
const BOOKED = /^Agendado:\s*([\s\S]+)$/;
/** Linhas «Rótulo: valor» curtas (Serviço, Quando, Duração…) viram grade no cartão. */
const FIELD_LINE = /^([A-ZÀ-Ú][\p{L} ]{1,18}):\s+(.+)$/u;

function splitFields(body: string): {
  fields: { label: string; value: string }[];
  rest: string;
} {
  const fields: { label: string; value: string }[] = [];
  const rest: string[] = [];
  for (const line of body.split("\n")) {
    const f = FIELD_LINE.exec(line.trim());
    if (f) fields.push({ label: f[1]!, value: f[2]! });
    else rest.push(line);
  }
  return { fields, rest: rest.join("\n").trim() };
}

function DeliveryIcon({ state }: { state: string }) {
  const props = {
    "aria-hidden": true,
    size: 14,
    strokeWidth: 2,
    className: "inbox-delivery-icon",
  } as const;
  switch (state) {
    case "pending":
      return <Clock {...props} />;
    case "accepted":
      return <Check {...props} />;
    case "delivered":
    case "read":
      return <CheckCheck {...props} />;
    case "failed":
    case "unknown":
      return <CircleAlert {...props} />;
    default:
      return null;
  }
}

function MessageBubble({
  m,
  onRetry,
  busy,
  showReadBy = false,
  first = true,
  contactName = "O cliente",
}: {
  m: InboxMessage;
  onRetry?: (m: InboxMessage) => void;
  busy: boolean;
  showReadBy?: boolean;
  /** Primeira bolha de uma sequência do mesmo lado e autor: leva a cauda e o remetente. */
  first?: boolean;
  /** Primeiro nome do cliente, para o evento «{nome} tocou X». */
  contactName?: string;
}) {
  if (m.direction === "system") {
    return (
      <div className="inbox-msg-system" role="status">
        <PlainText text={m.body} />
      </div>
    );
  }
  const tap = m.direction === "inbound" ? BUTTON_TAP.exec(m.body.trim()) : null;
  if (tap) {
    return (
      <div className="inbox-msg-event">
        <MousePointerClick aria-hidden size={14} strokeWidth={2} />
        <span>
          {contactName} tocou <strong>{tap[1]}</strong>
        </span>
        <span className="inbox-msg-event-time">{clockTime(m.createdAt, getClinicTimezone())}</span>
      </div>
    );
  }
  const outbound = m.direction === "outbound";
  const booked = outbound ? BOOKED.exec(m.body.trim()) : null;
  const structured = outbound && !booked ? splitFields(m.body) : null;
  const isCard = structured != null && structured.fields.length >= 3;
  const failed = outbound && m.deliveryState === "failed";
  const unknown = outbound && m.deliveryState === "unknown";
  const delivery = outbound ? deliveryLabel(m.deliveryState) : null;
  const stateClass = failed
    ? " inbox-delivery-failed"
    : unknown
      ? " inbox-delivery-unknown"
      : m.deliveryState === "read"
        ? " inbox-delivery-read"
        : "";
  const sender = outbound && first ? senderLabel(m.authorDisplayName) : null;
  // DEC-274(6): aviso de troca de mãos — tracejado, para não parecer resposta.
  const handover = outbound && m.authorClerkUserId === HANDOVER_NOTICE_ACTOR;
  return (
    <div
      className={`inbox-msg ${outbound ? "inbox-msg-out" : "inbox-msg-in"}${first ? " inbox-msg--first" : ""}`}
    >
      <div
        className={`inbox-msg-bubble${handover ? " inbox-msg-bubble--notice" : ""}${failed ? " inbox-msg-bubble--failed" : ""}${booked ? " inbox-msg-bubble--booked" : ""}${isCard ? " inbox-msg-bubble--card" : ""}`}
      >
        {sender ? (
          <span
            className={`inbox-msg-sender${m.authorDisplayName === "IA" ? " inbox-msg-sender--ai" : ""}`}
          >
            {sender}
          </span>
        ) : null}
        {booked ? (
          <p className="inbox-msg-booked-head">
            <CalendarCheck aria-hidden size={16} strokeWidth={2} />
            Agendado
          </p>
        ) : null}
        {isCard && structured ? (
          <dl className="inbox-msg-fields">
            {structured.fields.map((f) => (
              <div key={f.label} className="inbox-msg-field">
                <dt>{f.label}</dt>
                <dd>
                  <PlainText text={f.value} />
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        <p className="inbox-msg-body">
          <PlainText
            text={
              booked ? booked[1]! : isCard && structured ? structured.rest : m.body
            }
          />
          <span className="inbox-msg-meta">
            {clockTime(m.createdAt, getClinicTimezone())}
            {delivery ? (
              <span className={`inbox-delivery${stateClass}`}>
                <DeliveryIcon state={m.deliveryState} />
                <span className="inbox-delivery-text">{delivery}</span>
              </span>
            ) : null}
          </span>
        </p>
      </div>
      {failed && onRetry ? (
        <Button
          className="inbox-msg-retry"
          onPress={() => onRetry(m)}
          isDisabled={busy}
        >
          Tentar de novo
        </Button>
      ) : null}
      {showReadBy && m.readAt ? (
        <span className="inbox-msg-readby">
          Vista por {m.readByDisplayName ?? "equipe"} ·{" "}
          {spokenTime(m.readAt, getClinicTimezone())}
        </span>
      ) : null}
      {unknown ? (
        <span className="inbox-msg-unknown-hint" role="status">
          Estamos conferindo se foi enviada. Aguarde um instante.
        </span>
      ) : null}
    </div>
  );
}

type LocalOutbound = {
  localId: string;
  clientRequestId: string;
  body: string;
  createdAt: number;
  status: "sending" | "failed";
};

function localToMessage(
  o: LocalOutbound,
  d: { tenantId: string; id: string },
): InboxMessage {
  return {
    id: o.localId,
    tenantId: d.tenantId,
    conversationId: d.id,
    direction: "outbound",
    body: o.body,
    externalMessageId: null,
    deliveryState: o.status === "sending" ? "pending" : "failed",
    authorClerkUserId: null,
    authorDisplayName: null,
    createdAt: o.createdAt,
  };
}

/** Esqueleto da conversa (cabeçalho + bolhas) no lugar do spinner. */
function ThreadSkeleton() {
  return (
    <div
      className="inbox-thread inbox-thread-skeleton"
      role="status"
      aria-busy="true"
    >
      <span className="panel-sr-only">Abrindo conversa…</span>
      <div className="inbox-thread-header" aria-hidden="true">
        <span className="panel-skeleton-avatar" />
        <span className="panel-skeleton-lines">
          <span className="panel-skeleton-line panel-skeleton-line--title" />
          <span className="panel-skeleton-line" />
        </span>
      </div>
      <div className="inbox-timeline" aria-hidden="true">
        {(["in", "out", "in", "out", "in"] as const).map((side, i) => (
          <span
            key={i}
            className={`inbox-skeleton-bubble inbox-skeleton-bubble--${side}`}
            style={{ width: `${[62, 48, 70, 40, 55][i]}%` }}
          />
        ))}
      </div>
      <div className="inbox-composer-wrap" aria-hidden="true">
        <div className="inbox-composer">
          <span className="inbox-skeleton-input" />
        </div>
      </div>
    </div>
  );
}

export function InboxThread({
  tenantId,
  conversationId,
  api,
  generation,
  viewerClerkUserId,
  staffDisplayName = null,
  isOwner = false,
  contactPanel,
  agendarPanel,
}: Props) {
  const channel = useChannelName()
  const staffName = useStaffLabel()
  const authorDisplayName =
    staffFirstNameFromDisplay(staffDisplayName) ??
    synthStaffFirstName(viewerClerkUserId);
  const [detail, setDetail] = useState<InboxConversationDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  /**
   * Aviso por cima do compositor. Só o aviso de quem assumiu antes oferece «Assumir mesmo
   * assim»: os outros (cancelamento, link, aviso de troca de mãos…) não são sobre assumir.
   */
  const [noticeState, setNoticeState] = useState<(Notice & { offerAssume: boolean }) | null>(
    null,
  );
  /** O tom vai sempre com o texto (DEC-377 (c)): falha em erro, o que ficou por sair em âmbar. */
  const setNotice = useCallback(
    (next: Notice | null, opts: { offerAssume?: boolean } = {}) =>
      setNoticeState(next == null ? null : { ...next, offerAssume: opts.offerAssume === true }),
    [],
  );
  const [confirmClose, setConfirmClose] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const narrow = useMediaQuery(MEDIA.phone);
  // DEC-354: «Quem é» em cartão junto do avatar no desktop; folha de baixo no celular e no tablet.
  const quemEDesktop = useMediaQuery(MEDIA.wide);
  const [quemEOpen, setQuemEOpen] = useState(false);
  const avatarRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setQuemEOpen(false);
  }, [conversationId]);
  // Datas e horas no fuso da clínica (Agenda → Horários).
  const timezone = useClinicTimezone(api, tenantId, generation);
  const [pixCharges, setPixCharges] = useState<PixChargeDetail[]>([]);
  const [pixSheetId, setPixSheetId] = useState<string | null>(null);
  const [pixAlerts, setPixAlerts] = useState<PixPaymentAlert[]>([]);
  const composerId = useId();
  const composerToId = useId();
  const timelineRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const sendInFlightRef = useRef(false);
  const scrolledConversationRef = useRef<string | null>(null);
  const prevLastMessageIdRef = useRef<string | null>(null);
  // Faixa «N não lidas» ancorada na primeira não lida de quando a conversa abriu.
  const [unreadAnchor, setUnreadAnchor] = useState<{
    id: string;
    count: number;
  } | null>(null);
  // Mensagens recebidas abaixo da área visível (botão «↓ N»).
  const [belowCount, setBelowCount] = useState(0);
  // Envio de texto otimista: a bolha aparece já («Enviando…»); se falhar fica
  // «Não enviada · Tentar de novo» sem perder o texto.
  const [outbox, setOutbox] = useState<LocalOutbound[]>([]);

  async function load(opts?: { quiet?: boolean }) {
    const quiet = opts?.quiet === true;
    if (!quiet) {
      setLoading(true);
      setUnreadAnchor(null);
      setBelowCount(0);
    }
    setError(null);
    try {
      const res = await api.getInboxConversation(
        tenantId,
        conversationId,
        { messageLimit: 100 },
        { generation, expectGeneration: () => generation },
      );
      // DEC-160: `unread_count` pode já ser 0 (IA/equipe atendeu e limpou o
      // badge), mas o humano ainda não reviu — gatilho de mark_read / faixa
      // usa `messages.read_at`, não o contador de exibição.
      const humanUnreadInbound = res.messages.filter(
        (m) => m.direction === "inbound" && m.readAt == null,
      );
      const firstUnread = humanUnreadInbound[0];
      if (!quiet && firstUnread) {
        setUnreadAnchor({
          id: firstUnread.id,
          count: humanUnreadInbound.length,
        });
      }
      setDetail(res);
      setOutbox((prev) => pruneOutboxAgainstMessages(prev, res.messages));
      if (humanUnreadInbound.length > 0) {
        // Promise.resolve: mocks/síncrono sem .then não devem derrubar o load.
        void Promise.resolve(
          api.markInboxRead(tenantId, conversationId, {
            generation,
            expectGeneration: () => generation,
          }),
        )
          .then((r) => {
            if (!r?.conversation) return;
            setDetail((prev) =>
              prev
                ? { ...prev, ...r.conversation, messages: prev.messages }
                : prev,
            );
          })
          .catch(() => {
            /* leitura best-effort */
          });
      }
      void api
        .listConversationPixCharges(tenantId, conversationId, {
          generation,
          expectGeneration: () => generation,
        })
        .then(setPixCharges)
        .catch(() => setPixCharges([]));
      void api
        .listPixPaymentAlerts(tenantId, conversationId, {
          generation,
          expectGeneration: () => generation,
        })
        .then(setPixAlerts)
        .catch(() => setPixAlerts([]));
    } catch (err) {
      // Refetch em tempo real falhado: manter a conversa visível (e o rascunho).
      if (quiet) return;
      setError(friendlyError(err, "Não foi possível abrir esta conversa."));
      setDetail(null);
    } finally {
      if (!quiet) setLoading(false);
    }
  }

  useEffect(() => {
    setOutbox([]);
    void load();
  }, [tenantId, conversationId, generation]);

  // DEC-274(2): próximos horários confirmados do contato — faixa «Próximo» e agenda do contato.
  const [upcomingFetched, setUpcoming] = useState<ContactAppointmentItem[]>([]);
  // A conversa fica aberta: «Próximo» relê o relógio a cada render, não só no pedido.
  const upcoming = upcomingOnly(upcomingFetched, Date.now());
  // Falha ao carregar não é «sem horários»: a agenda mostra o erro e deixa tentar de novo.
  const [upcomingLoad, setUpcomingLoad] = useState<"loading" | "ready" | "error">("loading");
  // DEC-354: a mesma resposta do contato alimenta «Quem é» (sem segundo pedido).
  const [contactInfo, setContactInfo] = useState<InboxContactDetail | null>(null);
  // DEC-310: modelos de aviso aprovados na Meta (só contam fora das 24 h).
  const [noticeTemplates, setNoticeTemplates] = useState<NoticeTemplateApprovals>({});
  // DEC-323 (3): pedidos da página do cliente ainda abertos.
  const [clientWebRequests, setClientWebRequests] = useState<ClientWebRequestItem[]>([]);
  const nextAppointment = upcoming[0] ?? null;
  const [agendaSheet, setAgendaSheet] = useState<ContactAgendaView | null>(null);
  const [agendaRefresh, setAgendaRefresh] = useState(0);
  const nextApptContactId = detail?.contactId ?? null;
  const nextApptRefresh = detail?.updatedAt ?? null;
  // Mudança na agenda feita noutro sítio (Agendar, página do cliente, outra pessoa).
  const agendaTick = useAgendaChangedTick();
  // O perfil do contato mudou (foto, aniversário, sexo; `contact.profile_changed`): relê a
  // resposta que alimenta o cabeçalho e «Quem é», seja quem for que mexeu.
  const [profileTick, setProfileTick] = useState(0);
  useInboxRealtime((signals) => {
    const changed = signals.some(
      (s) =>
        s.kind === "event" &&
        s.event.eventType === "contact.profile_changed" &&
        eventContactId(s.event) === nextApptContactId,
    );
    if (changed) setProfileTick((n) => n + 1);
  });
  useEffect(() => {
    if (!nextApptContactId) {
      setUpcoming([]);
      setUpcomingLoad("loading");
      setContactInfo(null);
      return;
    }
    let cancelled = false;
    void Promise.resolve()
      .then(() =>
        api.getInboxContact(tenantId, nextApptContactId, {
          generation,
          expectGeneration: () => generation,
        }),
      )
      .then((res) => {
        if (cancelled) return;
        const now = Date.now();
        setUpcomingLoad("ready");
        setContactInfo(res);
        setNoticeTemplates(res.noticeTemplates ?? {});
        setClientWebRequests(res.clientWebRequests ?? []);
        setUpcoming(
          upcomingOnly(res.appointments?.upcoming ?? [], now),
        );
      })
      .catch(() => {
        if (!cancelled) setUpcomingLoad("error");
      });
    return () => {
      cancelled = true;
    };
  }, [api, tenantId, generation, nextApptContactId, nextApptRefresh, agendaRefresh, agendaTick, profileTick]);

  // Como no WhatsApp: ao abrir, vai para a primeira não lida (com a faixa) ou
  // para o fim; mensagem nova rola até ela se a pessoa já estava no fim ou se
  // foi ela quem enviou. Quem subiu para ler o histórico não é puxado de volta:
  // aparece o botão «↓ N» com a contagem das recebidas.
  const lastMessage = detail?.messages[detail.messages.length - 1];
  const lastMessageId = lastMessage?.id;
  const lastMessageOutbound = lastMessage?.direction === "outbound";
  useEffect(() => {
    const el = timelineRef.current;
    if (!el || !detail || !lastMessageId) return;
    const opened = scrolledConversationRef.current !== conversationId;
    scrolledConversationRef.current = conversationId;
    const prevId = prevLastMessageIdRef.current;
    prevLastMessageIdRef.current = lastMessageId;
    if (opened) {
      const divider = el.querySelector<HTMLElement>("[data-unread-divider]");
      if (divider && unreadAnchor) {
        el.scrollTop = Math.max(0, divider.offsetTop - 16);
        stickToBottomRef.current = false;
        setBelowCount(unreadAnchor.count);
      } else {
        el.scrollTop = el.scrollHeight;
        stickToBottomRef.current = true;
      }
      return;
    }
    if (stickToBottomRef.current || lastMessageOutbound) {
      const smooth =
        typeof el.scrollTo === "function" &&
        !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      else el.scrollTop = el.scrollHeight;
      stickToBottomRef.current = true;
      setBelowCount(0);
      return;
    }
    const prevIndex = prevId
      ? detail.messages.findIndex((m) => m.id === prevId)
      : -1;
    const added = detail.messages
      .slice(prevIndex + 1)
      .filter((m) => m.direction === "inbound").length;
    if (added > 0) setBelowCount((n) => n + added);
  }, [conversationId, lastMessageId, lastMessageOutbound]);

  function scrollToLatest() {
    const el = timelineRef.current;
    if (!el) return;
    if (typeof el.scrollTo === "function") {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    stickToBottomRef.current = true;
    setBelowCount(0);
  }

  // Tempo real: (re)ligação/aba visível ou evento desta conversa → refetch
  // silencioso. O rascunho (estado local) e o scroll não são tocados.
  // contact.deleted que inclui esta conversa: limpar (não quiet-swallow 404).
  useInboxRealtime((signals) => {
    const deletedHere = signals.some(
      (s) =>
        s.kind === "event" && eventDeletesConversation(s.event, conversationId),
    );
    if (deletedHere) {
      setDetail(null);
      setError("Este cliente foi excluído. A conversa já não está disponível.");
      return;
    }
    const relevant = signals.some(
      (s) =>
        s.kind === "resync" || eventConversationId(s.event) === conversationId,
    );
    if (relevant) void load({ quiet: true });
  });

  // Correção manual para Perdido (DEC-062/228); nunca mexe na agenda (DEC-040).
  async function correctStage(toStage: "perdido") {
    const opp = detail?.opportunity;
    if (!opp) return;
    setBusy(true);
    setNotice(null);
    try {
      await api.movePipelineStage(
        tenantId,
        opp.id,
        {
          toStage,
          expectedUpdatedAt: opp.updatedAt,
          note: "Correção manual na conversa",
        },
        { generation, expectGeneration: () => generation },
      );
      await load({ quiet: true });
    } catch (err) {
      setNotice({ text: friendlyError(
          err,
          "Não foi possível corrigir a etapa. Nada foi alterado.",
        ), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function refundAlert(a: PixPaymentAlert) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await api.refundPixAlert(
        tenantId,
        a.id,
        { clientRequestId: crypto.randomUUID() },
        { generation, expectGeneration: () => generation },
      );
      if (result.refundConfirmed) {
        setNotice({ text: "Sinal devolvido.", tone: "ok" });
        setPixAlerts((prev) => prev.filter((x) => x.id !== a.id));
      } else if (result.uncertain) {
        setNotice({
          text: "Pedido de devolução enviado. O dinheiro ainda não voltou para o cliente; o status muda aqui quando voltar.",
          tone: "warn",
        });
      } else {
        setNotice(
          result.charge.status === "refund_failed"
            ? { text: "A devolução não deu certo. Tente de novo.", tone: "error" }
            : { text: "Pedido de devolução enviado.", tone: "ok" },
        );
      }
      void api
        .listConversationPixCharges(tenantId, conversationId, {
          generation,
          expectGeneration: () => generation,
        })
        .then(setPixCharges)
        .catch(() => {});
      void api
        .listPixPaymentAlerts(tenantId, conversationId, {
          generation,
          expectGeneration: () => generation,
        })
        .then(setPixAlerts)
        .catch(() => {});
    } catch (err) {
      setNotice({ text: friendlyError(err, "Não foi possível devolver o sinal."), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function cancelCharge(c: PixChargeDetail) {
    setBusy(true);
    setNotice(null);
    try {
      await api.cancelPixCharge(
        tenantId,
        c.id,
        { clientRequestId: crypto.randomUUID() },
        { generation, expectGeneration: () => generation },
      );
      setNotice({ text: "Cobrança cancelada.", tone: "ok" });
      setPixCharges((prev) =>
        prev.map((x) => (x.id === c.id ? { ...x, status: "cancelled" } : x)),
      );
    } catch (err) {
      setNotice({ text: friendlyError(err, "Não foi possível cancelar a cobrança."), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function resumeAi() {
    if (!detail) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.resumeInboxAi(tenantId, conversationId, {
        generation,
        expectGeneration: () => generation,
      });
      setNotice(handoverNoticeMessage(res.handoverNotice, channel));
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              aiReplyPause: null,
              assigneeClerkUserId: "system:ai-autodraft",
              assigneeDisplayName: "IA",
            }
          : prev,
      );
    } catch (err) {
      setNotice({ text: friendlyError(err, "Não foi possível devolver a conversa à IA."), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function assume(): Promise<boolean> {
    if (!detail) return false;
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.assignInboxConversation(
        tenantId,
        conversationId,
        { expectedAssignmentVersion: detail.assignmentVersion },
        { generation, expectGeneration: () => generation },
      );
      if (res.versionMatched === false) {
        setNotice(
          {
            text: `${staffName(res.conversation.assigneeClerkUserId, res.conversation.assigneeDisplayName, "Outra pessoa")} assumiu esta conversa antes de você.`,
            tone: "warn",
          },
          { offerAssume: true },
        );
      } else {
        setNotice(handoverNoticeMessage(res.handoverNotice, channel));
      }
      setDetail((prev) => {
        if (!prev) return prev
        const humanOwner =
          res.conversation.assigneeClerkUserId != null &&
          res.conversation.assigneeClerkUserId !== "system:ai-autodraft" &&
          res.conversation.assigneeClerkUserId === viewerClerkUserId
        return {
          ...prev,
          ...res.conversation,
          aiReplyPause: humanOwner
            ? { at: Date.now(), reason: "staff_active" }
            : prev.aiReplyPause,
          messages: res.systemMessage
            ? [...prev.messages, res.systemMessage]
            : prev.messages,
        }
      });
      // DEC-156: Assumir (`clearedAwaitingTeam`) limpa notifs da conversa.
      if (res.versionMatched !== false) {
        const { closeConversationNotifications } = await import(
          "../../notifications"
        );
        void closeConversationNotifications(tenantId, conversationId);
      }
      return res.versionMatched !== false;
    } catch (err) {
      setNotice({ text: friendlyError(
          err,
          "Não foi possível assumir a conversa. Tente de novo.",
        ), tone: "error" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function closeConv() {
    if (!detail) return;
    setBusy(true);
    try {
      const res = await api.closeInboxConversation(tenantId, conversationId, {
        generation,
        expectGeneration: () => generation,
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              ...res.conversation,
              messages: res.systemMessage
                ? [...prev.messages, res.systemMessage]
                : prev.messages,
            }
          : prev,
      );
    } catch (err) {
      setNotice({ text: friendlyError(
          err,
          "Não foi possível encerrar a conversa. Tente de novo.",
        ), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function transferTo(member: {
    clerkUserId: string;
    displayName: string | null;
  }) {
    if (!detail) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.assignInboxConversation(
        tenantId,
        conversationId,
        {
          assigneeClerkUserId: member.clerkUserId,
          assigneeDisplayName: member.displayName,
          expectedAssignmentVersion: detail.assignmentVersion,
        },
        { generation, expectGeneration: () => generation },
      );
      setDetail((prev) => {
        if (!prev) return prev
        const humanOwner =
          res.conversation.assigneeClerkUserId != null &&
          res.conversation.assigneeClerkUserId !== "system:ai-autodraft"
        return {
          ...prev,
          ...res.conversation,
          aiReplyPause: humanOwner
            ? { at: Date.now(), reason: "staff_active" }
            : prev.aiReplyPause,
          messages: res.systemMessage
            ? [...prev.messages, res.systemMessage]
            : prev.messages,
        }
      });
      setTransferOpen(false);
      setNotice(handoverNoticeMessage(res.handoverNotice, channel));
    } catch (err) {
      setNotice({ text: friendlyError(
          err,
          "Não foi possível transferir a conversa. Tente de novo.",
        ), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function unblockContact() {
    if (!detail) return;
    setBusy(true);
    try {
      await api.unblockInboxContact(tenantId, detail.contactId, {
        generation,
        expectGeneration: () => generation,
      });
      await load({ quiet: true });
    } catch (err) {
      setNotice({ text: friendlyError(
          err,
          "Não foi possível desbloquear agora. Tente de novo.",
        ), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function blockContact(reason: string | null) {
    if (!detail) return;
    setBlockBusy(true);
    setBlockError(null);
    try {
      await api.blockInboxContact(
        tenantId,
        detail.contactId,
        { reason },
        { generation, expectGeneration: () => generation },
      );
      setBlockOpen(false);
      await load({ quiet: true });
    } catch (err) {
      setBlockError(
        friendlyError(
          err,
          "Não foi possível bloquear agora. Tente de novo.",
        ),
      );
    } finally {
      setBlockBusy(false);
    }
  }

  async function deleteContact() {
    if (!detail) return;
    setDeleteBusy(true);
    setNotice(null);
    try {
      await api.deleteContact(tenantId, detail.contactId, {
        generation,
        expectGeneration: () => generation,
      });
      setDeleteOpen(false);
      navigatePanel({
        kind: "area",
        area: "conversas",
        tenantId,
        section: "lista",
      });
    } catch (err) {
      setDeleteOpen(false);
      setNotice({ text: deleteContactErrorMessage(err), tone: "error" });
    } finally {
      setDeleteBusy(false);
    }
  }

  async function sendPayload(
    payload: {
      body?: string;
      template?: {
        name: string;
        language: string;
        params: Record<string, string>;
      };
    },
    opts?: { retryLocalId?: string },
  ) {
    if (!detail || sendInFlightRef.current) return;
    const textOnly = Boolean(payload.body) && !payload.template;
    const clientRequestId = opts?.retryLocalId
      ? outbox.find((o) => o.localId === opts.retryLocalId)?.clientRequestId ??
        `client:${crypto.randomUUID()}`
      : `client:${crypto.randomUUID()}`;
    const localId = textOnly
      ? (opts?.retryLocalId ?? `local:${crypto.randomUUID()}`)
      : null;
    if (localId) {
      const body = payload.body ?? "";
      setOutbox((prev) =>
        opts?.retryLocalId
          ? prev.map((o) =>
              o.localId === localId
                ? { ...o, status: "sending", clientRequestId }
                : o,
            )
          : [
              ...prev,
              {
                localId,
                clientRequestId,
                body,
                createdAt: Date.now(),
                status: "sending",
              },
            ],
      );
      // O texto já está na bolha: o campo fica livre para a próxima mensagem.
      setDraft("");
      stickToBottomRef.current = true;
      requestAnimationFrame(() => {
        const el = timelineRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }
    setBusy(true);
    sendInFlightRef.current = true;
    setNotice(null);
    try {
      const res = await api.sendInboxMessage(
        tenantId,
        conversationId,
        {
          ...payload,
          clientRequestId,
          authorDisplayName: authorDisplayName ?? undefined,
        },
        { generation, expectGeneration: () => generation },
      );
      if (localId) {
        setOutbox((prev) => prev.filter((o) => o.localId !== localId));
      } else {
        setDraft("");
      }
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              ...res.conversation,
              messages: res.duplicate
                ? prev.messages
                : [...prev.messages, res.message],
            }
          : prev,
      );
    } catch (err) {
      if (localId) {
        setOutbox((prev) =>
          prev.map((o) =>
            o.localId === localId ? { ...o, status: "failed" } : o,
          ),
        );
      }
      setNotice({ text: friendlyError(err, "A mensagem não foi enviada. Tente de novo."), tone: "error" });
    } finally {
      sendInFlightRef.current = false;
      setBusy(false);
    }
  }

  async function retryLocal(o: LocalOutbound) {
    if (!detail?.messagingWindow?.open) {
      setNotice({
        text: "Passaram 24 horas desde a última mensagem do cliente. Espere uma nova mensagem para reabrir a conversa.",
        tone: "warn",
      });
      return;
    }
    await sendPayload(
      { body: o.body },
      { retryLocalId: o.localId },
    );
  }

  async function send() {
    const body = draft.trim();
    if (!body || !detail) return;
    if (!detail.messagingWindow?.open) {
      setNotice({
        text: "Passaram 24 horas desde a última mensagem do cliente. Espere uma nova mensagem para reabrir a conversa.",
        tone: "warn",
      });
      return;
    }
    await sendPayload({ body });
  }

  async function retryFailed(m: InboxMessage) {
    // Nova tentativa = nova intenção (REQ-013); não reutiliza clientRequestId.
    if (detail?.messagingWindow?.open) {
      await sendPayload({ body: m.body });
    } else {
      setNotice({
        text: "Passaram 24 horas desde a última mensagem do cliente. Espere uma nova mensagem para reabrir a conversa.",
        tone: "warn",
      });
    }
  }

  if (loading && !detail) {
    return <ThreadSkeleton />;
  }
  if (error && !detail) {
    return (
      <ErrorState
        title="Conversa indisponível"
        description={error}
        actionLabel="Voltar à lista"
        onAction={() =>
          navigatePanel({
            kind: "area",
            area: "conversas",
            tenantId,
            section: "lista",
          })
        }
      />
    );
  }
  if (!detail) return null;
  // «Lida por» só sob a última mensagem do cliente já lida pela equipe.
  const lastReadInboundId =
    [...detail.messages]
      .reverse()
      .find((m) => m.direction === "inbound" && m.readAt)?.id ?? null;

  const label = contactLabel(detail.contact);
  const isMine =
    detail.assigneeClerkUserId != null &&
    detail.assigneeClerkUserId === viewerClerkUserId;
  const blocked = detail.contact?.blockedAt != null;
  // DEC-254: estado de atendimento do mesmo cálculo da lista e do servidor.
  const headerBadge = conversationBadge(detail);
  // Confirmado (Paulo, 04/11/2026, Opção A): sem «Reservar bloco» no ⋮ —
  // agendamento a partir da conversa é só «Agendar» no cabeçalho.
  // Resumo da IA continua só no Contato / Detalhes.
  // Confirmado (Paulo, 10/11/2026, TR-488): Bloquear e Excluir também no ⋮ /
  // folha (depois de Encerrar), com o diálogo de confirmação do Contato.
  const threadActions: ThreadAction[] = [
    // Folha mobile: atalho à ficha (no desktop a ficha abre pelo nome, DEC-161).
    { id: "contact", label: "Ver ficha", group: "contato" },
    // DEC-274(3): agenda do contato (horários, enviar «Abrir agenda») também sem horário marcado.
    ...(!blocked
      ? [{ id: "agenda", label: "Agenda do cliente", group: "contato" as const }]
      : []),
    // DEC-062/228: a etapa muda sozinha; só Perdido permanece como correção manual.
    ...(detail.opportunity && detail.status !== "closed" && !blocked
      ? [
          ...(detail.opportunity.stage !== "perdido"
            ? [
                {
                  id: "stage-lost",
                  label: "Marcar como perdida",
                  group: "etapa" as const,
                },
              ]
            : []),
        ]
      : []),
    ...(detail.status !== "closed" && !blocked
      ? [
          {
            id: "transfer",
            label: "Transferir para outra pessoa",
            group: "equipe" as const,
          },
        ]
      : []),
    ...(detail.status !== "closed"
      ? [{ id: "close", label: "Encerrar conversa", group: "equipe" as const }]
      : []),
    // DEC-159: ⋮ marcar/limpar revisão removido — análise via MCP central.
    // Destrutivas no fim: Bloquear (equipa) e Excluir (só owner / REQ-071).
    ...(!blocked
      ? [
          {
            id: "block",
            label: "Bloquear cliente",
            danger: true,
            group: "risco" as const,
          },
        ]
      : []),
    ...(isOwner
      ? [
          {
            id: "delete",
            label: "Excluir cliente",
            danger: true,
            group: "risco" as const,
          },
        ]
      : []),
    // DEC-343: no desktop o ⋮ é a porta visível dos atalhos (o cabeçalho da lista some a 1280 px).
    ...(agendarPanel?.onShowShortcuts
      ? [{ id: "shortcuts", label: "Atalhos de teclado", group: "ajuda" as const }]
      : []),
  ];
  // DEC-161: no desktop a ficha abre pelo nome — «Ver contato» não entra no ⋮.
  const menuActions = narrow
    ? threadActions
    : threadActions.filter((a) => a.id !== "contact");
  const hasMenuActions = menuActions.length > 0;
  // DEC-359 (ii): a ficha pede os dados ao carregar no que a abre, não só depois de montar.
  function prefetchRecord() {
    if (!detail) return;
    prefetchFicha({
      api,
      tenantId,
      generation,
      contactId: detail.contactId,
      conversationId: detail.id,
    });
  }
  function goToRecord() {
    if (!detail) return;
    prefetchRecord();
    navigatePanel({
      kind: "area",
      area: "conversas",
      tenantId,
      section: "contato",
      conversationId: detail.id,
      contactId: detail.contactId,
    });
  }
  function runThreadAction(id: string) {
    if (id === "contact") goToRecord();
    if (id === "agenda") setAgendaSheet({ kind: "list" });
    if (id === "stage-lost") void correctStage("perdido");
    if (id === "transfer") setTransferOpen(true);
    if (id === "close") setConfirmClose(true);
    if (id === "block") {
      setBlockError(null);
      setBlockOpen(true);
    }
    if (id === "delete") setDeleteOpen(true);
    if (id === "shortcuts") agendarPanel?.onShowShortcuts?.();
  }
  const pendingPix =
    pixCharges.find((c) => c.status === "awaiting_payment") ?? null;
  const windowOpen = detail.messagingWindow?.open !== false && !blocked;
  // Última mensagem relevante nossa (ignora sistema/notas): sem «Sugerir resposta» nem sugestão automática.
  // DEC-161: estado de atendimento + alerta de handoff num só cartão, junto ao compositor.
  // «Precisa de alguém» usa o mesmo critério do servidor que a lista, os
  // contadores e o Acompanhar (NEEDS_PERSON_SQL → `detail.needsPerson`).
  // Outros pendentes (envio da proposta / resultado) são «Comunicação pendente»
  // e não marcam a conversa como precisando de alguém (bug 16/11/2026).
  const openPending = (detail.pendingCommunications ?? []).filter(
    (c) => c.status === "alerted" || c.status === "open",
  );
  const needsAlert = detail.needsPerson === true && detail.status !== "closed";
  const teamPending = openPending.filter((c) => c.kind === "alter_awaiting_team");
  const otherPending = openPending.filter((c) => c.kind !== "alter_awaiting_team");
  const canAssume = !isMine && detail.status !== "closed";
  // DEC-209: IA a atender → banner `.inbox-assign` (mesmo UX do Devolver à IA),
  // não a linha fraca junto ao compositor. Assumir não religa (DEC-083).
  const aiAttending =
    detail.assigneeClerkUserId === "system:ai-autodraft" &&
    !detail.aiReplyPause;
  const needsSinceCandidates = needsAlert
    ? [
        ...teamPending.map((c) => c.alertedAt ?? c.startedAt),
        ...(detail.aiReplyPause ? [detail.aiReplyPause.at] : []),
      ]
    : [];
  const needsSince =
    needsSinceCandidates.length > 0 ? Math.min(...needsSinceCandidates) : null;
  const needsElapsed = needsSince != null ? elapsedLabel(needsSince) : null;
  const assignLine = detail.assigneeClerkUserId
    ? `${staffName(detail.assigneeClerkUserId, detail.assigneeDisplayName, "Outra pessoa")} está atendendo esta conversa.`
    : "Ninguém está atendendo esta conversa.";
  const contactFirstName = contactCallName(label, detail.contact.waId);
  const contactTail = detail.contact.displayName ? phoneTail(detail.contact.waId) : null;
  // DEC-162: o cliente falou por último — a espera aparece sob o nome.
  const lastHuman = [...detail.messages]
    .reverse()
    .find((m) => m.direction !== "system");
  const waitingSince =
    detail.status !== "closed" && lastHuman?.direction === "inbound"
      ? lastHuman.createdAt
      : null;
  // DEC-162 (M-68): ninguém atende e a janela fechou — um só cartão, uma ação principal.
  const unassignedClosed =
    canAssume &&
    !detail.assigneeClerkUserId &&
    !windowOpen &&
    !needsAlert &&
    otherPending.length === 0;
  // DEC-304: encerrada não fecha o canal. Dentro das 24 h a equipe escreve (e a conversa
  // reabre com quem enviou); fora delas, com horário marcado, avisa pela mensagem pronta.
  const closedConv = detail.status === "closed";
  const composerShown =
    !blocked && !unassignedClosed && (!closedConv || windowOpen || upcoming.length > 0);
  // DEC-310: fora das 24 h só se avisa com uma mensagem pronta aprovada pela Meta.
  const noticeOutsideReady =
    noticeTemplates.reschedule_request === true || noticeTemplates.talk === true;
  // A janela de 24 h fechada tem um só aviso no compositor: no lugar do campo de escrever.
  // Quem quiser dizer isto noutro sítio da barra lê esta frase, não escreve outra
  // (`InboxThread.window.test.tsx` conta as frases «Passaram 24 horas» à vista).
  const windowClosedNotice =
    upcoming.length > 0 && noticeOutsideReady
      ? "Passaram 24 horas. Para falar de um horário, a clínica avisa por uma mensagem pronta."
      : `Passaram 24 horas. Espere ${contactFirstName} escrever de novo para reabrir a conversa.`;
  const openNotice = () =>
    setAgendaSheet(
      upcoming.length === 1 && upcoming[0]
        ? { kind: "notice", appointmentId: upcoming[0].id }
        : { kind: "list" },
    );
  // Assumir em linha colada ao compositor (DEC-169): 44 px. Alerta e «sem
  // responsável» mantêm o botão cheio. IA a atender sai daqui (DEC-209).
  const pendingNotice = otherPending.length > 0;
  const handoffStrip =
    !unassignedClosed &&
    (needsAlert || pendingNotice || (canAssume && !aiAttending)) ? (
      <div
        className={`inbox-handoff${needsAlert ? " inbox-handoff--alert" : ""}${composerShown ? "" : " inbox-handoff--solo"}`}
        role={needsAlert ? "alert" : "status"}
        {...(needsAlert ? { "data-testid": "pending-comm-panel" } : {})}
      >
        {needsAlert || pendingNotice ? null : (
          <span
            className={`inbox-handoff-dot${detail.assigneeClerkUserId ? "" : " inbox-handoff-dot--none"}`}
            aria-hidden
          />
        )}
        <div className="inbox-handoff-text">
          {needsAlert || pendingNotice ? (
            <>
              {needsAlert ? (
                <>
                  <strong>
                    Precisa de alguém
                    {needsElapsed != null ? ` · ${needsElapsed}` : ""}
                  </strong>
                  {teamPending.map((c) => (
                    <p key={c.id}>{c.detailText || c.kind}</p>
                  ))}
                </>
              ) : null}
              {pendingNotice ? (
                <div data-testid="pending-comm-notice">
                  <strong>Comunicação pendente</strong>
                  {otherPending.map((c) => (
                    <p key={c.id}>{c.detailText || c.kind}</p>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <p
              className={
                detail.assigneeClerkUserId ? undefined : "inbox-handoff-none"
              }
            >
              {assignLine}
            </p>
          )}
        </div>
        {canAssume ? (
          <Button
            className={
              needsAlert || !detail.assigneeClerkUserId
                ? "panel-btn-primary panel-btn-compact inbox-handoff-btn"
                : "panel-link-btn inbox-handoff-btn inbox-handoff-btn--quiet"
            }
            aria-label="Assumir conversa"
            onPress={() => void assume()}
            isDisabled={busy}
          >
            {busy ? "Assumindo…" : "Assumir"}
          </Button>
        ) : null}
      </div>
    ) : null;

  // DEC-354 (4): tocar no nome continua a abrir a ficha; «Ver ficha» em «Quem é» faz o mesmo.
  const openRecord = () => (contactPanel ? contactPanel.onToggle() : goToRecord());
  // A resposta do contato só vale se for deste contato; depois de trocar a foto, manda ela.
  const info = contactInfo?.contact.id === detail.contactId ? contactInfo : null;
  const headerPhotoId = info?.details ? (info.details.photo?.id ?? null) : detail.contact.photoId;

  return (
    <div className="inbox-thread">
      {/* DEC-343: só no desktop (lista · conversa), onde o Agendar abre ao lado. */}
      {agendarPanel ? (
        <ConversasShortcuts
          assume={canAssume && !busy ? () => void assume() : null}
          reply={composerShown ? () => document.getElementById(composerId)?.focus() : null}
          schedule={!blocked && !busy ? agendarPanel.onToggle : null}
          transfer={detail.status !== "closed" && !blocked ? () => setTransferOpen(true) : null}
        />
      ) : null}
      <header className="inbox-thread-header">
        <Button
          className="panel-icon-btn inbox-thread-back"
          aria-label="Voltar às conversas"
          onPress={() =>
            navigatePanel({
              kind: "area",
              area: "conversas",
              tenantId,
              section: "lista",
            })
          }
        >
          <ChevronLeft aria-hidden size={22} strokeWidth={2} />
        </Button>
        {/* DEC-354 (1)(2): o avatar em todas as larguras, botão à parte do nome; abre «Quem é». */}
        <Button
          ref={avatarRef}
          className="inbox-thread-avatar"
          aria-label={`Ver quem é ${label}`}
          aria-haspopup="dialog"
          aria-expanded={quemEOpen}
          onPress={() => setQuemEOpen(true)}
        >
          <span
            className="inbox-avatar panel-avatar-tone"
            data-tone={avatarTone(detail.contactId)}
            aria-hidden
          >
            <ContactAvatarMark
              api={api}
              tenantId={tenantId}
              contactId={detail.contactId}
              photoId={headerPhotoId}
              label={label}
            />
          </span>
        </Button>
        <button
          type="button"
          className="inbox-thread-person"
          aria-label={`Informações de ${label}`}
          onPointerDown={contactPanel ? undefined : prefetchRecord}
          {...(contactPanel
            ? {
                "aria-expanded": contactPanel.open,
                "aria-controls": contactPanel.controlsId,
              }
            : {})}
          onClick={openRecord}
        >
          <span className="inbox-thread-who">
            <span className="inbox-thread-name">
              {label}
              {/* DEC-349 (ii): o nome de tratamento ao lado do nome do cadastro («Mariana Souza · Mari»). */}
              {detail.contact.preferredName && detail.contact.displayName ? (
                <span className="inbox-thread-preferred"> · {detail.contact.preferredName}</span>
              ) : null}
              {/* DEC-354 (1): no celular o final do número desce para a linha da etapa. */}
              {contactTail ? (
                <span className="inbox-thread-tail inbox-thread-tail--name"> {contactTail}</span>
              ) : null}
            </span>
            <span className="inbox-thread-sub">
              {/* Uma só etiqueta: a etapa (muda sozinha, DEC-062). O estado da conversa só aparece
                  quando é exceção (bloqueada/encerrada) ou quando não há oportunidade. */}
              {blocked ? (
                <Badge tone="closed">Bloqueado</Badge>
              ) : detail.opportunity && detail.status !== "closed" ? (
                <span className="inbox-stage-chip" role="status">
                  {detail.opportunity.label}
                </span>
              ) : (
                <Badge tone={headerBadge.tone}>{headerBadge.label}</Badge>
              )}
              {contactTail ? (
                <span className="inbox-thread-tail inbox-thread-tail--sub">{contactTail}</span>
              ) : null}
              {/* DEC-254: encerrada não diz quem «atende»; «IA atendendo» já diz que é a IA. */}
              {detail.status !== "closed" && headerBadge.kind !== "ai" ? (
                <span>{assigneeLine(detail, viewerClerkUserId, staffName)}</span>
              ) : null}
              {waitingSince != null ? (
                <span className="inbox-thread-wait">{waitingLabel(waitingSince)}</span>
              ) : null}
            </span>
          </span>
        </button>
        {/* DEC-064: um único «Agendar», no cabeçalho, ao lado do ⋮. DEC-274(1): com texto
            no celular e também com a conversa encerrada; some só com o contato bloqueado. */}
        {!blocked ? (
          <Button
            className={`panel-header-action panel-header-action--primary${agendarPanel ? " panel-header-action--toggle" : ""}`}
            aria-label="Agendar horário"
            isDisabled={busy}
            {...(agendarPanel
              ? {
                  "aria-keyshortcuts": "N",
                  "aria-pressed": agendarPanel.open,
                  "aria-controls": agendarPanel.controlsId,
                }
              : {})}
            onPress={() =>
              agendarPanel
                ? agendarPanel.onToggle()
                : navigatePanel({
                    kind: "area",
                    area: "agenda",
                    tenantId,
                    section: "agendar",
                    conversationId,
                    contactId: detail.contactId,
                  })
            }
          >
            <CalendarPlus aria-hidden size={20} strokeWidth={2} />
            <span>Agendar</span>
          </Button>
        ) : null}
        {hasMenuActions && narrow ? (
          <Button
            className="panel-icon-btn"
            aria-label="Mais opções da conversa"
            aria-haspopup="dialog"
            onPress={() => setActionsOpen(true)}
          >
            <EllipsisVertical aria-hidden size={22} strokeWidth={2} />
          </Button>
        ) : null}
        {hasMenuActions && !narrow ? (
          <MenuTrigger>
            <Button
              className="panel-icon-btn"
              aria-label="Mais opções da conversa"
            >
              <EllipsisVertical aria-hidden size={22} strokeWidth={2} />
            </Button>
            <Popover className="panel-popover" placement="bottom end">
              <Menu
                className="panel-menu"
                aria-label="Opções da conversa"
                onAction={(key) => runThreadAction(String(key))}
              >
                {menuActions.map((a, i) => (
                  <Fragment key={a.id}>
                    {startsGroup(menuActions, i) ? (
                      <Separator className="panel-menu-separator" />
                    ) : null}
                    <MenuItem
                      id={a.id}
                      className={`panel-menu-item${a.danger ? " panel-menu-item--danger" : ""}`}
                    >
                      {a.label}
                    </MenuItem>
                  </Fragment>
                ))}
              </Menu>
            </Popover>
          </MenuTrigger>
        ) : null}
      </header>
      <QuemE
        api={api}
        tenantId={tenantId}
        contactId={detail.contactId}
        label={label}
        address={detail.contact.waId}
        preferredName={detail.contact.preferredName ?? null}
        info={info}
        timeZone={timezone}
        isOpen={quemEOpen}
        onOpenChange={setQuemEOpen}
        onOpenRecord={openRecord}
        onPrepareRecord={contactPanel ? undefined : prefetchRecord}
        onDetails={(details) =>
          setContactInfo((prev) => (prev ? { ...prev, details } : prev))
        }
        desktop={quemEDesktop}
        triggerRef={avatarRef}
      />

      {confirmClose ? (
        <div className="inbox-confirm">
          <Banner tone="warn" title="Encerrar esta conversa?" role="alert">
            <p>Se o cliente escrever de novo, a conversa abre outra vez.</p>
            <div className="inbox-confirm-actions">
              <Button
                className="panel-btn-primary panel-btn-compact"
                isDisabled={busy}
                onPress={() => {
                  setConfirmClose(false);
                  void closeConv();
                }}
              >
                Encerrar
              </Button>
              <Button
                className="panel-btn-ghost panel-btn-compact"
                autoFocus
                onPress={() => setConfirmClose(false)}
              >
                Cancelar
              </Button>
            </div>
          </Banner>
        </div>
      ) : null}

      {detail.contact?.signalWaived ? (
        <div className="inbox-signal-waive-banner" role="status">
          <Info aria-hidden size={18} strokeWidth={2} style={{ flex: "none", marginTop: 1 }} />
          <div>
            <strong>Sinal dispensado para este cliente</strong>
            <span>
              Motivo: {displaySignalWaiveReason(detail.contact.signalWaiveReason) ?? "—"}
              {detail.contact.signalWaivedByDisplayName
                ? ` · ${detail.contact.signalWaivedByDisplayName}`
                : ""}
              {detail.contact.signalWaivedAt
                ? `, ${formatShortDate(detail.contact.signalWaivedAt, timezone)}`
                : ""}
              .{" "}
              <button
                type="button"
                className="inbox-signal-waive-link"
                onPointerDown={contactPanel ? undefined : prefetchRecord}
                onClick={openRecord}
              >
                Gerenciar na ficha
              </button>
            </span>
          </div>
        </div>
      ) : null}

      {detail.aiReplyPause ? (
        <div className="inbox-assign" role="status">
          <p>
            {`A IA está pausada. Uma pessoa continua esta conversa.${
              windowOpen && detail.status !== "closed"
                ? ` Ao devolver, ${contactFirstName} recebe um aviso.`
                : ""
            }`}
          </p>
          <Button
            className="panel-btn-secondary panel-btn-compact"
            onPress={() => void resumeAi()}
            isDisabled={busy}
          >
            Devolver à IA
          </Button>
        </div>
      ) : aiAttending && canAssume ? (
        <div className="inbox-assign" role="status" data-testid="ai-attending-banner">
          <p>
            {`A IA está atendendo esta conversa.${
              windowOpen ? ` Ao assumir, ${contactFirstName} recebe um aviso.` : ""
            }`}
          </p>
          <Button
            className="panel-btn-secondary panel-btn-compact"
            onPress={() => void assume()}
            isDisabled={busy}
          >
            {busy ? "Assumindo…" : "Assumir a conversa"}
          </Button>
        </div>
      ) : null}


      <ContactAgendaSheet
        open={agendaSheet != null}
        initialView={agendaSheet ?? { kind: "list" }}
        tenantId={tenantId}
        conversationId={conversationId}
        api={api}
        generation={generation}
        timezone={timezone}
        contactFirstName={contactFirstName}
        upcoming={upcoming}
        upcomingLoad={upcomingLoad}
        onRetryUpcoming={() => setAgendaRefresh((n) => n + 1)}
        pendingPix={pendingPix}
        clientWebRequests={clientWebRequests}
        contactId={detail.contactId}
        windowOpen={windowOpen}
        noticeTemplates={noticeTemplates}
        busy={busy}
        onClose={() => setAgendaSheet(null)}
        onBookNew={() => {
          setAgendaSheet(null);
          if (agendarPanel) {
            if (!agendarPanel.open) agendarPanel.onToggle();
          } else {
            navigatePanel({
              kind: "area",
              area: "agenda",
              tenantId,
              section: "agendar",
              conversationId,
              contactId: detail.contactId,
            });
          }
        }}
        onReschedule={(appointmentId) => {
          setAgendaSheet(null);
          if (agendarPanel?.onReschedule) agendarPanel.onReschedule(appointmentId);
          else
            navigatePanel({
              kind: "area",
              area: "agenda",
              tenantId,
              section: "agendar",
              rescheduleAppointmentId: appointmentId,
              conversationId,
              contactId: detail.contactId,
            });
        }}
        onOpenPix={(chargeId) => {
          setAgendaSheet(null);
          setPixSheetId(chargeId);
        }}
        onChanged={(message) => {
          setNotice(message);
          setAgendaRefresh((n) => n + 1);
          void load({ quiet: true });
        }}
      />
      <ThreadActionsSheet
        open={actionsOpen && narrow && hasMenuActions}
        title={`Conversa com ${label}`}
        actions={menuActions}
        onAction={runThreadAction}
        onClose={() => setActionsOpen(false)}
      />
      <TransferSheet
        open={transferOpen}
        tenantId={tenantId}
        api={api}
        generation={generation}
        viewerClerkUserId={viewerClerkUserId}
        currentAssigneeClerkUserId={detail.assigneeClerkUserId}
        busy={busy}
        onClose={() => setTransferOpen(false)}
        onPick={(m) => void transferTo(m)}
      />
      <BlockContactDialog
        open={blockOpen}
        contactLabel={label}
        busy={blockBusy}
        hasPendingPix={
          detail.contactHasPendingPix === true || pendingPix != null
        }
        error={blockError}
        onClose={() => {
          if (!blockBusy) setBlockOpen(false);
        }}
        onConfirm={(reason) => {
          void blockContact(reason);
        }}
      />
      <DeleteContactDialog
        open={deleteOpen}
        contactLabel={label}
        busy={deleteBusy}
        onClose={() => {
          if (!deleteBusy) setDeleteOpen(false);
        }}
        onConfirm={() => {
          void deleteContact();
        }}
      />
      {noticeState ? (
        <div className="inbox-thread-notice">
          <Banner
            tone={noticeState.tone}
            inline
            role={noticeState.tone === "error" ? "alert" : "status"}
            action={
              noticeState.offerAssume && !isMine && detail.status !== "closed" ? (
                <Button
                  className="panel-btn-secondary"
                  onPress={() => void assume()}
                  isDisabled={busy}
                >
                  Assumir mesmo assim
                </Button>
              ) : undefined
            }
          >
            {noticeState.text}
          </Banner>
        </div>
      ) : null}

      {pixAlerts.length > 0 ? (
        <div className="inbox-thread-notice">
          <Banner tone="error" inline role="alert">
          {pixAlerts.map((a) => {
            const charge = pixCharges.find((c) => c.id === a.chargeId);
            const refundPending = charge?.status === "refund_requested";
            const refundFailed = charge?.status === "refund_failed";
            return (
              <div key={a.id} className="inbox-pix-card">
                <strong>Sinal pago, mas o horário foi ocupado</strong>
                <p>
                  {charge
                    ? formatMoney(charge.amountCents)
                    : "Pagamento registrado"}
                  {" · "}
                  {a.reason === "payment_after_expiry"
                    ? "pagamento após o prazo"
                    : a.reason === "slot_occupied"
                      ? "horário já reservado"
                      : "não foi possível confirmar o horário"}
                  {refundPending
                    ? " · devolução pedida (dinheiro ainda não devolvido)"
                    : refundFailed
                      ? " · a devolução não deu certo"
                      : ""}
                </p>
                <div className="clinic-actions">
                  <Button
                    className="panel-btn-primary"
                    onPress={() =>
                      navigatePanel({
                        kind: "area",
                        area: "agenda",
                        tenantId,
                        section: "agendar",
                        conversationId,
                        contactId: detail?.contactId,
                        alertId: a.id,
                      })
                    }
                    isDisabled={busy || refundPending}
                  >
                    Escolher outro horário
                  </Button>
                  <Button
                    className="panel-btn-secondary"
                    onPress={() => void refundAlert(a)}
                    isDisabled={busy || refundPending}
                  >
                    {refundFailed
                      ? "Tentar devolver de novo"
                      : "Devolver sinal"}
                  </Button>
                </div>
              </div>
            );
          })}
        </Banner>
        </div>
      ) : null}

      {/* DEC-065: faixa compacta; o estado e as ações ficam na folha «Detalhes». */}
      {pendingPix ? (
        <PixPendingBar
          charge={pendingPix}
          onDetails={() => setPixSheetId(pendingPix.id)}
        />
      ) : null}
      <PixPendingSheet
        charge={
          pixCharges.find(
            (c) => c.id === pixSheetId && c.status === "awaiting_payment",
          ) ?? null
        }
        busy={busy}
        onClose={() => setPixSheetId(null)}
        onCopy={(c) => {
          void navigator.clipboard?.writeText(c.pixCopyPaste!);
          setPixSheetId(null);
          setNotice({ text: "Pix copiado", tone: "ok" });
        }}
        onCancel={(c) => void cancelCharge(c)}
      />

      {/* S4 / #175 — proposta versionada + H7 comunicação pendente (sinal mínimo; mocks Em aberto). */}
      {detail.activeProposal ? (
        <div className="inbox-thread-notice">
          <Banner
            tone="info"
            inline
            role="status"
            testId="proposal-panel"
            title={`Proposta v${detail.activeProposal.version} · ${detail.activeProposal.state}`}
          >
          <p>
            {detail.activeProposal.serviceName}
            {detail.activeProposal.resultKind
              ? ` · resultado: ${detail.activeProposal.resultKind}`
              : ""}
            {detail.activeProposal.expiresAt
              ? ` · vale até ${formatDateTimeInSentence(detail.activeProposal.expiresAt, timezone)}`
              : ""}
          </p>
          </Banner>
        </div>
      ) : null}

      <div className="inbox-timeline-wrap">
        <div
          className="inbox-timeline"
          aria-live="polite"
          ref={timelineRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const atBottom =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            stickToBottomRef.current = atBottom;
            if (atBottom) setBelowCount(0);
          }}
        >
          {detail.messagesHasMore ? (
            <p className="inbox-timeline-more">
              Há mensagens mais antigas no histórico.
            </p>
          ) : null}
          {detail.messages.map((m, i) => (
            <Fragment key={m.id}>
              {i === 0 ||
              !sameDay(detail.messages[i - 1]!.createdAt, m.createdAt) ? (
                <div className="inbox-day">{dayLabel(m.createdAt)}</div>
              ) : null}
              {unreadAnchor?.id === m.id ? (
                <div className="inbox-unread-divider" data-unread-divider>
                  {unreadAnchor.count === 1
                    ? "1 mensagem não lida"
                    : `${unreadAnchor.count} mensagens não lidas`}
                </div>
              ) : null}
              <MessageBubble
                m={m}
                busy={busy}
                first={
                  unreadAnchor?.id === m.id ||
                  !continuesGroup(detail.messages[i - 1], m)
                }
                showReadBy={m.id === lastReadInboundId}
                contactName={contactFirstName}
                onRetry={m.deliveryState === "failed" ? retryFailed : undefined}
              />
            </Fragment>
          ))}
          {outbox.map((o, i) => (
            <MessageBubble
              key={o.localId}
              m={localToMessage(o, detail)}
              first={
                i === 0 &&
                detail.messages[detail.messages.length - 1]?.direction !==
                  "outbound"
              }
              busy={busy}
              onRetry={
                o.status === "failed" ? () => void retryLocal(o) : undefined
              }
            />
          ))}
        </div>
        {belowCount > 0 ? (
          <Button
            className="inbox-scroll-latest"
            aria-label={`Ir para as mensagens novas (${belowCount} não lidas)`}
            onPress={scrollToLatest}
          >
            <ChevronDown aria-hidden="true" size={22} strokeWidth={2} />
            <span className="inbox-scroll-latest-count" aria-hidden="true">
              {belowCount}
            </span>
          </Button>
        ) : null}
      </div>

      {unassignedClosed && !blocked ? (
        <section
          className="inbox-handoff inbox-handoff--closed"
          role="status"
          aria-labelledby="inbox-closed-title"
        >
          <div className="inbox-handoff-text">
            <strong id="inbox-closed-title">
              Ninguém respondeu · janela de 24 h fechada
            </strong>
            <p>
              {upcoming.length > 0 && noticeOutsideReady
                ? `Para falar de um horário marcado, avise ${contactFirstName} por uma mensagem pronta. Para o resto, espere uma nova mensagem de ${contactFirstName}.`
                : `Para voltar a falar com ${contactFirstName}, espere uma nova mensagem de ${contactFirstName}.`}
            </p>
            {upcoming.length > 0 && !noticeOutsideReady ? (
              <p className="inbox-meta-wait">{NOTICE_WAITING_META}</p>
            ) : null}
          </div>
          <Button
            className="panel-btn-primary inbox-handoff-btn"
            onPress={() => void assume()}
            isDisabled={busy}
          >
            {busy ? "Assumindo…" : "Assumir conversa"}
          </Button>
          {upcoming.length > 0 && noticeOutsideReady ? (
            <Button
              className="panel-btn-secondary inbox-handoff-btn"
              onPress={openNotice}
              isDisabled={busy}
            >
              <BellRing aria-hidden size={18} strokeWidth={2} />
              Avisar sobre um horário
            </Button>
          ) : null}
        </section>
      ) : composerShown ? null : (
        handoffStrip
      )}

      {blocked ? (
        <div className="inbox-blocked" role="status">
          <p>
            <Ban aria-hidden size={20} strokeWidth={2} />
            Cliente bloqueado. Mensagens novas deste número não aparecem no
            painel e não é possível responder.
          </p>
          <Button
            className="panel-btn-secondary"
            isDisabled={busy}
            onPress={() => void unblockContact()}
          >
            Desbloquear
          </Button>
        </div>
      ) : composerShown ? (
        <div className="inbox-composer-wrap">
          <div className="inbox-dock">
            {handoffStrip}
            {agendarPanel?.minimized ? (
              <div className="inbox-agendar-min">
                <Button
                  id="inbox-agendar-min-resume"
                  className="inbox-agendar-min-resume"
                  aria-label={
                    agendarPanel.minimized.draft
                      ? `Continuar a marcar: ${[agendarPanel.minimized.draft.service, agendarPanel.minimized.draft.when, agendarPanel.minimized.draft.who].filter(Boolean).join(", ")}`
                      : "Continuar a marcar"
                  }
                  onPress={agendarPanel.minimized.onResume}
                >
                  <CalendarClock aria-hidden size={20} strokeWidth={2} />
                  <span className="inbox-agendar-min-text">
                    <strong>
                      {agendarPanel.minimized.draft?.when
                        ? `Marcando: ${agendarPanel.minimized.draft.when}`
                        : "Agendar em andamento"}
                    </strong>
                    {agendarPanel.minimized.draft ? (
                      <span>
                        {[agendarPanel.minimized.draft.service, agendarPanel.minimized.draft.who]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    ) : null}
                  </span>
                  <span className="inbox-agendar-min-go">Continuar</span>
                </Button>
                <Button
                  className="panel-icon-btn"
                  aria-label="Descartar a marcação em andamento"
                  onPress={agendarPanel.minimized.onDiscard}
                >
                  <X aria-hidden size={20} strokeWidth={2} />
                </Button>
              </div>
            ) : null}
            <div className="inbox-dock-pills">
              {/* DEC-274(2): «Próximo» abre a agenda do contato (Remarcar / Cancelar por horário). */}
              {nextAppointment ? (
                <Button
                  className="inbox-next-appt"
                  isDisabled={busy}
                  aria-label={`Agenda de ${contactFirstName}. Próximo: ${nextAppointment.serviceName}, ${formatWhenInSentence(nextAppointment.startsAt, timezone)}${upcoming.length > 1 ? `, e mais ${upcoming.length - 1}` : ""}`}
                  onPress={() => setAgendaSheet({ kind: "list" })}
                >
                  <CalendarClock aria-hidden size={18} strokeWidth={2} />
                  <span className="inbox-next-appt-text">
                    <strong>
                      Próximo: {formatWhenInSentence(nextAppointment.startsAt, timezone)}
                    </strong>
                    <span>
                      {nextAppointment.serviceName} · com {nextAppointment.professionalName}
                    </span>
                  </span>
                  {upcoming.length > 1 ? (
                    <span className="inbox-next-appt-more">+{upcoming.length - 1}</span>
                  ) : null}
                </Button>
              ) : upcomingLoad === "error" ? (
                <Button
                  className="inbox-next-appt"
                  isDisabled={busy}
                  aria-label={`A agenda de ${contactFirstName} não carregou. Abrir para tentar de novo`}
                  onPress={() => setAgendaSheet({ kind: "list" })}
                >
                  <CalendarClock aria-hidden size={18} strokeWidth={2} />
                  <span className="inbox-next-appt-text">
                    <span>A agenda não carregou</span>
                  </span>
                  <span className="inbox-next-appt-more">Ver</span>
                </Button>
              ) : upcomingLoad === "ready" && !agendarPanel?.minimized ? (
                /* DEC-345 (Em aberto fechado): com o Agendar recolhido a barra já diz o que se está a marcar;
                   a faixa vazia sai para não empilhar três blocos por cima do compositor. */
                <Button
                  className="inbox-next-appt"
                  isDisabled={busy}
                  aria-label={`Agenda de ${contactFirstName}: sem horários marcados`}
                  onPress={() => setAgendaSheet({ kind: "list" })}
                >
                  <CalendarPlus aria-hidden size={18} strokeWidth={2} />
                  <span className="inbox-next-appt-text">
                    <span>Sem horários marcados</span>
                  </span>
                  <span className="inbox-next-appt-more">Marcar</span>
                </Button>
              ) : null}
              {/* DEC-345 (A): o link da agenda num toque, onde a pessoa está quando a cliente pede horário. */}
              {windowOpen && !blocked ? (
                <Button
                  className="inbox-send-agenda"
                  isDisabled={busy}
                  aria-label={`Enviar «${CLIENT_WEB_CTA_TEXT}» para ${contactFirstName}`}
                  onPress={() => setAgendaSheet({ kind: "send" })}
                >
                  <SendHorizontal aria-hidden size={18} strokeWidth={2} />
                  <span>Enviar agenda</span>
                </Button>
              ) : null}
              {/* A janela fechada diz-se uma só vez, no lugar do campo (`windowClosedNotice`, mais abaixo):
                  até 18/12/2026 esta faixa repetia a mesma frase por cima dele. */}
              {closedConv && windowOpen ? (
                <p className="inbox-window-banner" role="status">
                  Conversa encerrada. Ao enviar, ela reabre e fica com você.
                </p>
              ) : null}
            </div>
            {windowOpen ? (
              <>
              {/* DEC-349 (REQ-133): para quem vai, sempre à vista e lido com o campo e o enviar. */}
              <p className="inbox-composer-to" id={composerToId}>
                Para <strong>{contactTail ? `${label} ${contactTail}` : label}</strong>
              </p>
              <form
                className="inbox-composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send();
                }}
              >
                <TextField
                  className="inbox-composer-field"
                  aria-label="Mensagem"
                  aria-describedby={composerToId}
                  value={draft}
                  onChange={setDraft}
                >
                  <TextArea
                    id={composerId}
                    className="inbox-composer-input"
                    placeholder="Escreva uma mensagem"
                    rows={1}
                    // WebKit trata autocomplete="off" como tipo vazio e o iOS mostra a cápsula
                    // de senhas, cartão e morada. organization-title evitava isso mas o iOS
                    // mostra «AutoFill Contact»; one-time-code é concreto, fora de contacto
                    // e das três cápsulas. Sem name semântico (gestores de senha ignorados).
                    autoComplete="one-time-code"
                    inputMode="text"
                    autoCorrect="on"
                    autoCapitalize="sentences"
                    spellCheck
                    data-form-type="other"
                    data-lpignore="true"
                    data-1p-ignore
                    onKeyDown={(e) => {
                      // Desktop: Enter envia; Shift+Enter nova linha (WhatsApp Web).
                      // Celular: Enter continua nova linha — envio pelo botão (#941/#944).
                      // DEC-343: Esc sai do campo e devolve as teclas aos atalhos (antes de fechar
                      // a ficha do contato, que escuta o Esc na janela).
                      if (e.key === "Escape" && agendarPanel) {
                        e.stopPropagation();
                        e.currentTarget.blur();
                        return;
                      }
                      if (narrow) return;
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                  />
                </TextField>
                {/* DEC-217: sem IA no compositor; quando a equipe escreve, a conversa é só humana. */}
                <Button
                  className="inbox-send"
                  type="submit"
                  aria-label="Enviar"
                  aria-describedby={composerToId}
                  isDisabled={busy || !draft.trim()}
                >
                  <SendHorizontal aria-hidden size={20} strokeWidth={2} />
                </Button>
              </form>
              </>
            ) : (
              <div className="inbox-composer inbox-composer-template" role="status">
                <p className="panel-subtitle" style={{ margin: 0 }}>
                  {windowClosedNotice}
                </p>
                {upcoming.length > 0 && !noticeOutsideReady ? (
                  <p className="inbox-meta-wait">{NOTICE_WAITING_META}</p>
                ) : null}
                {upcoming.length > 0 && noticeOutsideReady ? (
                  <Button
                    className="panel-btn-secondary"
                    isDisabled={busy}
                    onPress={openNotice}
                  >
                    <BellRing aria-hidden size={18} strokeWidth={2} />
                    Avisar sobre um horário
                  </Button>
                ) : null}
              </div>
            )}
          </div>

        </div>
      ) : (
        <p className="inbox-composer-closed">
          Conversa encerrada. Se o cliente escrever de novo, a conversa abre
          outra vez.
        </p>
      )}
    </div>
  );
}
