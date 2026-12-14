/**
 * Âmbito «Horário e regras da clínica» do export/import (DEC-303, Confirmado 13/12/2026).
 *
 * Leva o expediente da clínica, o fuso, a antecedência, o sinal (sem a conta Pix),
 * as regras de remarcação e cancelamento, o link do Google Business, a confirmação de
 * presença e a mensagem de avaliação. Nunca leva a conta Pix, o WhatsApp, a IA ligada
 * nem os limites de abuso. No import, os valores do ficheiro **substituem** os do destino
 * pelos mesmos gravadores que a owner usa no painel.
 */
import type { Clock } from '../../db/clock'
import { ValidationError } from '../errors'
import { getPixSignalSettings, updatePixSignalSettings } from '../pix/signal-settings'
import type { SignalPolicyKind } from '../pix/signal-policy-text'
import {
  PRESENCE_DEFAULT_RESPONSE_MINUTES,
  PRESENCE_RESPONSE_MINUTES_OPTIONS,
} from '../scheduling/presence-plan'
import type { ClinicDb } from '../store'
import { listWeeklyWindows, setWeeklyWindows } from './availability'
import {
  ensureClinicSettings,
  setClinicAiProfile,
  updateClinicTimezone,
  writeClientFeedbackEnabled,
  writePresenceAskSettings,
} from './settings'
import { CLINIC_SCOPE_ID } from './types'
import { normalizeTimezone } from './validation'

export type TransferWindow = { dayOfWeek: number; startMinute: number; endMinute: number }

export type CatalogExportClinicRules = {
  timezone: string
  /** Expediente da clínica (escopo `__clinic__`); 1 = segunda … 7 = domingo. */
  weeklyWindows: TransferWindow[]
  bookingLeadMinutes: number
  signal: {
    enabled: boolean
    amountKind: 'fixed' | 'percent'
    fixedCents: number | null
    percent: number | null
    deadlineSeconds: number
    policyKind: SignalPolicyKind
    creditWindowMinutes: number | null
    customPolicyText: string
  }
  reschedulePolicy: string
  googleBusinessUrl: string
  presence: { enabled: boolean; responseMinutes: number }
  clientFeedbackEnabled: boolean
}

export type ClinicRulesPlanItem = {
  scope: 'clinicRules'
  action: 'update' | 'skip'
  sourceId: string
  targetId: null
  name: string
  detail?: string
}

export type ClinicRulesWarning = { code: string; message: string; sourceId?: string }

export function exportClinicRules(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
): CatalogExportClinicRules {
  const settings = ensureClinicSettings(db, tenantId, clock)
  const signal = getPixSignalSettings(db, tenantId, clock)
  const extra = db.get<{
    presence_ask_enabled: number | null
    presence_response_minutes: number | null
    client_feedback_enabled: number | null
  }>(
    `SELECT presence_ask_enabled, presence_response_minutes, client_feedback_enabled
     FROM clinic_settings WHERE id = 1 AND tenant_id = ?`,
    tenantId,
  )
  const storedResponse = extra?.presence_response_minutes ?? PRESENCE_DEFAULT_RESPONSE_MINUTES
  return {
    timezone: settings.timezone,
    weeklyWindows: sortWindows(
      listWeeklyWindows(db, tenantId, CLINIC_SCOPE_ID).map((w) => ({
        dayOfWeek: w.dayOfWeek,
        startMinute: w.startMinute,
        endMinute: w.endMinute,
      })),
    ),
    bookingLeadMinutes: signal.bookingLeadMinutes,
    signal: {
      enabled: signal.enabled,
      amountKind: signal.amountKind,
      fixedCents: signal.fixedCents,
      percent: signal.percent,
      deadlineSeconds: signal.deadlineSeconds,
      policyKind: signal.policyKind,
      creditWindowMinutes: signal.creditWindowMinutes,
      customPolicyText: signal.customPolicyText,
    },
    reschedulePolicy: settings.reschedulePolicy,
    googleBusinessUrl: settings.googleBusinessUrl,
    presence: {
      enabled: extra?.presence_ask_enabled === 1,
      responseMinutes: (PRESENCE_RESPONSE_MINUTES_OPTIONS as readonly number[]).includes(
        storedResponse,
      )
        ? storedResponse
        : PRESENCE_DEFAULT_RESPONSE_MINUTES,
    },
    clientFeedbackEnabled: (extra?.client_feedback_enabled ?? 1) === 1,
  }
}

function isObj(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function int(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new ValidationError('invalid_catalog_clinic_rules', `regras da clínica: ${field} inválido`)
  }
  return value
}

function intOrNull(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : int(value, field)
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ValidationError('invalid_catalog_clinic_rules', `regras da clínica: ${field} inválido`)
  }
  return value
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Valida a forma; as regras de domínio ficam com os gravadores no import. */
export function parseClinicRules(input: unknown): CatalogExportClinicRules {
  if (!isObj(input) || !isObj(input.signal) || !isObj(input.presence)) {
    throw new ValidationError('invalid_catalog_clinic_rules', 'regras da clínica incompletas no ficheiro')
  }
  const s = input.signal
  const amountKind = s.amountKind === 'percent' ? 'percent' : s.amountKind === 'fixed' ? 'fixed' : null
  const policyKind =
    s.policyKind === 'credit_next' || s.policyKind === 'keep' || s.policyKind === 'custom'
      ? s.policyKind
      : null
  if (!amountKind || !policyKind) {
    throw new ValidationError('invalid_catalog_clinic_rules', 'regras da clínica: sinal inválido')
  }
  const responseMinutes = int(input.presence.responseMinutes, 'presence.responseMinutes')
  if (!(PRESENCE_RESPONSE_MINUTES_OPTIONS as readonly number[]).includes(responseMinutes)) {
    throw new ValidationError(
      'invalid_catalog_clinic_rules',
      'regras da clínica: tempo para responder deve ser 12 h, 24 h ou 48 h',
    )
  }
  const windows = Array.isArray(input.weeklyWindows) ? input.weeklyWindows : []
  return {
    timezone: normalizeTimezone(typeof input.timezone === 'string' ? input.timezone : null),
    weeklyWindows: sortWindows(
      windows.filter(isObj).map((w) => ({
        dayOfWeek: int(w.dayOfWeek, 'expediente'),
        startMinute: int(w.startMinute, 'expediente'),
        endMinute: int(w.endMinute, 'expediente'),
      })),
    ),
    bookingLeadMinutes: int(input.bookingLeadMinutes, 'bookingLeadMinutes'),
    signal: {
      enabled: bool(s.enabled, 'signal.enabled'),
      amountKind,
      fixedCents: intOrNull(s.fixedCents, 'signal.fixedCents'),
      percent: intOrNull(s.percent, 'signal.percent'),
      deadlineSeconds: int(s.deadlineSeconds, 'signal.deadlineSeconds'),
      policyKind,
      creditWindowMinutes: intOrNull(s.creditWindowMinutes, 'signal.creditWindowMinutes'),
      customPolicyText: text(s.customPolicyText),
    },
    reschedulePolicy: text(input.reschedulePolicy),
    googleBusinessUrl: text(input.googleBusinessUrl),
    presence: { enabled: bool(input.presence.enabled, 'presence.enabled'), responseMinutes },
    clientFeedbackEnabled: bool(input.clientFeedbackEnabled, 'clientFeedbackEnabled'),
  }
}

function sortWindows(windows: TransferWindow[]): TransferWindow[] {
  return [...windows].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute)
}

const DAY_LABEL = ['', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']

function hhmm(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

function describeWindows(windows: TransferWindow[]): string {
  if (windows.length === 0) return 'sem expediente'
  return windows
    .map((w) => `${DAY_LABEL[w.dayOfWeek] ?? w.dayOfWeek} ${hhmm(w.startMinute)}–${hhmm(w.endMinute)}`)
    .join(', ')
}

function describeMinutes(minutes: number): string {
  if (minutes === 0) return 'desligada'
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`
}

function reais(cents: number | null): string {
  if (cents == null) return 'sem valor'
  return `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`
}

function describeSignal(s: CatalogExportClinicRules['signal']): string {
  if (!s.enabled) return 'desligado'
  const amount = s.amountKind === 'percent' ? `${s.percent ?? 0}%` : reais(s.fixedCents)
  const policy =
    s.policyKind === 'credit_next'
      ? `crédito até ${describeMinutes(s.creditWindowMinutes ?? 0)} antes`
      : s.policyKind === 'keep'
        ? 'não devolve'
        : 'política própria'
  return `ligado · ${amount} · prazo ${Math.round(s.deadlineSeconds / 60)} min · ${policy}`
}

function onOff(value: boolean, female = true): string {
  return value ? (female ? 'ligada' : 'ligado') : female ? 'desligada' : 'desligado'
}

function shortText(value: string): string {
  const t = value.trim()
  if (!t) return 'vazio'
  return t.length > 40 ? `${t.slice(0, 40)}…` : t
}

function hasConnectedPixAccount(db: ClinicDb, tenantId: string): boolean {
  try {
    const row = db.get<{ status: string }>(
      `SELECT status FROM pix_account WHERE tenant_id = ?`,
      tenantId,
    )
    return row?.status === 'connected'
  } catch {
    return false
  }
}

/**
 * Compara o ficheiro com o destino e, se `apply`, grava. Devolve uma linha por campo que muda
 * («antes → depois»); sem mudanças, uma linha `skip`.
 */
export function importClinicRules(
  db: ClinicDb,
  tenantId: string,
  incoming: CatalogExportClinicRules,
  clock: Clock,
  opts: {
    apply: boolean
    items: { push: (...items: ClinicRulesPlanItem[]) => number }
    warnings: { push: (...items: ClinicRulesWarning[]) => number }
  },
): void {
  const before = exportClinicRules(db, tenantId, clock)
  const changes: Array<{ key: string; name: string; from: string; to: string }> = []
  const push = (key: string, name: string, from: string, to: string) => {
    if (from !== to) changes.push({ key, name, from, to })
  }
  push('timezone', 'Fuso horário', before.timezone, incoming.timezone)
  push(
    'weeklyWindows',
    'Expediente da clínica',
    describeWindows(before.weeklyWindows),
    describeWindows(incoming.weeklyWindows),
  )
  push(
    'bookingLeadMinutes',
    'Antecedência mínima',
    describeMinutes(before.bookingLeadMinutes),
    describeMinutes(incoming.bookingLeadMinutes),
  )
  const signalChanged = JSON.stringify(before.signal) !== JSON.stringify(incoming.signal)
  if (signalChanged) {
    const from = describeSignal(before.signal)
    const to = describeSignal(incoming.signal)
    changes.push({
      key: 'signal',
      name: 'Sinal',
      from,
      to: from === to ? `${to} (texto da política muda)` : to,
    })
  }
  if (before.reschedulePolicy.trim() !== incoming.reschedulePolicy.trim()) {
    const from = shortText(before.reschedulePolicy)
    const to = shortText(incoming.reschedulePolicy)
    changes.push({
      key: 'reschedulePolicy',
      name: 'Regras de remarcação e cancelamento',
      from: from === to ? 'texto atual' : from,
      to: from === to ? 'texto do ficheiro' : to,
    })
  }
  push(
    'googleBusinessUrl',
    'Link do Google Business',
    shortText(before.googleBusinessUrl),
    shortText(incoming.googleBusinessUrl),
  )
  push(
    'presence',
    'Confirmação de presença',
    before.presence.enabled ? `ligada · ${describeMinutes(before.presence.responseMinutes)}` : 'desligada',
    incoming.presence.enabled
      ? `ligada · ${describeMinutes(incoming.presence.responseMinutes)}`
      : 'desligada',
  )
  push(
    'clientFeedbackEnabled',
    'Mensagem de avaliação',
    onOff(before.clientFeedbackEnabled),
    onOff(incoming.clientFeedbackEnabled),
  )

  for (const c of changes) {
    opts.items.push({
      scope: 'clinicRules',
      action: 'update',
      sourceId: c.key,
      targetId: null,
      name: c.name,
      detail: `${c.from} → ${c.to}`,
    })
  }
  if (changes.length === 0) {
    opts.items.push({
      scope: 'clinicRules',
      action: 'skip',
      sourceId: 'clinicRules',
      targetId: null,
      name: 'Horário e regras da clínica',
      detail: 'sem mudanças',
    })
  }
  if (incoming.signal.enabled && !hasConnectedPixAccount(db, tenantId)) {
    opts.warnings.push({
      code: 'signal_without_pix_account',
      message:
        'O sinal fica ligado, mas esta clínica ainda não tem conta Pix: ligue a conta em Recebimento antes de abrir a agenda aos clientes.',
      sourceId: 'signal',
    })
  }

  if (!opts.apply || changes.length === 0) return

  updateClinicTimezone(db, tenantId, incoming.timezone, clock)
  setWeeklyWindows(
    db,
    tenantId,
    { resourceId: CLINIC_SCOPE_ID, windows: incoming.weeklyWindows },
    clock,
  )
  // O sinal vem antes das regras gerais: o gravador destas recusa texto que contradiga o sinal.
  updatePixSignalSettings(
    db,
    tenantId,
    {
      enabled: incoming.signal.enabled,
      amountKind: incoming.signal.amountKind,
      fixedCents: incoming.signal.fixedCents,
      percent: incoming.signal.percent,
      deadlineSeconds: incoming.signal.deadlineSeconds,
      policyKind: incoming.signal.policyKind,
      ...(incoming.signal.creditWindowMinutes != null
        ? { creditWindowMinutes: incoming.signal.creditWindowMinutes }
        : {}),
      customPolicyText: incoming.signal.customPolicyText,
      bookingLeadMinutes: incoming.bookingLeadMinutes,
    },
    clock,
  )
  if (before.reschedulePolicy.trim() !== incoming.reschedulePolicy.trim()) {
    try {
      setClinicAiProfile(db, tenantId, { reschedulePolicy: incoming.reschedulePolicy }, clock)
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err
      opts.warnings.push({
        code: 'reschedule_policy_skipped',
        message: `Regras de remarcação e cancelamento não foram copiadas: ${err.message}`,
        sourceId: 'reschedulePolicy',
      })
    }
  }
  if (before.googleBusinessUrl !== incoming.googleBusinessUrl) {
    try {
      setClinicAiProfile(db, tenantId, { googleBusinessUrl: incoming.googleBusinessUrl }, clock)
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err
      opts.warnings.push({
        code: 'google_business_url_skipped',
        message: `Link do Google Business não foi copiado: ${err.message}`,
        sourceId: 'googleBusinessUrl',
      })
    }
  }
  writePresenceAskSettings(db, tenantId, incoming.presence, clock)
  writeClientFeedbackEnabled(db, tenantId, incoming.clientFeedbackEnabled, clock)
}
