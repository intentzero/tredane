import { CalendarPlus, ChevronLeft, SendHorizontal, X } from "lucide-react";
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
  AppointmentReasonOption,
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
import { friendlyError } from "../../copy/errors";
import { InlineLoading } from "../../states/InlineLoading";
import { navigatePanel } from "../../routes";
import { PanelSelect } from "../../ui/PanelSelect";
import { civilDateInZone, formatShortDate, formatSlotTime } from "../agenda/format";

/**
 * DEC-274 (M-114, M-115, M-116) — agenda do contato aberta da conversa.
 *
 * Três vistas na mesma folha: a lista de horários (Remarcar / Cancelar horário por horário,
 * «Marcar novo horário», «Enviar «Abrir agenda»»), o envio do link com o propósito e o
 * horário, e o cancelamento pela equipe com «Avisar … pelo WhatsApp» (ligado por defeito).
 * Nada aqui decide conflito de agenda: remarcar e marcar abrem o Agendar (DEC-096), e o
 * cancelamento é o mesmo comando da Agenda. Os textos não supõem o género do contato.
 */
export type ContactAgendaView =
  | { kind: "list" }
  | { kind: "send" }
  | { kind: "cancel"; appointmentId: string };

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
  /** Janela de 24 h aberta: sem ela não se envia nada ao contato. */
  windowOpen: boolean;
  busy: boolean;
  onClose: () => void;
  onBookNew: () => void;
  onReschedule: (appointmentId: string) => void;
  onOpenPix: (chargeId: string) => void;
  /** Depois de cancelar: a conversa recarrega a agenda e mostra o resultado. */
  onChanged: (message: string) => void;
};

type Purpose = "agendar" | "remarcar" | "cancelar";

function whenLabel(a: ContactAppointmentItem, tz: string): string {
  return `${formatShortDate(civilDateInZone(a.startsAt, tz), tz)} · ${formatSlotTime(a.startsAt, tz)}`;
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
        <Button className="panel-icon-btn" aria-label="Voltar à agenda do contato" onPress={onBack}>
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
        ) : upcoming.length === 0 && !pendingPix ? (
          <p className="panel-field-hint">Nenhum horário marcado.</p>
        ) : null}
        <ul className="contact-agenda-list">
          {upcoming.map((a) => (
            <li key={a.id} className="contact-agenda-item">
              <p className="contact-agenda-when">
                {whenLabel(a, tz)}–{formatSlotTime(a.endsAt, tz)}
              </p>
              <p className="contact-agenda-what">{a.serviceName}</p>
              <p className="contact-agenda-who">{whoLine(a)}</p>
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

function SendLink(props: Props & { titleId: string; onBack: () => void }) {
  const { upcoming, timezone: tz, contactFirstName: name } = props;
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
        props.onChanged(`«${CLIENT_WEB_CTA_TEXT}» enviado para ${name}.`);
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
          <RadioGroup
            className="contact-agenda-radios"
            value={purpose}
            onChange={(v) => setPurpose(v as Purpose)}
            orientation="horizontal"
          >
            <Label className="contact-agenda-section">O botão serve para</Label>
            <div className="contact-agenda-segment">
              <Radio value="agendar">Marcar</Radio>
              <Radio value="remarcar">Remarcar</Radio>
              <Radio value="cancelar">Cancelar</Radio>
            </div>
          </RadioGroup>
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
          <p className="inbox-notice" role="alert">
            {error}
          </p>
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
  const { timezone: tz, contactFirstName: name } = props;
  const appt = props.upcoming.find((a) => a.id === props.appointmentId) ?? null;
  const [reasons, setReasons] = useState<AppointmentReasonOption[]>([]);
  const [reason, setReason] = useState<string>("");
  const [paidSignal, setPaidSignal] = useState<PixChargeDetail | null | undefined>(undefined);
  const [notify, setNotify] = useState(true);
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
          notifyContact: notify && props.windowOpen,
        },
        { generation: props.generation, expectGeneration: () => props.generation },
      );
      props.onChanged(
        res.cancelNotice === "sent"
          ? `Horário cancelado. Aviso enviado a ${name} pelo WhatsApp.`
          : res.cancelNotice === "window_closed"
            ? "Horário cancelado. A janela de 24 h está fechada: o aviso não foi enviado."
            : res.cancelNotice === "failed"
              ? "Horário cancelado. O aviso no WhatsApp não saiu."
              : "Horário cancelado. Nenhuma mensagem saiu.",
      );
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
              {whenLabel(appt, tz)}–{formatSlotTime(appt.endsAt, tz)}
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
                : "Devolver ou reter o sinal decide-se no compromisso."}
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
              Abrir compromisso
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
              isSelected={notify && props.windowOpen}
              isDisabled={!props.windowOpen}
              onChange={setNotify}
            >
              <span className="contact-agenda-check-box" aria-hidden="true" />
              <span>Avisar {name} pelo WhatsApp</span>
            </Checkbox>
            <p className="panel-field-hint" role="note">
              {!props.windowOpen
                ? `Passaram 24 horas: o aviso não pode sair. Avise ${name} quando escrever de novo.`
                : notify
                  ? "Sai a mensagem de cancelamento com o serviço, o dia e a hora."
                  : `Nenhuma mensagem sai. Avise ${name} você mesmo na conversa.`}
            </p>
          </>
        )}
        {error ? (
          <p className="inbox-notice" role="alert">
            {error}
          </p>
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
