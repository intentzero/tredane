/**
 * Catálogo local de modelos WhatsApp (#33).
 * Fonte dos textos dos modelos (docs/product/whatsapp-templates-draft.md): o que a Meta recebe
 * na criação (DEC-311(1)) sai daqui. No modo sintético, o catálogo conta como aprovado.
 * Preços: nunca inventados — só categoria + nota «consultar tabela vigente».
 */
import type { Clock } from '../../db/clock'
import type { WhatsappTemplateStatus } from '../constants'
import { ValidationError } from '../errors'
import { assertClinicSchemaReady } from '../migrations'
import type { ClinicDb } from '../store'

export type WhatsappTemplateRow = {
  tenantId: string
  name: string
  language: string
  status: WhatsappTemplateStatus
  category: string
  bodyPreview: string
  paramKeys: string[]
  pricingCategory: string | null
  pricingNote: string
  syncedAt: number
  /** De onde vem o estado (DEC-310): Meta, catálogo sintético ou linha sem leitura. */
  source: WhatsappTemplateSource
  /** DEC-311: motivo da Meta para a rejeição ou pausa (código, como `INVALID_FORMAT`). */
  rejectedReason: string | null
  /** DEC-311(1): código do último pedido de criação recusado; null quando está na conta. */
  createError: string | null
  /** DEC-311: a última leitura (ou webhook) encontrou o modelo na conta Meta. */
  metaPresent: boolean
}

/**
 * DEC-310: `meta` = estado lido da conta Meta da clínica; `synthetic` = catálogo aprovado do
 * modo sintético; `catalog` = linha criada sem leitura da Meta (pendente fora do sintético).
 */
export type WhatsappTemplateSource = 'catalog' | 'synthetic' | 'meta'

/** Modo de envio do ambiente: sintético (fixtures) ou Meta real. */
export type WhatsappTemplateMode = 'synthetic' | 'live'

/**
 * Entrada do catálogo local. `quickReplies`: títulos dos botões de resposta rápida, pela ordem
 * em que a Meta os aprovou; o envio pode pôr um payload em cada um (DEC-304).
 */
export type WhatsappTemplateCatalogEntry = Omit<
  WhatsappTemplateRow,
  'tenantId' | 'syncedAt' | 'source' | 'rejectedReason' | 'createError' | 'metaPresent'
> & {
  quickReplies?: readonly string[]
  /**
   * DEC-311(1): o Tredane cria este modelo na conta WhatsApp Business de cada clínica ao ligar
   * (e no cron diário, se faltar). Sem a marca, o modelo só é lido, nunca criado: a retomada
   * fica fora (DEC-311(2)) e o sinal espera o GATE-11.
   */
  submitToMeta?: boolean
}

/**
 * Exemplo fictício de cada variável, exigido pela Meta na criação de um modelo
 * (docs/product/whatsapp-templates-draft.md, «Exemplos comuns»). Sem dados de saúde.
 */
export const WHATSAPP_TEMPLATE_PARAM_EXAMPLES: Readonly<Record<string, string>> = {
  nome_contato: 'Ana',
  nome_clinica: 'Clínica Exemplo',
  servico: 'Limpeza de pele',
  data_hora: 'sexta, 20/03 às 14h30',
  profissional: 'Júlia',
  valor_sinal: 'R$ 50,00',
  prazo_pagamento: 'até 15h30',
  politica_cancelamento: 'Cancelamento até 24 h antes do horário: devolvemos o sinal',
  link_ou_codigo_pix: '00020101021226830014br.gov.bcb.pix2561exemplo5204000053039865802BR6304ABCD',
  prazo: 'quinta, 19/03 às 14h30',
}

/** Corpo do modelo como a Meta o guarda: `{{chave}}` → `{{n}}`, pela ordem de `paramKeys`. */
export function metaTemplateBodyText(entry: Pick<WhatsappTemplateCatalogEntry, 'bodyPreview' | 'paramKeys'>): string {
  return entry.paramKeys.reduce(
    (body, key, i) => body.split(`{{${key}}}`).join(`{{${i + 1}}}`),
    entry.bodyPreview,
  )
}

const UTILITY_PRICING_NOTE =
  'Consultar tabela vigente Meta (categoria utility) — sem preço fixo no Tredane.'

/** Catálogo sintético do piloto (DEC-040 / whatsapp-templates-draft.md). */
export const SYNTHETIC_WHATSAPP_TEMPLATES: readonly WhatsappTemplateCatalogEntry[] = [
  {
    name: 'tredane_retomada_contato',
    language: 'pt_BR',
    status: 'approved',
    category: 'UTILITY',
    bodyPreview:
      'Olá, {{nome_contato}}! Aqui é a {{nome_clinica}}. Podemos continuar seu atendimento?',
    paramKeys: ['nome_contato', 'nome_clinica'],
    pricingCategory: 'utility',
    pricingNote: 'Consultar tabela vigente Meta (categoria utility) — sem preço fixo no Tredane.',
  },
  {
    name: 'tredane_confirmacao_horario',
    language: 'pt_BR',
    submitToMeta: true,
    status: 'approved',
    category: 'UTILITY',
    bodyPreview:
      'Olá, {{nome_contato}}! Seu horário na {{nome_clinica}} está confirmado. Serviço: {{servico}}. Quando: {{data_hora}}. Profissional: {{profissional}}.',
    paramKeys: ['nome_contato', 'nome_clinica', 'servico', 'data_hora', 'profissional'],
    pricingCategory: 'utility',
    pricingNote: 'Consultar tabela vigente Meta (categoria utility) — sem preço fixo no Tredane.',
  },
  {
    name: 'tredane_cobranca_sinal_pix',
    language: 'pt_BR',
    /** Aprovado só no catálogo sintético; produção exige GATE-10. */
    status: 'approved',
    category: 'UTILITY',
    bodyPreview:
      'Olá, {{nome_contato}}! A {{nome_clinica}} pede um sinal para {{servico}} em {{data_hora}}. Valor: {{valor_sinal}} por Pix. Prazo para pagar: {{prazo_pagamento}}. Política de cancelamento: {{politica_cancelamento}}. Pix copia-e-cola: {{link_ou_codigo_pix}}. O horário só fica reservado depois do pagamento.',
    /** Ordem = número da variável na Meta ({{1}}…{{8}}) e ordem no texto (DEC-311(3)). */
    paramKeys: [
      'nome_contato',
      'nome_clinica',
      'servico',
      'data_hora',
      'valor_sinal',
      'prazo_pagamento',
      'politica_cancelamento',
      'link_ou_codigo_pix',
    ],
    pricingCategory: 'utility',
    pricingNote: 'Consultar tabela vigente Meta (categoria utility) — sem preço fixo no Tredane.',
  },
  {
    /**
     * DEC-234: confirmação de presença fora da janela de 24 h. Na Meta o modelo leva dois
     * botões de resposta rápida: «Confirmo presença» e «Remarcar ou cancelar» (GATE-10).
     */
    name: 'tredane_confirmacao_presenca',
    language: 'pt_BR',
    submitToMeta: true,
    status: 'approved',
    category: 'UTILITY',
    bodyPreview:
      'Olá, {{nome_contato}}! Seu horário na {{nome_clinica}} está chegando. Serviço: {{servico}}. Quando: {{data_hora}}. Você confirma presença? Para remarcar ou cancelar, faça isso até {{prazo}}.',
    paramKeys: ['nome_contato', 'nome_clinica', 'servico', 'data_hora', 'prazo'],
    pricingCategory: 'utility',
    pricingNote: 'Consultar tabela vigente Meta (categoria utility) — sem preço fixo no Tredane.',
    quickReplies: ['Confirmo presença', 'Remarcar ou cancelar'],
  },
  /*
   * DEC-304: avisos da clínica sobre um horário já marcado, fora da janela de 24 h.
   * Textos Propostos (DEC-104); aprovação na Meta = GATE-10. O botão é de resposta rápida:
   * o toque abre a janela e só então sai o link da página (o link dura 60 min, DEC-199).
   */
  {
    name: 'tredane_remarcar_horario',
    language: 'pt_BR',
    submitToMeta: true,
    status: 'approved',
    category: 'UTILITY',
    bodyPreview:
      'Olá, {{nome_contato}}. A {{nome_clinica}} precisa remarcar o seu horário de {{data_hora}} ({{servico}}). Escolha outro horário no botão abaixo.',
    paramKeys: ['nome_contato', 'nome_clinica', 'data_hora', 'servico'],
    pricingCategory: 'utility',
    pricingNote: UTILITY_PRICING_NOTE,
    quickReplies: ['Abrir agenda'],
  },
  {
    name: 'tredane_falar_sobre_horario',
    language: 'pt_BR',
    submitToMeta: true,
    status: 'approved',
    category: 'UTILITY',
    bodyPreview:
      'Olá, {{nome_contato}}. A {{nome_clinica}} precisa falar com você sobre o seu horário de {{data_hora}} ({{servico}}). Pode responder aqui quando puder.',
    paramKeys: ['nome_contato', 'nome_clinica', 'data_hora', 'servico'],
    pricingCategory: 'utility',
    pricingNote: UTILITY_PRICING_NOTE,
    quickReplies: ['Pode falar'],
  },
  {
    name: 'tredane_cancelamento_clinica',
    language: 'pt_BR',
    submitToMeta: true,
    status: 'approved',
    category: 'UTILITY',
    bodyPreview:
      'Olá, {{nome_contato}}. A {{nome_clinica}} cancelou o seu horário de {{data_hora}} ({{servico}}). Se quiser marcar outro, use o botão abaixo.',
    paramKeys: ['nome_contato', 'nome_clinica', 'data_hora', 'servico'],
    pricingCategory: 'utility',
    pricingNote: UTILITY_PRICING_NOTE,
    quickReplies: ['Abrir agenda'],
  },
  {
    name: 'tredane_horario_alterado',
    language: 'pt_BR',
    submitToMeta: true,
    status: 'approved',
    category: 'UTILITY',
    bodyPreview:
      'Olá, {{nome_contato}}. O seu horário na {{nome_clinica}} mudou para {{data_hora}} ({{servico}}). Se não puder, use o botão abaixo.',
    paramKeys: ['nome_contato', 'nome_clinica', 'data_hora', 'servico'],
    pricingCategory: 'utility',
    pricingNote: UTILITY_PRICING_NOTE,
    quickReplies: ['Abrir agenda'],
  },
]

type TplSql = {
  tenant_id: string
  name: string
  language: string
  status: string
  category: string
  body_preview: string
  param_keys_json: string
  pricing_category: string | null
  pricing_note: string
  synced_at: number
  source?: string | null
  rejected_reason?: string | null
  create_error?: string | null
  meta_present?: number | null
}

function mapRow(row: TplSql): WhatsappTemplateRow {
  let paramKeys: string[] = []
  try {
    const parsed = JSON.parse(row.param_keys_json) as unknown
    if (Array.isArray(parsed)) {
      paramKeys = parsed.filter((p): p is string => typeof p === 'string')
    }
  } catch {
    paramKeys = []
  }
  return {
    tenantId: row.tenant_id,
    name: row.name,
    language: row.language,
    status: row.status as WhatsappTemplateStatus,
    category: row.category,
    bodyPreview: row.body_preview,
    paramKeys,
    pricingCategory: row.pricing_category,
    pricingNote: row.pricing_note,
    syncedAt: row.synced_at,
    source: (row.source as WhatsappTemplateSource | null | undefined) ?? 'catalog',
    rejectedReason: row.rejected_reason ?? null,
    createError: row.create_error ?? null,
    metaPresent: row.meta_present === 1,
  }
}

export function upsertWhatsappTemplates(
  db: ClinicDb,
  tenantId: string,
  templates: readonly WhatsappTemplateCatalogEntry[],
  clock: Clock,
  source: WhatsappTemplateSource = 'synthetic',
): WhatsappTemplateRow[] {
  assertClinicSchemaReady(db)
  const now = clock.nowMs()
  return db.transactionSync(() => {
    for (const t of templates) {
      db.run(
        `INSERT INTO whatsapp_templates (
          tenant_id, name, language, status, category, body_preview,
          param_keys_json, pricing_category, pricing_note, synced_at, source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, name, language) DO UPDATE SET
          status = excluded.status,
          source = excluded.source,
          category = excluded.category,
          body_preview = excluded.body_preview,
          param_keys_json = excluded.param_keys_json,
          pricing_category = excluded.pricing_category,
          pricing_note = excluded.pricing_note,
          synced_at = excluded.synced_at`,
        tenantId,
        t.name,
        t.language,
        t.status,
        t.category,
        t.bodyPreview,
        JSON.stringify(t.paramKeys),
        t.pricingCategory,
        t.pricingNote,
        now,
        source,
      )
    }
    return listWhatsappTemplates(db, tenantId)
  })
}

export function seedSyntheticWhatsappTemplates(
  db: ClinicDb,
  tenantId: string,
  clock: Clock,
): WhatsappTemplateRow[] {
  return upsertWhatsappTemplates(db, tenantId, SYNTHETIC_WHATSAPP_TEMPLATES, clock, 'synthetic')
}

/**
 * DEC-310: põe o catálogo da clínica de acordo com o modo do ambiente.
 *
 * - Sintético: o catálogo inteiro fica aprovado (local e testes de ponta a ponta).
 * - Meta: cria pendente cada modelo que falte e atualiza textos e parâmetros sem mexer no
 *   estado; nenhuma linha que não veio da Meta fica aprovada (as do catálogo sintético
 *   antigo passam a pendentes). Só `applyMetaTemplateStatuses` ou o webhook aprovam.
 */
export function reconcileWhatsappTemplateCatalog(
  db: ClinicDb,
  tenantId: string,
  mode: WhatsappTemplateMode,
  clock: Clock,
): WhatsappTemplateRow[] {
  if (mode === 'synthetic') return seedSyntheticWhatsappTemplates(db, tenantId, clock)
  assertClinicSchemaReady(db)
  const now = clock.nowMs()
  return db.transactionSync(() => {
    for (const t of SYNTHETIC_WHATSAPP_TEMPLATES) {
      db.run(
        `INSERT INTO whatsapp_templates (
          tenant_id, name, language, status, category, body_preview,
          param_keys_json, pricing_category, pricing_note, synced_at, source
        ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, 'catalog')
        ON CONFLICT(tenant_id, name, language) DO UPDATE SET
          category = excluded.category,
          body_preview = excluded.body_preview,
          param_keys_json = excluded.param_keys_json,
          pricing_category = excluded.pricing_category,
          pricing_note = excluded.pricing_note`,
        tenantId,
        t.name,
        t.language,
        t.category,
        t.bodyPreview,
        JSON.stringify(t.paramKeys),
        t.pricingCategory,
        t.pricingNote,
        now,
      )
    }
    db.run(
      `UPDATE whatsapp_templates SET status = 'pending', source = 'catalog', synced_at = ?
       WHERE tenant_id = ? AND source != 'meta' AND status != 'pending'`,
      now,
      tenantId,
    )
    return listWhatsappTemplates(db, tenantId)
  })
}

/**
 * Estado da Meta → estado do Tredane (DEC-310). Só `APPROVED` aprova; pausado fica pausado;
 * rejeitado, desativado, apagado ou arquivado fica rejeitado; o resto (pendente, em recurso,
 * a apagar, limite excedido, valor desconhecido ou modelo ausente da conta) fica pendente.
 */
export function mapMetaTemplateStatus(raw: string | null | undefined): WhatsappTemplateStatus {
  switch ((raw ?? '').trim().toUpperCase()) {
    case 'APPROVED':
      return 'approved'
    case 'PAUSED':
      return 'paused'
    case 'REJECTED':
    case 'DISABLED':
    case 'DELETED':
    case 'ARCHIVED':
      return 'rejected'
    default:
      return 'pending'
  }
}

export type MetaTemplateStatusEntry = {
  name: string
  language: string
  status: string
  /** Motivo cru da Meta (`rejected_reason` na conta, `reason` no webhook). */
  rejectedReason?: string | null
}

/** DEC-311(1): pedido de criação recusado pela Meta, por modelo. */
export type MetaTemplateCreateError = { name: string; language: string; errorCode: string }

/**
 * Motivo da Meta a guardar: só quando o modelo está rejeitado ou pausado; `NONE`, vazio ou
 * outro estado = sem motivo. Um código curto, nunca texto livre longo.
 */
function storedRejectedReason(
  status: WhatsappTemplateStatus,
  raw: string | null | undefined,
): string | null {
  if (status !== 'rejected' && status !== 'paused') return null
  const reason = (raw ?? '').trim()
  if (!reason || reason.toUpperCase() === 'NONE') return null
  return reason.slice(0, 120)
}

/**
 * DEC-310: grava o estado lido da conta Meta para cada modelo do catálogo. Modelo do catálogo
 * que não está na conta fica pendente. Modelos da conta fora do catálogo são ignorados (o
 * Tredane não sabe usá-los).
 */
export function applyMetaTemplateStatuses(
  db: ClinicDb,
  tenantId: string,
  entries: readonly MetaTemplateStatusEntry[],
  clock: Clock,
  createErrors: readonly MetaTemplateCreateError[] = [],
): WhatsappTemplateRow[] {
  reconcileWhatsappTemplateCatalog(db, tenantId, 'live', clock)
  const key = (e: { name: string; language: string }) => `${e.name}\u0000${e.language}`
  const byKey = new Map(entries.map((e) => [key(e), e]))
  const errors = new Map(createErrors.map((e) => [key(e), e.errorCode.slice(0, 120)]))
  const now = clock.nowMs()
  return db.transactionSync(() => {
    for (const t of SYNTHETIC_WHATSAPP_TEMPLATES) {
      const entry = byKey.get(key(t))
      const status = mapMetaTemplateStatus(entry?.status)
      db.run(
        `UPDATE whatsapp_templates
           SET status = ?, source = 'meta', synced_at = ?, rejected_reason = ?, create_error = ?,
               meta_present = ?
         WHERE tenant_id = ? AND name = ? AND language = ?`,
        status,
        now,
        storedRejectedReason(status, entry?.rejectedReason),
        // Na conta não há erro de criação; ausente, fica o erro desta leitura (ou nenhum).
        entry ? null : (errors.get(key(t)) ?? null),
        entry ? 1 : 0,
        tenantId,
        t.name,
        t.language,
      )
    }
    return listWhatsappTemplates(db, tenantId)
  })
}

/**
 * DEC-310: mudança de estado de um modelo avisada pela Meta (webhook
 * `message_template_status_update`). Só toca modelos do catálogo; devolve se mudou algo.
 */
export function applyMetaTemplateStatusEvent(
  db: ClinicDb,
  tenantId: string,
  event: MetaTemplateStatusEntry,
  clock: Clock,
): boolean {
  const known = SYNTHETIC_WHATSAPP_TEMPLATES.some(
    (t) => t.name === event.name && t.language === event.language,
  )
  if (!known) return false
  reconcileWhatsappTemplateCatalog(db, tenantId, 'live', clock)
  const status = mapMetaTemplateStatus(event.status)
  db.run(
    `UPDATE whatsapp_templates
       SET status = ?, source = 'meta', synced_at = ?, rejected_reason = ?, create_error = NULL,
           meta_present = 1
     WHERE tenant_id = ? AND name = ? AND language = ?`,
    status,
    clock.nowMs(),
    storedRejectedReason(status, event.rejectedReason),
    tenantId,
    event.name,
    event.language,
  )
  return true
}

/** Estado de um modelo do catálogo para o Platform Admin (DEC-311): só estados e códigos. */
export type WhatsappTemplateAdminState = {
  name: string
  language: string
  status: WhatsappTemplateStatus
  source: WhatsappTemplateSource
  rejectedReason: string | null
  createError: string | null
  metaPresent: boolean
  syncedAt: number | null
  /** O Tredane cria este modelo na conta da clínica (DEC-311(1)). */
  submitToMeta: boolean
}

/**
 * DEC-311: o estado de cada modelo do catálogo nesta clínica, pela ordem do catálogo, com o
 * motivo da Meta e o erro de criação. Sem textos nem dados de clientes.
 */
export function whatsappTemplateStatesForAdmin(
  db: ClinicDb,
  tenantId: string,
): WhatsappTemplateAdminState[] {
  const rows = new Map(listWhatsappTemplates(db, tenantId).map((r) => [`${r.name}\u0000${r.language}`, r]))
  return SYNTHETIC_WHATSAPP_TEMPLATES.map((t) => {
    const row = rows.get(`${t.name}\u0000${t.language}`)
    return {
      name: t.name,
      language: t.language,
      status: row?.status ?? 'pending',
      source: row?.source ?? 'catalog',
      rejectedReason: row?.rejectedReason ?? null,
      createError: row?.createError ?? null,
      metaPresent: row?.metaPresent ?? false,
      syncedAt: row?.syncedAt ?? null,
      submitToMeta: t.submitToMeta === true,
    }
  })
}

/** O modelo está aprovado nesta clínica (DEC-310: só o estado gravado decide). */
export function isWhatsappTemplateApproved(
  db: ClinicDb,
  tenantId: string,
  name: string,
  language: string,
): boolean {
  return getWhatsappTemplate(db, tenantId, name, language)?.status === 'approved'
}

export function listWhatsappTemplates(
  db: ClinicDb,
  tenantId: string,
  opts: { approvedOnly?: boolean } = {},
): WhatsappTemplateRow[] {
  assertClinicSchemaReady(db)
  const rows = db.all<TplSql>(
    opts.approvedOnly
      ? `SELECT * FROM whatsapp_templates
         WHERE tenant_id = ? AND status = 'approved'
         ORDER BY name ASC`
      : `SELECT * FROM whatsapp_templates
         WHERE tenant_id = ?
         ORDER BY name ASC`,
    tenantId,
  )
  return rows.map(mapRow)
}

export function getWhatsappTemplate(
  db: ClinicDb,
  tenantId: string,
  name: string,
  language: string,
): WhatsappTemplateRow | undefined {
  assertClinicSchemaReady(db)
  const row = db.get<TplSql>(
    `SELECT * FROM whatsapp_templates
     WHERE tenant_id = ? AND name = ? AND language = ?`,
    tenantId,
    name,
    language,
  )
  return row ? mapRow(row) : undefined
}

export function renderTemplateBody(
  preview: string,
  params: Record<string, string>,
): string {
  return preview.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const v = params[key]
    return v != null && v.trim() ? v.trim() : `{{${key}}}`
  })
}

export function validateTemplateSend(
  db: ClinicDb,
  tenantId: string,
  input: {
    name: string
    language: string
    params: Record<string, string>
  },
): { template: WhatsappTemplateRow; body: string } {
  const template = getWhatsappTemplate(db, tenantId, input.name, input.language)
  if (!template) {
    throw new ValidationError(
      'template_not_found',
      'Modelo WhatsApp não encontrado nesta clínica',
    )
  }
  if (template.status !== 'approved') {
    throw new ValidationError(
      'template_not_approved',
      `Modelo não aprovado (estado: ${template.status})`,
    )
  }
  for (const key of template.paramKeys) {
    const v = input.params[key]
    if (v == null || !String(v).trim()) {
      throw new ValidationError(
        'template_param_invalid',
        `Parâmetro obrigatório em falta: ${key}`,
        { param: key },
      )
    }
  }
  for (const key of Object.keys(input.params)) {
    if (!template.paramKeys.includes(key)) {
      throw new ValidationError(
        'template_param_invalid',
        `Parâmetro desconhecido: ${key}`,
        { param: key },
      )
    }
  }
  return {
    template,
    body: renderTemplateBody(template.bodyPreview, input.params),
  }
}
