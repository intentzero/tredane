/**
 * DEC-304 — texto dos avisos da clínica sobre um horário, igual ao dos modelos aprovados
 * (`tredane_remarcar_horario` e companhia). Módulo puro: o painel mostra a mesma frase na prévia.
 */
import type { AppointmentNoticeKind } from './appointment-notice-view'

export type NoticeFacts = {
  nome_contato: string
  nome_clinica: string
  data_hora: string
  servico: string
}

/** Texto de cada aviso, igual ao do modelo aprovado (dentro da janela vai como mensagem). */
export function appointmentNoticeBody(kind: AppointmentNoticeKind, f: NoticeFacts): string {
  switch (kind) {
    case 'reschedule_request':
      return `Olá, ${f.nome_contato}. A ${f.nome_clinica} precisa remarcar o seu horário de ${f.data_hora} (${f.servico}). Escolha outro horário no botão abaixo.`
    case 'talk':
      return `Olá, ${f.nome_contato}. A ${f.nome_clinica} precisa falar com você sobre o seu horário de ${f.data_hora} (${f.servico}). Pode responder aqui quando puder.`
    case 'cancelled':
      return `Olá, ${f.nome_contato}. A ${f.nome_clinica} cancelou o seu horário de ${f.data_hora} (${f.servico}). Se quiser marcar outro, use o botão abaixo.`
    case 'moved':
      return `Olá, ${f.nome_contato}. O seu horário na ${f.nome_clinica} mudou para ${f.data_hora} (${f.servico}). Se não puder, use o botão abaixo.`
  }
}
