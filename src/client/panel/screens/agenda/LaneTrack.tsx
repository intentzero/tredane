import type { Lane, LaneTick } from './lanes'

/**
 * Barra do expediente de uma profissional (DEC-235): fora do expediente em hachura,
 * ocupado na cor dela, passado esbatido, traços nas horas da régua e a marca de «agora».
 * Usada nas faixas do dia e nos cartões da semana, para as duas lerem igual.
 */
export function LaneTrack({ lane, ticks = [] }: { lane: Lane | undefined; ticks?: readonly LaneTick[] }) {
  return (
    <span className="agenda-lane-track" aria-hidden>
      {lane?.off.map((s, k) => (
        <span key={`o${k}`} className="agenda-lane-off" style={{ left: `${s.left}%`, width: `${s.width}%` }} />
      ))}
      {lane?.busy.map((s, k) => (
        <span key={k} className="agenda-lane-busy" style={{ left: `${s.left}%`, width: `${s.width}%` }} />
      ))}
      {lane?.pastPct != null && lane.pastPct > 0 ? (
        <span className="agenda-lane-past" style={{ width: `${lane.pastPct}%` }} />
      ) : null}
      {ticks
        .filter((t) => t.pct > 0 && t.pct < 100)
        .map((t) => (
          <span key={`t${t.hour}`} className="agenda-lane-tick" style={{ left: `${t.pct}%` }} />
        ))}
      {lane?.nowPct != null ? <span className="agenda-lane-now" style={{ left: `${lane.nowPct}%` }} /> : null}
    </span>
  )
}
