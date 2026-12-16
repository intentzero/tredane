/**
 * DEC-311 — versões do texto de um modelo na Meta (`nome`, `nome_v2`, …). A Meta não deixa trocar
 * o texto de um modelo aprovado sem nova análise: o texto novo é um modelo novo e o anterior
 * continua a sair enquanto o novo espera ou é recusado.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { bootClinicDb } from '../test-db'
import type { WhatsappTemplateStatus } from '../constants'
import {
  SYNTHETIC_WHATSAPP_TEMPLATES,
  applyMetaTemplateStatusEvent,
  applyMetaTemplateStatuses,
  catalogTemplateForMetaName,
  getWhatsappTemplate,
  metaTemplateName,
  reconcileWhatsappTemplateCatalog,
  resolveWhatsappTemplateVersion,
  validateTemplateSend,
  whatsappTemplateStatesForAdmin,
  whatsappTemplateVersions,
  type WhatsappTemplateCatalogEntry,
  type WhatsappTemplateVersionState,
} from './templates'

const TENANT = 'clinic-demo-a'
const NAME = 'tredane_confirmacao_horario'
const V2 = `${NAME}_v2`

const entry = SYNTHETIC_WHATSAPP_TEMPLATES.find((t) => t.name === NAME)! as WhatsappTemplateCatalogEntry & {
  version?: number
  bodyPreview: string
  paramKeys: string[]
  previousVersions?: WhatsappTemplateCatalogEntry['previousVersions']
}
const original = { ...entry }
const V1_BODY = original.bodyPreview
const V2_BODY = V1_BODY.replace('está confirmado', 'ficou confirmado')

/** Simula um deploy que sobe a versão do texto no catálogo. */
function bumpToV2(paramKeys: string[] = original.paramKeys) {
  Object.assign(entry, {
    version: 2,
    bodyPreview: V2_BODY,
    paramKeys,
    previousVersions: [{ version: 1, bodyPreview: V1_BODY, paramKeys: original.paramKeys }],
  })
}

afterEach(() => {
  for (const k of Object.keys(entry)) delete (entry as Record<string, unknown>)[k]
  Object.assign(entry, original)
})

function boot() {
  const clock = createControllableClock(Date.UTC(2026, 11, 13, 12))
  const { db, close } = bootClinicDb({ clock })
  return { db, clock, close }
}

const PARAMS = {
  nome_contato: 'Ana',
  nome_clinica: 'Clínica Exemplo',
  servico: 'Limpeza de pele',
  data_hora: 'sexta às 14h',
  profissional: 'Júlia',
}

const state = (status: WhatsappTemplateStatus, reason: string | null = null): WhatsappTemplateVersionState => ({
  status,
  reason,
  present: true,
})

describe('nome na Meta e versões do catálogo (DEC-311)', () => {
  it('v1 tem o nome do catálogo; a partir da v2 leva o sufixo', () => {
    expect(metaTemplateName(NAME, 1)).toBe(NAME)
    expect(metaTemplateName(NAME, 2)).toBe(V2)
    expect(metaTemplateName(NAME, 3)).toBe(`${NAME}_v3`)
  })

  it('o catálogo não repete nomes na Meta e as versões anteriores são mais antigas que a atual', () => {
    const names = SYNTHETIC_WHATSAPP_TEMPLATES.flatMap((t) => whatsappTemplateVersions(t).map((v) => `${v.metaName}:${t.language}`))
    expect(new Set(names).size).toBe(names.length)
    for (const t of SYNTHETIC_WHATSAPP_TEMPLATES) {
      for (const p of t.previousVersions ?? []) expect(p.version).toBeLessThan(t.version ?? 1)
    }
  })

  it('cada nome na Meta volta ao modelo e à versão do catálogo', () => {
    bumpToV2()
    expect(catalogTemplateForMetaName(V2, 'pt_BR')?.version.version).toBe(2)
    expect(catalogTemplateForMetaName(NAME, 'pt_BR')?.version.bodyPreview).toBe(V1_BODY)
    expect(catalogTemplateForMetaName(`${NAME}_v9`, 'pt_BR')).toBeUndefined()
    expect(catalogTemplateForMetaName(V2, 'en_US')).toBeUndefined()
  })
})

describe('que versão sai (DEC-311)', () => {
  const statuses: WhatsappTemplateStatus[] = ['pending', 'rejected', 'paused']

  it('a versão atual aprovada sai sempre', () => {
    bumpToV2()
    const r = resolveWhatsappTemplateVersion(entry, { [NAME]: state('approved'), [V2]: state('approved') })
    expect(r).toMatchObject({ status: 'approved', sendVersion: null, latestStatus: 'approved', bodyPreview: V2_BODY })
  })

  it.each(statuses)('atual %s com a anterior aprovada: sai a anterior, com o texto dela', (latest) => {
    bumpToV2()
    const r = resolveWhatsappTemplateVersion(entry, { [NAME]: state('approved'), [V2]: state(latest, latest === 'pending' ? null : 'PROMOTIONAL') })
    expect(r).toMatchObject({ status: 'approved', sendVersion: 1, latestStatus: latest, bodyPreview: V1_BODY })
    expect(r.rejectedReason).toBe(latest === 'pending' ? null : 'PROMOTIONAL')
  })

  it.each(statuses)('atual %s e a anterior não aprovada: nada sai', (latest) => {
    bumpToV2()
    for (const older of statuses) {
      const r = resolveWhatsappTemplateVersion(entry, { [NAME]: state(older), [V2]: state(latest) })
      expect(r).toMatchObject({ status: latest, sendVersion: null, bodyPreview: V2_BODY })
    }
  })

  it('a anterior com outras variáveis nunca sai no lugar da atual', () => {
    bumpToV2([...original.paramKeys, 'prazo'])
    const r = resolveWhatsappTemplateVersion(entry, { [NAME]: state('approved'), [V2]: state('pending') })
    expect(r).toMatchObject({ status: 'pending', sendVersion: null })
  })

  it('com várias anteriores aprovadas sai a mais nova', () => {
    Object.assign(entry, {
      version: 3,
      bodyPreview: V2_BODY,
      previousVersions: [
        { version: 1, bodyPreview: V1_BODY, paramKeys: original.paramKeys },
        { version: 2, bodyPreview: 'v2 ' + V1_BODY, paramKeys: original.paramKeys },
      ],
    })
    const r = resolveWhatsappTemplateVersion(entry, {
      [NAME]: state('approved'),
      [V2]: state('approved'),
      [`${NAME}_v3`]: state('rejected'),
    })
    expect(r).toMatchObject({ status: 'approved', sendVersion: 2, bodyPreview: 'v2 ' + V1_BODY })
  })
})

describe('versões gravadas no DO (DEC-311)', () => {
  it('subir a versão no catálogo mantém a v1 aprovada a sair até a v2 ser aprovada', () => {
    const t = boot()
    try {
      // Antes do deploy: a v1 está aprovada na conta (linha sem versões gravadas).
      applyMetaTemplateStatuses(t.db, TENANT, [{ name: NAME, language: 'pt_BR', status: 'APPROVED' }], t.clock)
      t.db.run(`UPDATE whatsapp_templates SET meta_versions_json = NULL, latest_status = NULL WHERE name = ?`, NAME)

      bumpToV2()
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      let row = getWhatsappTemplate(t.db, TENANT, NAME, 'pt_BR')!
      expect(row).toMatchObject({ status: 'approved', sendVersion: 1, metaName: NAME, latestStatus: 'pending', bodyPreview: V1_BODY })
      expect(validateTemplateSend(t.db, TENANT, { name: NAME, language: 'pt_BR', params: PARAMS }).body).toContain('está confirmado')

      // A v2 foi criada e espera análise: a v1 continua a sair.
      applyMetaTemplateStatuses(
        t.db,
        TENANT,
        [
          { name: NAME, language: 'pt_BR', status: 'APPROVED' },
          { name: V2, language: 'pt_BR', status: 'PENDING' },
        ],
        t.clock,
      )
      row = getWhatsappTemplate(t.db, TENANT, NAME, 'pt_BR')!
      expect(row).toMatchObject({ status: 'approved', sendVersion: 1, metaName: NAME, latestStatus: 'pending', metaPresent: true })

      // A Meta aprova a v2 pelo webhook: passa a sair a v2, com o texto novo.
      expect(applyMetaTemplateStatusEvent(t.db, TENANT, { name: V2, language: 'pt_BR', status: 'APPROVED' }, t.clock)).toBe(true)
      row = getWhatsappTemplate(t.db, TENANT, NAME, 'pt_BR')!
      expect(row).toMatchObject({ status: 'approved', sendVersion: null, metaName: V2, latestStatus: 'approved', bodyPreview: V2_BODY })
      expect(validateTemplateSend(t.db, TENANT, { name: NAME, language: 'pt_BR', params: PARAMS }).body).toContain('ficou confirmado')
    } finally {
      t.close()
    }
  })

  it('v2 rejeitada: a v1 continua a sair e o Platform Admin mostra o motivo da v2', () => {
    const t = boot()
    try {
      bumpToV2()
      applyMetaTemplateStatuses(
        t.db,
        TENANT,
        [
          { name: NAME, language: 'pt_BR', status: 'APPROVED' },
          { name: V2, language: 'pt_BR', status: 'REJECTED', rejectedReason: 'PROMOTIONAL' },
        ],
        t.clock,
      )
      const admin = whatsappTemplateStatesForAdmin(t.db, TENANT).find((s) => s.name === NAME)!
      expect(admin).toMatchObject({
        status: 'approved',
        version: 2,
        metaName: V2,
        sendVersion: 1,
        latestStatus: 'rejected',
        rejectedReason: 'PROMOTIONAL',
      })
    } finally {
      t.close()
    }
  })

  it('a v1 pausada pelo webhook com a v2 ainda pendente: nada sai', () => {
    const t = boot()
    try {
      bumpToV2()
      applyMetaTemplateStatuses(
        t.db,
        TENANT,
        [
          { name: NAME, language: 'pt_BR', status: 'APPROVED' },
          { name: V2, language: 'pt_BR', status: 'PENDING' },
        ],
        t.clock,
      )
      applyMetaTemplateStatusEvent(t.db, TENANT, { name: NAME, language: 'pt_BR', status: 'PAUSED' }, t.clock)
      const row = getWhatsappTemplate(t.db, TENANT, NAME, 'pt_BR')!
      expect(row).toMatchObject({ status: 'pending', sendVersion: null, metaName: V2 })
      expect(() => validateTemplateSend(t.db, TENANT, { name: NAME, language: 'pt_BR', params: PARAMS })).toThrow(
        /não aprovado/,
      )
    } finally {
      t.close()
    }
  })

  it('a v2 com outras variáveis só sai depois de aprovada', () => {
    const t = boot()
    try {
      applyMetaTemplateStatuses(t.db, TENANT, [{ name: NAME, language: 'pt_BR', status: 'APPROVED' }], t.clock)
      bumpToV2([...original.paramKeys, 'prazo'])
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      expect(getWhatsappTemplate(t.db, TENANT, NAME, 'pt_BR')).toMatchObject({ status: 'pending', sendVersion: null })
    } finally {
      t.close()
    }
  })

  it('webhook de uma versão que o catálogo não conhece é ignorado', () => {
    const t = boot()
    try {
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      expect(applyMetaTemplateStatusEvent(t.db, TENANT, { name: `${NAME}_v9`, language: 'pt_BR', status: 'APPROVED' }, t.clock)).toBe(false)
    } finally {
      t.close()
    }
  })
})
