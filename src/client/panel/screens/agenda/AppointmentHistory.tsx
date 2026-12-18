import { useEffect, useState } from 'react'
import type { ContactProfile, PanelApi } from '../../api'
import { Badge } from '../../states/Badge'
import { primaryProfileLabel, profileLabelTone } from '../inbox/profileLabel'

/**
 * DEC-281 (vii) (Paulo, 18/12/2026) — Histórico no horário (M-102, `desktop/AgendaHorarioPainel`):
 * só leitura, uma etiqueta pela ordem da ficha e três números. Nenhuma ação nasce da etiqueta e
 * o horário de quem falta não entra na fila do Início. Sem horários com presença registrada, ou
 * sem acesso à ficha, o bloco não aparece.
 */
export function AppointmentHistory({
  api,
  tenantId,
  contactId,
  generation,
}: {
  api: PanelApi
  tenantId: string
  contactId: string
  generation: number
}) {
  const [profile, setProfile] = useState<ContactProfile | null>(null)

  useEffect(() => {
    let cancelled = false
    setProfile(null)
    api
      .getInboxContact(tenantId, contactId, { generation, expectGeneration: () => generation })
      .then((det) => {
        if (!cancelled) setProfile(det?.profile ?? null)
      })
      .catch(() => {
        /* sem a ficha, o horário segue sem o bloco */
      })
    return () => {
      cancelled = true
    }
  }, [api, tenantId, contactId, generation])

  if (!profile) return null
  const decided = profile.attended + profile.noShows
  if (decided === 0) return null
  const label = primaryProfileLabel(profile.labels)

  return (
    <section className="appt-card appt-history" aria-labelledby="appt-history-h">
      <div className="appt-history-head">
        <h3 id="appt-history-h" className="appt-history-h">
          Histórico
        </h3>
        {label ? (
          <span title={label.reason}>
            <Badge tone={profileLabelTone(label.id)}>{label.text}</Badge>
          </span>
        ) : null}
      </div>
      <dl className="appt-history-facts">
        <div>
          <dt>compareceu</dt>
          <dd>{profile.attended}</dd>
        </div>
        <div>
          <dt>faltou</dt>
          <dd>
            {profile.noShows} <span className="appt-history-of">de {decided}</span>
          </dd>
        </div>
        <div>
          <dt>remarcou</dt>
          <dd>{profile.rescheduled}</dd>
        </div>
      </dl>
    </section>
  )
}
