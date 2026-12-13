/**
 * DEC-310 — origem do estado de cada modelo de WhatsApp da clínica.
 * `meta`: estado lido da conta Meta da clínica. `synthetic`: catálogo aprovado do modo
 * sintético (local e testes). `catalog`: linha criada pelo Tredane sem leitura da Meta,
 * sempre pendente fora do modo sintético. As linhas antigas vieram do catálogo sintético
 * (todas «aprovadas», sem perguntar à Meta), por isso nascem `catalog`: fora do modo
 * sintético a reconciliação passa-as a pendentes até a Meta dizer o contrário.
 */
export const MIGRATION_ID = 91
export const MIGRATION_NAME = '0091_whatsapp_template_source'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE whatsapp_templates ADD COLUMN source TEXT NOT NULL DEFAULT 'catalog'
    CHECK (source IN ('catalog', 'synthetic', 'meta'))`,
]
