import { useEffect, useMemo, useRef, useState } from 'react'
import { PanelApiError, type AgendaAppointmentItem, type AgendaProfessionalAvailability, type AgendaViewResponse, type PanelApi } from '../../api'

/**
 * DEC-261 — a Semana rola para os lados: a grade é uma faixa contínua de dias, carregada em
 * blocos de sete alinhados a hoje (hoje, hoje + 7, hoje − 7, …). Mantém-se carregado o que
 * cobre uma semana antes e duas depois do primeiro dia à vista. Os blocos já carregados ficam
 * (nunca saem colunas à esquerda a meio da rolagem); os que estavam longe numa atualização
 * recarregam quando voltam a ser precisos. O servidor continua a decidir tudo: o cliente só junta as respostas.
 */

export function shiftCivil(date: string, delta: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(Date.UTC(y!, m! - 1, d! + delta))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export function civilDiff(from: string, to: string): number {
  const ms = (s: string) => {
    const [y, m, d] = s.split('-').map(Number)
    return Date.UTC(y!, m! - 1, d!)
  }
  return Math.round((ms(to) - ms(from)) / 86_400_000)
}

/** Início do bloco de sete dias (alinhado a hoje) que contém `day`. */
export function chunkStartOf(day: string, today: string): string {
  return shiftCivil(today, 7 * Math.floor(civilDiff(today, day) / 7))
}

/** Blocos que cobrem de uma semana antes a duas semanas depois do primeiro dia à vista. */
export function neededChunks(anchor: string, today: string): string[] {
  const first = chunkStartOf(shiftCivil(anchor, -7), today)
  const last = chunkStartOf(shiftCivil(anchor, 13), today)
  const out: string[] = []
  for (let s = first; s <= last; s = shiftCivil(s, 7)) out.push(s)
  return out
}

export type WeekStrip = {
  /** Dias seguidos carregados (ou a carregar), do primeiro ao último bloco. */
  days: string[]
  appointments: AgendaAppointmentItem[]
  availability: AgendaProfessionalAvailability[] | undefined
  /** O bloco do primeiro dia à vista já chegou. */
  ready: boolean
}

/** Junta os blocos numa faixa: marcações sem repetir e a disponibilidade de cada profissional por dia. */
export function mergeChunks(chunks: ReadonlyMap<string, AgendaViewResponse>): Omit<WeekStrip, 'ready'> {
  const starts = [...chunks.keys()].sort()
  if (starts.length === 0) return { days: [], appointments: [], availability: undefined }
  const days: string[] = []
  for (let d = starts[0]!; d <= shiftCivil(starts[starts.length - 1]!, 6); d = shiftCivil(d, 1)) days.push(d)
  const seen = new Set<string>()
  const appointments: AgendaAppointmentItem[] = []
  const pros = new Map<string, AgendaProfessionalAvailability>()
  let anyAvailability = false
  for (const s of starts) {
    const res = chunks.get(s)!
    for (const a of res.appointments) {
      if (seen.has(a.id)) continue
      seen.add(a.id)
      appointments.push(a)
    }
    if (!res.availability) continue
    anyAvailability = true
    for (const p of res.availability) {
      const cur = pros.get(p.professionalId) ?? { ...p, days: [] }
      const dates = new Set(cur.days.map((d) => d.date))
      cur.days = [...cur.days, ...p.days.filter((d) => !dates.has(d.date))]
      pros.set(p.professionalId, cur)
    }
  }
  return { days, appointments, availability: anyAvailability ? [...pros.values()] : undefined }
}

type Options = {
  api: PanelApi
  tenantId: string
  generation: number
  enabled: boolean
  /** Primeiro dia à vista. */
  anchor: string
  today: string
  /** Muda quando a agenda principal recarrega (tempo real, sondagem): os blocos recarregam também. */
  refreshKey: unknown
}

export function useWeekStrip({ api, tenantId, generation, enabled, anchor, today, refreshKey }: Options): WeekStrip {
  const [chunks, setChunks] = useState<ReadonlyMap<string, AgendaViewResponse>>(new Map())
  const inflight = useRef(new Set<string>())
  /** Blocos que ficaram longe numa atualização: os dados podem estar velhos. */
  const stale = useRef(new Set<string>())
  const scope = `${tenantId}:${generation}`
  const scopeRef = useRef(scope)

  // Outra clínica ou outra sessão: nada do que estava carregado serve (DEC-017).
  useEffect(() => {
    if (scopeRef.current === scope) return
    scopeRef.current = scope
    inflight.current.clear()
    stale.current.clear()
    setChunks(new Map())
  }, [scope])

  const fetchChunk = (start: string) => {
    inflight.current.add(start)
    stale.current.delete(start)
    const asked = scope
    api
      .queryAgenda(tenantId, { date: start, view: 'week', weekStart: 'date' }, { generation, expectGeneration: () => generation })
      .then((res) => {
        if (scopeRef.current !== asked) return
        setChunks((cur) => new Map(cur).set(start, res))
      })
      .catch((err) => {
        if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
        // Sem este bloco os dias ficam vazios até à próxima atualização; a grade não parte.
      })
      .finally(() => inflight.current.delete(start))
  }

  const needed = enabled ? neededChunks(anchor, today) : []
  const neededKey = needed.join(',')

  useEffect(() => {
    if (!enabled) return
    for (const s of neededKey.split(',')) {
      if ((!chunks.has(s) || stale.current.has(s)) && !inflight.current.has(s)) fetchChunk(s)
    }
    // fetchChunk lê o que precisa de refs e do âmbito; chunks só decide o que falta.
  }, [enabled, neededKey, chunks, scope])

  // A agenda mudou: recarrega o que está à volta; o que ficou longe recarrega quando voltar a ser preciso.
  const lastRefresh = useRef(refreshKey)
  useEffect(() => {
    if (lastRefresh.current === refreshKey) return
    lastRefresh.current = refreshKey
    if (!enabled) return
    const keep = new Set(neededKey.split(','))
    for (const s of chunks.keys()) if (!keep.has(s)) stale.current.add(s)
    for (const s of keep) if (!inflight.current.has(s)) fetchChunk(s)
  }, [refreshKey])

  const merged = useMemo(() => mergeChunks(chunks), [chunks])
  return { ...merged, ready: enabled && chunks.has(chunkStartOf(anchor, today)) }
}
