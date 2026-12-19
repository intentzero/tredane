import { BellRing, CalendarPlus, ChevronLeft, SendHorizontal, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import {
  Button,
  Checkbox,
  Dialog,
  Heading,
  Modal,
  ModalOverlay,
  Radio,
  RadioGroup,
  Label,
} from "react-aria-components";
import type {
  AppointmentNoticeSummary,
  AppointmentReasonOption,
  ClientWebRequestItem,
  ContactAppointmentItem,
  PanelApi,
  PixChargeDetail,
} from "../../api";
import {
  CLIENT_WEB_BOOK_BODY,
  CLIENT_WEB_CTA_TEXT,
  clientWebRouteBody,
} from "../../../../clientweb/offer";
import { formatBookedWhenAt } from "../../../../clinic/scheduling/format-booked-when";
import { appointmentNoticeBody } from "../../../../clinic/scheduling/appointment-notice-copy";
import { useActiveClinicName } from "../../tenant/TenantContext";
import { friendlyError } from "../../copy/errors";
import { InlineLoading } from "../../states/InlineLoading";
import { navigatePanel } from "../../routes";
import { PanelSelect } from "../../ui/PanelSelect";
import { civilDateInZone, formatShortDate } from "../agenda/format";
import { useChannelName } from "../../tenant/TenantContext";
import { Banner, type Notice } from "../../states/Banner";
import { EmptyState } from "../../states/StatusScreens"
import { Segmented, type SegmentedOption } from "../../ui/Segmented";
import { clockTime, spokenTime } from "../../format/dates";

/**
 * DEC-274 (M-115, M-116, M-117) — agenda do contato aberta da conversa.
 *
 * Três vistas na mesma folha: a lista de horários (Remarcar / Cancelar horário por horário,
 * «Marcar novo horário», «Enviar «Abrir agenda»»), o envio do link com o propósito e o
 * horário, e o cancelamento pela equipe com «Avisar … pelo WhatsApp» (ligado por defeito).
 * Nada aqui decide conflito de agenda: remarcar e marcar abrem o Agendar (DEC-096), e o
 * cancelamento é o mesmo comando da Agenda. Os textos não supõem o género do contato.
 *
 * DEC-304 (M-123): «Avisar» num horário abre a quarta vista. Dentro das 24 h sai mensagem;
 * fora delas, a mensagem pronta aprovada pela Meta. Quem chama não testa a janela: o
 * servidor escolhe, e a folha só explica o que vai sair.
 */
export type ContactAgendaView =
  | { kind: "list" }
  | { kind: "send" }
  | { kind: "cancel"; appointmentId: string }
  | { kind: "notice"; appointmentId: string };

type Props = {
  open: boolean;
  initialView: ContactAgendaView;
  tenantId: string;
  conversationId: string;
  api: PanelApi;
  generation: number;
  timezone: string;
  contactFirstName: string;
  /** Próximos horários confirmados do contato, por ordem. */
  upcoming: ContactAppointmentItem[];
  /** «error»: os horários não carregaram — não é o mesmo que não ter horários. */
  upcomingLoad: "loading" | "ready" | "error";
  onRetryUpcoming: () => void;
  /** Pix por pagar da conversa (DEC-047: não reserva o horário). */
  pendingPix: PixChargeDetail | null;
  /** DEC-323 (3): pedidos da página do cliente ainda abertos. */
  clientWebRequests?: ClientWebRequestItem[];
  /** Contato da conversa (para fechar um pedido da página). */
  contactId?: string | null;
  /** Janela de 24 h aberta: sem ela não se envia nada ao contato. */
  windowOpen: boolean;
  /** DEC-310: modelo de cada aviso aprovado na Meta (só conta fora das 24 h). */
  noticeTemplates: NoticeTemplateApprovals;
  busy: boolean;
  onClose: () => void;
  onBookNew: () => void;
  onReschedule: (appointmentId: string) => void;
  onOpenPix: (chargeId: string) => void;
  /** Depois de cancelar: a conversa recarrega a agenda e mostra o resultado. */
  /** O que mudou, com o tom (DEC-377 (c)): `warn` quando o horário mudou mas o aviso não saiu. */
  onChanged: (notice: Notice) => void;
};

type Purpose = "agendar" | "remarcar" | "cancelar";

const PURPOSES: ReadonlyArray<SegmentedOption<Purpose>> = [
  { id: "agendar", label: "Marcar" },
  { id: "remarcar", label: "Remarcar" },
  { id: "cancelar", label: "Cancelar" },
];

/** DEC-310: aprovado na Meta por tipo de aviso; ausente = não aprovado. */
export type NoticeTemplateApprovals = Partial<Record<AppointmentNoticeSummary["kind"], boolean>>;

/** DEC-310: fora das 24 h, sem o modelo aprovado, não há botão de envio. */
export const NOTICE_WAITING_META = "O aviso fora das 24 h ainda espera a aprovação da Meta.";

function whenLabel(a: ContactAppointmentItem, tz: string): string {
  return `${formatShortDate(civilDateInZone(a.startsAt, tz), tz)} · ${clockTime(a.startsAt, tz)}`;
}

function whoLine(a: ContactAppointmentItem): string {
  return [`com ${a.professionalName}`, a.roomResourceName].filter(Boolean).join(" · ");
}

export function ContactAgendaSheet(props: Props) {
  const { open, initialView, onClose } = props;
  const [view, setView] = useState<ContactAgendaView>(initialView);
  useEffect(() => {
    if (open) setView(initialView);
  }, [open, initialView]);
  const titleId = useId();

  return (
    <ModalOverlay
      isOpen={open}
      isDismissable
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      className="panel-overlay panel-choice-overlay"
    >
      <Modal className="panel-choice-modal">
        <Dialog
          className="panel-sheet panel-choice-sheet contact-agenda-sheet"
          data-size="tall"
          aria-labelledby={titleId}
        >
          <span className="panel-sheet-handle" aria-hidden="true" />
          {view.kind === "list" ? (
            <AgendaList {...props} titleId={titleId} onView={setView} />
          ) : view.kind === "send" ? (
            <SendLink {...props} titleId={titleId} onBack={() => setView({ kind: "list" })} />
          ) : view.kind === "notice" ? (
            <NoticeAppointment
              {...props}
              titleId={titleId}
              appointmentId={view.appointmentId}
              onBack={() => setView({ kind: "list" })}
            />
          ) : (
            <CancelAppointment
              {...props}
              titleId={titleId}
              appointmentId={view.appointmentId}
              onBack={() => setView({ kind: "list" })}
            />
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

function SheetHeader({
  titleId,
  title,
  onBack,
  onClose,
}: {
  titleId: string;
  title: string;
  onBack?: () => void;
  onClose: () => void;
}) {
  return (
    <div className="contact-agenda-head">
      {onBack ? (
        <Button className="panel-icon-btn" aria-label="Voltar à agenda do cliente" onPress={onBack}>
          <ChevronLeft aria-hidden size={22} strokeWidth={2} />
        </Button>
      ) : null}
      <Heading slot="title" id={titleId} className="contact-agenda-title">
        {title}
      </Heading>
      <Button className="panel-icon-btn" aria-label="Fechar" onPress={onClose}>
        <X aria-hidden size={22} strokeWidth={2} />
      </Button>
    </div>
  );
}

function AgendaList(
  props: Props & { titleId: string; onView: (v: ContactAgendaView) => void },
) {
  const { upcoming, timezone: tz, contactFirstName: name, pendingPix } = props;
  return (
    <>
      <SheetHeader titleId={props.titleId} title={`Agenda de ${name}`} onClose={props.onClose} />
      <div className="contact-agenda-body">
        <h3 className="contact-agenda-section">Próximos horários</h3>
        {props.upcomingLoad === "error" ? (
          <div className="contact-agenda-error" role="alert">
            <p className="panel-field-hint">
              Não deu para carregar os horários de {name}. Os que já estão marcados continuam
              na agenda.
            </p>
            <Button className="panel-btn-secondary" onPress={props.onRetryUpcoming}>
              Tentar de novo
            </Button>
          </div>
        ) : props.upcomingLoad === "loading" ? (
          <InlineLoading label="Carregando horários…" />
        ) : upcoming.length === 0 && !pendingPix && (props.clientWebRequests ?? []).length === 0 ? (
          <EmptyState compact description="Nenhum horário marcado." />
        ) : null}
        <ul className="contact-agenda-list">
          {upcoming.map((a) => (
            <li key={a.id} className="contact-agenda-item">
              <p className="contact-agenda-when">
                {whenLabel(a, tz)}–{clockTime(a.endsAt, tz)}
              </p>
              <p className="contact-agenda-what">{a.serviceName}</p>
              <p className="contact-agenda-who">{whoLine(a)}</p>
              {a.lastNotice ? (
                <Banner
                  tone={a.lastNotice.answeredAt == null && a.lastNotice.deliveryState === "failed" ? "warn" : "info"}
                  plain
                  role="note"
                >
                  {noticeStatusLine(a.lastNotice, tz)}
                </Banner>
              ) : null}
              <div className="contact-agenda-actions">
                <Button
                  className="panel-btn-secondary"
                  isDisabled={props.busy}
                  onPress={() => props.onReschedule(a.id)}
                >
                  Remarcar
                </Button>
                <Button
                  className="panel-btn-secondary contact-agenda-danger"
                  isDisabled={props.busy}
                  onPress={() => props.onView({ kind: "cancel", appointmentId: a.id })}
                >
                  Cancelar horário
                </Button>
                <Button
                  className="panel-btn-secondary"
                  isDisabled={props.busy}
                  onPress={() => props.onView({ kind: "notice", appointmentId: a.id })}
                >
                  <BellRing aria-hidden size={16} strokeWidth={2} />
                  Avisar
                </Button>
              </div>
            </li>
          ))}
          {pendingPix ? (
            <li className="contact-agenda-item contact-agenda-item--pix">
              <p className="contact-agenda-when">Aguarda Pix</p>
              <p className="contact-agenda-who">
                Ainda não reservado: o horário só fica marcado depois do pagamento.
              </p>
              <div className="contact-agenda-actions">
                <Button
                  className="panel-btn-secondary"
                  onPress={() => props.onOpenPix(pendingPix.id)}
                >
                  Ver cobrança
                </Button>
              </div>
            </li>
          ) : null}
          {(props.clientWebRequests ?? []).map((r) => (
            <ClientWebRequestRow key={r.id} {...props} request={r} />
          ))}
        </ul>
      </div>
      <div className="contact-agenda-foot">
        <Button className="panel-btn-primary" isDisabled={props.busy} onPress={props.onBookNew}>
          <CalendarPlus aria-hidden size={18} strokeWidth={2} />
          Marcar novo horário
        </Button>
        <Button
          className="panel-btn-secondary"
          isDisabled={props.busy || !props.windowOpen}
          onPress={() => props.onView({ kind: "send" })}
        >
          <SendHorizontal aria-hidden size={18} strokeWidth={2} />
          Enviar «{CLIENT_WEB_CTA_TEXT}» para {name}
        </Button>
        {!props.windowOpen ? (
          <p className="panel-field-hint" role="note">
            Passaram 24 horas desde a última mensagem de {name}: só dá para enviar quando
            escrever de novo.
          </p>
        ) : null}
      </div>
    </>
  );
}

/**
 * DEC-323 (3): pedido feito na página do cliente. A equipe marca pelo «Marcar novo horário» (o
 * pedido fecha sozinho quando a marcação existe) ou cancela o horário; «Fechar pedido» é para
 * quando combinou de outra forma ou recusou. Fechar não envia nada ao contato.
 */
function ClientWebRequestRow(
  props: Props & { request: ClientWebRequestItem; onView: (v: ContactAgendaView) => void },
) {
  const { request: r, timezone: tz } = props;
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const when = `${formatShortDate(civilDateInZone(r.startsAt, tz), tz)} · ${clockTime(r.startsAt, tz)}`;
  const what = r.zoneNames.length > 0 ? `${r.serviceName} (${r.zoneNames.join(", ")})` : r.serviceName;
  async function close() {
    if (!props.contactId) return;
    setClosing(true);
    setError(null);
    try {
      await props.api.closeClientWebRequest(props.tenantId, props.contactId, r.id, {
        generation: props.generation,
        expectGeneration: () => props.generation,
      });
      props.onChanged({ text: "Pedido fechado.", tone: "ok" });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setClosing(false);
    }
  }
  return (
    <li className="contact-agenda-item contact-agenda-item--request">
      <p className="contact-agenda-when">
        {r.kind === "book" ? "Pedido pela página" : "Pediu para cancelar"} · {when}
      </p>
      <p className="contact-agenda-what">{what}</p>
      <p className="contact-agenda-who">
        {r.kind === "book"
          ? "Nada marcado: combine o sinal e marque. O pedido fecha quando o horário for marcado."
          : "O sinal está pago. O horário continua marcado até a equipe cancelar."}
        {r.professionalName ? ` Pediu ${r.professionalName}.` : ""}
      </p>
      {error ? (
        <p className="panel-field-hint" role="alert">
          {error}
        </p>
      ) : null}
      <div className="contact-agenda-actions">
        {r.kind === "book" ? (
          <Button className="panel-btn-secondary" isDisabled={props.busy || closing} onPress={props.onBookNew}>
            Marcar este horário
          </Button>
        ) : r.appointmentId ? (
          <Button
            className="panel-btn-secondary contact-agenda-danger"
            isDisabled={props.busy || closing}
            onPress={() => r.appointmentId && props.onView({ kind: "cancel", appointmentId: r.appointmentId })}
          >
            Cancelar horário
          </Button>
        ) : null}
        <Button
          className="panel-btn-secondary"
          isDisabled={props.busy || closing || !props.contactId}
          onPress={() => void close()}
        >
          {closing ? "Fechando…" : "Fechar pedido"}
        </Button>
      </div>
    </li>
  );
}

function SendLink(props: Props & { titleId: string; onBack: () => void }) {
  const { upcoming, timezone: tz, contactFirstName: name } = props;
  const purposeLabelId = useId();
  const [purpose, setPurpose] = useState<Purpose>(upcoming.length > 0 ? "remarcar" : "agendar");
  const [apptId, setApptId] = useState<string | null>(upcoming[0]?.id ?? null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsAppt = purpose !== "agendar";
  const chosen = upcoming.find((a) => a.id === apptId) ?? null;
  const preview =
    purpose === "agendar"
      ? CLIENT_WEB_BOOK_BODY
      : clientWebRouteBody({
          purpose,
          rescheduleWhen:
            purpose === "remarcar" && chosen ? formatBookedWhenAt(tz, chosen.startsAt) : null,
        });

  async function send() {
    setSending(true);
    setError(null);
    try {
      const res = await props.api.sendClientWebLink(
        props.tenantId,
        {
          conversationId: props.conversationId,
          purpose,
          appointmentId: needsAppt ? apptId : null,
        },
        { generation: props.generation, expectGeneration: () => props.generation },
      );
      if (res.status === "sent") {
        props.onChanged({ text: `«${CLIENT_WEB_CTA_TEXT}» enviado para ${name}.`, tone: "ok" });
        props.onClose();
      } else if (res.status === "window_closed") {
        setError(`Passaram 24 horas: espere ${name} escrever de novo.`);
      } else {
        setError("A página de agenda não está disponível agora. Tente de novo mais tarde.");
      }
    } catch (err) {
      setError(friendlyError(err, "Não foi possível enviar agora. Tente de novo."));
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <SheetHeader
        titleId={props.titleId}
        title={`Enviar «${CLIENT_WEB_CTA_TEXT}»`}
        onBack={props.onBack}
        onClose={props.onClose}
      />
      <div className="contact-agenda-body">
        <p className="panel-field-hint">
          {name} recebe um botão e resolve na própria página. Nada muda na agenda até a
          confirmação.
        </p>
        {/* Sem horários marcados só há «Marcar»: Remarcar e Cancelar nem aparecem. */}
        {upcoming.length > 0 ? (
          <div className="contact-agenda-radios">
            <span className="contact-agenda-section" id={purposeLabelId}>
              O botão serve para
            </span>
            <Segmented
              aria-labelledby={purposeLabelId}
              options={PURPOSES}
              value={purpose}
              onChange={(v) => {
                if (v) setPurpose(v)
              }}
            />
          </div>
        ) : null}
        {needsAppt && upcoming.length > 1 ? (
          <RadioGroup
            className="contact-agenda-radios"
            value={apptId ?? undefined}
            onChange={setApptId}
          >
            <Label className="contact-agenda-section">
              {purpose === "cancelar" ? "Qual horário é para cancelar?" : "Qual horário é para remarcar?"}
            </Label>
            {upcoming.map((a) => (
              <Radio key={a.id} value={a.id} className="contact-agenda-option">
                <span className="contact-agenda-when">{whenLabel(a, tz)}</span>
                <span className="contact-agenda-who">
                  {a.serviceName} · {whoLine(a)}
                </span>
              </Radio>
            ))}
          </RadioGroup>
        ) : null}
        <h3 className="contact-agenda-section">{name} vai receber</h3>
        <div className="contact-agenda-preview" aria-live="polite">
          <p>{preview}</p>
          <span className="contact-agenda-preview-cta">{CLIENT_WEB_CTA_TEXT}</span>
        </div>
        {error ? (
          <Banner tone="error" inline>
            <p>{error}</p>
          </Banner>
        ) : null}
      </div>
      <div className="contact-agenda-foot">
        <Button
          className="panel-btn-primary"
          isDisabled={sending || !props.windowOpen || (needsAppt && !apptId)}
          onPress={() => void send()}
        >
          {sending ? "Enviando…" : `Enviar para ${name}`}
        </Button>
      </div>
    </>
  );
}

function CancelAppointment(
  props: Props & { titleId: string; appointmentId: string; onBack: () => void },
) {
  const channel = useChannelName();
  const { timezone: tz, contactFirstName: name } = props;
  const appt = props.upcoming.find((a) => a.id === props.appointmentId) ?? null;
  const [reasons, setReasons] = useState<AppointmentReasonOption[]>([]);
  const [reason, setReason] = useState<string>("");
  const [paidSignal, setPaidSignal] = useState<PixChargeDetail | null | undefined>(undefined);
  // DEC-310: fora das 24 h só se avisa com o modelo de cancelamento aprovado na Meta.
  const canNotify = props.windowOpen || props.noticeTemplates.cancelled === true;
  const [notify, setNotify] = useState(canNotify);
  useEffect(() => {
    if (!canNotify) setNotify(false);
  }, [canNotify]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const opts = { generation: props.generation, expectGeneration: () => props.generation };
    void props.api
      .listAppointmentReasons(props.tenantId, opts)
      .then((r) => {
        if (!cancelled) setReasons(r);
      })
      .catch(() => {});
    void props.api
      .getAppointmentPaidSignal(props.tenantId, props.appointmentId, opts)
      .then((c) => {
        if (!cancelled) setPaidSignal(c);
      })
      .catch(() => {
        if (!cancelled) setPaidSignal(null);
      });
    return () => {
      cancelled = true;
    };
  }, [props.api, props.tenantId, props.appointmentId, props.generation]);

  const signalPaid =
    paidSignal != null &&
    (paidSignal.status === "paid" ||
      paidSignal.status === "refund_failed" ||
      paidSignal.status === "refund_requested");

  async function cancel() {
    if (!appt || !reason) return;
    setWorking(true);
    setError(null);
    try {
      const res = await props.api.cancelAppointment(
        props.tenantId,
        appt.id,
        {
          clientRequestId: crypto.randomUUID(),
          reason,
          expectedVersion: appt.version,
          // DEC-304: fora das 24 h o aviso sai pela mensagem pronta (o servidor escolhe).
          notifyContact: notify,
        },
        { generation: props.generation, expectGeneration: () => props.generation },
      );
      props.onChanged({
        tone: res.cancelNotice === "window_closed" || res.cancelNotice === "failed" ? "warn" : "ok",
        text: res.cancelNotice === "sent"
          ? `Horário cancelado. Aviso enviado a ${name} pelo ${channel}.`
          : res.cancelNotice === "window_closed"
            ? "Horário cancelado. A mensagem pronta ainda não está aprovada: o aviso não foi enviado."
            : res.cancelNotice === "failed"
              ? `Horário cancelado. O aviso no ${channel} não saiu.`
              : "Horário cancelado. Nenhuma mensagem saiu.",
      });
      props.onClose();
    } catch (err) {
      setError(friendlyError(err, "Não foi possível cancelar o horário."));
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <SheetHeader
        titleId={props.titleId}
        title="Cancelar este horário?"
        onBack={props.onBack}
        onClose={props.onClose}
      />
      <div className="contact-agenda-body">
        {appt ? (
          <div className="contact-agenda-item">
            <p className="contact-agenda-when">
              {whenLabel(appt, tz)}–{clockTime(appt.endsAt, tz)}
            </p>
            <p className="contact-agenda-what">{appt.serviceName}</p>
            <p className="contact-agenda-who">
              {name} · {whoLine(appt)}
            </p>
          </div>
        ) : (
          <p className="panel-field-hint">Este horário já não está na agenda.</p>
        )}
        {signalPaid ? (
          // DEC-274 ponto (ii), por defeito: na conversa só se mostra a regra; devolver ou
          // reter o sinal decide-se no compromisso, como já acontece na Agenda (#40).
          <div className="contact-agenda-rule" role="note">
            <p>
              Sinal pago.{" "}
              {paidSignal?.cancellationPolicySnapshot
                ? `Política da clínica: ${paidSignal.cancellationPolicySnapshot}`
                : "Devolver ou reter o sinal decide-se na marcação."}
            </p>
            <Button
              className="panel-btn-secondary"
              onPress={() => {
                props.onClose();
                navigatePanel({
                  kind: "area",
                  area: "agenda",
                  tenantId: props.tenantId,
                  section: "compromisso",
                  appointmentId: props.appointmentId,
                });
              }}
            >
              Abrir marcação
            </Button>
          </div>
        ) : (
          <>
            <h3 className="contact-agenda-section">O que acontece</h3>
            <ul className="contact-agenda-effects">
              <li>O horário volta a ficar livre na Agenda.</li>
              <li>A conversa registra que você cancelou.</li>
            </ul>
            <PanelSelect
              label="Motivo (obrigatório)"
              placeholder="Escolha um motivo"
              value={reason || null}
              onChange={(id) => setReason(id)}
              options={reasons.map((r) => ({ id: r.code, label: r.label }))}
            />
            <Checkbox
              className="contact-agenda-check"
              isSelected={notify}
              isDisabled={!canNotify}
              onChange={setNotify}
            >
              <span className="contact-agenda-check-box" aria-hidden="true" />
              <span>Avisar {name} pelo {channel}</span>
            </Checkbox>
            <p className="panel-field-hint" role="note">
              {!canNotify
                ? `${NOTICE_WAITING_META} Nenhuma mensagem sai.`
                : !notify
                ? `Nenhuma mensagem sai. Avise ${name} você mesmo na conversa.`
                : props.windowOpen
                  ? "Sai a mensagem de cancelamento com o serviço, o dia e a hora."
                  : `Passaram 24 horas: sai uma mensagem pronta, aprovada pela Meta, com o serviço, o dia e a hora e o botão «${CLIENT_WEB_CTA_TEXT}».`}
            </p>
          </>
        )}
        {error ? (
          <Banner tone="error" inline>
            <p>{error}</p>
          </Banner>
        ) : null}
      </div>
      {signalPaid ? null : (
        <div className="contact-agenda-foot contact-agenda-foot--row">
          <Button className="panel-btn-secondary" onPress={props.onBack}>
            Manter horário
          </Button>
          <Button
            className="panel-btn-danger"
            isDisabled={working || !appt || !reason || paidSignal === undefined}
            onPress={() => void cancel()}
          >
            {working ? "Cancelando…" : "Sim, cancelar"}
          </Button>
        </div>
      )}
    </>
  );
}

const NOTICE_KIND_LABEL: Record<AppointmentNoticeSummary["kind"], string> = {
  reschedule_request: "Pedido para remarcar",
  talk: "Pedido para falar",
  cancelled: "Aviso de cancelamento",
  moved: "Aviso de horário alterado",
};

/** DEC-304(8): o último aviso fica no horário até o cliente responder. */
export function noticeStatusLine(n: AppointmentNoticeSummary, tz: string): string {
  const when = `${formatShortDate(civilDateInZone(n.sentAt, tz), tz)} às ${spokenTime(n.sentAt, tz)}`;
  const by = n.authorDisplayName ? ` por ${n.authorDisplayName}` : "";
  const state =
    n.answeredAt != null
      ? "respondido"
      : n.deliveryState === "failed"
        ? "não foi entregue"
        : n.deliveryState === "read"
          ? "lido, sem resposta"
          : "sem resposta";
  return `${NOTICE_KIND_LABEL[n.kind]} enviado ${when}${by} · ${state}`;
}

type NoticeKind = "reschedule_request" | "talk";

function NoticeAppointment(
  props: Props & { titleId: string; appointmentId: string; onBack: () => void },
) {
  const { timezone: tz, contactFirstName: name } = props;
  const clinicName = useActiveClinicName();
  const appt = props.upcoming.find((a) => a.id === props.appointmentId) ?? null;
  // DEC-310: dentro das 24 h sai mensagem normal; fora, só o tipo com modelo aprovado na Meta.
  const available = (k: NoticeKind) => props.windowOpen || props.noticeTemplates[k] === true;
  const [kind, setKind] = useState<NoticeKind>(
    available("reschedule_request") || !available("talk") ? "reschedule_request" : "talk",
  );
  const kindReady = available(kind);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = appt
    ? appointmentNoticeBody(kind, {
        nome_contato: name,
        nome_clinica: clinicName?.trim() || "clínica",
        data_hora: formatBookedWhenAt(tz, appt.startsAt),
        servico: appt.serviceName,
      })
    : "";

  async function send() {
    if (!appt) return;
    setSending(true);
    setError(null);
    try {
      const res = await props.api.sendAppointmentNotice(
        props.tenantId,
        appt.id,
        { clientRequestId: crypto.randomUUID(), kind },
        { generation: props.generation, expectGeneration: () => props.generation },
      );
      if (res.status === "sent") {
        props.onChanged({
          text: `Aviso enviado para ${name}. Quando responder, a conversa fica com você.`,
          tone: "ok",
        });
        props.onClose();
      } else if (res.status === "no_template") {
        setError(NOTICE_WAITING_META);
      } else {
        setError("O aviso não saiu. Tente de novo.");
      }
    } catch (err) {
      setError(friendlyError(err, "Não foi possível enviar o aviso agora. Tente de novo."));
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <SheetHeader
        titleId={props.titleId}
        title="Avisar sobre este horário"
        onBack={props.onBack}
        onClose={props.onClose}
      />
      <div className="contact-agenda-body">
        {appt ? (
          <div className="contact-agenda-item">
            <p className="contact-agenda-when">
              {whenLabel(appt, tz)}–{clockTime(appt.endsAt, tz)}
            </p>
            <p className="contact-agenda-what">{appt.serviceName}</p>
            <p className="contact-agenda-who">
              {name} · {whoLine(appt)}
            </p>
          </div>
        ) : (
          <p className="panel-field-hint">Este horário já não está na agenda.</p>
        )}
        <RadioGroup
          className="contact-agenda-radios"
          value={kind}
          onChange={(v) => setKind(v as NoticeKind)}
        >
          <Label className="contact-agenda-section">O que precisa?</Label>
          <Radio
            value="reschedule_request"
            className="contact-agenda-option"
            isDisabled={!available("reschedule_request")}
          >
            <span className="contact-agenda-what">Precisamos remarcar</span>
            <span className="contact-agenda-who">
              {available("reschedule_request")
                ? `${name} escolhe outro horário pela agenda`
                : "Espera a aprovação da Meta"}
            </span>
          </Radio>
          <Radio value="talk" className="contact-agenda-option" isDisabled={!available("talk")}>
            <span className="contact-agenda-what">Precisamos falar com você</span>
            <span className="contact-agenda-who">
              {available("talk")
                ? `Quando ${name} responder, você continua a conversa`
                : "Espera a aprovação da Meta"}
            </span>
          </Radio>
        </RadioGroup>
        <h3 className="contact-agenda-section">{name} recebe</h3>
        <div className="contact-agenda-preview" aria-live="polite">
          <p>{preview}</p>
          <span className="contact-agenda-preview-cta">
            {kind === "talk" ? "Pode falar" : CLIENT_WEB_CTA_TEXT}
          </span>
        </div>
        <p className="panel-field-hint" role="note">
          {props.windowOpen
            ? `Sai como mensagem na conversa. Quando ${name} responder, a conversa fica com você.`
            : kindReady
              ? `Passaram 24 horas desde a última mensagem de ${name}, por isso vai uma mensagem pronta, aprovada pela Meta. O texto não muda.`
              : NOTICE_WAITING_META}
        </p>
        {error ? (
          <Banner tone="error" inline>
            <p>{error}</p>
          </Banner>
        ) : null}
      </div>
      <div className="contact-agenda-foot contact-agenda-foot--row">
        <Button className="panel-btn-secondary" onPress={props.onBack}>
          Cancelar
        </Button>
        <Button
          className="panel-btn-primary"
          isDisabled={sending || !appt || !kindReady}
          onPress={() => void send()}
        >
          {sending ? "Enviando…" : `Enviar para ${name}`}
        </Button>
      </div>
    </>
  );
}
