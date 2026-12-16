/**
 * DEC-349 — dados do contato que não vêm das marcações: aniversário (dia e mês, ano opcional),
 * consentimento de ofertas (separado da data), nome de tratamento, foto e pedido de apagar.
 *
 * - Nada disto entra no contexto da IA nem no perfil de comportamento (DEC-281).
 * - A equipe escreve o aniversário e a foto; só a cliente liga ou desliga as ofertas
 *   (a equipe vê, não marca por ela) e escreve o nome de tratamento.
 * - A auditoria regista quem e quando, nunca o valor (a data, o nome, a imagem).
 * - A foto vive no R2 privado (`contact-photo.ts`); aqui só o id opaco, a origem, quem e quando.
 */
import type { Clock } from '../../db/clock'
import { writeOperationalAudit } from '../audit'
import type { ClinicCaller } from '../envelopes'
import { assertValidCaller } from '../envelopes'
import { NotFoundError, ValidationError } from '../errors'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'
import { bindOrAssertTenant } from '../tenant'

export type ContactBirthday = {
  day: number
  month: number
  year: number | null
  source: 'team' | 'client'
  setAt: number
}

export type ContactPhotoSource = 'team' | 'chat' | 'client'

export type ContactPhoto = {
  id: string
  source: ContactPhotoSource
  /** Nome de quem pôs (equipe); `null` quando foi a própria cliente. */
  setByDisplayName: string | null
  setAt: number
}

export type ContactDetails = {
  preferredName: string | null
  birthday: ContactBirthday | null
  /** `null` = nunca respondeu; a caixa começa desmarcada. */
  offers: { accepted: boolean; at: number } | null
  photo: ContactPhoto | null
  dataDeletionRequestedAt: number | null
}

/** Proposto (DEC-349): limite do nome de tratamento. */
export const PREFERRED_NAME_MAX = 40

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/** Dias do mês; sem ano, fevereiro tem 29 (29 de fevereiro é válido sem ano). */
export function daysInBirthdayMonth(month: number, year: number | null): number {
  if (month === 2 && year !== null) return isLeap(year) ? 29 : 28
  return DAYS_IN_MONTH[month - 1] ?? 31
}

export type BirthdayInput = { day: unknown; month: unknown; year?: unknown }

/** Valida dia, mês e ano opcional (1900 até o ano corrente). Lança `ValidationError`. */
export function parseBirthday(
  input: BirthdayInput,
  currentYear: number,
): { day: number; month: number; year: number | null } {
  const { day, month } = input
  const year = input.year ?? null
  if (!Number.isInteger(month) || (month as number) < 1 || (month as number) > 12) {
    throw new ValidationError('invalid_birthday', 'Mês inválido')
  }
  if (year !== null && (!Number.isInteger(year) || (year as number) < 1900 || (year as number) > currentYear)) {
    throw new ValidationError('invalid_birthday', 'Ano inválido')
  }
  const max = daysInBirthdayMonth(month as number, year as number | null)
  if (!Number.isInteger(day) || (day as number) < 1 || (day as number) > max) {
    throw new ValidationError('invalid_birthday', 'Dia inválido')
  }
  return { day: day as number, month: month as number, year: year as number | null }
}

/** Nome de tratamento: espaços aparados, sem controlo, até `PREFERRED_NAME_MAX`. Vazio = `null`. */
export function normalizePreferredName(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new ValidationError('invalid_preferred_name', 'Nome inválido')
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!clean) return null
  if ([...clean].length > PREFERRED_NAME_MAX) {
    throw new ValidationError('invalid_preferred_name', `Até ${PREFERRED_NAME_MAX} caracteres`)
  }
  return clean
}

type DetailsRow = {
  preferred_name: string | null
  birthday_day: number | null
  birthday_month: number | null
  birthday_year: number | null
  birthday_source: 'team' | 'client' | null
  birthday_set_at: number | null
  offers_consent: number | null
  offers_consent_at: number | null
  photo_id: string | null
  photo_source: ContactPhotoSource | null
  photo_set_by_display_name: string | null
  photo_set_at: number | null
  data_deletion_requested_at: number | null
}

export function readContactDetails(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
): ContactDetails | undefined {
  const row = db.get<DetailsRow>(
    `SELECT preferred_name, birthday_day, birthday_month, birthday_year, birthday_source,
            birthday_set_at, offers_consent, offers_consent_at, photo_id, photo_source,
            photo_set_by_display_name, photo_set_at, data_deletion_requested_at
     FROM contacts WHERE tenant_id = ? AND id = ?`,
    tenantId,
    contactId,
  )
  if (!row) return undefined
  return {
    preferredName: row.preferred_name,
    birthday:
      row.birthday_day !== null && row.birthday_month !== null
        ? {
            day: row.birthday_day,
            month: row.birthday_month,
            year: row.birthday_year,
            source: row.birthday_source ?? 'team',
            setAt: row.birthday_set_at ?? 0,
          }
        : null,
    offers:
      row.offers_consent === null ? null : { accepted: row.offers_consent === 1, at: row.offers_consent_at ?? 0 },
    photo:
      row.photo_id
        ? {
            id: row.photo_id,
            source: row.photo_source ?? 'team',
            setByDisplayName: row.photo_set_by_display_name,
            setAt: row.photo_set_at ?? 0,
          }
        : null,
    dataDeletionRequestedAt: row.data_deletion_requested_at,
  }
}

/** Só o id da foto (rota do ficheiro, exclusão do contato). */
export function contactPhotoId(db: ClinicDb, tenantId: string, contactId: string): string | null {
  return (
    db.get<{ photo_id: string | null }>(
      'SELECT photo_id FROM contacts WHERE tenant_id = ? AND id = ?',
      tenantId,
      contactId,
    )?.photo_id ?? null
  )
}

function currentYear(clock: Clock): number {
  return new Date(clock.nowMs()).getUTCFullYear()
}

function assertContact(db: ClinicDb, tenantId: string, contactId: string): void {
  const exists = db.get<{ id: string }>(
    'SELECT id FROM contacts WHERE tenant_id = ? AND id = ?',
    tenantId,
    contactId,
  )
  if (!exists) throw new NotFoundError('contact_not_found', 'Contato não encontrado nesta clínica')
}

function audit(
  db: ClinicDb,
  tenantId: string,
  actor: string,
  action: string,
  contactId: string,
  clock: Clock,
): void {
  // O valor não vai para a auditoria: basta saber quem mexeu e quando.
  writeOperationalAudit(
    db,
    { tenantId, actor, action, objectType: 'contact', objectId: contactId, detail: {} },
    clock,
  )
}

function writeBirthday(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
  birthday: { day: number; month: number; year: number | null } | null,
  source: 'team' | 'client',
  clock: Clock,
): void {
  db.run(
    `UPDATE contacts
     SET birthday_day = ?, birthday_month = ?, birthday_year = ?, birthday_source = ?, birthday_set_at = ?
     WHERE tenant_id = ? AND id = ?`,
    birthday?.day ?? null,
    birthday?.month ?? null,
    birthday?.year ?? null,
    birthday ? source : null,
    birthday ? clock.nowMs() : null,
    tenantId,
    contactId,
  )
}

// ─── Equipe (painel) ──────────────────────────────────────────────────────────

export type SetContactBirthdayInput = {
  contactId: string
  /** `null` apaga a data. */
  birthday: BirthdayInput | null
  actorClerkUserId: string
}

export function setContactBirthdayOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: SetContactBirthdayInput,
  clock: Clock,
): { details: ContactDetails } {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  const birthday = input.birthday === null ? null : parseBirthday(input.birthday, currentYear(clock))
  assertContact(db, meta.tenantId, input.contactId)
  writeBirthday(db, meta.tenantId, input.contactId, birthday, 'team', clock)
  audit(
    db,
    meta.tenantId,
    input.actorClerkUserId,
    birthday ? 'contact.birthday_set' : 'contact.birthday_cleared',
    input.contactId,
    clock,
  )
  return { details: readContactDetails(db, meta.tenantId, input.contactId)! }
}

export type SetContactPhotoInput = {
  contactId: string
  /** Id opaco do novo ficheiro já gravado no R2; `null` remove a foto. */
  photoId: string | null
  source: ContactPhotoSource
  /** `null` quando foi a própria cliente. */
  actorClerkUserId: string | null
  actorDisplayName: string | null
}

/**
 * Grava ou remove a foto. Devolve o id anterior para o Worker apagar o ficheiro do R2
 * depois de gravar (a troca nunca deixa o contato sem a foto que tinha se o envio falhar).
 */
export function setContactPhotoOp(
  db: ClinicDb,
  caller: ClinicCaller,
  input: SetContactPhotoInput,
  clock: Clock,
): { details: ContactDetails; previousPhotoId: string | null } {
  assertClinicSchemaReady(db)
  assertValidCaller(caller)
  const meta = bindOrAssertTenant(db, caller, clock)
  assertContact(db, meta.tenantId, input.contactId)
  const previousPhotoId = contactPhotoId(db, meta.tenantId, input.contactId)
  const keep = input.photoId !== null
  db.run(
    `UPDATE contacts
     SET photo_id = ?, photo_source = ?, photo_set_by_display_name = ?, photo_set_at = ?
     WHERE tenant_id = ? AND id = ?`,
    input.photoId,
    keep ? input.source : null,
    keep && input.source !== 'client' ? input.actorDisplayName : null,
    keep ? clock.nowMs() : null,
    meta.tenantId,
    input.contactId,
  )
  audit(
    db,
    meta.tenantId,
    input.actorClerkUserId ?? `contact:${input.contactId}`,
    keep ? 'contact.photo_set' : 'contact.photo_removed',
    input.contactId,
    clock,
  )
  return {
    details: readContactDetails(db, meta.tenantId, input.contactId)!,
    previousPhotoId: previousPhotoId && previousPhotoId !== input.photoId ? previousPhotoId : null,
  }
}

// ─── Cliente («Seus dados», ADR-0018: contato só pela sessão) ─────────────────

export type ClientDetailsPatch = {
  preferredName?: unknown
  birthday?: BirthdayInput | null
  offers?: unknown
}

/**
 * A cliente muda os seus dados. Cada campo ausente fica como está. Dar a data não liga as
 * ofertas: só `offers` as muda, e só aqui (a equipe não tem esta operação).
 */
export function updateClientDetails(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
  patch: ClientDetailsPatch,
  clock: Clock,
): ContactDetails {
  const name = 'preferredName' in patch ? normalizePreferredName(patch.preferredName) : undefined
  const birthday =
    'birthday' in patch
      ? patch.birthday === null
        ? null
        : parseBirthday(patch.birthday as BirthdayInput, currentYear(clock))
      : undefined
  if ('offers' in patch && typeof patch.offers !== 'boolean') {
    throw new ValidationError('invalid_offers', 'offers tem de ser verdadeiro ou falso')
  }
  assertContact(db, tenantId, contactId)
  const actor = `contact:${contactId}`
  if (name !== undefined) {
    db.run('UPDATE contacts SET preferred_name = ? WHERE tenant_id = ? AND id = ?', name, tenantId, contactId)
    audit(db, tenantId, actor, name ? 'contact.preferred_name_set' : 'contact.preferred_name_cleared', contactId, clock)
  }
  if (birthday !== undefined) {
    writeBirthday(db, tenantId, contactId, birthday, 'client', clock)
    audit(db, tenantId, actor, birthday ? 'contact.birthday_set' : 'contact.birthday_cleared', contactId, clock)
  }
  if ('offers' in patch) {
    db.run(
      'UPDATE contacts SET offers_consent = ?, offers_consent_at = ? WHERE tenant_id = ? AND id = ?',
      patch.offers ? 1 : 0,
      clock.nowMs(),
      tenantId,
      contactId,
    )
    audit(db, tenantId, actor, patch.offers ? 'contact.offers_accepted' : 'contact.offers_declined', contactId, clock)
  }
  return readContactDetails(db, tenantId, contactId)!
}

/** Marca o pedido de apagar; devolve `false` se já estava pedido (não abre um segundo alerta). */
export function markDataDeletionRequested(
  db: ClinicDb,
  tenantId: string,
  contactId: string,
  clock: Clock,
): boolean {
  const current = db.get<{ data_deletion_requested_at: number | null }>(
    'SELECT data_deletion_requested_at FROM contacts WHERE tenant_id = ? AND id = ?',
    tenantId,
    contactId,
  )
  if (!current) throw new NotFoundError('contact_not_found', 'Contato não encontrado nesta clínica')
  if (current.data_deletion_requested_at !== null) return false
  db.run(
    'UPDATE contacts SET data_deletion_requested_at = ? WHERE tenant_id = ? AND id = ?',
    clock.nowMs(),
    tenantId,
    contactId,
  )
  audit(db, tenantId, `contact:${contactId}`, 'contact.data_deletion_requested', contactId, clock)
  return true
}

/** O que a página mostra em «Seus dados». Sem quem pôs a foto nem datas internas. */
export type ClientWebDetails = {
  displayName: string | null
  preferredName: string | null
  birthday: { day: number; month: number; year: number | null } | null
  offers: boolean
  offersAt: number | null
  /** A página pede o ficheiro pela sessão; o id só muda a URL para não servir a antiga. */
  photoVersion: string | null
  dataDeletionRequested: boolean
}

export function clientWebDetailsView(displayName: string | null, d: ContactDetails): ClientWebDetails {
  return {
    displayName,
    preferredName: d.preferredName,
    birthday: d.birthday ? { day: d.birthday.day, month: d.birthday.month, year: d.birthday.year } : null,
    offers: d.offers?.accepted ?? false,
    offersAt: d.offers?.accepted ? d.offers.at : null,
    photoVersion: d.photo?.id ?? null,
    dataDeletionRequested: d.dataDeletionRequestedAt !== null,
  }
}
