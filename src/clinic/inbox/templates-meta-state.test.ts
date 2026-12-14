/**
 * DEC-310 — o estado de cada modelo vem da conta Meta da clínica; só «aprovado» na Meta conta.
 */
import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { bootClinicDb } from '../test-db'
import {
  SYNTHETIC_WHATSAPP_TEMPLATES,
  applyMetaTemplateStatusEvent,
  applyMetaTemplateStatuses,
  isWhatsappTemplateApproved,
  listWhatsappTemplates,
  mapMetaTemplateStatus,
  reconcileWhatsappTemplateCatalog,
  seedSyntheticWhatsappTemplates,
  whatsappTemplateStatesForAdmin,
} from './templates'

const TENANT = 'clinic-demo-a'
const NOTICE = 'tredane_falar_sobre_horario'

function boot() {
  const clock = createControllableClock(Date.UTC(2026, 11, 13, 12))
  const { db, close } = bootClinicDb({ clock })
  return { db, clock, close }
}

const statusOf = (db: ReturnType<typeof boot>['db'], name: string) =>
  listWhatsappTemplates(db, TENANT).find((t) => t.name === name)?.status

describe('estado dos modelos lido da Meta (DEC-310)', () => {
  it('só APPROVED aprova; o resto nunca conta como aprovado', () => {
    expect(mapMetaTemplateStatus('APPROVED')).toBe('approved')
    expect(mapMetaTemplateStatus('approved')).toBe('approved')
    expect(mapMetaTemplateStatus('PAUSED')).toBe('paused')
    for (const raw of ['REJECTED', 'DISABLED', 'DELETED', 'ARCHIVED']) {
      expect(mapMetaTemplateStatus(raw)).toBe('rejected')
    }
    for (const raw of ['PENDING', 'IN_APPEAL', 'PENDING_DELETION', 'LIMIT_EXCEEDED', 'FLAGGED', '', null, undefined, 'novo_estado']) {
      expect(mapMetaTemplateStatus(raw)).toBe('pending')
    }
  })

  it('modo sintético: o catálogo inteiro fica aprovado', () => {
    const t = boot()
    try {
      const rows = reconcileWhatsappTemplateCatalog(t.db, TENANT, 'synthetic', t.clock)
      expect(rows).toHaveLength(SYNTHETIC_WHATSAPP_TEMPLATES.length)
      expect(rows.every((r) => r.status === 'approved' && r.source === 'synthetic')).toBe(true)
    } finally {
      t.close()
    }
  })

  it('Meta: clínica nova nasce com tudo pendente, nunca aprovado por defeito', () => {
    const t = boot()
    try {
      const rows = reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      expect(rows).toHaveLength(SYNTHETIC_WHATSAPP_TEMPLATES.length)
      expect(rows.every((r) => r.status === 'pending' && r.source === 'catalog')).toBe(true)
      expect(isWhatsappTemplateApproved(t.db, TENANT, NOTICE, 'pt_BR')).toBe(false)
    } finally {
      t.close()
    }
  })

  it('Meta: o catálogo sintético antigo deixa de contar como aprovado', () => {
    const t = boot()
    try {
      seedSyntheticWhatsappTemplates(t.db, TENANT, t.clock)
      expect(isWhatsappTemplateApproved(t.db, TENANT, NOTICE, 'pt_BR')).toBe(true)
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      expect(listWhatsappTemplates(t.db, TENANT).every((r) => r.status === 'pending')).toBe(true)
    } finally {
      t.close()
    }
  })

  it('a leitura da conta grava cada estado; modelo ausente da conta fica pendente', () => {
    const t = boot()
    try {
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      applyMetaTemplateStatuses(
        t.db,
        TENANT,
        [
          { name: NOTICE, language: 'pt_BR', status: 'APPROVED' },
          { name: 'tredane_confirmacao_presenca', language: 'pt_BR', status: 'REJECTED' },
          { name: 'tredane_cobranca_sinal_pix', language: 'pt_BR', status: 'PAUSED' },
          // Mesmo nome noutra língua não aprova o pt_BR.
          { name: 'tredane_retomada_contato', language: 'en_US', status: 'APPROVED' },
          // Modelo da conta fora do catálogo: ignorado.
          { name: 'promo_da_clinica', language: 'pt_BR', status: 'APPROVED' },
        ],
        t.clock,
      )
      expect(statusOf(t.db, NOTICE)).toBe('approved')
      expect(statusOf(t.db, 'tredane_confirmacao_presenca')).toBe('rejected')
      expect(statusOf(t.db, 'tredane_cobranca_sinal_pix')).toBe('paused')
      expect(statusOf(t.db, 'tredane_retomada_contato')).toBe('pending')
      expect(statusOf(t.db, 'promo_da_clinica')).toBeUndefined()
      expect(listWhatsappTemplates(t.db, TENANT).every((r) => r.source === 'meta')).toBe(true)
    } finally {
      t.close()
    }
  })

  it('reconectar não apaga o que a Meta disse', () => {
    const t = boot()
    try {
      applyMetaTemplateStatuses(t.db, TENANT, [{ name: NOTICE, language: 'pt_BR', status: 'APPROVED' }], t.clock)
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      expect(statusOf(t.db, NOTICE)).toBe('approved')
    } finally {
      t.close()
    }
  })

  it('o webhook muda um modelo de cada vez e pode tirar a aprovação', () => {
    const t = boot()
    try {
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      expect(
        applyMetaTemplateStatusEvent(t.db, TENANT, { name: NOTICE, language: 'pt_BR', status: 'APPROVED' }, t.clock),
      ).toBe(true)
      expect(isWhatsappTemplateApproved(t.db, TENANT, NOTICE, 'pt_BR')).toBe(true)
      applyMetaTemplateStatusEvent(t.db, TENANT, { name: NOTICE, language: 'pt_BR', status: 'PAUSED' }, t.clock)
      expect(statusOf(t.db, NOTICE)).toBe('paused')
      expect(
        applyMetaTemplateStatusEvent(t.db, TENANT, { name: 'promo_da_clinica', language: 'pt_BR', status: 'APPROVED' }, t.clock),
      ).toBe(false)
    } finally {
      t.close()
    }
  })
})

describe('motivo da Meta e erro de criação para o Platform Admin (DEC-311)', () => {
  const stateOf = (db: ReturnType<typeof boot>['db'], name: string) =>
    whatsappTemplateStatesForAdmin(db, TENANT).find((t) => t.name === name)!

  it('rejeitado guarda o motivo; NONE ou aprovado não guardam nada', () => {
    const t = boot()
    try {
      applyMetaTemplateStatuses(
        t.db,
        TENANT,
        [
          { name: NOTICE, language: 'pt_BR', status: 'REJECTED', rejectedReason: 'INVALID_FORMAT' },
          { name: 'tredane_remarcar_horario', language: 'pt_BR', status: 'APPROVED', rejectedReason: 'NONE' },
          { name: 'tredane_horario_alterado', language: 'pt_BR', status: 'REJECTED', rejectedReason: 'NONE' },
          { name: 'tredane_cancelamento_clinica', language: 'pt_BR', status: 'PENDING' },
        ],
        t.clock,
      )
      expect(stateOf(t.db, NOTICE)).toMatchObject({ status: 'rejected', rejectedReason: 'INVALID_FORMAT', metaPresent: true })
      expect(stateOf(t.db, 'tredane_remarcar_horario')).toMatchObject({ status: 'approved', rejectedReason: null })
      expect(stateOf(t.db, 'tredane_horario_alterado')).toMatchObject({ status: 'rejected', rejectedReason: null })
      expect(stateOf(t.db, 'tredane_cancelamento_clinica')).toMatchObject({ status: 'pending', metaPresent: true })
      expect(stateOf(t.db, 'tredane_retomada_contato')).toMatchObject({
        status: 'pending',
        metaPresent: false,
        submitToMeta: false,
        createError: null,
      })
    } finally {
      t.close()
    }
  })

  it('criação recusada fica registada até o modelo aparecer na conta', () => {
    const t = boot()
    try {
      applyMetaTemplateStatuses(t.db, TENANT, [], t.clock, [
        { name: 'tredane_confirmacao_presenca', language: 'pt_BR', errorCode: 'meta_template_create_http_400_2388024' },
      ])
      expect(stateOf(t.db, 'tredane_confirmacao_presenca')).toMatchObject({
        status: 'pending',
        metaPresent: false,
        createError: 'meta_template_create_http_400_2388024',
      })
      applyMetaTemplateStatuses(
        t.db,
        TENANT,
        [{ name: 'tredane_confirmacao_presenca', language: 'pt_BR', status: 'PENDING' }],
        t.clock,
      )
      expect(stateOf(t.db, 'tredane_confirmacao_presenca')).toMatchObject({ metaPresent: true, createError: null })
    } finally {
      t.close()
    }
  })

  it('o webhook traz o motivo de uma pausa e apaga-o quando volta a aprovado', () => {
    const t = boot()
    try {
      reconcileWhatsappTemplateCatalog(t.db, TENANT, 'live', t.clock)
      applyMetaTemplateStatusEvent(
        t.db,
        TENANT,
        { name: NOTICE, language: 'pt_BR', status: 'PAUSED', rejectedReason: 'LOW_QUALITY' },
        t.clock,
      )
      expect(stateOf(t.db, NOTICE)).toMatchObject({ status: 'paused', rejectedReason: 'LOW_QUALITY', metaPresent: true })
      applyMetaTemplateStatusEvent(t.db, TENANT, { name: NOTICE, language: 'pt_BR', status: 'APPROVED', rejectedReason: 'NONE' }, t.clock)
      expect(stateOf(t.db, NOTICE)).toMatchObject({ status: 'approved', rejectedReason: null })
    } finally {
      t.close()
    }
  })
})
