import { useEffect, useState } from 'react'
import { isAiActorId } from '../../../../clinic/ai-actor'
import type { OpportunityStage, PanelApi, PipelineOpportunity, PipelineStageCount } from '../../api'
import { getClinicTimezone } from '../../clinicTimezone'

/** DEC-251: quem precisa de agir primeiro em cada etapa em andamento. */
export type OpenGroup = 'needs_you' | 'assistant' | 'team'

export const OPEN_GROUP_LABEL: Record<OpenGroup, string> = {
  needs_you: 'Precisa de você',
  assistant: 'Com a assistente',
  team: 'Com a equipe',
}

export function isUrgent(card: PipelineOpportunity): boolean {
  return card.needsPerson === true || (card.stage === 'em_atendimento' && card.hasPendingPix === true)
}

export function openGroupOf(card: PipelineOpportunity): OpenGroup {
  if (isUrgent(card)) return 'needs_you'
  if (isAiActorId(card.assigneeClerkUserId)) return 'assistant'
  return 'team'
}

export function groupOpenCards(
  cards: PipelineOpportunity[],
): Array<{ group: OpenGroup; cards: PipelineOpportunity[] }> {
  const order: OpenGroup[] = ['needs_you', 'assistant', 'team']
  return order
    .map((group) => ({ group, cards: cards.filter((c) => openGroupOf(c) === group) }))
    .filter((g) => g.cards.length > 0)
}

function dayKey(ms: number): string {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: getClinicTimezone() })
}

/** «Hoje», «Ontem» ou «seg., 07/12» no fuso da clínica. */
export function dayLabel(ms: number, now = Date.now()): string {
  const key = dayKey(ms)
  if (key === dayKey(now)) return 'Hoje'
  if (key === dayKey(now - 86_400_000)) return 'Ontem'
  const tz = getClinicTimezone()
  const weekday = new Date(ms).toLocaleDateString('pt-BR', { timeZone: tz, weekday: 'short' })
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${shortDate(ms)}`
}

export function shortDate(ms: number): string {
  return new Date(ms).toLocaleDateString('pt-BR', {
    timeZone: getClinicTimezone(),
    day: '2-digit',
    month: '2-digit',
  })
}

export function shortTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('pt-BR', {
    timeZone: getClinicTimezone(),
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Etapas finais agrupadas pelo dia em que o ciclo entrou na etapa (mais recente primeiro). */
export function groupByDay(
  cards: PipelineOpportunity[],
  now = Date.now(),
): Array<{ key: string; label: string; cards: PipelineOpportunity[] }> {
  const sorted = [...cards].sort(
    (a, b) => (b.stageEnteredAt ?? b.updatedAt) - (a.stageEnteredAt ?? a.updatedAt),
  )
  const groups: Array<{ key: string; label: string; cards: PipelineOpportunity[] }> = []
  for (const card of sorted) {
    const at = card.stageEnteredAt ?? card.updatedAt
    const key = dayKey(at)
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.cards.push(card)
    else groups.push({ key, label: dayLabel(at, now), cards: [card] })
  }
  return groups
}

/** Faixa do topo: quantos cartões há em cada etapa agora (concluídos e perdidos na janela). */
export function stageSegments(
  counts: PipelineStageCount[] | null,
  order: OpportunityStage[],
): Array<{ stage: OpportunityStage; count: number }> {
  const map = new Map((counts ?? []).map((c) => [c.stage, c.count]))
  return order.map((stage) => ({ stage, count: map.get(stage) ?? 0 }))
}

export type ClinicNames = {
  service: (id: string | null | undefined) => string | null
  professional: (id: string | null | undefined) => string | null
}

/** Nomes de serviço e profissional do cadastro, para a linha do cartão. Sem cadastro legível, null. */
export function useClinicNames(api: PanelApi, tenantId: string, generation: number): ClinicNames {
  const [maps, setMaps] = useState<{ services: Map<string, string>; people: Map<string, string> }>({
    services: new Map(),
    people: new Map(),
  })
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const snap = await api.getClinicConfig(tenantId, { generation, expectGeneration: () => generation })
        if (cancelled) return
        setMaps({
          services: new Map(snap.services.map((s) => [s.id, s.name])),
          people: new Map(
            snap.resources.filter((r) => r.kind === 'professional').map((r) => [r.id, r.name]),
          ),
        })
      } catch {
        /* sem cadastro legível: o cartão mostra só a data */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [api, tenantId, generation])
  return {
    service: (id) => (id ? (maps.services.get(id) ?? null) : null),
    professional: (id) => (id ? (maps.people.get(id) ?? null) : null),
  }
}

/** DEC-271(d): nomes curtos da grade fixa das cinco etapas no celular. */
export const STAGE_GRID_LABELS: Record<OpportunityStage, string> = {
  novo_contato: 'Novo',
  em_atendimento: 'Em atend.',
  horario_proposto: 'Em atend.',
  agendado: 'Agendado',
  concluido: 'Concluído',
  perdido: 'Perdido',
}

/** «há 5 min», «há 3 h», «há 2 dias» — quanto tempo o cartão está na etapa. */
export function stayLabel(since: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - since) / 60_000))
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `há ${h} h`
  const d = Math.floor(h / 24)
  return d === 1 ? 'há 1 dia' : `há ${d} dias`
}

/**
 * DEC-271(d): o próximo passo de cada linha numa etapa aberta.
 * - quem precisa de alguém, o Pix à espera, a assistente a atender e o atendimento
 *   em curso → abrir a conversa;
 * - Agendado com horário ligado → ver o horário na Agenda;
 * - com a equipe, sem horário → enviar o link da agenda (DEC-202).
 */
export type NextStep = 'conversation' | 'appointment' | 'agenda_link'

export function nextStepOf(card: PipelineOpportunity): NextStep {
  if (card.cardKind === 'open_attendance') return 'conversation'
  if (isUrgent(card)) return 'conversation'
  if (card.stage === 'agendado') {
    return card.linkedAppointmentId && !card.missingAppointment ? 'appointment' : 'conversation'
  }
  if (isAiActorId(card.assigneeClerkUserId)) return 'conversation'
  return 'agenda_link'
}

export const NEXT_STEP_LABEL: Record<NextStep, string> = {
  conversation: 'Abrir conversa',
  appointment: 'Ver horário',
  agenda_link: 'Enviar agenda',
}

/** Ordem da lista: quem precisa de você primeiro, depois quem está há mais tempo na etapa. */
export function sortOpenCards(cards: PipelineOpportunity[]): PipelineOpportunity[] {
  const since = (c: PipelineOpportunity) => c.stageEnteredAt ?? c.lastInteractionAt ?? c.updatedAt
  return [...cards].sort((a, b) => {
    const ua = isUrgent(a) ? 0 : 1
    const ub = isUrgent(b) ? 0 : 1
    if (ua !== ub) return ua - ub
    return since(a) - since(b)
  })
}

/**
 * DEC-271(g) (Paulo, 11/12/2026): no quadro largo arrasta-se só entre as etapas em andamento.
 * Concluído e Perdido fecham o ciclo: chegam-se pelo menu do cartão ou pelo detalhe, nunca
 * soltando. Agendado nunca muda a etapa sozinho: abre o Agendar e a etapa só muda quando o
 * horário é confirmado (DEC-062).
 */
export const DRAG_STAGES: readonly OpportunityStage[] = ['novo_contato', 'em_atendimento', 'agendado']

/** O que acontece ao levar o cartão a uma etapa, por arrastar ou pelo menu. */
export type MoveIntent = 'none' | 'move' | 'schedule'

/** Cartões que se arrastam e têm menu: um ciclo numa etapa em andamento (o gémeo de atendimento não). */
export function canMoveCard(card: Pick<PipelineOpportunity, 'stage' | 'cardKind'>): boolean {
  return card.cardKind !== 'open_attendance' && DRAG_STAGES.includes(card.stage)
}

export function moveIntent(
  card: Pick<PipelineOpportunity, 'stage' | 'cardKind'>,
  to: OpportunityStage,
  via: 'drop' | 'menu',
): MoveIntent {
  if (!canMoveCard(card) || to === card.stage) return 'none'
  if (to === 'agendado') return 'schedule'
  if (via === 'drop' && !DRAG_STAGES.includes(to)) return 'none'
  return 'move'
}

/**
 * Desfazer uma mudança de etapa (DEC-272): só quando a volta repõe tudo.
 * Concluído e Perdido fecham o ciclo e libertam o bloco reservado, que a volta
 * não recupera; por isso fechar nunca oferece Desfazer.
 */
export function canUndoMove(from: OpportunityStage, to: OpportunityStage): boolean {
  const closes = (s: OpportunityStage) => s === 'concluido' || s === 'perdido'
  return from !== to && !closes(from) && !closes(to)
}

/** Filtro do quadro largo (desktop). */
export type BoardFilter = 'all' | 'mine' | 'unassigned' | 'needs_person'

/**
 * Número de uma coluna do quadro. O quadro carrega no máximo 100 cartões por etapa: o número
 * vem do servidor (a etapa inteira), nunca da contagem dos cartões carregados. Só com busca ou
 * filtro por profissional, que o servidor não conta, vale o que está à vista.
 */
export function boardColumnCount(
  serverCount: PipelineStageCount | undefined,
  filter: BoardFilter,
  visibleLoaded: number,
  narrowed: boolean,
): number {
  if (narrowed || !serverCount) return visibleLoaded
  const fromServer =
    filter === 'all'
      ? serverCount.count
      : filter === 'mine'
        ? serverCount.mineCount
        : filter === 'unassigned'
          ? serverCount.unassignedCount
          : serverCount.needsPersonCount
  return fromServer ?? visibleLoaded
}

/** Cartões da etapa que o quadro não carregou (só os mais recentes vêm, até 100). */
export function notLoadedText(n: number): string | null {
  if (n <= 0) return null
  return n === 1
    ? 'Mais 1 nesta etapa, mais antigo, fora do quadro.'
    : `Mais ${n} nesta etapa, mais antigos, fora do quadro.`
}
