/**
 * DEC-340 — os quatro acentos prontos da clínica (Confirmado, Paulo 15/12/2026). Sem seletor livre.
 * Valem só na página da cliente (ponto (i)); o painel continua violeta. Os valores das cores vivem
 * em `docs/design/tokens.json` (`accents`) e saem em CSS por `build_tokens.py` sob `[data-accent]`.
 *
 * Módulo sem dependências: usado pelo Worker (D1, rotas) e pelos clientes (painel e página).
 */
export const CLINIC_ACCENTS = ['violeta', 'indigo', 'petroleo', 'ameixa'] as const
export type ClinicAccent = (typeof CLINIC_ACCENTS)[number]

export const DEFAULT_CLINIC_ACCENT: ClinicAccent = 'violeta'

export const CLINIC_ACCENT_LABELS: Record<ClinicAccent, string> = {
  violeta: 'Violeta',
  indigo: 'Índigo',
  petroleo: 'Petróleo',
  ameixa: 'Ameixa',
}

export function isClinicAccent(value: unknown): value is ClinicAccent {
  return typeof value === 'string' && (CLINIC_ACCENTS as readonly string[]).includes(value)
}

/** Lê o valor do D1 sem confiar nele: fora da lista vale o padrão. */
export function clinicAccentOf(value: unknown): ClinicAccent {
  return isClinicAccent(value) ? value : DEFAULT_CLINIC_ACCENT
}

/** Caminho público do logotipo (ADR-0018: sem `tenant_id` nem `contact_id`). */
export const LOGO_PUBLIC_PREFIX = '/marca/'

export function logoPublicPath(logoId: string | null | undefined): string | null {
  return logoId ? `${LOGO_PUBLIC_PREFIX}${logoId}.png` : null
}
