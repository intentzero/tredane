import type { InboxConversation } from '../../api'
import { attendanceOf } from '../../../../clinic/inbox/attendance'

/**
 * DEC-162 (Paulo, 11/11/2026): a lista de Conversas agrupa por urgência.
 * - «Sem responsável»: conversa aberta (não encerrada) sem ninguém atribuído.
 * - «Esperando sua resposta»: com responsável e a última mensagem é do cliente.
 * - «Em dia»: o resto (a equipe respondeu por último, ou encerrada).
 *
 * Em aberto (DEC-162): para o Responsável, «Esperando sua resposta» mostra
 * todas as atribuídas, não só as dele, até a regra ser decidida.
 */
export type UrgencyGroup = 'unassigned' | 'waiting' | 'ok'

export const URGENCY_ORDER: UrgencyGroup[] = ['unassigned', 'waiting', 'ok']

export function urgencyGroup(c: InboxConversation): UrgencyGroup {
  if (c.status !== 'closed' && !c.assigneeClerkUserId) return 'unassigned'
  if (c.status !== 'closed' && c.lastMessageDirection === 'inbound') return 'waiting'
  return 'ok'
}

export function urgencyGroupLabel(group: UrgencyGroup): string {
  switch (group) {
    case 'unassigned':
      return 'Sem ninguém a atender'
    case 'waiting':
      return 'Esperando sua resposta'
    case 'ok':
      return 'Em dia'
  }
}

/** Agrupa mantendo a ordem da API dentro de cada grupo; omite grupos vazios. */
export function groupByUrgency(
  list: InboxConversation[],
): Array<{ group: UrgencyGroup; items: InboxConversation[] }> {
  const buckets: Record<UrgencyGroup, InboxConversation[]> = { unassigned: [], waiting: [], ok: [] }
  for (const c of list) buckets[urgencyGroup(c)].push(c)
  return URGENCY_ORDER.filter((g) => buckets[g].length > 0).map((g) => ({ group: g, items: buckets[g] }))
}

/** O cliente falou por último e ninguém respondeu: mostrar a espera em vez da data. */
export function isWaitingOnTeam(c: InboxConversation): boolean {
  return c.status !== 'closed' && c.lastMessageDirection === 'inbound' && c.lastMessageAt != null
}

/** Responsável «IA» do atendimento automático (mesmo id do servidor, `AI_ACTOR_ID`). */
export const AI_ASSIGNEE_ID = 'system:ai-autodraft'

/** DEC-231 (4): a IA está a atender — etiqueta da linha, não grupo. */
export function isAiAttending(c: InboxConversation): boolean {
  return attendanceOf(c) === 'ai'
}

/** DEC-231 (1): minutos de horário aberto até a espera ficar em âmbar. */
export const WAIT_ALERT_MINUTES = 15

/**
 * DEC-231 (1): a espera só fica em âmbar quando completa 15 min de horário
 * aberto da clínica. O servidor manda o instante (`waitAlertAt`); resposta
 * antiga sem o campo cai para 15 min corridos.
 */
export function isWaitOverdue(c: InboxConversation, now = Date.now()): boolean {
  if (!isWaitingOnTeam(c)) return false
  if (c.waitAlertAt !== undefined) return c.waitAlertAt != null && now >= c.waitAlertAt
  return now - (c.lastMessageAt as number) >= WAIT_ALERT_MINUTES * 60_000
}

/**
 * «espera há N» — formato curto: min, h, d (DEC-231 fecha o ponto da DEC-162).
 */
export function waitingLabel(since: number, now = Date.now()): string {
  return `espera ${elapsedLabel(since, now)}`
}

/**
 * «agora», «há N min», «há N h», «há N d»: o único jeito de dizer há quanto tempo algo começou
 * no formato curto. Um componente nunca conta minutos à mão (a faixa «Precisa de alguém»
 * chegou a dizer «há 5614 min»); `elapsedCopy.fence.test.ts` recusa-o.
 */
export function elapsedLabel(since: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - since) / 60_000))
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `há ${h} h`
  return `há ${Math.floor(h / 24)} d`
}
