/**
 * DEC-234 / REQ-121 — confirmação de presença por WhatsApp.
 *
 * A pergunta sai sozinha na hora calculada por `planPresenceAsk`. «Confirmo presença» só regista
 * a resposta: não marca, não remarca e não cancela (DEC-202 mantém-se). «Remarcar ou cancelar»
 * devolve `change` e quem trata o clique envia o link da página da cliente. Sem resposta até o
 * prazo, a marcação fica «Sem resposta» para a equipe decidir; o horário nunca é cancelado.
 */
import type { Clock } from '../../db/clock'
import { clientWebFirstName } from '../../clientweb/first-name'
import { writeOperationalAudit } from '../audit'
import { getResource } from '../config/resources'
import { getService } from '../config/services'
import { ensureClinicSettings, writePresenceAskSettings } from '../config/settings'
import { readZoneSnapshots, zoneLabel } from '../config/zones'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller, workerCaller } from '../envelopes'
import { ConflictError, NotFoundError, ValidationError } from '../errors'
import { sendOutboundMessageOp } from '../inbox/operations'
import {
  isWhatsappTemplateApproved,
  SYNTHETIC_WHATSAPP_TEMPLATES,
  whatsappTemplateVersions,
} from '../inbox/templates'
import { messagingWindowForConversation } from '../inbox/window'
import { assertClinicSchemaReady } from '../migrations'
import type { OutboxRow } from '../outbox'
import { getPixSignalSettings } from '../pix/signal-settings'
import { PROPOSAL_BUTTON_TITLE_MAX } from '../proposals/interactive-limits'
import { formatBookedWhenAt } from '../scheduling/format-booked-when'
import {
  PRESENCE_COLUMNS,
  PRESENCE_DEFAULT_CANCEL_WINDOW_MINUTES,
  PRESENCE_DEFAULT_RESPONSE_MINUTES,
  PRESENCE_MIN_RESPONSE_MS,
  PRESENCE_RESPONSE_MINUTES_OPTIONS,
  loadPresenceView,
  planPresenceAsk,
  type PresenceSkipReason,
  type PresenceSql,
  type PresenceView,
} from '../scheduling/presence-plan'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import { isStopRequested } from '../feedback/client-feedback'

export const PRESENCE_ACTOR = 'system:presence-ask'
export const PRESENCE_ACTOR_DISPLAY = 'Sistema'

export const PRESENCE_TEMPLATE_NAME = 'tredane_confirmacao_presenca'
export const PRESENCE_TEMPLATE_LANGUAGE = 'pt_BR'

export const PRESENCE_BUTTONS = {
  yes: { idSuffix: 'yes', title: 'Confirmo presença' },
  change: { idSuffix: 'change', title: 'Remarcar ou cancelar' },
} as const

/** Corpo da bolha com o link da página depois de «Remarcar ou cancelar». */
export const PRESENCE_CHANGE_BODY =
  'Para remarcar ou cancelar, toque em «Abrir agenda» e escolha a marcação.'

for (const b of Object.values(PRESENCE_BUTTONS)) {
  if (b.title.length > PROPOSAL_BUTTON_TITLE_MAX) {
    throw new Error(`presence_button_title_too_long:${b.title}`)
  }
}

/* ------------------------------------------------------------------ */
/* Configuração da clínica                                             */
/* ------------------------------------------------------------------ */

export type PresenceSettings = {
  enabled: boolean
  /** Tempo que a cliente tem para responder antes do prazo de cancelar. */
  responseMinutes: number
  /** Prazo de cancelar: janela de crédito do sinal ou o padrão de 24 h. */
  cancelWindowMinutes: number
  cancelWindowSource: 'signal' | 'default'
  timezone: string
  /** DEC-310: o modelo da pergunta está aprovado na Meta (sem ele, nenhuma pergunta sai). */
  templateApproved: boolean
}

export type UpdatePresenceSettingsInput = {
  enabled?: boolean
  responseMinutes?: number
}

export function getPresenceSettings(db: ClinicDb, tenantId: string, clock: Clock): PresenceSettings {
  const settings = ensureClinicSettings(db, tenantId, clock)
  const row = db.get<{ presence_ask_enabled: number | null; presence_response_minutes: number | null }>(
    `SELECT presence_ask_enabled, presence_response_minutes
     FROM clinic_settings WHERE id = 1 AND tenant_id = ?`,
    tenantId,
  )
  const signal = getPixSignalSettings(db, tenantId, clock)
  const fromSignal =
    signal.enabled && signal.policyKind === 'credit_next' && (signal.creditWindowMinutes ?? 0) > 0
  const stored = row?.presence_response_minutes ?? PRESENCE_DEFAULT_RESPONSE_MINUTES
  return {
    enabled: row?.presence_ask_enabled === 1,
    responseMinutes: (PRESENCE_RESPONSE_MINUTES_OPTIONS as readonly number[]).includes(stored)
      ? stored
      : PRESENCE_DEFAULT_RESPONSE_MINUTES,
    cancelWindowMinutes: fromSignal
      ? signal.creditWindowMinutes!
      : PRESENCE_DEFAULT_CANCEL_WINDOW_MINUTES,
    cancelWindowSource: fromSignal ? 'signal' : 'default',
    timezone: settings.timezone,
    templateApproved: presenceTemplateApproved(db, tenantId),
  }
}

export function getPresenceSettingsOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
): PresenceSettings {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  return getPresenceSettings(db, meta.tenantId, clock)
}

export function updatePresenceSettingsOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: UpdatePresenceSettingsInput,
  clock: Clock,
): PresenceSettings {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const before = getPresenceSettings(db, meta.tenantId, clock)
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
    throw new ValidationError('invalid_presence_enabled', 'enabled deve ser verdadeiro ou falso')
  }
  if (
    input.responseMinutes !== undefined
    && !(PRESENCE_RESPONSE_MINUTES_OPTIONS as readonly number[]).includes(input.responseMinutes)
  ) {
    throw new ValidationError(
      'invalid_presence_response',
      'Tempo para responder deve ser 12 h, 24 h ou 48 h',
      { field: 'responseMinutes' },
    )
  }
  const enabled = input.enabled ?? before.enabled
  const responseMinutes = input.responseMinutes ?? before.responseMinutes
  writePresenceAskSettings(db, meta.tenantId, { enabled, responseMinutes }, clock)
  writeOperationalAudit(
    db,
    {
      tenantId: meta.tenantId,
      actor: caller.actorId ?? PRESENCE_ACTOR,
      action: 'config.presence_updated',
      objectType: 'clinic_settings',
      objectId: '1',
      detail: {
        before: { enabled: before.enabled, responseMinutes: before.responseMinutes },
        after: { enabled, responseMinutes },
      },
    },
    clock,
  )
  return getPresenceSettings(db, meta.tenantId, clock)
}

/* ------------------------------------------------------------------ */
/* Plano por compromisso                                               */
/* ------------------------------------------------------------------ */

type PlanRow = PresenceSql & {
  id: string
  created_at: number
  updated_at: number | null
  conversation_id: string | null
  contact_id: string | null
}

/** Motivos de «não perguntamos» que voltam a ser avaliados quando algo muda. */
const REPLANNABLE_SKIPS = new Set<string>([
  'recent',
  'disabled',
  'no_conversation',
  'blocked',
  'stop_requested',
])

function contactBlocked(db: ClinicDb, tenantId: string, contactId: string | null): boolean {
  if (!contactId) return false
  const row = db.get<{ blocked_at: number | null }>(
    `SELECT blocked_at FROM contacts WHERE tenant_id = ? AND id = ?`,
    tenantId,
    contactId,
  )
  return row?.blocked_at != null
}

/**
 * Calcula (ou refaz) o plano dos compromissos futuros confirmados. Idempotente: só escreve
 * quando o resultado muda. Corre depois de marcar, remarcar ou mudar a configuração, e em
 * cada passagem do alarme. Devolve os compromissos alterados.
 */
export function syncPresencePlans(db: ClinicDb, tenantId: string, clock: Clock): string[] {
  assertClinicSchemaReady(db)
  const now = clock.nowMs()
  const settings = getPresenceSettings(db, tenantId, clock)
  const rows = db.all<PlanRow>(
    `SELECT id, created_at, updated_at, conversation_id, contact_id, starts_at, ${PRESENCE_COLUMNS}
     FROM appointments
     WHERE tenant_id = ? AND status = 'confirmed' AND starts_at > ?
       AND (
         presence_state IS NULL
         OR presence_state IN ('scheduled', 'skipped')
         OR presence_for_starts_at IS NOT starts_at
       )
     ORDER BY starts_at, id`,
    tenantId,
    now,
  )
  const changed: string[] = []
  for (const row of rows) {
    const moved = row.presence_for_starts_at != null && row.presence_for_starts_at !== row.starts_at
    if (
      !moved
      && row.presence_state === 'skipped'
      && !REPLANNABLE_SKIPS.has(row.presence_skip_reason ?? '')
    ) {
      continue
    }
    // Remarcado: o descanso conta a partir da remarcação.
    const bookedAt = moved
      ? (row.updated_at ?? now)
      : (row.presence_booked_at ?? row.created_at)

    let state: 'scheduled' | 'skipped'
    let skipReason: PresenceSkipReason | null = null
    let askAt: number | null = null
    const plan = planPresenceAsk({
      startsAt: row.starts_at,
      bookedAt,
      cancelWindowMinutes: settings.cancelWindowMinutes,
      responseMinutes: settings.responseMinutes,
      timezone: settings.timezone,
    })
    if (!settings.enabled) {
      state = 'skipped'
      skipReason = 'disabled'
    } else if (!row.conversation_id) {
      state = 'skipped'
      skipReason = 'no_conversation'
    } else if (contactBlocked(db, tenantId, row.contact_id)) {
      state = 'skipped'
      skipReason = 'blocked'
    } else if (row.conversation_id && isStopRequested(db, tenantId, row.conversation_id)) {
      state = 'skipped'
      skipReason = 'stop_requested'
    } else if (plan.askAt == null) {
      state = 'skipped'
      skipReason = plan.skipReason ?? 'recent'
    } else {
      state = 'scheduled'
      askAt = plan.askAt
    }

    const same =
      !moved
      && row.presence_state === state
      && (row.presence_skip_reason ?? null) === skipReason
      && (row.presence_ask_at ?? null) === askAt
      && row.presence_deadline_at === plan.deadlineAt
      && row.presence_for_starts_at === row.starts_at
      && row.presence_booked_at === bookedAt
    if (same) continue

    db.run(
      `UPDATE appointments SET
         presence_state = ?, presence_skip_reason = ?, presence_for_starts_at = ?,
         presence_booked_at = ?, presence_ask_at = ?, presence_deadline_at = ?,
         presence_asked_at = NULL, presence_message_id = NULL,
         presence_answered_at = NULL, presence_confirmed_by = NULL
       WHERE tenant_id = ? AND id = ?`,
      state,
      skipReason,
      row.starts_at,
      bookedAt,
      askAt,
      plan.deadlineAt,
      tenantId,
      row.id,
    )
    changed.push(row.id)
  }
  return changed
}

/** Próximo instante em que o alarme precisa de acordar por causa da presença. */
export function nextPresenceWakeAt(db: ClinicDb, tenantId: string, nowMs: number): number | null {
  const row = db.get<{ t: number | null }>(
    `SELECT MIN(t) AS t FROM (
       SELECT presence_ask_at AS t FROM appointments
        WHERE tenant_id = ? AND status = 'confirmed' AND starts_at > ?
          AND presence_state = 'scheduled' AND presence_ask_at IS NOT NULL
       UNION ALL
       SELECT presence_deadline_at AS t FROM appointments
        WHERE tenant_id = ? AND status = 'confirmed' AND starts_at > ?
          AND presence_state = 'asked' AND presence_deadline_at IS NOT NULL
     )`,
    tenantId,
    nowMs,
    tenantId,
    nowMs,
  )
  return row?.t ?? null
}

/* ------------------------------------------------------------------ */
/* Envio                                                               */
/* ------------------------------------------------------------------ */

export function presenceButtonId(appointmentId: string, action: 'yes' | 'change'): string {
  return `rsvp:${appointmentId}:${action}`
}

/**
 * Textos dos botões que já saíram em alguma versão do modelo (DEC-311), pela posição:
 * o primeiro é «sim», o segundo é «remarcar ou cancelar». Só para cliques sem payload.
 */
function presenceButtonTitlesByAction(): Map<string, 'yes' | 'change'> {
  const titles = new Map<string, 'yes' | 'change'>([
    [PRESENCE_BUTTONS.yes.title, 'yes'],
    [PRESENCE_BUTTONS.change.title, 'change'],
  ])
  const entry = SYNTHETIC_WHATSAPP_TEMPLATES.find(
    (t) => t.name === PRESENCE_TEMPLATE_NAME && t.language === PRESENCE_TEMPLATE_LANGUAGE,
  )
  if (!entry) return titles
  for (const v of whatsappTemplateVersions(entry)) {
    const [yes, change] = v.quickReplies
    if (yes && !titles.has(yes)) titles.set(yes, 'yes')
    if (change && !titles.has(change)) titles.set(change, 'change')
  }
  return titles
}

/**
 * Botão da pergunta. A mensagem com botões e o modelo aprovado levam o payload
 * `rsvp:{id}:{ação}`, por isso o texto do botão pode mudar numa versão nova do modelo
 * (DEC-311). Sem payload (modelo enviado antes de o levar), reconhece o texto de qualquer
 * versão pela posição do botão, e o compromisso vem da conversa.
 */
export function parsePresenceButtonId(
  raw: string,
): { appointmentId: string | null; action: 'yes' | 'change' } | null {
  const text = raw.trim()
  const m = /^rsvp:([^:]+):(yes|change)$/.exec(text)
  if (m) return { appointmentId: m[1]!, action: m[2] as 'yes' | 'change' }
  const action = presenceButtonTitlesByAction().get(text)
  return action ? { appointmentId: null, action } : null
}

type AskRow = {
  id: string
  service_id: string
  professional_id: string
  starts_at: number
  conversation_id: string | null
  contact_label: string | null
  presence_deadline_at: number | null
}

function describeAppointment(db: ClinicDb, tenantId: string, row: AskRow, clock: Clock) {
  const svc = getService(db, tenantId, row.service_id)
  const pro = getResource(db, tenantId, row.professional_id, clock)
  return {
    service: zoneLabel(
      svc?.name ?? 'Seu horário',
      readZoneSnapshots(db, tenantId, 'appointment', row.id),
    ),
    professional: pro?.name ?? null,
    firstName: clientWebFirstName(row.contact_label),
  }
}

/** Texto da pergunta dentro da janela de 24 h. `deadlineAt` null = prazo já passou. */
export function presenceAskBody(input: {
  firstName: string | null
  clinicName: string | null
  service: string
  professional: string | null
  when: string
  deadline: string | null
  keepsSignal: boolean
}): string {
  const hello = input.firstName ? `Oi, ${input.firstName}!` : 'Oi!'
  const where = input.clinicName ? ` na ${input.clinicName}` : ''
  const lines = [
    `${hello} Seu horário${where} está chegando.`,
    '',
    `*${input.service}*`,
    input.when,
  ]
  if (input.professional) lines.push(`com ${input.professional}`)
  lines.push('', 'Você confirma presença?')
  if (input.deadline) {
    lines.push(
      '',
      input.keepsSignal
        ? `Para remarcar ou cancelar sem perder o sinal, faça isso até ${input.deadline}.`
        : `Se precisar remarcar ou cancelar, faça isso até ${input.deadline}.`,
    )
  }
  return lines.join('\n')
}

/**
 * DEC-310: o modelo da presença está aprovado nesta clínica. Só o estado gravado decide (lido
 * da Meta, ou o catálogo do modo sintético); quem cria as linhas é a reconciliação do catálogo
 * (`reconcileWhatsappTemplateCatalog`), nunca este envio.
 */
function presenceTemplateApproved(db: ClinicDb, tenantId: string): boolean {
  return isWhatsappTemplateApproved(db, tenantId, PRESENCE_TEMPLATE_NAME, PRESENCE_TEMPLATE_LANGUAGE)
}

type SendAskResult =
  | { ok: true; messageId: string; outbox: OutboxRow[] }
  | { ok: false; reason: PresenceSkipReason }

function sendPresenceAsk(
  db: ClinicDb,
  tenantId: string,
  row: AskRow,
  opts: { clinicName: string | null; clientRequestId: string; settings: PresenceSettings },
  clock: Clock,
): SendAskResult {
  if (!row.conversation_id) return { ok: false, reason: 'no_conversation' }
  const now = clock.nowMs()
  const { settings } = opts
  const info = describeAppointment(db, tenantId, row, clock)
  const when = formatBookedWhenAt(settings.timezone, row.starts_at)
  const deadlineAt = row.presence_deadline_at
  const deadline =
    deadlineAt != null && deadlineAt > now ? formatBookedWhenAt(settings.timezone, deadlineAt) : null
  const caller = workerCaller(tenantId, PRESENCE_ACTOR)
  const window = messagingWindowForConversation(db, tenantId, row.conversation_id, now)

  try {
    if (window.open) {
      const sent = sendOutboundMessageOp(
        db,
        caller,
        {
          conversationId: row.conversation_id,
          body: presenceAskBody({
            firstName: info.firstName,
            clinicName: opts.clinicName,
            service: info.service,
            professional: info.professional,
            when,
            deadline,
            keepsSignal: settings.cancelWindowSource === 'signal',
          }),
          interactive: {
            buttons: [
              { id: presenceButtonId(row.id, 'yes'), title: PRESENCE_BUTTONS.yes.title },
              { id: presenceButtonId(row.id, 'change'), title: PRESENCE_BUTTONS.change.title },
            ],
          },
          omitHumanTeamAugment: true,
          clientRequestId: opts.clientRequestId,
          authorClerkUserId: PRESENCE_ACTOR,
          authorDisplayName: PRESENCE_ACTOR_DISPLAY,
        },
        clock,
      )
      return { ok: true, messageId: sent.value.message.id, outbox: sent.outbox }
    }
    if (!presenceTemplateApproved(db, tenantId)) return { ok: false, reason: 'no_template' }
    // O modelo diz sempre «faça isso até {{prazo}}» e não pode omitir a frase como o texto
    // livre. Com o prazo já passado (pergunta reaberta pela equipe) a resposta vale até ao
    // início do horário (`setPresenceByTeamOp`), e é essa a hora que o modelo diz.
    const templateDeadline = deadline ?? when
    const sent = sendOutboundMessageOp(
      db,
      caller,
      {
        conversationId: row.conversation_id,
        template: {
          name: PRESENCE_TEMPLATE_NAME,
          language: PRESENCE_TEMPLATE_LANGUAGE,
          params: {
            nome_contato: info.firstName ?? 'tudo bem',
            nome_clinica: opts.clinicName ?? 'clínica',
            servico: info.service,
            data_hora: when,
            prazo: templateDeadline,
          },
          // O clique devolve o payload e não depende do texto do botão (DEC-311): a ordem é a
          // dos botões do modelo, «sim» primeiro.
          quickReplyPayloads: [presenceButtonId(row.id, 'yes'), presenceButtonId(row.id, 'change')],
        },
        clientRequestId: opts.clientRequestId,
        authorClerkUserId: PRESENCE_ACTOR,
        authorDisplayName: PRESENCE_ACTOR_DISPLAY,
      },
      clock,
    )
    return { ok: true, messageId: sent.value.message.id, outbox: sent.outbox }
  } catch (err) {
    const code = err instanceof ValidationError ? err.code : ''
    if (code === 'contact_blocked') return { ok: false, reason: 'blocked' }
    if (code.startsWith('template_')) return { ok: false, reason: 'no_template' }
    return { ok: false, reason: 'send_failed' }
  }
}

export type PresenceSweepResult = {
  outbox: OutboxRow[]
  /** Compromissos cujo estado de presença mudou (para avisar a agenda). */
  changed: string[]
}

/**
 * Chamado pelo alarme: refaz planos, envia as perguntas vencidas e marca «Sem resposta»
 * quando o prazo passa. Nunca cancela nem altera o horário.
 */
export function sweepPresence(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
  deps: { clinicName: string | null },
): PresenceSweepResult {
  assertClinicSchemaReady(db)
  const changed = new Set(syncPresencePlans(db, tenantId, clock))
  const outbox: OutboxRow[] = []
  const now = clock.nowMs()
  const settings = getPresenceSettings(db, tenantId, clock)

  const due = db.all<AskRow & { presence_ask_at: number }>(
    `SELECT id, service_id, professional_id, starts_at, conversation_id, contact_label,
            presence_deadline_at, presence_ask_at
     FROM appointments
     WHERE tenant_id = ? AND status = 'confirmed' AND starts_at > ?
       AND presence_state = 'scheduled' AND presence_ask_at <= ?
     ORDER BY presence_ask_at, id
     LIMIT 25`,
    tenantId,
    now,
    now,
  )
  for (const row of due) {
    const latest = (row.presence_deadline_at ?? row.starts_at) - PRESENCE_MIN_RESPONSE_MS
    const result: SendAskResult =
      now > latest
        ? { ok: false, reason: 'late' }
        : sendPresenceAsk(
            db,
            tenantId,
            row,
            {
              clinicName: deps.clinicName,
              clientRequestId: `presence.ask:${row.id}:${row.starts_at}`,
              settings,
            },
            clock,
          )
    if (result.ok) {
      db.run(
        `UPDATE appointments
           SET presence_state = 'asked', presence_asked_at = ?, presence_message_id = ?
         WHERE tenant_id = ? AND id = ? AND presence_state = 'scheduled'`,
        now,
        result.messageId,
        tenantId,
        row.id,
      )
      outbox.push(...result.outbox)
    } else {
      db.run(
        `UPDATE appointments SET presence_state = 'skipped', presence_skip_reason = ?
         WHERE tenant_id = ? AND id = ? AND presence_state = 'scheduled'`,
        result.reason,
        tenantId,
        row.id,
      )
    }
    writeOperationalAudit(
      db,
      {
        tenantId,
        actor: PRESENCE_ACTOR,
        action: result.ok ? 'presence.asked' : 'presence.skipped',
        objectType: 'appointment',
        objectId: row.id,
        detail: result.ok ? { messageId: result.messageId } : { reason: result.reason },
      },
      clock,
    )
    changed.add(row.id)
  }

  const expired = db.all<{ id: string }>(
    `SELECT id FROM appointments
     WHERE tenant_id = ? AND status = 'confirmed' AND starts_at > ?
       AND presence_state = 'asked' AND presence_deadline_at <= ?`,
    tenantId,
    now,
    now,
  )
  for (const row of expired) {
    db.run(
      `UPDATE appointments SET presence_state = 'no_reply'
       WHERE tenant_id = ? AND id = ? AND presence_state = 'asked'`,
      tenantId,
      row.id,
    )
    writeOperationalAudit(
      db,
      {
        tenantId,
        actor: PRESENCE_ACTOR,
        action: 'presence.no_reply',
        objectType: 'appointment',
        objectId: row.id,
      },
      clock,
    )
    changed.add(row.id)
  }

  return { outbox, changed: [...changed] }
}

/* ------------------------------------------------------------------ */
/* Resposta da cliente                                                 */
/* ------------------------------------------------------------------ */

export type PresenceButtonResult =
  | { handled: false; reason: 'not_presence_button' }
  | {
      handled: true
      /** `change` = quem trata o clique envia o link da página (remarcar ou cancelar). */
      action: 'confirmed' | 'change'
      appointmentId: string | null
      outbox: OutboxRow[]
    }

type ClickRow = {
  id: string
  starts_at: number
  status: string
  presence_state: string | null
  contact_label: string | null
}

function resolveClickedAppointment(
  db: ClinicDb,
  tenantId: string,
  conversationId: string,
  appointmentId: string | null,
  nowMs: number,
): ClickRow | null {
  const cols = `id, starts_at, status, presence_state, contact_label`
  if (appointmentId) {
    return (
      db.get<ClickRow>(
        `SELECT ${cols} FROM appointments
         WHERE tenant_id = ? AND id = ? AND conversation_id = ?`,
        tenantId,
        appointmentId,
        conversationId,
      ) ?? null
    )
  }
  return (
    db.get<ClickRow>(
      `SELECT ${cols} FROM appointments
       WHERE tenant_id = ? AND conversation_id = ? AND status = 'confirmed' AND starts_at > ?
         AND presence_state IN ('asked', 'no_reply')
       ORDER BY starts_at, id LIMIT 1`,
      tenantId,
      conversationId,
      nowMs,
    ) ?? null
  )
}

/**
 * Clique num botão da pergunta. «Confirmo presença» grava a resposta e agradece; nunca marca,
 * remarca nem cancela. Compromisso já cancelado ou passado → devolve `change` (link da página).
 */
export function handlePresenceButtonClick(
  db: ClinicDb,
  input: {
    tenantId: string
    conversationId: string
    buttonId: string
    providerEventKey?: string | null
  },
  clock: Clock,
): PresenceButtonResult {
  assertClinicSchemaReady(db)
  const parsed = parsePresenceButtonId(input.buttonId)
  if (!parsed) return { handled: false, reason: 'not_presence_button' }
  const caller = workerCaller(input.tenantId, PRESENCE_ACTOR)
  bindOrAssertTenant(db, caller, clock)
  const now = clock.nowMs()
  const apt = resolveClickedAppointment(
    db,
    input.tenantId,
    input.conversationId,
    parsed.appointmentId,
    now,
  )
  const live = apt != null && apt.status === 'confirmed' && apt.starts_at > now
  if (parsed.action === 'change' || !live) {
    return { handled: true, action: 'change', appointmentId: live ? apt.id : null, outbox: [] }
  }

  if (apt.presence_state !== 'confirmed') {
    db.run(
      `UPDATE appointments
         SET presence_state = 'confirmed', presence_answered_at = ?, presence_confirmed_by = 'client',
             presence_for_starts_at = starts_at
       WHERE tenant_id = ? AND id = ?`,
      now,
      input.tenantId,
      apt.id,
    )
    writeOperationalAudit(
      db,
      {
        tenantId: input.tenantId,
        actor: 'contact:whatsapp',
        action: 'presence.confirmed',
        objectType: 'appointment',
        objectId: apt.id,
        detail: { by: 'client' },
      },
      clock,
    )
  }
  const settings = getPresenceSettings(db, input.tenantId, clock)
  const firstName = clientWebFirstName(apt.contact_label)
  const when = formatBookedWhenAt(settings.timezone, apt.starts_at)
  const outbox: OutboxRow[] = []
  try {
    const sent = sendOutboundMessageOp(
      db,
      caller,
      {
        conversationId: input.conversationId,
        body: `Presença confirmada. Até ${when}${firstName ? `, ${firstName}` : ''}!`,
        omitHumanTeamAugment: true,
        clientRequestId: `presence.thanks:${apt.id}:${input.providerEventKey ?? apt.starts_at}`,
        authorClerkUserId: PRESENCE_ACTOR,
        authorDisplayName: PRESENCE_ACTOR_DISPLAY,
      },
      clock,
    )
    outbox.push(...sent.outbox)
  } catch {
    /* a resposta já ficou gravada; o agradecimento é best-effort */
  }
  return { handled: true, action: 'confirmed', appointmentId: apt.id, outbox }
}

/* ------------------------------------------------------------------ */
/* Ações da equipe                                                     */
/* ------------------------------------------------------------------ */

export type TeamPresenceInput = {
  appointmentId: string
  /** `confirm` = ela confirmou por outro meio; `reask` = perguntar de novo agora. */
  action: 'confirm' | 'reask'
}

export type TeamPresenceResult = {
  appointmentId: string
  presence: PresenceView | null
  outbox: OutboxRow[]
}

export function setPresenceByTeamOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: TeamPresenceInput,
  clock: Clock,
  deps: { clinicName: string | null } = { clinicName: null },
): TeamPresenceResult {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  if (input.action !== 'confirm' && input.action !== 'reask') {
    throw new ValidationError('invalid_presence_action', 'Ação de presença inválida')
  }
  const now = clock.nowMs()
  const row = db.get<AskRow & { status: string }>(
    `SELECT id, service_id, professional_id, starts_at, conversation_id, contact_label,
            presence_deadline_at, status
     FROM appointments WHERE tenant_id = ? AND id = ?`,
    meta.tenantId,
    input.appointmentId,
  )
  if (!row) throw new NotFoundError('appointment_not_found', `compromisso ${input.appointmentId}`)
  if (row.status !== 'confirmed' || row.starts_at <= now) {
    throw new ConflictError(
      'presence_not_applicable',
      'Só dá para registar presença em horário futuro confirmado',
    )
  }
  const actor = caller.actorId ?? PRESENCE_ACTOR
  const outbox: OutboxRow[] = []

  if (input.action === 'confirm') {
    db.run(
      `UPDATE appointments
         SET presence_state = 'confirmed', presence_skip_reason = NULL,
             presence_answered_at = ?, presence_confirmed_by = 'team',
             presence_for_starts_at = starts_at
       WHERE tenant_id = ? AND id = ?`,
      now,
      meta.tenantId,
      row.id,
    )
  } else {
    const settings = getPresenceSettings(db, meta.tenantId, clock)
    const sent = sendPresenceAsk(
      db,
      meta.tenantId,
      row,
      {
        clinicName: deps.clinicName,
        clientRequestId: `presence.reask:${row.id}:${now}`,
        settings,
      },
      clock,
    )
    if (!sent.ok) {
      throw new ConflictError(
        'presence_send_refused',
        sent.reason === 'no_conversation'
          ? 'Este horário não tem conversa de WhatsApp'
          : sent.reason === 'blocked'
            ? 'Este contato está bloqueado'
            : 'Não foi possível enviar a pergunta agora',
        { reason: sent.reason },
      )
    }
    // Prazo já passado: a resposta vale até ao início do horário.
    const deadline =
      row.presence_deadline_at != null && row.presence_deadline_at > now
        ? row.presence_deadline_at
        : row.starts_at
    db.run(
      `UPDATE appointments
         SET presence_state = 'asked', presence_skip_reason = NULL, presence_asked_at = ?,
             presence_message_id = ?, presence_deadline_at = ?, presence_answered_at = NULL,
             presence_confirmed_by = NULL, presence_for_starts_at = starts_at
       WHERE tenant_id = ? AND id = ?`,
      now,
      sent.messageId,
      deadline,
      meta.tenantId,
      row.id,
    )
    outbox.push(...sent.outbox)
  }
  writeOperationalAudit(
    db,
    {
      tenantId: meta.tenantId,
      actor,
      action: input.action === 'confirm' ? 'presence.confirmed' : 'presence.reasked',
      objectType: 'appointment',
      objectId: row.id,
      detail: { by: 'team' },
    },
    clock,
  )
  return {
    appointmentId: row.id,
    presence: loadPresenceView(db, meta.tenantId, row.id),
    outbox,
  }
}
