/**
 * Pedidos com que cada área do painel abre. As telas e a pré-busca do arranque
 * (`shell/prefetchAreas.ts`) montam-nos daqui, para pedirem o mesmo endereço:
 * a resposta pré-buscada só serve a um pedido igual (`api.ts`, `prefetch`).
 */
import type { InboxFilter, OpportunityStage } from './api'
import { upcomingCivilDates } from './screens/agenda/format'
import { shiftCivil } from './screens/agenda/weekStrip'

/** Fuso com que a Agenda escolhe o dia de abertura (antes de ler o cadastro). */
export const AGENDA_DEFAULT_TZ = 'America/Sao_Paulo'

/** Conversas (TEL-02): a lista com o filtro e a busca à vista. */
export function inboxListQuery(filter: InboxFilter, q: string) {
  return { filter, q: q.trim() || undefined, limit: 50 }
}

/** DEC-281 (M-121): filtros por etiqueta do perfil; a regra é a da ficha, calculada no servidor. */
export type ClientesLabelFilter = 'frequente' | 'falta' | 'sem_voltar'

export type ClientesQueryFilter =
  | 'all'
  | 'blocked'
  | 'with_appointment'
  | 'concluded'
  | 'birthday_month'
  | ClientesLabelFilter

/** Clientes: o diretório com o filtro e a busca à vista. */
export function clientesListQuery(filter: ClientesQueryFilter, q: string) {
  return { q: q.trim() || undefined, filter }
}

/** Etapas com coluna própria no quadro largo, incluindo o destino terminal DEC-228. */
export const BOARD_MAIN_STAGES: OpportunityStage[] = [
  'novo_contato',
  'em_atendimento',
  'agendado',
  'concluido',
  'perdido',
]

/** DEC-357: as etapas que a lista estreita (celular e tablet) mostra juntas ao abrir. */
export const BOARD_OPEN_STAGES: OpportunityStage[] = ['novo_contato', 'em_atendimento', 'agendado']

export type BoardClosedStage = 'concluido' | 'perdido'

/** As etapas que fecham o ciclo: na lista estreita abrem à parte, cada uma com a sua janela. */
export const BOARD_CLOSED_STAGES: BoardClosedStage[] = ['concluido', 'perdido']

/** Acompanhar: as oportunidades de uma etapa. */
export function boardStageQuery(stage: OpportunityStage) {
  // Concluído e Perdido são etapas finais (oportunidade «closed»): sem isto vêm sempre vazias.
  return { stage, limit: 100, includeClosed: stage === 'concluido' || stage === 'perdido' }
}

/** O dia com que a Agenda abre sem data na rota. */
export function agendaOpeningDate(nowMs: number): string {
  return upcomingCivilDates(AGENDA_DEFAULT_TZ, nowMs, 1)[0]!
}

/** Agenda: a faixa pedida para o Dia ou a Semana à vista. */
export function agendaRangeQuery(date: string, view: 'day' | 'week', narrow: boolean) {
  // DEC-260: a Semana começa no dia escolhido; o Dia mantém a faixa de segunda a domingo.
  // DEC-316: no Dia do celular a janela é de sete dias em torno do dia (três antes, três
  // depois): o dia ao lado, que espreita no deslize, já tem dados em qualquer dia da semana
  // (na fronteira entre semanas ele chegava depois e aparecia primeiro como esqueleto).
  return narrow && view === 'day'
    ? { date: shiftCivil(date, -3), view: 'week' as const, weekStart: 'date' as const }
    : { date, view: 'week' as const, weekStart: view === 'week' ? ('date' as const) : ('monday' as const) }
}

/** Agenda no desktop: o mês pequeno ao lado da grade. */
export function agendaMonthQuery(month: string) {
  return { date: `${month}-01`, view: 'month' as const }
}
