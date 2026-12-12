/**
 * DEC-274(6) — aviso ao contato quando a conversa muda de mãos.
 *
 * Frases fixas do backend (DEC-104), sem modelo. Sem artigo antes do nome: o género de quem
 * atende e do contato não é sabido (DEC-075). O nome é o primeiro nome da pessoa, como no
 * prefixo `[Nome]` das mensagens da equipe (DEC-088); sem nome útil, a frase fala da equipe.
 *
 * Só este módulo escreve as frases; o envio está em `operations.ts`
 * (`sendHandoverNoticeOp`), ao lado do aviso do Encerrar.
 */
import { HUMAN_OUTBOUND_FALLBACK_NAME, resolveHumanOutboundDisplayName } from './human-prefix'

export type HandoverNoticeKind = 'assumed' | 'transferred' | 'returned_to_ai'

/** Ator `system:*`: não recebe o prefixo `[Nome]`, não toma o cartão e não pausa a IA. */
export const HANDOVER_NOTICE_ACTOR = 'system:handover-notice'
export const HANDOVER_NOTICE_DISPLAY = 'Aviso automático'

/**
 * O aviso de troca de mãos informa; não responde ao contato. Quem lê «a última mensagem» para
 * decidir algo (prévia e direção na lista, etapa «Em atendimento», inatividade, «já respondido»
 * do rascunho da IA) usa este predicado e trata o aviso como se não existisse.
 */
export function isHandoverNoticeAuthor(authorClerkUserId: string | null | undefined): boolean {
  return authorClerkUserId === HANDOVER_NOTICE_ACTOR
}

export const HANDOVER_RETURNED_TO_AI_TEXT =
  'A partir de agora, a assistente virtual da clínica continua seu atendimento. Se precisar da equipe, é só pedir.'

/** Primeiro nome de quem passa a atender, ou `null` se só houver papel / nada. */
export function handoverStaffFirstName(displayName: string | null | undefined): string | null {
  const name = resolveHumanOutboundDisplayName(displayName)
  return name === HUMAN_OUTBOUND_FALLBACK_NAME ? null : name
}

export function handoverNoticeText(
  kind: HandoverNoticeKind,
  staffDisplayName?: string | null,
): string {
  if (kind === 'returned_to_ai') return HANDOVER_RETURNED_TO_AI_TEXT
  const name = handoverStaffFirstName(staffDisplayName)
  if (kind === 'assumed') {
    return name
      ? `Oi! Aqui é ${name}, da equipe da clínica. Vou continuar seu atendimento por aqui.`
      : 'Oi! Aqui é a equipe da clínica. Vamos continuar seu atendimento por aqui.'
  }
  return name
    ? `${name}, da equipe, vai continuar seu atendimento por aqui.`
    : 'Outra pessoa da equipe vai continuar seu atendimento por aqui.'
}

/**
 * Qual aviso cabe a uma troca de responsável. Só quando passa a ser uma pessoa da equipe:
 * quem assume para si → `assumed`; atribuir ou transferir a outra pessoa → `transferred`.
 */
export function handoverKindForAssignment(input: {
  beforeAssignee: string | null
  afterAssignee: string | null
  actor: string | null
  isHumanStaff: (id: string | null | undefined) => boolean
}): Exclude<HandoverNoticeKind, 'returned_to_ai'> | null {
  if (!input.afterAssignee || !input.isHumanStaff(input.afterAssignee)) return null
  if (input.beforeAssignee === input.afterAssignee) return null
  return input.actor === input.afterAssignee ? 'assumed' : 'transferred'
}
