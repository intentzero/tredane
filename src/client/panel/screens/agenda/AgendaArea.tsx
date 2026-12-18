import { useState } from 'react'
import type { PanelApi } from '../../api'
import { useAuthSession } from '../../auth/AuthContext'
import { useTenant } from '../../tenant/TenantContext'
import { InboxRealtimeProvider } from '../../realtime/InboxRealtime'
import type { AgendaSection } from '../../routes'
import { EmptyState, LoadingState } from '../../states/StatusScreens'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { AgendarScreen } from './AgendarScreen'
import { AgendaDayWeek } from './AgendaDayWeek'
import { ChargedPrompt } from './ChargedPrompt'
import { CompromissoScreen } from './CompromissoScreen'
import { useChargePrompt } from './useChargePrompt'

type Props = {
  tenantId: string
  section: AgendaSection
  appointmentId?: string
  /** Dia civil AAAA-MM-DD (query `date=`) — deep link do compromisso / Acompanhamento. */
  focusDate?: string
  /** O detalhe veio da Semana: por trás dele continua a Semana. */
  fromWeek?: boolean
}

/**
 * Área Agenda (#35/#36): dia/semana, detalhe e Agendar com confirmação atómica.
 */
export function AgendaArea({ tenantId, section, appointmentId, focusDate, fromWeek }: Props) {
  const { api } = useAuthSession()
  const { active, generation } = useTenant()
  const wide = useMediaQuery('(min-width: 1280px)')
  const narrow = useMediaQuery('(max-width: 767.98px)')
  // DEC-320 (6): a partir de 1024 px o Agendar abre num painel ao lado da agenda.
  const sidePanel = useMediaQuery('(min-width: 1024px)')
  const isOwner = active.phase === 'ready' && active.context.role === 'owner'
  const isProfessional = active.phase === 'ready' && active.context.role === 'professional'
  const highlightProfessionalId =
    active.phase === 'ready' ? (active.context.professionalResourceId ?? null) : null

  if (active.phase === 'switching') {
    return <LoadingState label="Mudando de clínica…" />
  }
  if (active.phase === 'forbidden') {
    return (
      <EmptyState
        title="Sem acesso a esta clínica"
        description="Peça convite ao responsável ou escolha outra clínica."
      />
    )
  }
  if (!api || active.phase !== 'ready') {
    return <LoadingState label="Preparando a agenda…" />
  }

  // Abaixo de 1024 px: as telas de uma pergunta do celular, em tela cheia.
  if (section === 'agendar' && !isProfessional && !sidePanel) {
    return (
      <AgendarScreen
        tenantId={tenantId}
        api={api}
        generation={generation}
      />
    )
  }

  // Desktop: o compromisso abre por cima da grade (DEC-069); no celular, numa folha sobre o dia
  // (DEC-250); no tablet, em tela cheia.
  if (section === 'compromisso' && appointmentId && !wide && !narrow && !isProfessional) {
    return (
      <TabletCompromisso
        tenantId={tenantId}
        appointmentId={appointmentId}
        api={api}
        generation={generation}
        isOwner={isOwner}
      />
    )
  }

  return (
    <InboxRealtimeProvider tenantId={tenantId} api={api} generation={generation}>
      <AgendaDayWeek
        tenantId={tenantId}
        api={api}
        generation={generation}
        view={section === 'semana' || (section === 'compromisso' && fromWeek) ? 'week' : 'day'}
        agendar={section === 'agendar' && !isProfessional && sidePanel}
        openId={!isProfessional && section === 'compromisso' ? appointmentId : undefined}
        focusDate={focusDate}
        isOwner={isOwner}
        readOnly={isProfessional}
        highlightProfessionalId={highlightProfessionalId}
        canMarkAttendance={
          active.phase === 'ready'
          && (active.context.role === 'attendant'
            || active.context.role === 'owner'
            || (active.context.role === 'professional'
              && !!active.context.professionalResourceId))
        }
      />
    </InboxRealtimeProvider>
  )
}

/**
 * DEC-372 (1): no tablet o horário abre em tela cheia, sem a agenda por trás. A presença marca-se
 * aqui como no desktop e no celular; a responsável e a atendente marcam (a profissional não abre
 * esta tela). Se a gravação falha, a tela relê o horário em vez de ficar com o que não gravou.
 * Depois de «Chegou», a responsável vê o campo rápido do valor cobrado como no desktop e no
 * celular (DEC-327 (5)(c), regra em `useChargePrompt`); o valor guardado aparece no detalhe.
 */
export function TabletCompromisso({
  tenantId,
  appointmentId,
  api,
  generation,
  isOwner,
}: {
  tenantId: string
  appointmentId: string
  api: PanelApi
  generation: number
  isOwner: boolean
}) {
  const [reload, setReload] = useState(0)
  const charge = useChargePrompt(isOwner)
  return (
    <>
      <CompromissoScreen
        key={reload}
        tenantId={tenantId}
        appointmentId={appointmentId}
        api={api}
        generation={generation}
        isOwner={isOwner}
        onSetAttendance={(id, attendance, before) => {
          charge.afterAttendance(id, attendance, before)
          api
            .setAppointmentAttendance(tenantId, id, attendance, {
              generation,
              expectGeneration: () => generation,
            })
            .catch(() => {
              charge.attendanceFailed(id)
              setReload((n) => n + 1)
            })
        }}
      />
      {charge.target ? (
        <ChargedPrompt
          key={charge.target.appointmentId}
          api={api}
          tenantId={tenantId}
          generation={generation}
          target={charge.target}
          onClose={charge.close}
        />
      ) : null}
    </>
  )
}
