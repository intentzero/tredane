import { MAX_BOUND_PARAMS, type SqlValue } from './store'

/**
 * Lista `IN (...)` feita de dados (ids de contatos, conversas…), em partes que
 * cabem no teto de parâmetros do SQLite do DO (`MAX_BOUND_PARAMS`).
 *
 * `fixedParams` é quantos outros parâmetros a consulta liga além da lista
 * (tenant, tempo…). `query` recebe os `?` da parte e a parte; os resultados
 * são concatenados pela ordem das partes. Serve para consultas cujo resultado
 * se agrupa por elemento da lista (cada id cai numa só parte); uma ordenação
 * ou um LIMIT globais não atravessam as partes.
 *
 * Regra do repositório: lista `IN (${...})` montada a partir de dados passa
 * por aqui (`sql-in.test.ts` verifica no código).
 */
export function allInChunks<V extends SqlValue, R>(
  values: readonly V[],
  fixedParams: number,
  query: (marks: string, chunk: V[]) => R[],
): R[] {
  if (values.length === 0) return []
  const size = MAX_BOUND_PARAMS - fixedParams
  if (size < 1) {
    throw new Error(`allInChunks: ${fixedParams} parâmetros fixos não deixam lugar à lista`)
  }
  const out: R[] = []
  for (let i = 0; i < values.length; i += size) {
    const chunk = values.slice(i, i + size)
    const marks = chunk.map(() => '?').join(', ')
    for (const row of query(marks, chunk)) out.push(row)
  }
  return out
}
