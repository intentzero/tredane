import type { Clock } from '../../db/clock'
import { writeOperationalAudit } from '../audit'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'
import { createResourceBlock, deleteResourceBlock } from './blocks'
import { computeConfigReadiness } from './readiness'
import {
  getResource,
  setResourceActive,
  upsertResource,
  servicesLeftWithoutCategoryResource,
} from './resources'
import { deleteService, setServiceActive, upsertService, getService } from './services'
import { replaceCombos } from './combos'
import { replaceZones } from './zones'
import {
  acceptUnmatchedTerm,
  dismissUnmatchedTerm,
  listUnmatchedTermSuggestions,
  type UnmatchedTermSuggestion,
} from './unmatched-terms'
import {
  deleteKnowledgeCategory,
  deleteKnowledgeEntry,
  listKnowledgeCategories,
  listKnowledgeEntries,
  upsertKnowledgeCategory,
  upsertKnowledgeEntry,
  type KnowledgeCategory,
  type KnowledgeEntry,
  type KnowledgeEntryStatus,
  type UpsertKnowledgeEntryInput,
} from './knowledge'
import { NotFoundError, ValidationError } from '../errors'
import {
  exportClinicCatalog,
  hasAnyCatalogScope,
  importClinicCatalog,
  parseCatalogTransferDocument,
  type CatalogImportResult,
  type CatalogTransferDocument,
  type CatalogTransferScopes,
} from './catalog-transfer'
import { listOverCapacitySlots } from '../scheduling/occupancy'
import {
  buildAbuseLimitsView,
  updateClinicAbuseLimits,
  type AbuseLimitsView,
} from './abuse-limits-settings'
import {
  ensureClinicSettings,
  setClinicAiAssistEnabled,
  setClinicAiProfile,
  updateClinicTimezone,
} from './settings'
import { setWeeklyWindows } from './availability'
import { setDateHours, type SetDateHoursInput, type SetDateHoursResult } from './date-hours'
import { loadConfigSnapshot } from './snapshot'
import { reviewClinicServices } from './service-review'
import { abuseLimitsFromEnv, type AbuseLimits } from '../ai/abuse-limits'
import type {
  ConfigReadiness,
  ConfigSnapshot,
  CreateBlockInput,
  CreateBlockResult,
  ResourceRow,
  ServiceComboInput,
  ServiceComboRow,
  ServiceRow,
  ServiceZoneInput,
  ServiceZoneRow,
  SetWeeklyWindowsInput,
  UpdateAbuseLimitsInput,
  UpsertResourceInput,
  UpsertServiceInput,
  WeeklyWindowRow,
} from './types'

function prepare(db: ClinicDb, caller: ClinicCaller, clock: Clock) {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  ensureClinicSettings(db, meta.tenantId, clock)
  return meta
}

export function reviewClinicServicesOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
) {
  const meta = prepare(db, caller, clock)
  return reviewClinicServices(db, meta.tenantId, clock)
}

export function getConfigSnapshotOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
): ConfigSnapshot {
  const meta = prepare(db, caller, clock)
  return loadConfigSnapshot(db, meta.tenantId, clock)
}

export function getReadinessOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
): ConfigReadiness {
  const meta = prepare(db, caller, clock)
  return computeConfigReadiness(db, meta.tenantId, clock)
}

export function updateTimezoneOp(
  db: ClinicDb,
  caller: ClinicCaller,
  timezone: string,
  clock: Clock,
) {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const settings = updateClinicTimezone(db, meta.tenantId, timezone, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: 'config.timezone_updated',
        objectType: 'clinic_settings',
        objectId: '1',
        detail: { timezone: settings.timezone },
      },
      clock,
    )
    return settings
  })
}

export function upsertServiceOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: UpsertServiceInput,
  clock: Clock,
): ServiceRow {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const row = upsertService(db, meta.tenantId, input, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: input.id ? 'config.service_updated' : 'config.service_created',
        objectType: 'service',
        objectId: row.id,
        detail: { name: row.name, active: row.active },
      },
      clock,
    )
    return row
  })
}

export function replaceServiceZonesOp(
  db: ClinicDb,
  caller: ClinicCaller,
  serviceId: string,
  zones: ServiceZoneInput[],
  clock: Clock,
): ServiceZoneRow[] {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const service = getService(db, meta.tenantId, serviceId)
    if (!service) {
      throw new NotFoundError('service_not_found', `serviço ${serviceId} não encontrado`)
    }
    const rows = replaceZones(db, meta.tenantId, service, zones, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: 'config.service_zones_updated',
        objectType: 'service',
        objectId: service.id,
        detail: { count: rows.length },
      },
      clock,
    )
    return rows
  })
}

export function replaceServiceCombosOp(
  db: ClinicDb,
  caller: ClinicCaller,
  serviceId: string,
  combos: ServiceComboInput[],
  clock: Clock,
): ServiceComboRow[] {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const service = getService(db, meta.tenantId, serviceId)
    if (!service) {
      throw new NotFoundError('service_not_found', `serviço ${serviceId} não encontrado`)
    }
    const rows = replaceCombos(db, meta.tenantId, service.id, combos, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: 'config.service_combos_updated',
        objectType: 'service',
        objectId: service.id,
        detail: { count: rows.length },
      },
      clock,
    )
    return rows
  })
}

export function deleteServiceOp(
  db: ClinicDb,
  caller: ClinicCaller,
  serviceId: string,
  clock: Clock,
): { ok: true; id: string } {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const row = deleteService(db, meta.tenantId, serviceId)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: 'config.service_deleted',
        objectType: 'service',
        objectId: row.id,
        detail: { name: row.name },
      },
      clock,
    )
    return { ok: true as const, id: row.id }
  })
}

export function setServiceActiveOp(
  db: ClinicDb,
  caller: ClinicCaller,
  serviceId: string,
  active: boolean,
  clock: Clock,
): ServiceRow {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const row = setServiceActive(db, meta.tenantId, serviceId, active, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: active ? 'config.service_activated' : 'config.service_deactivated',
        objectType: 'service',
        objectId: row.id,
        detail: { active: row.active },
      },
      clock,
    )
    return row
  })
}

export function upsertResourceOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: UpsertResourceInput,
  clock: Clock,
): ResourceRow & {
  servicesWithoutResource?: string[]
  overCapacity?: Array<{ startsAt: number; endsAt: number; count: number }>
} {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const before = input.id ? getResource(db, meta.tenantId, input.id, clock) : null
    const row = upsertResource(db, meta.tenantId, input, clock)
    // Card t1892s7600 (Q7): reduzir a capacidade abaixo do já marcado é
    // permitido; nada é apagado e a resposta lista os horários acima do limite.
    let overCapacity: Array<{ startsAt: number; endsAt: number; count: number }> | undefined
    if (before && row.kind === 'room' && row.capacity < before.capacity) {
      overCapacity = listOverCapacitySlots(db, meta.tenantId, row.id, row.capacity, clock.nowMs())
    }
    let servicesWithoutResource: string[] | undefined
    if (row.active === false && row.category) {
      servicesWithoutResource = servicesLeftWithoutCategoryResource()
    }
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: input.id ? 'config.resource_updated' : 'config.resource_created',
        objectType: 'resource',
        objectId: row.id,
        detail: {
          kind: row.kind,
          name: row.name,
          active: row.active,
          futureAppointmentCount: row.futureAppointmentCount,
          servicesWithoutResource,
          capacity: row.capacity,
          overCapacityCount: overCapacity?.length,
        },
      },
      clock,
    )
    return { ...row, servicesWithoutResource, overCapacity }
  })
}

export function setResourceActiveOp(
  db: ClinicDb,
  caller: ClinicCaller,
  resourceId: string,
  active: boolean,
  clock: Clock,
): ResourceRow & { servicesWithoutResource?: string[] } {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const row = setResourceActive(db, meta.tenantId, resourceId, active, clock)
    let servicesWithoutResource: string[] | undefined
    if (!active && row.category) {
      servicesWithoutResource = servicesLeftWithoutCategoryResource()
    }
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: active ? 'config.resource_activated' : 'config.resource_deactivated',
        objectType: 'resource',
        objectId: row.id,
        detail: {
          active: row.active,
          futureAppointmentCount: row.futureAppointmentCount,
          servicesWithoutResource,
        },
      },
      clock,
    )
    return { ...row, servicesWithoutResource }
  })
}

export function setWeeklyWindowsOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: SetWeeklyWindowsInput,
  clock: Clock,
): WeeklyWindowRow[] {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const windows = setWeeklyWindows(db, meta.tenantId, input, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: 'config.weekly_updated',
        objectType: 'resource',
        objectId: input.resourceId,
        detail: { windowCount: windows.length },
      },
      clock,
    )
    return windows
  })
}

/** DEC-361: horário diferente numa data. Só audita o que grava; `dryRun` só pré-visualiza. */
export function setDateHoursOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: SetDateHoursInput,
  clock: Clock,
): SetDateHoursResult {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const result = setDateHours(db, meta.tenantId, input, clock)
    if (result.saved) {
      writeOperationalAudit(
        db,
        {
          tenantId: meta.tenantId,
          actor: caller.actorId ?? caller.kind,
          action: 'config.date_hours_updated',
          objectType: 'resource',
          objectId: input.resourceId,
          detail: {
            civilDate: input.civilDate,
            windowCount: result.windows.length,
            appointmentsOutside: result.appointmentsOutside.length,
          },
        },
        clock,
      )
    }
    return result
  })
}

export function createBlockOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: CreateBlockInput,
  clock: Clock,
): CreateBlockResult {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const result = createResourceBlock(db, meta.tenantId, input, clock)
    if (result.created && result.block) {
      writeOperationalAudit(
        db,
        {
          tenantId: meta.tenantId,
          actor: caller.actorId ?? caller.kind,
          action: 'config.block_created',
          objectType: 'resource_block',
          objectId: result.block.id,
          detail: {
            resourceId: result.block.resourceId,
            affectedCount: result.affectedAppointments.length,
            reason: result.block.reason,
          },
        },
        clock,
      )
    }
    return result
  })
}

export function deleteBlockOp(
  db: ClinicDb,
  caller: ClinicCaller,
  blockId: string,
  clock: Clock,
): { ok: true } {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    deleteResourceBlock(db, meta.tenantId, blockId)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: 'config.block_deleted',
        objectType: 'resource_block',
        objectId: blockId,
        detail: {},
      },
      clock,
    )
    return { ok: true as const }
  })
}

export function setAiAssistEnabledOp(
  db: ClinicDb,
  caller: ClinicCaller,
  enabled: boolean,
  clock: Clock,
) {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const settings = setClinicAiAssistEnabled(db, meta.tenantId, enabled, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: enabled ? 'config.ai_assist_enabled' : 'config.ai_assist_disabled',
        objectType: 'clinic_settings',
        objectId: '1',
        detail: { aiAssistEnabled: settings.aiAssistEnabled },
      },
      clock,
    )
    return settings
  })
}

export function setAiProfileOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: {
    googleBusinessUrl?: string | null
    reschedulePolicy?: string | null
  },
  clock: Clock,
) {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const settings = setClinicAiProfile(db, meta.tenantId, input, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: 'config.ai_profile_updated',
        objectType: 'clinic_settings',
        objectId: '1',
        detail: {
          googleBusinessUrl: settings.googleBusinessUrl || null,
          reschedulePolicy: settings.reschedulePolicy || null,
        },
      },
      clock,
    )
    return settings
  })
}

export function getAbuseLimitsOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  platform: AbuseLimits = abuseLimitsFromEnv({}),
  env: Record<string, string | undefined> = {},
): AbuseLimitsView {
  const meta = prepare(db, caller, clock)
  const settings = ensureClinicSettings(db, meta.tenantId, clock)
  return buildAbuseLimitsView(settings, platform, env)
}

export function updateAbuseLimitsOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: UpdateAbuseLimitsInput,
  clock: Clock,
  platform: AbuseLimits = abuseLimitsFromEnv({}),
  env: Record<string, string | undefined> = {},
): AbuseLimitsView {
  const meta = prepare(db, caller, clock)
  return db.transactionSync(() => {
    const before = clinicAbuseSnapshot(ensureClinicSettings(db, meta.tenantId, clock))
    const settings = updateClinicAbuseLimits(db, meta.tenantId, input, clock, platform, env)
    const after = clinicAbuseSnapshot(settings)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: 'config.abuse_limits_updated',
        objectType: 'clinic_settings',
        objectId: '1',
        detail: { before, after },
      },
      clock,
    )
    return buildAbuseLimitsView(settings, platform, env)
  })
}

function clinicAbuseSnapshot(settings: ReturnType<typeof ensureClinicSettings>) {
  return {
    enabled: settings.abuseLimitsEnabled,
    autoBookPaused: settings.autoBookPaused,
    windowHours: settings.abuseWindowHours,
    autoDraftsPerContact: settings.abuseAutoDraftsPerContact,
    futureAppointmentsPerContact: settings.abuseFutureAppointmentsPerContact,
    pendingPixPerContact: settings.abusePendingPixPerContact,
    pendingProposalsPerContact: settings.abusePendingProposalsPerContact,
    proposalsPerContact: settings.abuseProposalsPerContact,
    proposalsPerClinic: settings.abuseProposalsPerClinic,
  }
}

/** DEC-141: sugestões de sinónimo a partir de termos não reconhecidos (só leitura). */
export function listUnmatchedTermsOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
): UnmatchedTermSuggestion[] {
  const meta = prepare(db, caller, clock)
  // clock: A+B pode auto-Descartar ruído legado na listagem (sem auto-Gravar).
  return listUnmatchedTermSuggestions(db, meta.tenantId, clock)
}

/** DEC-141 / DEC-042: a owner grava o termo como sinónimo do serviço escolhido. */
export function acceptUnmatchedTermOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { id: string; serviceId: string },
  clock: Clock,
): ServiceRow {
  const meta = prepare(db, caller, clock)
  const actor = caller.actorId ?? caller.kind
  return db.transactionSync(() => {
    const out = acceptUnmatchedTerm(db, meta.tenantId, { ...input, actor }, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor,
        action: 'config.synonym_suggestion_accepted',
        objectType: 'service',
        objectId: out.service.id,
        detail: { termId: input.id, synonym: out.term },
      },
      clock,
    )
    return out.service
  })
}

/** DEC-141: a owner descarta a sugestão. */
export function dismissUnmatchedTermOp(
  db: ClinicDb,
  caller: ClinicCaller,
  id: string,
  clock: Clock,
): { ok: true; id: string } {
  const meta = prepare(db, caller, clock)
  const actor = caller.actorId ?? caller.kind
  return db.transactionSync(() => {
    dismissUnmatchedTerm(db, meta.tenantId, { id, actor }, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor,
        action: 'config.synonym_suggestion_dismissed',
        objectType: 'unmatched_term',
        objectId: id,
        detail: {},
      },
      clock,
    )
    return { ok: true as const, id }
  })
}

/** DEC-185: FAQ / conhecimento — listagens (owner). */
export function listKnowledgeCategoriesOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
): KnowledgeCategory[] {
  const meta = prepare(db, caller, clock)
  return listKnowledgeCategories(db, meta.tenantId)
}

export function listKnowledgeEntriesOp(
  db: ClinicDb,
  caller: ClinicCaller,
  clock: Clock,
  opts?: { status?: KnowledgeEntryStatus },
): KnowledgeEntry[] {
  const meta = prepare(db, caller, clock)
  return listKnowledgeEntries(db, meta.tenantId, opts)
}

export function upsertKnowledgeCategoryOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: { id?: string; name: string; sortOrder?: number },
  clock: Clock,
): KnowledgeCategory {
  const meta = prepare(db, caller, clock)
  const actor = caller.actorId ?? caller.kind
  return db.transactionSync(() => {
    const row = upsertKnowledgeCategory(db, meta.tenantId, input, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor,
        action: input.id ? 'config.knowledge_category_updated' : 'config.knowledge_category_created',
        objectType: 'knowledge_category',
        objectId: row.id,
        detail: { name: row.name },
      },
      clock,
    )
    return row
  })
}

export function deleteKnowledgeCategoryOp(
  db: ClinicDb,
  caller: ClinicCaller,
  id: string,
  clock: Clock,
): { ok: true; id: string } {
  const meta = prepare(db, caller, clock)
  const actor = caller.actorId ?? caller.kind
  return db.transactionSync(() => {
    const out = deleteKnowledgeCategory(db, meta.tenantId, id)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor,
        action: 'config.knowledge_category_deleted',
        objectType: 'knowledge_category',
        objectId: id,
        detail: {},
      },
      clock,
    )
    return out
  })
}

export function upsertKnowledgeEntryOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: UpsertKnowledgeEntryInput,
  clock: Clock,
): KnowledgeEntry {
  const meta = prepare(db, caller, clock)
  const actor = caller.actorId ?? caller.kind
  return db.transactionSync(() => {
    const row = upsertKnowledgeEntry(db, meta.tenantId, input, actor, clock)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor,
        action: input.id ? 'config.knowledge_entry_updated' : 'config.knowledge_entry_created',
        objectType: 'knowledge_entry',
        objectId: row.id,
        detail: { status: row.status, categoryId: row.categoryId },
      },
      clock,
    )
    return row
  })
}

export function deleteKnowledgeEntryOp(
  db: ClinicDb,
  caller: ClinicCaller,
  id: string,
  clock: Clock,
): { ok: true; id: string } {
  const meta = prepare(db, caller, clock)
  const actor = caller.actorId ?? caller.kind
  return db.transactionSync(() => {
    const out = deleteKnowledgeEntry(db, meta.tenantId, id)
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor,
        action: 'config.knowledge_entry_deleted',
        objectType: 'knowledge_entry',
        objectId: id,
        detail: {},
      },
      clock,
    )
    return out
  })
}

export function exportClinicCatalogOp(
  db: ClinicDb,
  caller: ClinicCaller,
  scopes: CatalogTransferScopes,
  clock: Clock,
): CatalogTransferDocument {
  const meta = prepare(db, caller, clock)
  return exportClinicCatalog(db, meta.tenantId, scopes, clock)
}

export function importClinicCatalogOp(
  db: ClinicDb,
  caller: ClinicCaller,
  document: unknown,
  clock: Clock,
  opts: { dryRun: boolean; scopes?: CatalogTransferScopes },
): CatalogImportResult {
  const meta = prepare(db, caller, clock)
  const parsed = parseCatalogTransferDocument(document)
  const scopes = opts.scopes ?? parsed.scopes
  if (!hasAnyCatalogScope(scopes)) {
    throw new ValidationError(
      'catalog_transfer_empty_scopes',
      'escolha pelo menos uma parte da configuração para incluir',
    )
  }
  const run = () =>
    importClinicCatalog(db, meta.tenantId, parsed, clock, {
      dryRun: opts.dryRun,
      scopes,
      actor: caller.actorId ?? caller.kind,
    })
  if (opts.dryRun) return run()
  return db.transactionSync(() => {
    const result = run()
    writeOperationalAudit(
      db,
      {
        tenantId: meta.tenantId,
        actor: caller.actorId ?? caller.kind,
        action: 'config.catalog_imported',
        objectType: 'clinic_catalog',
        objectId: meta.tenantId,
        detail: {
          dryRun: false,
          scopes,
          items: result.items.length,
          warnings: result.warnings.length,
          sourceTenantId: parsed.sourceTenantId,
        },
      },
      clock,
    )
    return result
  })
}
