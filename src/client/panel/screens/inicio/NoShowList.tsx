/**
 * «Quem faltou» (DEC-326 (6)(v)): as faltas registradas dos últimos sete dias, por baixo do
 * detalhe das Faltas. Lida na hora da agenda (sete dias a contar do início da janela); nada é
 * gravado e nada vai para o contexto da IA (DEC-286).
 */
import { useEffect, useState } from 'react'
import type { AgendaAppointmentItem, PanelApi } from '../../api'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { civilDateInZone } from '../agenda/format'
import { dayAndTime } from './inicioModel'
import { EmptyState } from '../../states/StatusScreens'

type State = { phase: 'loading' } | { phase: 'ready'; rows: AgendaAppointmentItem[] } | { phase: 'error' }

/** As faltas da janela, da mais recente para a mais antiga. */
export function noShowsOf(appointments: AgendaAppointmentItem[]): AgendaAppointmentItem[] {
  return appointments
    .filter((a) => a.status === 'confirmed' && a.attendance === 'no_show')
    .sort((a, b) => b.startsAt - a.startsAt)
}

export function NoShowList({
  api,
  tenantId,
  generation,
  startsOn,
  timezone,
  now,
}: {
  api: PanelApi
  tenantId: string
  generation: number
  /** Primeiro dia da janela de sete dias dos indicadores (AAAA-MM-DD). */
  startsOn: string
  timezone: string
  now: number
}) {
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let alive = true
    setState({ phase: 'loading' })
    api
      .queryAgenda(
        tenantId,
        { date: startsOn, view: 'week', weekStart: 'date' },
        { generation, expectGeneration: () => generation },
      )
      .then((res) => alive && setState({ phase: 'ready', rows: noShowsOf(res.appointments) }))
      .catch(() => alive && setState({ phase: 'error' }))
    return () => {
      alive = false
    }
  }, [api, tenantId, generation, startsOn, attempt])

  return (
    <div className="inicio-noshows" aria-busy={state.phase === 'loading' || undefined}>
      <h4 className="inicio-noshows-title">Quem faltou nos últimos 7 dias</h4>
      {state.phase === 'loading' ? <p className="inicio-figure-sub">Buscando as faltas…</p> : null}
      {state.phase === 'error' ? (
        <p className="inicio-figure-sub">
          Não foi possível buscar as faltas.{' '}
          <button type="button" className="inicio-link" onClick={() => setAttempt((n) => n + 1)}>
            Tentar de novo
          </button>
        </p>
      ) : null}
      {state.phase === 'ready' && state.rows.length === 0 ? (
        <EmptyState compact description="Nenhuma falta registrada nos últimos 7 dias." />
      ) : null}
      {state.phase === 'ready' && state.rows.length > 0 ? (
        <ul className="inicio-noshows-list">
          {state.rows.map((a) => {
            // A conversa da pessoa, quando há; senão, o horário na Agenda.
            const route: PanelRoute = a.conversationId
              ? { kind: 'area', area: 'conversas', tenantId, section: 'thread', conversationId: a.conversationId }
              : {
                  kind: 'area',
                  area: 'agenda',
                  tenantId,
                  section: 'compromisso',
                  appointmentId: a.id,
                  date: civilDateInZone(a.startsAt, timezone),
                }
            return (
              <li key={a.id}>
                <a
                  className="inicio-noshows-row"
                  href={panelHref(route)}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                    e.preventDefault()
                    navigatePanel(route)
                  }}
                >
                  <strong>{a.contactLabel ?? 'Cliente'}</strong>
                  <span>
                    {dayAndTime(a.startsAt, timezone, now)} · {a.serviceName}
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
