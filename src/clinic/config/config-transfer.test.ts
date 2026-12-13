/**
 * DEC-303: horário e regras da clínica e base de conhecimento no export/import.
 * Duas bases separadas fazem de staging (origem) e produção (destino vazio).
 */
import { describe, expect, it } from 'vitest'
import { bootClinicDb } from '../test-db'
import { workerCaller } from '../envelopes'
import { updatePixSignalSettings } from '../pix/signal-settings'
import { setWeeklyWindows } from './availability'
import { exportClinicRules } from './clinic-rules-transfer'
import { exportKnowledge } from './knowledge-transfer'
import {
  KNOWLEDGE_MAX_PUBLISHED,
  KNOWLEDGE_SIGNAL_SOURCE_KEY,
  listKnowledgeCategories,
  listKnowledgeEntries,
  upsertKnowledgeCategory,
  upsertKnowledgeEntry,
} from './knowledge'
import { exportClinicCatalogOp, importClinicCatalogOp, upsertResourceOp, upsertServiceOp } from './operations'
import { listServices } from './services'
import {
  setClinicAiProfile,
  updateClinicTimezone,
  writeClientFeedbackEnabled,
  writePresenceAskSettings,
} from './settings'
import { CLINIC_SCOPE_ID } from './types'

const SRC = 'clinic-demo-a'
const DST = 'clinic-demo-b'
const NO_PROS = { services: true, professionals: false, clinicRules: true, knowledge: true }

function seedSource() {
  const boot = bootClinicDb()
  const { db, clock } = boot
  const caller = workerCaller(SRC, 'owner-a')
  const pro = upsertResourceOp(db, caller, { kind: 'professional', name: 'Ana Fictícia' }, clock)
  upsertServiceOp(
    db,
    caller,
    {
      name: 'Limpeza de pele',
      durationMinutes: 60,
      bufferMinutes: 0,
      professionalIds: [pro.id],
      roomRequirement: { mode: 'none' },
      priceCents: 15000,
    },
    clock,
  )
  updateClinicTimezone(db, SRC, 'America/Fortaleza', clock)
  setWeeklyWindows(
    db,
    SRC,
    {
      resourceId: CLINIC_SCOPE_ID,
      windows: [
        { dayOfWeek: 1, startMinute: 9 * 60, endMinute: 18 * 60 },
        { dayOfWeek: 6, startMinute: 9 * 60, endMinute: 13 * 60 },
      ],
    },
    clock,
  )
  updatePixSignalSettings(
    db,
    SRC,
    {
      enabled: true,
      amountKind: 'fixed',
      fixedCents: 5000,
      deadlineSeconds: 1800,
      policyKind: 'credit_next',
      creditWindowMinutes: 24 * 60,
      bookingLeadMinutes: 60,
    },
    clock,
  )
  setClinicAiProfile(
    db,
    SRC,
    {
      reschedulePolicy: 'Avise a equipe se precisar mudar de dia.',
      googleBusinessUrl: 'https://maps.app.goo.gl/ficticio',
    },
    clock,
  )
  writePresenceAskSettings(db, SRC, { enabled: true, responseMinutes: 48 * 60 }, clock)
  writeClientFeedbackEnabled(db, SRC, false, clock)
  const cat = upsertKnowledgeCategory(db, SRC, { name: 'Acesso', sortOrder: 2 }, clock)
  upsertKnowledgeEntry(
    db,
    SRC,
    {
      categoryId: cat.id,
      question: 'Tem estacionamento?',
      answer: 'Sim, há vagas na rua ao lado.',
      matchCues: ['estacionamento', 'vaga'],
      status: 'published',
    },
    'owner-a',
    clock,
  )
  upsertKnowledgeEntry(
    db,
    SRC,
    { categoryId: cat.id, question: 'Aceitam pets?', answer: 'Não.', status: 'draft' },
    'owner-a',
    clock,
  )
  return { ...boot, caller }
}

function knowledgeView(db: Parameters<typeof listKnowledgeEntries>[0], tenantId: string) {
  return listKnowledgeEntries(db, tenantId)
    .filter((e) => e.sourceKey == null)
    .map((e) => ({
      category: e.categoryName,
      question: e.question,
      answer: e.answer,
      cues: e.matchCues,
      status: e.status,
    }))
    .sort((a, b) => a.question.localeCompare(b.question))
}

describe('DEC-303 — horário, regras e base de conhecimento', () => {
  it('ida e volta numa clínica vazia, sem profissionais, e repetir não cria nada', () => {
    const src = seedSource()
    const dst = bootClinicDb()
    try {
      const doc = exportClinicCatalogOp(src.db, src.caller, NO_PROS, src.clock)
      expect(doc.version).toBe(2)
      expect(doc.professionals).toEqual([])
      const raw = JSON.parse(JSON.stringify(doc)) as unknown
      const dstCaller = workerCaller(DST, 'owner-b')

      const dry = importClinicCatalogOp(dst.db, dstCaller, raw, dst.clock, { dryRun: true })
      expect(dry.items.filter((i) => i.scope === 'clinicRules').map((i) => i.name)).toEqual(
        expect.arrayContaining(['Expediente da clínica', 'Sinal', 'Confirmação de presença']),
      )
      expect(dry.warnings.map((w) => w.code)).toEqual(
        expect.arrayContaining(['signal_without_pix_account', 'professional_ref_missing']),
      )
      expect(listKnowledgeEntries(dst.db, DST).filter((e) => e.sourceKey == null)).toHaveLength(0)
      expect(listServices(dst.db, DST)).toHaveLength(0)

      importClinicCatalogOp(dst.db, dstCaller, raw, dst.clock, { dryRun: false })
      expect(exportClinicRules(dst.db, DST, dst.clock)).toEqual(
        exportClinicRules(src.db, SRC, src.clock),
      )
      expect(knowledgeView(dst.db, DST)).toEqual(knowledgeView(src.db, SRC))
      // A entrada do sinal é refeita no destino a partir das regras, não copiada.
      const signalEntries = listKnowledgeEntries(dst.db, DST).filter(
        (e) => e.sourceKey === KNOWLEDGE_SIGNAL_SOURCE_KEY,
      )
      expect(signalEntries).toHaveLength(1)
      const [svc] = listServices(dst.db, DST)
      expect(svc?.name).toBe('Limpeza de pele')
      expect(svc?.professionalIds).toEqual([])

      const categoriesBefore = listKnowledgeCategories(dst.db, DST).length
      const entriesBefore = listKnowledgeEntries(dst.db, DST).length
      const again = importClinicCatalogOp(dst.db, dstCaller, raw, dst.clock, { dryRun: false })
      expect(listKnowledgeCategories(dst.db, DST)).toHaveLength(categoriesBefore)
      expect(listKnowledgeEntries(dst.db, DST)).toHaveLength(entriesBefore)
      expect(listServices(dst.db, DST)).toHaveLength(1)
      expect(again.items.filter((i) => i.scope === 'clinicRules')).toEqual([
        expect.objectContaining({ action: 'skip', detail: 'sem mudanças' }),
      ])
      expect(
        again.items.filter((i) => i.scope === 'knowledge').every((i) => i.action === 'update'),
      ).toBe(true)
    } finally {
      src.close()
      dst.close()
    }
  })

  it('o ficheiro nunca leva Pix, WhatsApp, IA ligada, limites de abuso nem nomes sem o âmbito', () => {
    const src = seedSource()
    try {
      const doc = exportClinicCatalogOp(src.db, src.caller, NO_PROS, src.clock)
      const text = JSON.stringify(doc)
      expect(text).not.toContain('Ana Fictícia')
      const keys = new Set<string>()
      const walk = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(walk)
        else if (v && typeof v === 'object') {
          for (const [k, child] of Object.entries(v)) {
            keys.add(k)
            walk(child)
          }
        }
      }
      walk(doc)
      const forbidden = [...keys].filter((k) =>
        /pix|whatsapp|token|secret|cipher|appId|accountId|aiAssist|abuse|autoBook|phone|contact/i.test(
          k,
        ),
      )
      expect(forbidden).toEqual([])
      expect(Object.keys(doc.clinicRules ?? {}).sort()).toEqual([
        'bookingLeadMinutes',
        'clientFeedbackEnabled',
        'googleBusinessUrl',
        'presence',
        'reschedulePolicy',
        'signal',
        'timezone',
        'weeklyWindows',
      ])
      expect(exportKnowledge(src.db, SRC).entries.map((e) => e.question).sort()).toEqual([
        'Aceitam pets?',
        'Tem estacionamento?',
      ])
    } finally {
      src.close()
    }
  })

  it('ficheiro v1 continua a importar e âmbito ausente no ficheiro não muda nada', () => {
    const src = seedSource()
    const dst = bootClinicDb()
    try {
      const doc = exportClinicCatalogOp(
        src.db,
        src.caller,
        { services: true, professionals: false, clinicRules: false, knowledge: false },
        src.clock,
      )
      const v1 = { ...doc, version: 1, scopes: { services: true, professionals: false } } as Record<
        string,
        unknown
      >
      delete v1.clinicRules
      delete v1.knowledge
      const dstCaller = workerCaller(DST, 'owner-b')
      const before = exportClinicRules(dst.db, DST, dst.clock)
      const result = importClinicCatalogOp(dst.db, dstCaller, v1, dst.clock, {
        dryRun: false,
        scopes: { services: true, professionals: false, clinicRules: true, knowledge: true },
      })
      expect(listServices(dst.db, DST).map((s) => s.name)).toEqual(['Limpeza de pele'])
      expect(result.warnings.filter((w) => w.code === 'scope_missing_in_file')).toHaveLength(2)
      expect(exportClinicRules(dst.db, DST, dst.clock)).toEqual(before)
    } finally {
      src.close()
      dst.close()
    }
  })

  it('acima do limite de publicadas as entradas chegam em rascunho, com aviso', () => {
    const src = seedSource()
    const dst = bootClinicDb()
    try {
      const dstCaller = workerCaller(DST, 'owner-b')
      // Liga o tenant ao destino antes de escrever direto na base.
      exportClinicCatalogOp(dst.db, dstCaller, { ...NO_PROS, services: false }, dst.clock)
      const cat = upsertKnowledgeCategory(dst.db, DST, { name: 'Outros' }, dst.clock)
      for (let i = 0; i < KNOWLEDGE_MAX_PUBLISHED; i++) {
        upsertKnowledgeEntry(
          dst.db,
          DST,
          { categoryId: cat.id, question: `Pergunta ${i}?`, answer: 'Resposta.', status: 'published' },
          'owner-b',
          dst.clock,
        )
      }
      const doc = exportClinicCatalogOp(
        src.db,
        src.caller,
        { services: false, professionals: false, clinicRules: false, knowledge: true },
        src.clock,
      )
      const result = importClinicCatalogOp(dst.db, dstCaller, doc, dst.clock, { dryRun: false })
      expect(result.warnings.map((w) => w.code)).toContain('knowledge_published_limit')
      const imported = listKnowledgeEntries(dst.db, DST).find(
        (e) => e.question === 'Tem estacionamento?',
      )
      expect(imported?.status).toBe('draft')
    } finally {
      src.close()
      dst.close()
    }
  })
})
