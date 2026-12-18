/**
 * Pré-busca do arranque: pouco depois de a primeira área abrir, o painel pede em segundo plano
 * os dados com que as outras áreas abrem. A resposta fica guardada no cliente da API para o
 * primeiro pedido igual (`api.ts`, `prefetch`), e a primeira visita a cada área abre sem esqueleto.
 * A segunda visita já não precisava disto: a área fica guardada (`KeptAreas.tsx`).
 *
 * Os pedidos vêm de `areaQueries.ts`, os mesmos que as telas usam; um pedido que não coincida
 * só se perde (a tela pede de novo), nunca mostra outra coisa.
 */
import { useEffect, useRef } from 'react'
import type { PanelApi } from '../api'
import {
  agendaMonthQuery,
  agendaOpeningDate,
  agendaRangeQuery,
  BOARD_MAIN_STAGES,
  BOARD_OPEN_STAGES,
  boardStageQuery,
  clientesListQuery,
  inboxListQuery,
} from '../areaQueries'
import type { PanelArea } from '../routes'
import { MEDIA } from '../ui/breakpoints'

/** Espera depois de a primeira área abrir: o que está à vista tem a rede primeiro. */
export const PREFETCH_DELAY_MS = 1500

/** As mesmas larguras que as telas leem (`useMediaQuery`). */
export const NARROW_QUERY = MEDIA.phone
export const WIDE_QUERY = MEDIA.desktop

export type PrefetchInput = {
  api: PanelApi
  tenantId: string
  generation: number
  role: string
  /** Áreas já abertas nesta clínica: guardadas em `KeptAreas`, não precisam de dados. */
  skip: ReadonlySet<PanelArea>
  narrow: boolean
  wide: boolean
  now: number
}

/** Dispara os pedidos de abertura das áreas que o papel vê e que ainda não abriram. */
export function prefetchAreas({ api, tenantId, generation, role, skip, narrow, wide, now }: PrefetchInput): void {
  const opts = { generation, expectGeneration: () => generation, prefetch: true }
  const calls: Array<() => Promise<unknown>> = []
  const want = (area: PanelArea) => !skip.has(area)
  // DEC-240: a profissional só tem a Agenda.
  const staff = role === 'owner' || role === 'attendant'

  if (staff && want('inicio')) {
    calls.push(() => api.getHomeSummary(tenantId, opts))
    calls.push(() => api.listPipelineOpportunities(tenantId, { limit: 1 }, opts))
  }
  if (staff && want('conversas')) {
    calls.push(() => api.listInboxConversations(tenantId, inboxListQuery('all', ''), opts))
  }
  if (staff && want('clientes')) {
    calls.push(() => api.listInboxContacts(tenantId, clientesListQuery('all', ''), opts))
  }
  if (staff && want('acompanhamento')) {
    // Desktop: o quadro com todas as colunas; abaixo, a lista das etapas em andamento (DEC-357).
    for (const stage of wide ? BOARD_MAIN_STAGES : BOARD_OPEN_STAGES) {
      calls.push(() => api.listPipelineOpportunities(tenantId, boardStageQuery(stage), opts))
    }
  }
  if (want('agenda')) {
    const date = agendaOpeningDate(now)
    calls.push(() => api.queryAgenda(tenantId, agendaRangeQuery(date, 'day', narrow), opts))
    if (wide) calls.push(() => api.queryAgenda(tenantId, agendaMonthQuery(date.slice(0, 7)), opts))
    calls.push(() => api.getMemberPreferences(tenantId, opts))
  }
  // O cadastro serve ao Início e à Agenda; é pedido uma vez, para a primeira que abrir.
  if (staff ? want('inicio') || want('agenda') : want('agenda')) {
    calls.push(() => api.getClinicConfig(tenantId, opts))
  }

  for (const call of calls) {
    // Falhou a pré-busca: a tela pede quando abrir, como antes.
    void Promise.resolve().then(call).catch(() => undefined)
  }
}

function saveData(): boolean {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  return conn?.saveData === true
}

/**
 * Uma pré-busca por clínica, geração e papel (DEC-017): mudou o contexto, as respostas
 * guardadas caem e a pré-busca corre de novo para o contexto novo.
 */
export function useAreaPrefetch({
  api,
  tenantId,
  generation,
  role,
  area,
}: {
  api: PanelApi | null
  tenantId: string
  generation: number
  role: string
  area: PanelArea
}): void {
  const visited = useRef<{ scope: string; areas: Set<PanelArea> }>({ scope: '', areas: new Set() })
  const scope = `${tenantId}:${generation}:${role}`
  if (visited.current.scope !== scope) visited.current = { scope, areas: new Set() }
  visited.current.areas.add(area)

  useEffect(() => {
    if (!api || typeof api.dropPrefetched !== 'function') return
    if (typeof navigator !== 'undefined' && (navigator.onLine === false || saveData())) return
    const timer = window.setTimeout(() => {
      const mq = (q: string) => typeof window.matchMedia === 'function' && window.matchMedia(q).matches
      prefetchAreas({
        api,
        tenantId,
        generation,
        role,
        skip: visited.current.areas,
        narrow: mq(NARROW_QUERY),
        wide: mq(WIDE_QUERY),
        now: Date.now(),
      })
    }, PREFETCH_DELAY_MS)
    return () => {
      window.clearTimeout(timer)
      api.dropPrefetched()
    }
  }, [api, tenantId, generation, role])
}
