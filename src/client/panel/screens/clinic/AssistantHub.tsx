import { BookOpen, ShieldCheck, Smile } from 'lucide-react'
import type { ClinicConfigSnapshot, PanelApi } from '../../api'
import { navigatePanel, type ClinicaSection } from '../../routes'
import { AiAssistCard } from './AiAssistCard'
import { clientFeedbackSummary, useClientFeedback } from './ClientFeedbackScreen'
import { NavRow } from './NavRow'
import { OnlineAgendaCard } from './OnlineAgendaCard'
import { PresenceAskCard } from './PresenceAskCard'

/**
 * DEC-212: o Assistente é um índice. Dois interruptores no topo (atendimento automático e agenda
 * online) e uma linha por assunto com o valor atual; cada linha abre a sua subtela.
 * Sem «Como se apresenta» (DEC-089 revista — sem persona configurável).
 */
export function AssistantHub({
  tenantId,
  api,
  generation,
  snap,
  isOwner,
}: {
  tenantId: string
  api: PanelApi
  generation: number
  snap: ClinicConfigSnapshot
  isOwner: boolean
}) {
  const go = (section: ClinicaSection) => () =>
    navigatePanel({ kind: 'area', area: 'clinica', tenantId, section })
  const s = snap.settings
  const hasLink = Boolean(s.googleBusinessUrl?.trim())
  const feedback = useClientFeedback(tenantId, api, generation, isOwner)
  return (
    <div className="clinic-stack">
      <AiAssistCard
        tenantId={tenantId}
        api={api}
        generation={generation}
        initialEnabled={s.aiAssistEnabled === true}
      />
      {isOwner ? <OnlineAgendaCard tenantId={tenantId} api={api} generation={generation} /> : null}
      {isOwner ? <PresenceAskCard tenantId={tenantId} api={api} generation={generation} /> : null}
      {isOwner ? (
        <ul className="clinic-nav-list" aria-label="Configurar o assistente">
          <li>
            <NavRow
              icon={BookOpen}
              title="Respostas da clínica"
              detail={`${hasLink ? 'Localização preenchida' : 'Sem link de localização'} · regras e perguntas frequentes`}
              // «Falta» é só dos passos da configuração (`setupSteps.ts`, prontidão do servidor). O
              // link de localização não é um deles (DEC-211): a clínica fica pronta sem ele, por
              // isso a linha diz o que tem e não acusa falta (revisão do desktop, 17/12/2026).
              state="neutral"
              onPress={go('conhecimento')}
            />
          </li>
          <li>
            <NavRow
              icon={ShieldCheck}
              title="Proteções"
              detail="Limites de respostas e de marcações por cliente"
              state="neutral"
              onPress={go('assistente-protecoes')}
            />
          </li>
          <li>
            <NavRow
              icon={Smile}
              title="Avaliações dos clientes"
              detail={feedback.value ? clientFeedbackSummary(feedback.value) : 'O que acharam da agenda online'}
              state="neutral"
              onPress={go('assistente-avaliacoes')}
            />
          </li>
        </ul>
      ) : null}
    </div>
  )
}
