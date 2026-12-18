import type { PanelRoute } from '../routes'
import { useAgendarContext } from '../screens/agenda/agendarContext'

/**
 * A rota do «Agendar» da moldura: o do centro da barra no celular (DEC-334) e o do cabeçalho no
 * desktop (DEC-376). Na Agenda leva o dia à vista e a profissional escolhida (DEC-341).
 */
export function useAgendarRoute(tenantId: string): PanelRoute {
  const ctx = useAgendarContext(tenantId)
  return {
    kind: 'area',
    area: 'agenda',
    tenantId,
    section: 'agendar',
    ...(ctx
      ? {
          date: ctx.date,
          ...(ctx.professionalId ? { professionalId: ctx.professionalId } : {}),
          ...(ctx.fromWeek ? { fromWeek: true } : {}),
        }
      : {}),
  }
}
