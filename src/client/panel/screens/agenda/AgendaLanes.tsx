import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import type { AgendaProfessional } from './AgendaDayList'
import { initialsOf, PROFESSIONAL_TONES, shortName } from './dayList'
import type { Lane } from './lanes'

type Props = {
  professionals: AgendaProfessional[]
  lanes: ReadonlyMap<string, Lane>
  /** DEC-235 (4): uma profissional de cada vez; null = Todas. */
  selectedId: string | null
  onPick: (id: string) => void
  collapsed: boolean
  onToggleCollapsed: () => void
  countOf: (id: string) => number
  /** Horas da barra, para a régua por baixo. */
  startHour: number
  endHour: number
}

/** DEC-235: com mais de 5 profissionais, as faixas abertas mostram 4 e «Mais N». */
const LANES_ALL_MAX = 5
const LANES_SHORT = 4

function countLabel(n: number) {
  return `${n} ${n === 1 ? 'horário' : 'horários'}`
}

/**
 * DEC-235 (1): «Quem atende» no celular. Abertas, uma faixa por profissional com a
 * barra do expediente e «livre agora / livre às HH:MM»; recolhidas, os chips da DEC-170.
 * Tocar filtra uma profissional; tocar de novo volta a Todas.
 */
export function AgendaLanes({
  professionals,
  lanes,
  selectedId,
  onPick,
  collapsed,
  onToggleCollapsed,
  countOf,
  startHour,
  endHour,
}: Props) {
  const tone = (i: number) => i % PROFESSIONAL_TONES
  const [showAll, setShowAll] = useState(false)
  const long = professionals.length > LANES_ALL_MAX
  const selectedHidden =
    long && selectedId != null && professionals.findIndex((p) => p.id === selectedId) >= LANES_SHORT
  const expanded = !long || showAll || selectedHidden
  const shown = expanded ? professionals : professionals.slice(0, LANES_SHORT)
  const hiddenCount = professionals.length - LANES_SHORT
  const ticks = [startHour, Math.round((startHour * 2 + endHour) / 3), Math.round((startHour + endHour * 2) / 3), endHour]
  return (
    <section className="agenda-lanes" aria-labelledby="agenda-lanes-h">
      <h2 id="agenda-lanes-h" className="agenda-lanes-h">
        <button
          type="button"
          className="agenda-lanes-toggle"
          aria-expanded={!collapsed}
          aria-controls="agenda-lanes-body"
          onClick={onToggleCollapsed}
        >
          Quem atende
          <ChevronDown aria-hidden size={16} strokeWidth={2} className="agenda-lanes-chev" />
        </button>
      </h2>
      <div id="agenda-lanes-body" role="group" aria-label="Filtrar por profissional">
        {collapsed ? (
          <div className="agenda-pros">
            <div className="agenda-pros-list">
              {professionals.map((p, i) => {
                const on = selectedId === p.id
                const n = countOf(p.id)
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="agenda-pro"
                    aria-pressed={on}
                    aria-label={`${p.name}, ${countLabel(n)}`}
                    data-dim={selectedId != null && !on ? '' : undefined}
                    onClick={() => onPick(p.id)}
                  >
                    <span className={`agenda-avatar agenda-tone-${tone(i)}`} aria-hidden>
                      {initialsOf(p.name)}
                    </span>
                    <span>
                      {shortName(p.name)} · {n}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          <>
            <ul className="agenda-lanes-list">
              {shown.map((p, i) => {
                const on = selectedId === p.id
                const lane = lanes.get(p.id)
                const n = countOf(p.id)
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      className={`agenda-lane agenda-card--tone-${tone(i)}`}
                      aria-pressed={on}
                      aria-label={`${p.name}, ${countLabel(n)}${lane?.status ? `, ${lane.status}` : ''}`}
                      data-dim={selectedId != null && !on ? '' : undefined}
                      onClick={() => onPick(p.id)}
                    >
                      <span className={`agenda-mini agenda-lane-avatar agenda-tone-${tone(i)}`} aria-hidden>
                        {initialsOf(p.name)}
                      </span>
                      <span className="agenda-lane-who" aria-hidden>
                        <span className="agenda-lane-name">{shortName(p.name)}</span>
                        {lane?.status ? (
                          <span className={`agenda-lane-status${lane.freeNow ? ' agenda-lane-status--free' : ''}`}>
                            {lane.status}
                          </span>
                        ) : null}
                      </span>
                      <span className="agenda-lane-track" aria-hidden>
                        {lane?.busy.map((s, k) => (
                          <span key={k} className="agenda-lane-busy" style={{ left: `${s.left}%`, width: `${s.width}%` }} />
                        ))}
                        {lane?.pastPct != null && lane.pastPct > 0 ? (
                          <span className="agenda-lane-past" style={{ width: `${lane.pastPct}%` }} />
                        ) : null}
                        {lane?.nowPct != null ? <span className="agenda-lane-now" style={{ left: `${lane.nowPct}%` }} /> : null}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className="agenda-lanes-ticks" aria-hidden>
              {ticks.map((h, k) => (
                <span key={k}>{String(h).padStart(2, '0')}</span>
              ))}
            </div>
            {long && !selectedHidden ? (
              <button
                type="button"
                className="agenda-lanes-more"
                aria-expanded={expanded}
                onClick={() => setShowAll((v) => !v)}
              >
                {/* Com mais de 5, ficam sempre 2 ou mais escondidas: plural. */}
                {expanded ? 'Mostrar menos' : `Mais ${hiddenCount} profissionais`}
              </button>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}
