/**
 * DEC-254 — estado de atendimento de uma conversa: **uma** derivação, usada pelo servidor
 * (campo `attendance` da API) e pelo painel (selo da lista, cabeçalho e ficha do contato).
 * Sem imports de base de dados: o cliente importa este módulo.
 *
 * Ordem: encerrada (com motivo) > precisa de alguém > IA > equipe > sem responsável.
 * Uma conversa encerrada nunca é «IA atendendo», mesmo com a IA como responsável.
 */
import { isAiActorId } from '../ai-actor'

export type AttendanceKind =
  | 'closed_idle'
  | 'closed_client'
  | 'closed_staff'
  | 'closed_blocked'
  | 'closed'
  | 'needs_person'
  | 'ai'
  | 'staff'
  | 'new'
  | 'unassigned'

export type AttendanceInput = {
  status: 'new' | 'open' | 'closed'
  closedReason?: 'idle' | 'client' | 'staff' | 'blocked' | null
  assigneeClerkUserId: string | null
  needsPerson?: boolean
}

export function attendanceOf(c: AttendanceInput): AttendanceKind {
  if (c.status === 'closed') {
    switch (c.closedReason) {
      case 'idle':
        return 'closed_idle'
      case 'client':
        return 'closed_client'
      case 'staff':
        return 'closed_staff'
      case 'blocked':
        return 'closed_blocked'
      default:
        return 'closed'
    }
  }
  if (c.needsPerson === true) return 'needs_person'
  if (isAiActorId(c.assigneeClerkUserId)) return 'ai'
  if (c.assigneeClerkUserId) return 'staff'
  return c.status === 'new' ? 'new' : 'unassigned'
}

export function isClosedAttendance(kind: AttendanceKind): boolean {
  return kind.startsWith('closed')
}

/** Texto do selo. `staff` mostra quem atende noutra linha; aqui fica o estado genérico. */
export function attendanceLabel(kind: AttendanceKind): string {
  switch (kind) {
    case 'closed_idle':
      return 'Encerrada · sem resposta'
    case 'closed_client':
      return 'Encerrada pela cliente'
    case 'closed_staff':
      return 'Encerrada pela equipe'
    case 'closed_blocked':
      return 'Contato bloqueado'
    case 'closed':
      return 'Encerrada'
    case 'needs_person':
      return 'Precisa de alguém'
    case 'ai':
      return 'IA atendendo'
    case 'staff':
      return 'Em atendimento'
    case 'new':
      return 'Nova'
    case 'unassigned':
      return 'Sem responsável'
  }
}
