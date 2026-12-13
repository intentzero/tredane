/**
 * Âmbito «Base de conhecimento» do export/import (DEC-303, Confirmado 13/12/2026).
 *
 * Leva categorias e entradas (pergunta, resposta, pistas e estado). A entrada gerada da
 * política do sinal (`source_key`) não vai no ficheiro: o destino refá-la a partir das suas
 * regras. No import procura-se pelo id e depois pela categoria e pela pergunta sem acentos,
 * e nunca se apaga o que falta no ficheiro. As entradas publicadas chegam publicadas até ao
 * limite do piloto; acima dele chegam em rascunho, com aviso.
 */
import type { Clock } from '../../db/clock'
import { ValidationError } from '../errors'
import type { ClinicDb } from '../store'
import {
  KNOWLEDGE_MAX_PUBLISHED,
  foldKnowledgeText,
  listKnowledgeCategories,
  listKnowledgeEntries,
  upsertKnowledgeCategory,
  upsertKnowledgeEntry,
  type KnowledgeEntryStatus,
} from './knowledge'

export type CatalogExportKnowledge = {
  categories: Array<{ id: string; name: string; sortOrder: number }>
  entries: Array<{
    id: string
    categoryId: string
    question: string
    answer: string
    matchCues: string[]
    status: KnowledgeEntryStatus
  }>
}

export type KnowledgePlanItem = {
  scope: 'knowledge'
  action: 'create' | 'update' | 'skip'
  sourceId: string
  targetId: string | null
  name: string
  detail?: string
}

export type KnowledgeWarning = { code: string; message: string; sourceId?: string }

export function exportKnowledge(db: ClinicDb, tenantId: string): CatalogExportKnowledge {
  const entries = listKnowledgeEntries(db, tenantId).filter((e) => e.sourceKey == null)
  const usedCategories = new Set(entries.map((e) => e.categoryId))
  return {
    categories: listKnowledgeCategories(db, tenantId)
      .filter((c) => usedCategories.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder })),
    entries: entries
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .map((e) => ({
        id: e.id,
        categoryId: e.categoryId,
        question: e.question,
        answer: e.answer,
        matchCues: e.matchCues,
        status: e.status,
      })),
  }
}

function isObj(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function parseKnowledge(input: unknown): CatalogExportKnowledge {
  if (!isObj(input)) {
    throw new ValidationError('invalid_catalog_knowledge', 'base de conhecimento inválida no ficheiro')
  }
  const categories = (Array.isArray(input.categories) ? input.categories : [])
    .filter(isObj)
    .map((c) => {
      const id = str(c.id)
      const name = str(c.name)
      if (!id || !name) {
        throw new ValidationError('invalid_catalog_knowledge', 'categoria sem id ou nome no ficheiro')
      }
      return { id, name, sortOrder: typeof c.sortOrder === 'number' ? Math.trunc(c.sortOrder) : 0 }
    })
  const categoryIds = new Set(categories.map((c) => c.id))
  const entries = (Array.isArray(input.entries) ? input.entries : [])
    .filter(isObj)
    .map((e) => {
      const id = str(e.id)
      const categoryId = str(e.categoryId)
      const question = str(e.question)
      const answer = str(e.answer)
      if (!id || !categoryId || !question || !answer || !categoryIds.has(categoryId)) {
        throw new ValidationError('invalid_catalog_knowledge', 'entrada incompleta no ficheiro')
      }
      return {
        id,
        categoryId,
        question,
        answer,
        matchCues: Array.isArray(e.matchCues)
          ? e.matchCues.filter((x): x is string => typeof x === 'string')
          : [],
        status: (e.status === 'published' ? 'published' : 'draft') as KnowledgeEntryStatus,
      }
    })
  return { categories, entries }
}

export function importKnowledge(
  db: ClinicDb,
  tenantId: string,
  incoming: CatalogExportKnowledge,
  clock: Clock,
  opts: {
    apply: boolean
    actor: string
    items: { push: (...items: KnowledgePlanItem[]) => number }
    warnings: { push: (...items: KnowledgeWarning[]) => number }
  },
): { categories: Record<string, string>; entries: Record<string, string> } {
  const categoryMap = new Map<string, string>()
  const entryMap = new Map<string, string>()
  const localCategories = listKnowledgeCategories(db, tenantId)

  for (const cat of incoming.categories) {
    const match =
      localCategories.find((c) => c.id === cat.id) ??
      localCategories.find((c) => foldKnowledgeText(c.name) === foldKnowledgeText(cat.name))
    if (match) {
      categoryMap.set(cat.id, match.id)
      continue
    }
    opts.items.push({
      scope: 'knowledge',
      action: 'create',
      sourceId: cat.id,
      targetId: null,
      name: `Categoria «${cat.name}»`,
    })
    if (opts.apply) {
      const created = upsertKnowledgeCategory(
        db,
        tenantId,
        { name: cat.name, sortOrder: cat.sortOrder },
        clock,
      )
      categoryMap.set(cat.id, created.id)
      localCategories.push(created)
    }
  }

  const localEntries = listKnowledgeEntries(db, tenantId)
  let published = localEntries.filter((e) => e.status === 'published').length
  let demoted = 0

  for (const entry of incoming.entries) {
    const targetCategoryId = categoryMap.get(entry.categoryId) ?? null
    const match =
      localEntries.find((e) => e.id === entry.id) ??
      (targetCategoryId
        ? localEntries.find(
          (e) =>
            e.categoryId === targetCategoryId &&
            foldKnowledgeText(e.question) === foldKnowledgeText(entry.question),
        )
        : undefined)

    if (match?.sourceKey) {
      opts.items.push({
        scope: 'knowledge',
        action: 'skip',
        sourceId: entry.id,
        targetId: match.id,
        name: entry.question,
        detail: 'entrada gerida pelo sistema',
      })
      continue
    }

    // Limite de publicadas do piloto: conta como ficará depois desta entrada.
    let status = entry.status
    const wasPublished = match?.status === 'published'
    if (status === 'published' && !wasPublished) {
      if (published >= KNOWLEDGE_MAX_PUBLISHED) {
        status = 'draft'
        demoted += 1
      } else {
        published += 1
      }
    } else if (status === 'draft' && wasPublished) {
      published -= 1
    }

    opts.items.push({
      scope: 'knowledge',
      action: match ? 'update' : 'create',
      sourceId: entry.id,
      targetId: match?.id ?? null,
      name: entry.question,
      detail: status === 'published' ? 'publicada' : 'rascunho',
    })
    if (!opts.apply) continue
    if (!targetCategoryId) {
      throw new ValidationError('invalid_catalog_knowledge', 'categoria da entrada não encontrada')
    }
    const saved = upsertKnowledgeEntry(
      db,
      tenantId,
      {
        ...(match ? { id: match.id } : {}),
        categoryId: targetCategoryId,
        question: entry.question,
        answer: entry.answer,
        matchCues: entry.matchCues,
        status,
      },
      opts.actor,
      clock,
    )
    entryMap.set(entry.id, saved.id)
    if (!match) localEntries.push(saved)
  }

  if (demoted > 0) {
    opts.warnings.push({
      code: 'knowledge_published_limit',
      message: `${demoted} entrada${demoted === 1 ? '' : 's'} publicada${demoted === 1 ? '' : 's'} no ficheiro chega${demoted === 1 ? '' : 'm'} em rascunho: o limite é ${KNOWLEDGE_MAX_PUBLISHED} publicadas.`,
    })
  }

  return { categories: Object.fromEntries(categoryMap), entries: Object.fromEntries(entryMap) }
}
