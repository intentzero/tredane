/**
 * Lista cronológica do dia (celular, M-06): compromissos soltos e, para sala
 * com mais de um lugar (DEC-059), um bloco por faixa com as pessoas dentro.
 * Puro, sem React.
 *
 * Confirmado (Paulo, Agenda sem «Livre»): a lista não inclui cartões de
 * horário livre — só compromissos (e blocos de sala); o FAB cobre Agendar.
 * Revisto pela DEC-231 (3): com uma só profissional escolhida, os blocos livres
 * dela entram na lista (`free`), mas só num dia que já tem marcações (M-59 não muda).
 */
import type { AgendaAppointmentItem, AgendaPendingPix } from '../../api'

const STEP = 15 * 60_000

export type DayEntry =
  | { kind: 'apt'; key: string; startsAt: number; item: AgendaAppointmentItem }
  | {
      kind: 'room'
      key: string
      startsAt: number
      endsAt: number
      roomName: string
      capacity: number
      peak: number
      items: AgendaAppointmentItem[]
    }
  | { kind: 'now'; key: string; startsAt: number }
  | {
      kind: 'free'
      key: string
      startsAt: number
      endsAt: number
      professionalId: string
      professionalName: string
      /** DEC-236: Pix pendente que cai neste livre (nota, sem reservar). */
      pendingPixAt?: number
    }
  /** DEC-250: bloqueio (folga, feriado…) dentro do dia, com rótulo. */
  | { kind: 'block'; key: string; startsAt: number; endsAt: number; reason: string; scope: 'professional' | 'clinic' }
  /** DEC-250: Pix de sinal por pagar com horário neste dia; o horário não está reservado (DEC-047). */
  | { kind: 'pix'; key: string; startsAt: number; pix: AgendaPendingPix }
  /** DEC-250: fim do expediente do dia. */
  | { kind: 'end'; key: string; startsAt: number }

export type DayBlock = { id: string; startsAt: number; endsAt: number; reason: string; scope: 'professional' | 'clinic' }

/** DEC-250: o que a lista do dia mostra além de marcações e livres. */
export type DayExtras = {
  blocks?: readonly DayBlock[]
  pendingPix?: readonly AgendaPendingPix[]
  /** Fim do expediente (ms); null ou ausente = sem marca. */
  closesAt?: number | null
}

/** Bloco livre de uma profissional (vem de `freeSlotsOfDay`). */
export type DayFreeBlock = {
  key: string
  professionalId: string
  professionalName: string
  startsAt: number
  endsAt: number
  pendingPixAt?: number
}

function peakOf(items: AgendaAppointmentItem[], from: number, to: number): number {
  let peak = 0
  for (let t = from; t < to; t += STEP) {
    let n = 0
    for (const it of items) if (it.startsAt < t + STEP && it.occupiesUntil > t) n += 1
    if (n > peak) peak = n
  }
  return peak
}

/** Pessoas da faixa agrupadas por sala quando a capacidade é maior que 1. */
export function buildDayEntries(
  items: AgendaAppointmentItem[],
  roomCapacity: ReadonlyMap<string, number>,
  now: number | null,
  free: readonly DayFreeBlock[] = [],
  extras: DayExtras = {},
): DayEntry[] {
  const entries: DayEntry[] = []
  const byRoom = new Map<string, AgendaAppointmentItem[]>()
  for (const it of items) {
    const cap = it.roomResourceId ? (roomCapacity.get(it.roomResourceId) ?? 1) : 1
    if (it.roomResourceId && cap > 1) {
      const list = byRoom.get(it.roomResourceId) ?? []
      list.push(it)
      byRoom.set(it.roomResourceId, list)
    } else {
      entries.push({ kind: 'apt', key: it.id, startsAt: it.startsAt, item: it })
    }
  }
  for (const [roomId, list] of byRoom) {
    const sorted = [...list].sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id))
    let cluster: AgendaAppointmentItem[] = []
    let clusterEnd = 0
    const flush = () => {
      if (cluster.length === 0) return
      const startsAt = cluster[0]!.startsAt
      entries.push({
        kind: 'room',
        key: `${roomId}:${startsAt}`,
        startsAt,
        endsAt: clusterEnd,
        roomName: cluster[0]!.roomResourceName ?? 'Sala',
        capacity: roomCapacity.get(roomId) ?? 1,
        peak: peakOf(cluster, startsAt, clusterEnd),
        items: cluster,
      })
      cluster = []
    }
    for (const it of sorted) {
      if (cluster.length > 0 && it.startsAt >= clusterEnd) flush()
      cluster.push(it)
      clusterEnd = Math.max(clusterEnd, it.occupiesUntil, it.endsAt)
    }
    flush()
  }
  // DEC-231 (3): livres só entre marcações reais — dia vazio continua sem cartões «Livre».
  if (entries.length > 0) {
    for (const f of free) entries.push({ kind: 'free', ...f, key: `free:${f.key}` })
    // DEC-250: bloqueios, Pix pendente e fim do expediente só num dia que já tem marcações.
    const seen = new Set<string>()
    for (const b of extras.blocks ?? []) {
      if (seen.has(b.id)) continue
      seen.add(b.id)
      entries.push({ kind: 'block', key: `block:${b.id}`, startsAt: b.startsAt, endsAt: b.endsAt, reason: b.reason, scope: b.scope })
    }
    for (const p of extras.pendingPix ?? []) entries.push({ kind: 'pix', key: `pix:${p.id}`, startsAt: p.startsAt, pix: p })
    // O fim do expediente fecha a lista; com algo marcado depois dessa hora, a linha enganaria.
    const closesAt = extras.closesAt
    if (closesAt != null && entries.every((e) => e.startsAt < closesAt)) {
      entries.push({ kind: 'end', key: 'end', startsAt: closesAt })
    }
  }
  // O fim do expediente fecha a lista, mesmo com um horário que passe dele.
  entries.sort((a, b) => Number(a.kind === 'end') - Number(b.kind === 'end') || a.startsAt - b.startsAt || a.key.localeCompare(b.key))
  if (now != null && entries.length > 0) {
    // «Agora» entra por hora: depois das 18h fica por baixo do «Fim do expediente», não por cima.
    const idx = entries.findIndex((e) => e.startsAt > now)
    const marker: DayEntry = { kind: 'now', key: 'now', startsAt: now }
    if (idx === -1) entries.push(marker)
    else entries.splice(idx, 0, marker)
  }
  return entries
}

const TITLES = new Set(['dr', 'dr.', 'dra', 'dra.', 'sr', 'sra'])

/** Primeiro nome sem título: «Dra. Paula» → «Paula». */
export function shortName(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w && !TITLES.has(w.toLowerCase()))
  return words[0] ?? name
}

/**
 * Largura da coluna de nomes nas faixas da agenda (Dia e Semana no celular): cabe o primeiro
 * nome mais comprido da lista, com folga de duas letras (o negrito é mais largo do que `ch`),
 * entre 5 e 11 caracteres. Antes era uma largura fixa e «Conceição» cortava ao lado de
 * «Luíza»; acima de 9 letras corta com reticências para a barra do expediente não sumir.
 */
export function laneNameWidth(names: readonly string[]): string {
  const longest = names.reduce((n, name) => Math.max(n, [...shortName(name)].length), 0)
  return `${Math.min(11, Math.max(5, longest + 2))}ch`
}

/**
 * Largura da primeira coluna da Semana em linhas (tablet e desktop), em px: cabe o rótulo mais
 * comprido (nome curto da profissional ou nome inteiro da sala, como «Sala 2 — Facial e corporal»).
 * O JS precisa do número para as contas de rolagem, por isso é uma estimativa por letra, com folga
 * (Roboto 14 px semibold mede ~6,2 px por letra nestes rótulos; contamos 7,2). Entre 136 px e `max`
 * (240 no desktop; 160 no tablet, onde a grade é estreita e a 240 só cabia um dia à vista): acima
 * disso o rótulo corta com reticências e o nome inteiro fica no `title` e no nome acessível.
 */
export const TEAM_GUTTER_MAX_DESKTOP = 240
export const TEAM_GUTTER_MAX_TABLET = 160

export function teamGutterWidth(labels: readonly string[], max = TEAM_GUTTER_MAX_DESKTOP): number {
  const longest = labels.reduce((n, label) => Math.max(n, [...label].length), 0)
  // padding 16 + 8, quadrado da cor 12, espaço 8 e 4 de folga
  return Math.min(max, Math.max(136, Math.ceil(48 + longest * 7.2)))
}

/** Tom (0–3) estável por posição na lista de profissionais. */
export const PROFESSIONAL_TONES = 4
