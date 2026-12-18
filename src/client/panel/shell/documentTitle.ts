import { useEffect } from 'react'
import type { PanelRoute } from '../routes'
import { areaTitle } from '../routes'
import { clinicSectionTitle } from '../screens/clinic/ClinicArea'
import { useNeedsPersonCount } from '../screens/inbox/needsPersonCount'

/** Sem rota conhecida (endereço que não existe) e antes de abrir a clínica. */
export const BASE_DOCUMENT_TITLE = 'Tredane'

/**
 * Nome da tela no separador do navegador, tirado só da rota. Até 18/12/2026 o separador
 * dizia sempre «Tredane | Atendimento inteligente», e com várias abas do painel não se
 * sabia qual era qual (revisão do desktop, 17/12/2026).
 */
export function panelScreenTitle(route: PanelRoute): string {
  switch (route.kind) {
    case 'entrar':
      return 'Entrar'
    case 'cadastro':
      return 'Criar conta'
    case 'clinicas':
      return 'Escolher clínica'
    case 'invite-accept':
      return 'Convite'
    case 'area':
      break
  }
  switch (route.area) {
    case 'inicio':
    case 'avisos':
      return areaTitle(route.area)
    case 'conversas':
      return route.section === 'thread'
        ? 'Conversa'
        : route.section === 'contato'
          ? 'Ficha do contato'
          : areaTitle('conversas')
    case 'acompanhamento':
      return route.section === 'detalhe' ? 'Contato em andamento' : areaTitle('acompanhamento')
    case 'clientes':
      return route.section === 'ficha' ? 'Ficha do contato' : areaTitle('clientes')
    case 'agenda':
      switch (route.section) {
        case 'semana':
          return 'Agenda da semana'
        case 'agendar':
          // Glossário (Paulo, 18/12/2026): «Remarcar» muda o horário de uma marcação.
          return route.rescheduleAppointmentId ? 'Remarcar' : 'Agendar'
        case 'compromisso':
          return 'Marcação'
        case 'dia':
          return areaTitle('agenda')
      }
      break
    case 'clinica':
      return route.section === 'hub'
        ? areaTitle('clinica')
        : `${clinicSectionTitle(route.section, route.entityId)} · ${areaTitle('clinica')}`
  }
  return BASE_DOCUMENT_TITLE
}

/**
 * Título do separador: «Tela · Clínica · Tredane». Com conversas à espera de uma pessoa vale
 * o título Confirmado da DEC-156 (opção E), «(N) Precisa de alguém · Tredane», por cima de tudo.
 */
export function panelDocumentTitle(
  route: PanelRoute | null,
  clinicName: string | null,
  needsPersonCount = 0,
): string {
  if (needsPersonCount > 0) {
    return needsPersonCount === 1
      ? 'Precisa de alguém · Tredane'
      : `(${needsPersonCount}) Precisa de alguém · Tredane`
  }
  if (!route) return BASE_DOCUMENT_TITLE
  const parts = [panelScreenTitle(route)]
  if (route.kind === 'area' && clinicName) parts.push(clinicName)
  parts.push(BASE_DOCUMENT_TITLE)
  return parts.join(' · ')
}

/** O único sítio do painel que escreve `document.title` (chamado no roteador do shell). */
export function usePanelDocumentTitle(route: PanelRoute | null, clinicName: string | null): void {
  const tenantId = route?.kind === 'area' ? route.tenantId : ''
  const needs = useNeedsPersonCount(tenantId)
  const title = panelDocumentTitle(route, clinicName, tenantId ? needs : 0)
  useEffect(() => {
    document.title = title
  }, [title])
}
