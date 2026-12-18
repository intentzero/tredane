/**
 * Configurações › Identidade da clínica (DEC-340, direção Confirmada, Paulo 15/12/2026).
 * Só a responsável altera (DEC-042); a equipe vê. Logotipo (PNG, JPEG ou WebP, recodificado no
 * servidor) e um de quatro acentos, que vale só na página da cliente: o painel continua violeta.
 * A pré-visualização é o único lugar do painel com `data-accent`. A forma da tela e o cálculo da
 * sugestão são **Propostos** (canvas «Identidade da clínica», quadro 3).
 */
import { Check, ImageUp, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  Button,
  FileTrigger,
  Label,
  Radio,
  RadioGroup,
} from "react-aria-components";
import {
  CLINIC_ACCENT_LABELS,
  CLINIC_ACCENTS,
  isClinicAccent,
  type ClinicAccent,
} from "../../../../../clinic-brand/accents";
import type { ClinicBrandView, PanelApi } from "../../../api";
import { PanelApiError } from "../../../api";
import { Banner } from "../../../states/Banner";
import { ErrorState } from "../../../states/StatusScreens";
import { DraftSaveBar } from "../DraftSaveBar";
import { ClinicSkeleton } from "../ClinicSkeleton";
import { BusyLabel, CardNotice, type CardNoticeValue } from "../CardFooter";
import { clinicInitials } from "../../../shell/clinicTone";
import { suggestAccentFromImage } from "./suggestAccent";
import { useChannelName } from "../../../tenant/TenantContext";

type Props = {
  tenantId: string;
  api: PanelApi;
  generation: number;
  clinicName: string;
  isOwner: boolean;
};

const LOGO_ACCEPT = ["image/png", "image/jpeg", "image/webp"];

const LOGO_ERRORS: Record<string, string> = {
  logo_format:
    "Use um arquivo PNG, JPEG ou WebP. SVG e outros formatos não são aceitos.",
  logo_too_large: "O arquivo passa de 2 MB. Envie uma versão mais leve.",
  logo_too_small:
    "A imagem é pequena demais: precisa de pelo menos 256 px no lado maior.",
  logo_unreadable: "Não foi possível ler esta imagem. Tente outro arquivo.",
  logo_empty: "O arquivo está vazio.",
  logo_unavailable:
    "O envio de logotipos está indisponível agora. Tente mais tarde.",
};

function errorText(err: unknown, fallback: string): string {
  if (err instanceof PanelApiError) return LOGO_ERRORS[err.code] ?? fallback;
  return fallback;
}

export function IdentidadeScreen({
  tenantId,
  api,
  generation,
  clinicName,
  isOwner,
}: Props) {
  const channel = useChannelName();
  const [brand, setBrand] = useState<ClinicBrandView | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [accent, setAccent] = useState<ClinicAccent>("violeta");
  const [suggested, setSuggested] = useState<ClinicAccent | null>(null);
  const [busy, setBusy] = useState<null | "logo" | "remove" | "accent">(null);
  const [logoNotice, setLogoNotice] = useState<CardNoticeValue | null>(null);
  const [accentNotice, setAccentNotice] = useState<CardNoticeValue | null>(
    null,
  );

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const b = await api.getClinicBrand(tenantId, { generation });
      setBrand(b);
      setAccent(b.accent);
      if (b.logoUrl) setSuggested(await suggestAccentFromImage(b.logoUrl));
    } catch {
      setLoadError(true);
    }
  }, [api, tenantId, generation]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) {
    return (
      <ErrorState
        title="Não foi possível abrir a identidade da clínica"
        description="Verifique a ligação e tente de novo."
        actionLabel="Tentar de novo"
        onAction={() => void load()}
      />
    );
  }
  if (!brand)
    return (
      <ClinicSkeleton shape="form" label="Carregando Identidade da clínica" />
    );

  const onPick = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setBusy("logo");
    setLogoNotice(null);
    try {
      const logoUrl = await api.uploadClinicLogo(tenantId, file);
      setBrand((b) => (b ? { ...b, logoUrl } : b));
      setSuggested(await suggestAccentFromImage(file));
      setLogoNotice({ tone: "ok", text: "Logotipo salvo." });
    } catch (err) {
      setLogoNotice({
        tone: "error",
        text: errorText(err, "Não foi possível salvar o logotipo."),
      });
    } finally {
      setBusy(null);
    }
  };

  const onRemove = async () => {
    setBusy("remove");
    setLogoNotice(null);
    try {
      await api.removeClinicLogo(tenantId);
      setBrand((b) => (b ? { ...b, logoUrl: null } : b));
      setSuggested(null);
      setLogoNotice({
        tone: "ok",
        text: "Logotipo removido. A página volta a mostrar as iniciais.",
      });
    } catch (err) {
      setLogoNotice({
        tone: "error",
        text: errorText(err, "Não foi possível remover o logotipo."),
      });
    } finally {
      setBusy(null);
    }
  };

  const onSaveAccent = async () => {
    setBusy("accent");
    setAccentNotice(null);
    try {
      await api.setClinicAccent(tenantId, accent);
      setBrand((b) => (b ? { ...b, accent } : b));
      setAccentNotice({ tone: "ok", text: "Cor de destaque salva." });
    } catch (err) {
      setAccentNotice({
        tone: "error",
        text: errorText(err, "Não foi possível salvar a cor."),
      });
    } finally {
      setBusy(null);
    }
  };

  const accentChanged = accent !== brand.accent;

  return (
    <div className="clinic-stack">
      <div className="identity-layout">
        <div className="identity-main">
          <section
            className="panel-card identity-card"
            aria-labelledby="identity-logo-t"
          >
            <h2 id="identity-logo-t" className="identity-card-title">
              Logotipo
            </h2>
            <div className="identity-logo-row">
              <LogoPreview
                name={clinicName}
                logoUrl={brand.logoUrl}
                size="lg"
              />
              <div className="identity-logo-copy">
                {isOwner ? (
                  <div className="identity-logo-actions">
                    <FileTrigger
                      acceptedFileTypes={LOGO_ACCEPT}
                      onSelect={(f) => void onPick(f)}
                    >
                      <Button
                        className="panel-btn-primary"
                        isDisabled={busy !== null}
                      >
                        <BusyLabel busy={busy === "logo"} busyText="Enviando…">
                          <ImageUp aria-hidden size={18} strokeWidth={2} />
                          {brand.logoUrl
                            ? "Trocar logotipo"
                            : "Enviar logotipo"}
                        </BusyLabel>
                      </Button>
                    </FileTrigger>
                    {brand.logoUrl ? (
                      <Button
                        className="panel-btn-danger"
                        isDisabled={busy !== null}
                        onPress={() => void onRemove()}
                      >
                        <BusyLabel
                          busy={busy === "remove"}
                          busyText="Removendo…"
                        >
                          <Trash2 aria-hidden size={18} strokeWidth={2} />
                          Remover
                        </BusyLabel>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                <p className="panel-muted-sm">
                  PNG, JPEG ou WebP, até 2 MB e pelo menos 256 px. Aparece na
                  página de agendar, na prévia do link no {channel} e na escolha
                  da clínica.
                </p>
                <CardNotice notice={logoNotice} />
              </div>
            </div>
          </section>

          <section
            className="panel-card identity-card"
            aria-labelledby="identity-accent-t"
          >
            <div>
              <h2 id="identity-accent-t" className="identity-card-title">
                Cor de destaque
              </h2>
              <p className="panel-muted-sm">
                Só na página de agendar da cliente: botões, seleção e links. O
                painel continua violeta.
              </p>
            </div>
            <RadioGroup
              aria-labelledby="identity-accent-t"
              className="identity-accents"
              value={accent}
              isDisabled={!isOwner || busy !== null}
              onChange={(v) => {
                if (isClinicAccent(v)) {
                  setAccent(v);
                  setAccentNotice(null);
                }
              }}
            >
              {CLINIC_ACCENTS.map((a) => (
                <Radio
                  key={a}
                  value={a}
                  className="identity-accent"
                  data-accent={a}
                >
                  <span className="identity-accent-swatches" aria-hidden="true">
                    <span className="identity-swatch identity-swatch--fill" />
                    <span className="identity-swatch identity-swatch--tint" />
                  </span>
                  <Label className="identity-accent-name">
                    {CLINIC_ACCENT_LABELS[a]}
                  </Label>
                  {suggested === a ? (
                    <span className="identity-accent-tag">
                      Mais perto do logotipo
                    </span>
                  ) : null}
                  {accent === a ? (
                    <Check
                      className="identity-accent-check"
                      aria-hidden
                      size={18}
                      strokeWidth={2.5}
                    />
                  ) : null}
                </Radio>
              ))}
            </RadioGroup>
            {accentNotice ? (
              <Banner
                tone={accentNotice.tone === "error" ? "error" : "ok"}
                role={accentNotice.tone === "error" ? "alert" : "status"}
                inline
              >
                <p>{accentNotice.text}</p>
              </Banner>
            ) : null}
            {isOwner ? null : (
              <p className="clinic-footnote">
                Só a responsável pela clínica altera a identidade.
              </p>
            )}
          </section>
        </div>

        <aside className="identity-aside" aria-labelledby="identity-preview-t">
          <span id="identity-preview-t" className="identity-aside-title">
            Como a cliente vê
          </span>
          <ClientPreview
            name={clinicName}
            logoUrl={brand.logoUrl}
            accent={accent}
          />
          <p className="panel-muted-sm">
            A sugestão vem da cor dominante do logotipo; quem escolhe é a
            responsável.
          </p>
        </aside>
      </div>

      {/* DEC-377 (3): o «Salvar» da tela vive na barra fixa, só com a cor mudada. */}
      {isOwner ? (
        <DraftSaveBar
          count={accentChanged ? 1 : 0}
          saving={busy === "accent"}
          canSave={busy === null}
          onDiscard={() => setAccent(brand.accent)}
          onSave={() => void onSaveAccent()}
        />
      ) : null}
    </div>
  );
}

/** O logotipo num selo claro nos dois temas, ou as iniciais. */
function LogoPreview({
  name,
  logoUrl,
  size,
}: {
  name: string;
  logoUrl: string | null;
  size: "lg" | "sm";
}) {
  if (logoUrl) {
    return (
      <span
        className={`identity-logo identity-logo--${size}`}
        data-theme="light"
      >
        <img src={logoUrl} alt={`Logotipo da ${name}`} decoding="async" />
      </span>
    );
  }
  return (
    <span
      className={`identity-logo identity-logo--${size} identity-logo--empty`}
      aria-hidden="true"
    >
      {clinicInitials(name)}
    </span>
  );
}

/**
 * Miniatura da página da cliente com o acento escolhido: o chão continua lilás (DEC-340 (ii)) e só a
 * família primary muda. Decorativa: o texto da tela já diz o que muda.
 */
function ClientPreview({
  name,
  logoUrl,
  accent,
}: {
  name: string;
  logoUrl: string | null;
  accent: ClinicAccent;
}) {
  return (
    <div className="identity-preview" data-accent={accent} aria-hidden="true">
      <div className="identity-preview-head">
        <LogoPreview name={name} logoUrl={logoUrl} size="sm" />
        <span className="identity-preview-name">{name}</span>
      </div>
      <div className="identity-preview-body">
        <span className="identity-preview-title">O que vamos marcar?</span>
        <span className="identity-preview-option identity-preview-option--on">
          Depilação a laser
        </span>
        <span className="identity-preview-option">Massagem relaxante</span>
        <span className="identity-preview-cta">Continuar</span>
      </div>
    </div>
  );
}
