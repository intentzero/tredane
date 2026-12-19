import { useEffect, useState } from "react";
import { useStepEntry, type StepRank } from "../ui/stepMotion";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  RotateCcw,
  Search,
} from "lucide-react";
import { FeedbackCard } from "./FeedbackCard";
import { ResultLayout } from "./ResultLayout";
import { AppointmentRow, DoneIcon, withWho } from "./AppointmentRow";
import { CalendarButton } from "./Details";
import {
  bookSlot,
  fetchCatalog,
  fetchState,
  fetchPick,
  fetchSlots,
  type Catalog,
  type ClientWebLastVisit,
  type CatalogCombo,
  type CatalogService,
  type Line,
  type Slot,
} from "./api";
import {
  catalogNeedsLine,
  civilDayLabel,
  combosForLine,
  formatPrice,
  resolveBookingPreset,
  resolveSchedulePreset,
  serviceNeedsLine,
  servicesForLine,
  visitTotals,
  whenFromPreset,
  zonesForLine,
} from "./booking-model";
import { TimeStep } from "./TimeStep";
import { DirectionsLink } from "./DirectionsLink";
import { Highlight } from "./Highlight";
import { searchCatalog, filterCombos, filterZones } from "./search-model";
import { ClinicMark, DateTile, Waiting } from "./parts";
import { BirthdayAsk, shouldAskBirthday } from "./SeusDados";
import { PixDeadline } from "./PixDeadline";
import { Boneco } from "../ui/Boneco";
import { variantKindInSentence } from "../../clinic/catalog/variant-kind";
import { spokenClock, spokenHour } from "../panel/format/hour";

type Step = "service" | "zones" | "time" | "review" | "done";

/** DEC-324: profundidade de cada passo (o resultado depois de confirmar). */
const STEP_RANK: StepRank = { service: 0, zones: 1, time: 2, review: 3, done: 4 };

type Outcome =
  | "booked"
  | "pix_signal"
  | "signal_team"
  | "signal_team_after_hours"
  | "paused"
  | "error";

type Props = {
  clinicName: string;
  /** DEC-340: logotipo da clínica ao lado do nome no topo do passo. */
  clinicLogoUrl?: string | null;
  /** Fuso da clínica: hora-limite do Pix (DEC-323 (1)). */
  timezone?: string;
  /** DEC-211: link do Google Business para «Como chegar». */
  locationUrl?: string | null;
  /** DEC-323 (4): morada, para o evento de «Pôr no calendário». */
  address?: string | null;
  /** Serviço reconhecido no chat (DEC-202): a página abre nele, se estiver ativo. */
  initialServiceId?: string | null;
  /** Linha já dita no chat (DEC-200(3) Proposto). */
  initialAudienceLine?: Line | null;
  /** DEC-281: sexo da ficha ou das marcações anteriores; só ponto de partida. */
  suggestedLine?: Line | null;
  /** DEC-349: já há aniversário (sem o cartão opcional depois de marcar). */
  birthdayKnown?: boolean;
  /** Zonas já ditas no chat. */
  initialVariantIds?: string[];
  initialPreferredDate?: string | null;
  initialDayPart?: "manha" | "tarde" | "noite" | null;
  /** DEC-321/319: última marcação a que o cliente compareceu («Marcar de novo»). */
  lastVisit?: ClientWebLastVisit | null;
  /** DEC-322 (1): «Repetir» no Início abre já em «Quando prefere?» com a profissional da última vez. */
  repeat?: boolean;
  onExit: () => void;
  onSessionLost: () => void;
};

export function BookFlow({
  clinicName,
  clinicLogoUrl = null,
  timezone = "America/Sao_Paulo",
  locationUrl = null,
  address = null,
  initialServiceId = null,
  initialAudienceLine = null,
  suggestedLine = null,
  birthdayKnown = true,
  initialVariantIds = [],
  initialPreferredDate = null,
  initialDayPart = null,
  lastVisit = null,
  repeat = false,
  onExit,
  onSessionLost,
}: Props) {
  const [catalog, setCatalog] = useState<Catalog | "loading" | "error">(
    "loading",
  );
  const [line, setLine] = useState<Line | null>(null);
  const [step, setStep] = useState<Step>("service");
  // DEC-324: o passo seguinte entra pela direita e o anterior pela esquerda.
  const entry = useStepEntry(step, STEP_RANK);
  const [service, setService] = useState<CatalogService | null>(null);
  const [zoneIds, setZoneIds] = useState<string[]>([]);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [slotNotice, setSlotNotice] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [bookedProfessionalName, setBookedProfessionalName] = useState<
    string | null
  >(null);
  const [bookedAppointmentId, setBookedAppointmentId] = useState<string | null>(
    null,
  );
  const [bookedTimes, setBookedTimes] = useState<{
    startsAt: number;
    endsAt: number;
  } | null>(null);
  /** null = Sem preferência (DEC-218). */
  const [preferredProfessionalId, setPreferredProfessionalId] = useState<
    string | null
  >(null);
  /** DEC-227: conveniência pedida no chat (data e período); null = a primeira com vaga. */
  const [initialWhen, setInitialWhen] = useState<
    import("./api").PickWhen | null
  >(null);

  useEffect(() => {
    let cancelled = false;
    void fetchCatalog().then((res) => {
      if (cancelled) return;
      if (res === "unauthorized") return onSessionLost();
      if (res === "error") return setCatalog("error");
      setCatalog(res);
      const schedule = resolveSchedulePreset(res, {
        preferredDate: initialPreferredDate,
        dayPart: initialDayPart,
      });
      setInitialWhen(whenFromPreset(schedule, res.today));
      const preset = resolveBookingPreset(res, {
        serviceId: initialServiceId,
        audienceLine: initialAudienceLine,
        variantIds: initialVariantIds,
      });
      const svc = preset.service;
      if (svc && repeat && lastVisit && svc.id === lastVisit.serviceId) {
        const pro = (svc.professionals ?? []).some(
          (p) => p.id === lastVisit.professionalId,
        );
        if (pro) setPreferredProfessionalId(lastVisit.professionalId);
      }
      if (svc) {
        const readyZones =
          svc.zones.length > 0 &&
          preset.variantIds.length > 0 &&
          (svc.variantSelection !== "uma" || preset.variantIds.length === 1);
        if (
          svc.audience === "qualquer" &&
          svc.zones.every((z) => z.audience === "ambos") &&
          !preset.line
        ) {
          setService(svc);
          if (svc.zones.length === 0) setStep("time");
          else if (readyZones) {
            setZoneIds(preset.variantIds);
            setStep("time");
          } else setStep("zones");
          return;
        }
        if (preset.line && serviceNeedsLine(svc)) {
          setLine(preset.line);
          setService(svc);
          if (svc.zones.length === 0) setStep("time");
          else if (readyZones) {
            setZoneIds(preset.variantIds);
            setStep("time");
          } else {
            if (preset.variantIds.length > 0) setZoneIds(preset.variantIds);
            setStep("zones");
          }
          return;
        }
        if (
          svc.audience === "qualquer" &&
          svc.zones.every((z) => z.audience === "ambos")
        ) {
          setService(svc);
          setStep(svc.zones.length > 0 ? "zones" : "time");
          return;
        }
      }
      // DEC-322 (2): «Para quem é?» é um seletor no topo da lista, pré-escolhido pelo sexo sugerido (DEC-281).
      if (catalogNeedsLine(res) && (preset.line ?? suggestedLine))
        setLine(preset.line ?? suggestedLine);
      setStep("service");
    });
    return () => {
      cancelled = true;
    };
  }, [
    onSessionLost,
    initialServiceId,
    initialAudienceLine,
    suggestedLine,
    initialVariantIds,
    initialPreferredDate,
    initialDayPart,
    repeat,
    lastVisit,
  ]);

  if (catalog === "loading") {
    return <Waiting>Carregando os serviços…</Waiting>;
  }
  if (catalog === "error") {
    return (
      <main className="cw-main cw-center">
        <Boneco gesto="encolher" size={108} halo="var(--color-warning-tint)" />
        <h1 className="cw-title">Não foi possível carregar os serviços</h1>
        <p className="cw-body">Verifique a ligação e tente outra vez.</p>
        <button
          type="button"
          className="cw-btn cw-btn-secondary"
          onClick={onExit}
        >
          Voltar
        </button>
      </main>
    );
  }

  const needsLine = catalogNeedsLine(catalog);
  const hasZones = (service?.zones.length ?? 0) > 0;
  const totalSteps = hasZones ? 4 : 3;
  const position =
    step === "service"
      ? 1
      : step === "zones"
        ? 2
        : step === "time"
          ? hasZones
            ? 3
            : 2
          : totalSteps;

  function chooseService(s: CatalogService, preselectZoneIds?: string[]) {
    setService(s);
    setZoneIds(preselectZoneIds?.length ? [...new Set(preselectZoneIds)] : []);
    setSlot(null);
    setSlotNotice(null);
    setPreferredProfessionalId(null);
    setBookedProfessionalName(null);
    setStep(s.zones.length > 0 ? "zones" : "time");
  }

  function back() {
    if (step === "service") return onExit();
    if (step === "zones") return setStep("service");
    if (step === "time") return setStep(hasZones ? "zones" : "service");
    if (step === "review") return setStep("time");
  }

  if (step === "done" && outcome) {
    return (
      <div key="done" className="cw-view" data-step-entry={entry ?? undefined}>
        <Done
          outcome={outcome}
          slot={slot}
          timezone={timezone}
          professionalName={bookedProfessionalName}
          locationUrl={locationUrl}
          clinicName={clinicName}
          address={address}
          serviceName={service?.name ?? ""}
          bookedTimes={bookedTimes}
          onExit={onExit}
          serviceId={service?.id ?? null}
          appointmentId={bookedAppointmentId}
          askBirthday={shouldAskBirthday(birthdayKnown)}
          onSessionLost={onSessionLost}
          onBookAnother={() => {
            // DEC-336 (B): outro serviço no mesmo dia; as horas coladas a esta visita vêm primeiro.
            const date = slot?.date ?? null;
            setOutcome(null);
            setService(null);
            setZoneIds([]);
            setSlot(null);
            setSlotNotice(null);
            setPreferredProfessionalId(null);
            setBookedProfessionalName(null);
            setBookedAppointmentId(null);
            setBookedTimes(null);
            setInitialWhen(date ? { date } : null);
            setStep("service");
          }}
          onPickAnother={() => {
            setOutcome(null);
            setSlot(null);
            setSlotNotice(
              "O prazo do sinal passou e o horário voltou a ficar livre. Escolha outro.",
            );
            setStep("time");
          }}
        />
      </div>
    );
  }

  const teamMode = service?.signal === "team";

  const titles: Record<Exclude<Step, "done">, string> = {
    service: "O que vai fazer?",
    zones: service?.variantKindPlural
      ? `Quais ${variantKindInSentence(service.variantKindPlural)}?`
      : "Quais opções?",
    time: "Quando prefere?",
    review: teamMode ? "Peça este horário" : "Confira e confirme",
  };

  return (
    <>
      <header className="cw-stepbar">
        <div className="cw-step-header">
          <button
            type="button"
            className="cw-icon-btn"
            onClick={back}
            aria-label="Voltar"
          >
            <ChevronLeft aria-hidden="true" className="cw-i" />
          </button>
          <div
            role="progressbar"
            aria-label={`Passo ${position} de ${totalSteps}`}
            aria-valuemin={1}
            aria-valuemax={totalSteps}
            aria-valuenow={position}
            className="cw-progress"
          >
            {Array.from({ length: totalSteps }, (_, i) => (
              <span
                key={i}
                className={`cw-progress-seg${i < position ? " is-done" : ""}`}
              />
            ))}
          </div>
        </div>
        <div
          key={step}
          className="cw-step-title"
          data-step-entry={entry ?? undefined}
        >
          <span className="cw-clinic-row">
            {step === "zones" && service ? null : (
              <ClinicMark name={clinicName} logoUrl={clinicLogoUrl} size="sm" />
            )}
            <span className="cw-clinic">
              {step === "zones" && service
                ? `${service.name} · ${service.variantSelection === "uma" ? "escolha uma" : "pode escolher várias"}`
                : `${clinicName} · Agendar`}
            </span>
          </span>
          <h1 className="cw-title">{titles[step as Exclude<Step, "done">]}</h1>
        </div>
      </header>

      <div key={step} className="cw-view" data-step-entry={entry ?? undefined}>
        {step === "service" && (
          <ServiceList
            catalog={catalog}
            line={line}
            needsLine={needsLine}
            onLine={setLine}
            lastVisit={lastVisit}
            onPick={chooseService}
            onRepeat={(svc) => {
              const zones = (lastVisit?.zoneIds ?? []).filter((id) =>
                zonesForLine(svc, line).some((z) => z.id === id),
              );
              chooseService(svc, zones);
              if (
                (svc.professionals ?? []).some(
                  (p) => p.id === lastVisit?.professionalId,
                )
              ) {
                setPreferredProfessionalId(lastVisit?.professionalId ?? null);
              }
              if (svc.zones.length === 0 || zones.length > 0) setStep("time");
            }}
          />
        )}

        {step === "zones" && service && (
          <ZoneStep
            service={service}
            line={line}
            selected={zoneIds}
            onToggle={(id) =>
              setZoneIds((cur) =>
                service.variantSelection === "uma"
                  ? [id]
                  : cur.includes(id)
                    ? cur.filter((z) => z !== id)
                    : [...cur, id],
              )
            }
            onToggleCombo={(combo) =>
              setZoneIds((cur) => {
                const allOn = combo.zoneIds.every((id) => cur.includes(id));
                if (allOn) return cur.filter((id) => !combo.zoneIds.includes(id));
                return [...new Set([...cur, ...combo.zoneIds])];
              })
            }
            onNext={() => setStep("time")}
          />
        )}

        {step === "time" && service && (
          <TimeStep
            catalog={catalog}
            subtitle={`${service.name} · ${visitTotals(service, zoneIds).minutes} min`}
            confirmHint={
              service.signal === "team"
                ? "Nada fica marcado por aqui: no fim, você pede à equipe."
                : "Nada fica marcado antes de Confirmar."
            }
            lead={
              service.signal === "team" ? (
                <p className="cw-ask-note cw-margin" role="note">
                  <Clock aria-hidden="true" className="cw-i cw-i-sm" />
                  <span>
                    <strong>Aqui você pede o horário.</strong> Este serviço tem
                    sinal: a equipe confirma e combina o pagamento no WhatsApp.
                  </span>
                </p>
              ) : null
            }
            depsKey={`${service.id}:${zoneIds.join(",")}:${preferredProfessionalId ?? "any"}`}
            initialWhen={initialWhen}
            pick={(q) =>
              fetchPick({
                serviceId: service.id,
                variantIds: zoneIds,
                ...q,
                professionalId: preferredProfessionalId,
              })
            }
            loadDays={(from, to) =>
              fetchSlots({
                serviceId: service.id,
                variantIds: zoneIds,
                from,
                to,
                daysOnly: true,
                professionalId: preferredProfessionalId,
              })
            }
            notice={slotNotice}
            onSessionLost={onSessionLost}
            professionals={service.professionals ?? []}
            preferredProfessionalId={preferredProfessionalId}
            onPreferredProfessionalChange={(id) => {
              setPreferredProfessionalId(id);
              setSlot(null);
              setSlotNotice(null);
            }}
            onPick={(s) => {
              setSlot(s);
              setSlotNotice(null);
              setStep("review");
            }}
          />
        )}

        {step === "review" && service && slot && (
          <Review
            service={service}
            zoneIds={zoneIds}
            line={line}
            slot={slot}
            preferredProfessionalId={preferredProfessionalId}
            onChange={onExit}
            onSessionLost={onSessionLost}
            onChangeTime={() => setStep("time")}
            onResult={(r, professionalName, appointmentId, times) => {
              if (r === "slot_taken") {
                setSlotNotice(
                  "Esse horário acabou de ser ocupado. Escolha outro.",
                );
                setSlot(null);
                setStep("time");
                return;
              }
              setBookedProfessionalName(professionalName);
              setBookedAppointmentId(appointmentId ?? null);
              setBookedTimes(times ?? null);
              setOutcome(r);
              setStep("done");
            }}
          />
        )}
      </div>
    </>
  );
}

function SearchField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="cw-search">
      <Search aria-hidden="true" className="cw-i cw-search-icon" />
      <input
        type="search"
        className="cw-search-input"
        aria-label={label}
        placeholder={label}
        value={value}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function ServiceList({
  catalog,
  line,
  needsLine,
  onLine,
  lastVisit,
  onPick,
  onRepeat,
}: {
  catalog: Catalog;
  line: Line | null;
  needsLine: boolean;
  onLine: (l: Line) => void;
  lastVisit: ClientWebLastVisit | null;
  onPick: (s: CatalogService, preselectZoneIds?: string[]) => void;
  onRepeat: (s: CatalogService) => void;
}) {
  const [query, setQuery] = useState("");
  const services = servicesForLine(catalog, line);
  const q = query.trim();
  const result = q ? searchCatalog(catalog, services, line, q) : null;
  // DEC-321: «Marcar de novo» só com um serviço que ainda se marca por aqui para esta linha.
  const again = lastVisit
    ? (services.find((s) => s.id === lastVisit.serviceId) ?? null)
    : null;
  return (
    <main className="cw-main cw-flush">
      {needsLine && (
        // DEC-322 (2): «Para quem é?» em cima, pré-escolhido pelo sexo sugerido; trocar é um toque.
        // DEC-337: as opções são as cápsulas dos dias (`cw-wchip`), nunca uma calha afundada.
        <div className="cw-margin cw-forwho">
          <p className="cw-pref-label" id="cw-forwho-label">
            Para quem é?
          </p>
          <div
            className="cw-forwho-row"
            role="radiogroup"
            aria-labelledby="cw-forwho-label"
          >
            {(["feminino", "masculino"] as const).map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={line === l}
                className={`cw-wchip cw-forwho-btn${line === l ? " is-on" : ""}`}
                onClick={() => onLine(l)}
              >
                {l === "feminino" ? "Feminino" : "Masculino"}
              </button>
            ))}
          </div>
        </div>
      )}
      {needsLine && !line ? (
        <p className="cw-muted cw-margin">
          Escolha para quem é e mostramos os serviços e opções certos.
        </p>
      ) : (
        <>
          {again && lastVisit && !q && (
            <section className="cw-margin cw-again" aria-label="Marcar de novo">
              <button
                type="button"
                className="cw-again-btn"
                onClick={() => onRepeat(again)}
              >
                <RotateCcw aria-hidden="true" className="cw-i" />
                <span className="cw-row-main">
                  <span className="cw-row-title">
                    Marcar de novo: {again.name}
                  </span>
                  <span className="cw-muted">
                    Como da última vez, com {lastVisit.professionalName}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="cw-i cw-chevron" />
              </button>
            </section>
          )}
          <div className="cw-search-wrap">
            <SearchField
              label="Procurar serviço ou zona"
              value={query}
              onChange={setQuery}
            />
            {result && (
              <span role="status" className="cw-results-count">
                {result.count} {result.count === 1 ? "resultado" : "resultados"}
              </span>
            )}
          </div>
          {result ? (
            result.groups.length === 0 ? (
              <div role="status" className="cw-empty cw-rise">
                <h2 className="cw-title">Nada encontrado para «{q}»</h2>
                <p className="cw-body">
                  Pode ser um serviço que não se marca por aqui. A equipe
                  responde no WhatsApp.
                </p>
                <button
                  type="button"
                  className="cw-btn cw-btn-secondary"
                  onClick={() => setQuery("")}
                >
                  Ver todos os serviços
                </button>
              </div>
            ) : (
              <nav aria-label="Resultados" className="cw-rows">
                {result.groups.map((g) => (
                  <section key={g.service.id} aria-label={g.service.name}>
                    <h2 className="cw-group-title">{g.service.name}</h2>
                    {g.serviceMatched && (
                      <button
                        type="button"
                        className="cw-row"
                        onClick={() => onPick(g.service)}
                      >
                        <span className="cw-row-main">
                          <span className="cw-row-title">
                            <Highlight text={g.service.name} query={q} />
                          </span>
                          <span className="cw-muted">
                            {g.service.zones.length > 0
                              ? `${g.service.variantKindPlural ?? "Opções"} à escolha`
                              : `${g.service.durationMinutes} min · ${formatPrice(g.service.priceCents)}`}
                          </span>
                        </span>
                        <ChevronRight
                          aria-hidden="true"
                          className="cw-i cw-chevron"
                        />
                      </button>
                    )}
                    {g.combos.map((c) => {
                      const members = g.service.zones.filter((z) =>
                        c.zoneIds.includes(z.id),
                      );
                      const minutes = members.reduce(
                        (n, z) => n + z.durationMinutes,
                        0,
                      );
                      const names = members.map((z) => z.name).join(", ");
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className="cw-row"
                          onClick={() => onPick(g.service, c.zoneIds)}
                        >
                          <span className="cw-row-main">
                            <span className="cw-row-title">
                              <Highlight text={c.name} query={q} />
                            </span>
                            <span className="cw-muted">
                              Combo · inclui {names} · {minutes} min ·{" "}
                              {formatPrice(c.priceCents)}
                            </span>
                          </span>
                          <ChevronRight
                            aria-hidden="true"
                            className="cw-i cw-chevron"
                          />
                        </button>
                      );
                    })}
                    {g.zones.map((z) => (
                      <button
                        key={z.id}
                        type="button"
                        className="cw-row"
                        onClick={() => onPick(g.service, [z.id])}
                      >
                        <span className="cw-row-main">
                          <span className="cw-row-title">
                            <Highlight text={z.name} query={q} />
                          </span>
                          <span className="cw-muted">
                            {g.service.variantKind ?? "Zona"} ·{" "}
                            {z.durationMinutes} min ·{" "}
                            {formatPrice(z.priceCents)}
                          </span>
                        </span>
                        <ChevronRight
                          aria-hidden="true"
                          className="cw-i cw-chevron"
                        />
                      </button>
                    ))}
                  </section>
                ))}
                <p className="cw-muted cw-margin cw-pad">
                  Resultados agrupados pelo serviço. Tocar numa zona ou combo
                  abre a escolha de zonas com ela já marcada.
                </p>
              </nav>
            )
          ) : services.length === 0 ? (
            <p className="cw-note cw-margin">
              Não há serviços para marcar aqui. Fale com a equipe pelo WhatsApp.
            </p>
          ) : (
            <ul className="cw-rows cw-rows--group" aria-label="Serviços">
              {services.map((s) => {
                const zonesFrom =
                  s.zones.length > 0
                    ? Math.min(
                        ...zonesForLine(s, line).map(
                          (z) => z.priceCents ?? Infinity,
                        ),
                      )
                    : null;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      className="cw-row"
                      onClick={() => onPick(s)}
                    >
                      <span className="cw-row-main">
                        <span className="cw-row-title">{s.name}</span>
                        <span className="cw-muted">
                          {s.zones.length > 0
                            ? `${s.variantKindPlural ?? "Opções"} à escolha${zonesFrom != null && Number.isFinite(zonesFrom) ? ` · desde ${formatPrice(zonesFrom)}` : ""}`
                            : `${s.durationMinutes} min · ${formatPrice(s.priceCents)}`}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="cw-i cw-chevron"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </main>
  );
}

function ZoneStep({
  service,
  line,
  selected,
  onToggle,
  onToggleCombo,
  onNext,
}: {
  service: CatalogService;
  line: Line | null;
  selected: string[];
  onToggle: (id: string) => void;
  onToggleCombo: (combo: CatalogCombo) => void;
  onNext: () => void;
}) {
  const [zoneQuery, setZoneQuery] = useState("");
  const allZones = zonesForLine(service, line);
  const zones = filterZones(allZones, zoneQuery);
  const allCombos = combosForLine(service, line);
  const combos = filterCombos(allCombos, allZones, zoneQuery);
  const totals = visitTotals(service, selected);
  const single = service.variantSelection === "uma";
  const empty = zones.length === 0 && combos.length === 0;
  return (
    <>
      <main className="cw-main cw-flush">
        <div className="cw-search-wrap">
          <SearchField
            label={`Procurar ${variantKindInSentence(service.variantKind ?? "opção")}`}
            value={zoneQuery}
            onChange={setZoneQuery}
          />
        </div>
        {empty && (
          <p role="status" className="cw-note cw-margin">
            Nada encontrado para «{zoneQuery.trim()}».
          </p>
        )}
        {combos.length > 0 && (
          <fieldset className="cw-fieldset cw-group">
            <legend className="cw-group-title">Combos · preço de pacote</legend>
            <div className="cw-group-card">
              {combos.map((c) => {
                const members = allZones.filter((z) =>
                  c.zoneIds.includes(z.id),
                );
                const minutes = members.reduce(
                  (n, z) => n + z.durationMinutes,
                  0,
                );
                const listCents = members.every((z) => z.priceCents != null)
                  ? members.reduce((n, z) => n + (z.priceCents ?? 0), 0)
                  : null;
                const save =
                  listCents != null ? listCents - c.priceCents : null;
                const on = c.zoneIds.every((id) => selected.includes(id));
                return (
                  <label
                    key={c.id}
                    className={`cw-check-row${on ? " is-on" : ""}`}
                  >
                    <input
                      type="checkbox"
                      name="combo"
                      checked={on}
                      aria-label={`Combo ${c.name}`}
                      onChange={() => onToggleCombo(c)}
                    />
                    <span className="cw-row-main" aria-hidden="true">
                      <span className="cw-row-title">
                        <Highlight text={c.name} query={zoneQuery} />
                      </span>
                      <span className="cw-muted">
                        {minutes} min
                        {listCents != null
                          ? ` · separado ${formatPrice(listCents)}`
                          : ` · ${members.map((z) => z.name).join(", ")}`}
                      </span>
                    </span>
                    <span className="cw-check-price" aria-hidden="true">
                      <span>{formatPrice(c.priceCents)}</span>
                      {save != null && save > 0 && (
                        <span className="cw-save">
                          economia {formatPrice(save)}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        <fieldset className="cw-fieldset cw-group">
          <legend className="cw-group-title">
            {service.variantKindPlural ?? "Opções"}
          </legend>
          <div className="cw-group-card">
            {zones.map((z) => (
              <label
                key={z.id}
                className={`cw-check-row${selected.includes(z.id) ? " is-on" : ""}`}
              >
                <input
                  type={single ? "radio" : "checkbox"}
                  name="zona"
                  checked={selected.includes(z.id)}
                  aria-label={z.name}
                  onChange={() => onToggle(z.id)}
                />
                <span className="cw-row-title" aria-hidden="true">
                  <Highlight text={z.name} query={zoneQuery} />
                </span>
                <span className="cw-muted" aria-hidden="true">
                  {z.durationMinutes} min · {formatPrice(z.priceCents)}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </main>
      <footer className="cw-bar">
        <div role="status" className="cw-bar-sum">
          <strong>
            {selected.length}{" "}
            {variantKindInSentence(
              selected.length === 1
                ? (service.variantKind ?? "opção")
                : (service.variantKindPlural ?? "opções"),
            )}{" "}
            · {formatPrice(totals.priceCents)}
          </strong>
          <span className="cw-muted">
            {totals.minutes} min
            {totals.combo
              ? ` · economia ${formatPrice(totals.combo.discountCents)}`
              : ""}
          </span>
        </div>
        <div className="cw-bar-cta">
          <button
            type="button"
            className="cw-btn cw-btn-primary"
            disabled={selected.length === 0}
            onClick={onNext}
          >
            Escolher horário
          </button>
          {selected.length === 0 && (
            <span className="cw-caption">
              {single ? "Escolha uma opção" : "Escolha pelo menos uma opção"}
            </span>
          )}
        </div>
      </footer>
    </>
  );
}

/** «terça 15» (dia da semana por extenso, sem «-feira»), para as frases das telas de fim. */
function longDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const wd = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
  return `${wd.replace(/-feira$/, "")} ${d}`;
}

/** Hora de fim lida («15h», «15h30»): o início «HH:MM» mais os minutos, só para o resumo. */
function endSpoken(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return spokenHour((h * 60 + m + minutes) % (24 * 60));
}

function Review({
  service,
  zoneIds,
  line,
  slot,
  preferredProfessionalId,
  onChange,
  onChangeTime,
  onResult,
  onSessionLost,
}: {
  service: CatalogService;
  zoneIds: string[];
  line: Line | null;
  slot: Slot;
  preferredProfessionalId: string | null;
  onChange: () => void;
  onResult: (
    r: Outcome | "slot_taken",
    professionalName: string | null,
    appointmentId?: string | null,
    times?: { startsAt: number; endsAt: number },
  ) => void;
  /** «Mudar» no cartão do horário: volta a «Quando prefere?». */
  onChangeTime: () => void;
  onSessionLost: () => void;
}) {
  const [sending, setSending] = useState(false);
  const totals = visitTotals(service, zoneIds);
  const zones = service.zones.filter((z) => zoneIds.includes(z.id));
  const label = civilDayLabel(slot.date);
  const preferredName =
    preferredProfessionalId == null
      ? null
      : ((service.professionals ?? []).find(
          (p) => p.id === preferredProfessionalId,
        )?.name ?? null);

  async function confirm() {
    if (sending) return;
    setSending(true);
    const res = await bookSlot({
      serviceId: service.id,
      variantIds: zoneIds,
      line,
      slotId: slot.id,
      professionalId: preferredProfessionalId,
    });
    if (res === "unauthorized") return onSessionLost();
    if (res === "error") {
      setSending(false);
      return onResult("error", null);
    }
    if (res.status === "booked") {
      return onResult(
        "booked",
        res.appointment.professionalName ?? preferredName,
        res.appointment.id,
        {
          startsAt: res.appointment.startsAt,
          endsAt: res.appointment.endsAt,
        },
      );
    }
    if (res.status === "pix_signal")
      return onResult("pix_signal", preferredName);
    if (res.status === "signal_team") {
      return onResult(
        res.team === "after_hours" ? "signal_team_after_hours" : "signal_team",
        null,
      );
    }
    if (res.status === "slot_taken") return onResult("slot_taken", null);
    if (res.status === "paused") return onResult("paused", null);
    return onResult("error", null);
  }

  return (
    <>
      <main className="cw-main">
        {service.signal === "none" && (
          <p className="cw-note">Esta página não pede pagamento nem senha.</p>
        )}
        <section className="cw-slot-card cw-rise" aria-label="Horário">
          <DateTile date={slot.date} />
          <span className="cw-slot-card-main">
            <span className="cw-big">{slot.time}</span>
            <span className="cw-muted">
              até {endSpoken(slot.time, totals.minutes)} · com{" "}
              {preferredName ?? "quem estiver livre"}
            </span>
            <span className="cw-sr-only">
              {label.weekday} {label.dayMonth}
            </span>
          </span>
          <button
            type="button"
            className="cw-btn cw-btn-text"
            disabled={sending}
            onClick={onChangeTime}
          >
            Mudar
          </button>
        </section>
        <dl className="cw-dl cw-rise">
          <div>
            <dt>Serviço</dt>
            <dd>{service.name}</dd>
          </div>
          {zones.length > 0 && (
            <div>
              <dt>{service.variantKindPlural ?? "Opções"}</dt>
              <dd>{zones.map((z) => z.name).join(", ")}</dd>
            </div>
          )}
          <div>
            <dt>Valor</dt>
            <dd>
              {formatPrice(totals.priceCents)}
              {totals.combo
                ? ` · combo, economia ${formatPrice(totals.combo.discountCents)}`
                : ""}
            </dd>
          </div>
          {service.signal !== "none" && (
            <div>
              <dt>Sinal</dt>
              <dd>
                {service.signal === "team"
                  ? "combinado com a equipe"
                  : "por Pix, no WhatsApp"}
              </dd>
            </div>
          )}
        </dl>
        {service.signal !== "team" &&
          preferredProfessionalId == null &&
          (service.professionals?.length ?? 0) > 1 && (
            <p className="cw-note" role="note">
              A clínica escolhe quem atende entre quem estiver livre neste
              horário (rodízio). O nome aparece no recibo do WhatsApp.
            </p>
          )}
        {service.signal === "team" ? (
          // DEC-322 (3): o que acontece a seguir, em três passos; nada fica marcado por aqui.
          <section className="cw-steps-card" aria-labelledby="cw-next-h">
            <h2 id="cw-next-h" className="cw-card-title">
              O que acontece agora
            </h2>
            <ol className="cw-steps-list" aria-label="O que acontece a seguir">
              <li>
                <strong>Você pede aqui</strong>
                <span>A equipe recebe o pedido na hora.</span>
              </li>
              <li>
                <strong>A equipe responde no WhatsApp</strong>
                <span>Confirma o horário e combina o sinal com você.</span>
              </li>
              <li>
                <strong>Até lá o horário não é seu</strong>
                <span>Se for ocupado antes, a equipe sugere outro.</span>
              </li>
            </ol>
          </section>
        ) : service.signal === "pix" ? (
          // C-41: como fica com o sinal, em três passos.
          <section className="cw-steps-card" aria-labelledby="cw-next-h">
            <h2 id="cw-next-h" className="cw-card-title">
              Como fica com o sinal
            </h2>
            <ol className="cw-steps-list" aria-label="O que acontece a seguir">
              <li>
                <strong>Você confirma aqui</strong>
                <span>Nada é cobrado nesta página.</span>
              </li>
              <li>
                <strong>O Pix do sinal chega no WhatsApp</strong>
                <span>Pago pelo app do seu banco.</span>
              </li>
              <li>
                <strong>Com o Pix pago, o horário é seu</strong>
                <span>
                  Antes disso, o horário ainda pode ser escolhido por outra
                  pessoa.
                </span>
              </li>
            </ol>
          </section>
        ) : (
          <p className="cw-notice" role="note">
            Esta proposta vale por 30 min.
          </p>
        )}
        {service.signal !== "team" && (
          <p className="cw-caption">
            Ao confirmar, você marca este horário. Isto não é consentimento para
            outros usos dos seus dados.
          </p>
        )}
      </main>
      <footer className="cw-bar cw-bar-col">
        <button
          type="button"
          className="cw-btn cw-btn-primary"
          disabled={sending}
          onClick={() => void confirm()}
        >
          {service.signal === "team"
            ? sending
              ? "Pedindo…"
              : "Pedir este horário"
            : sending
              ? "Confirmando…"
              : service.signal === "pix"
                ? "Confirmar e receber o Pix"
                : "Confirmar"}
        </button>
        <button
          type="button"
          className="cw-btn cw-btn-text"
          disabled={sending}
          onClick={onChange}
        >
          Agora não
        </button>
      </footer>
    </>
  );
}

function Done({
  outcome,
  slot,
  timezone,
  professionalName,
  locationUrl,
  clinicName,
  address,
  serviceName,
  bookedTimes,
  onExit,
  serviceId,
  appointmentId,
  onPickAnother,
  onBookAnother,
  askBirthday = false,
  onSessionLost,
}: {
  /** DEC-349 (C-54): cartão opcional do aniversário depois de marcar. */
  askBirthday?: boolean;
  onSessionLost?: () => void;
  outcome: Outcome;
  slot: Slot | null;
  timezone: string;
  professionalName: string | null;
  locationUrl: string | null;
  clinicName: string;
  address: string | null;
  serviceName: string;
  bookedTimes: { startsAt: number; endsAt: number } | null;
  onExit: () => void;
  serviceId: string | null;
  appointmentId: string | null;
  onPickAnother: () => void;
  /** DEC-336 (B): «Marcar outro serviço» no mesmo dia. */
  onBookAnother: () => void;
}) {
  const label = slot ? civilDayLabel(slot.date) : null;
  // DEC-323 (1): a hora-limite vem do estado da página (o Pix acabado de criar é o de prazo mais tardio).
  const [pix, setPix] = useState<{
    expiresAt: number;
    amountCents: number;
  } | null>(null);
  const pixExpiresAt = pix?.expiresAt ?? null;
  useEffect(() => {
    if (outcome !== "pix_signal") return;
    let cancelled = false;
    void fetchState().then((r) => {
      if (cancelled || r.kind !== "ok") return;
      const latest = (r.state.pendingSignals ?? []).reduce<{
        expiresAt: number;
        amountCents: number;
      } | null>(
        (max, p) =>
          max == null || p.expiresAt > max.expiresAt
            ? { expiresAt: p.expiresAt, amountCents: p.amountCents }
            : max,
        null,
      );
      setPix(latest);
    });
    return () => {
      cancelled = true;
    };
  }, [outcome]);
  const copy: Record<
    Outcome,
    { title: string; body: string; tone: "ok" | "warn" }
  > = {
    booked: {
      title: "Horário marcado",
      body: "Enviamos a confirmação no WhatsApp.",
      tone: "ok",
    },
    pix_signal: {
      title: "Falta só o sinal",
      body: "Enviamos o Pix do sinal no seu WhatsApp. O horário só fica reservado depois do pagamento.",
      tone: "ok",
    },
    signal_team: {
      title: "Pedido enviado",
      body: "A equipe responde no seu WhatsApp para combinar o sinal e confirmar. Nada foi marcado ainda; o pedido fica guardado em «Minhas marcações».",
      tone: "ok",
    },
    signal_team_after_hours: {
      title: "Pedido enviado",
      body: "A equipe está fora do horário e responde no seu WhatsApp quando voltar. Nada foi marcado ainda; o pedido fica guardado em «Minhas marcações».",
      tone: "ok",
    },
    paused: {
      title: "A equipe atende por aqui",
      body: "Neste momento a marcação automática está em pausa. Fale com a equipe no WhatsApp para marcar.",
      tone: "warn",
    },
    error: {
      title: "Não foi possível confirmar",
      body: "Nada foi marcado. Tente outra vez ou fale com a equipe no WhatsApp.",
      tone: "warn",
    },
  };
  const c = copy[outcome];
  const team =
    outcome === "signal_team" || outcome === "signal_team_after_hours";
  // DEC-336 (B): juntar outro serviço à visita; a saída passa a texto, como em «Horário cancelado».
  const doneBar = (
    <>
      <button type="button" className="cw-btn cw-btn-primary" onClick={onBookAnother}>
        Marcar outro serviço
      </button>
      <button type="button" className="cw-btn cw-btn-text" onClick={onExit}>
        Ver minha agenda
      </button>
    </>
  );
  // Mesmo cartão de «Horário mudado» (C-44): o horário em destaque, «Como chegar» e «Pôr no calendário».
  if (outcome === "booked" && bookedTimes) {
    const booked = {
      id: appointmentId ?? "",
      serviceName,
      startsAt: bookedTimes.startsAt,
      endsAt: bookedTimes.endsAt,
      serviceId: serviceId ?? "",
      professionalId: "",
      professionalName: professionalName ?? "",
      hasPaidSignal: false,
      zoneNames: [],
      comboName: null,
      priceCents: null,
    };
    return (
      <ResultLayout
        card
        tone="ok"
        icon={<DoneIcon />}
        title="Horário marcado"
        onExit={onExit}
        bar={doneBar}
        after={
          <FeedbackCard
            purpose="book"
            appointmentId={appointmentId}
            serviceId={serviceId}
          />
        }
      >
        <p className="cw-body cw-muted">Enviamos a confirmação no WhatsApp.</p>
        <AppointmentRow
          filled
          a={booked}
          timezone={timezone}
          sub={`${serviceName}${withWho(professionalName)}`}
        />
        <div className="cw-card-links cw-card-links--pair">
          <DirectionsLink url={locationUrl} />
          <CalendarButton
            appointment={booked}
            clinicName={clinicName}
            locationUrl={locationUrl}
            address={address}
          />
        </div>
        {askBirthday ? <BirthdayAsk onSessionLost={onSessionLost ?? onExit} /> : null}
      </ResultLayout>
    );
  }
  // C-42 e C-53: título, frase com o dia e a hora, andamento e prazo num cartão; sem boneco.
  if ((outcome === "pix_signal" || team) && slot) {
    const when = `${longDay(slot.date)}, às ${spokenClock(slot.time)}`;
    const body =
      outcome === "pix_signal"
        ? `Enviamos o Pix${pix ? ` de ${formatPrice(pix.amountCents)}` : " do sinal"} para o seu WhatsApp. Com ele pago, o horário de ${when}, fica seu.`
        : outcome === "signal_team"
          ? `A equipe responde no WhatsApp para confirmar ${when}, e combinar o sinal.`
          : `A equipe está fora do horário. Quando voltar, responde no WhatsApp para confirmar ${when}, e combinar o sinal.`;
    return (
      <ResultLayout
        card
        tone="ok"
        title={c.title}
        onExit={onExit}
        bar={doneBar}
        after={
          <FeedbackCard
            purpose="book"
            appointmentId={appointmentId}
            serviceId={serviceId}
          />
        }
      >
        <p className="cw-body cw-muted">{body}</p>
        {outcome === "pix_signal" ? (
          <ol className="cw-track cw-track--plain" aria-label="Andamento">
            <li className="is-done">
              <strong>Pedido feito</strong>
            </li>
            <li className="is-now is-wait">
              <strong>Sinal por pagar</strong>
            </li>
            <li>
              <strong>Horário garantido</strong>
            </li>
          </ol>
        ) : (
          <ol className="cw-track cw-track--plain" aria-label="Andamento">
            <li className="is-done">
              <strong>Pedido enviado</strong>
            </li>
            <li className="is-now is-wait">
              <strong>A equipe confirma</strong>
            </li>
            <li>
              <strong>Horário marcado</strong>
            </li>
          </ol>
        )}
        {outcome === "pix_signal" && pixExpiresAt != null && (
          <PixDeadline
            expiresAt={pixExpiresAt}
            timezone={timezone}
            onPickAnother={onPickAnother}
          />
        )}
      </ResultLayout>
    );
  }
  return (
    <ResultLayout
      tone={c.tone}
      title={c.title}
      onExit={onExit}
      // «Falta só o sinal» ainda não é festa: relógio em âmbar no lugar do boneco.
      figure={
        outcome === "pix_signal" ? (
          <span className="cw-icon cw-icon-wait" aria-hidden="true">
            <Clock className="cw-i cw-i-lg" />
          </span>
        ) : undefined
      }
      gesto={
        outcome === "paused" ||
        outcome === "signal_team" ||
        outcome === "signal_team_after_hours"
          ? "acolher"
          : undefined
      }
      after={
        outcome !== "paused" &&
        outcome !== "error" && (
          <FeedbackCard
            purpose="book"
            appointmentId={appointmentId}
            serviceId={serviceId}
          />
        )
      }
    >
      {label && slot && outcome !== "paused" && outcome !== "error" && (
        <p className="cw-result-when">
          {label.weekday} {label.dayMonth}, {slot.time}
          {professionalName ? ` · com ${professionalName}` : ""}
        </p>
      )}
      <p className="cw-body">{c.body}</p>
      {outcome === "pix_signal" && pixExpiresAt != null && (
        <PixDeadline
          expiresAt={pixExpiresAt}
          timezone={timezone}
          onPickAnother={onPickAnother}
        />
      )}
      {outcome === "pix_signal" && (
        // DEC-232 (C-18): o andamento até ficar reservado.
        <ol className="cw-track" aria-label="Andamento">
          <li className="is-done">
            <strong>Horário escolhido</strong>
          </li>
          <li className="is-now">
            <strong>Pagar o sinal</strong>
            <span>Pix no seu WhatsApp</span>
          </li>
          <li>
            <strong>Horário reservado</strong>
            <span>A confirmação chega no WhatsApp</span>
          </li>
        </ol>
      )}
      {(outcome === "signal_team" || outcome === "signal_team_after_hours") && (
        // DEC-322 (3), C-53: o andamento do pedido; o horário só fica marcado depois do sinal.
        <ol className="cw-track" aria-label="Andamento">
          <li className="is-done">
            <strong>Pedido enviado</strong>
          </li>
          <li className="is-now">
            <strong>A equipe responde no WhatsApp</strong>
            <span>Combina o sinal com você</span>
          </li>
          <li>
            <strong>Horário confirmado</strong>
            <span>A confirmação chega no WhatsApp</span>
          </li>
        </ol>
      )}
      {outcome === "booked" && <DirectionsLink url={locationUrl} />}
    </ResultLayout>
  );
}
