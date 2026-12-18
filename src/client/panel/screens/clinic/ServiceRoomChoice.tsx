import type { ClinicResource } from '../../api'

export type ServiceSpace = 'unset' | 'none' | 'rooms'

type Props = {
  rooms: readonly ClinicResource[]
  space: ServiceSpace
  roomIds: readonly string[]
  onChange: (space: ServiceSpace, roomIds: string[]) => void
}

/**
 * «Onde acontece» do serviço: «Sem espaço definido» ou uma ou mais salas (DEC-082). O mesmo na
 * ficha completa e no primeiro serviço da clínica que tem salas (DEC-364 (ii)). Inativa já ligada
 * continua à vista, marcada «(inativa)».
 */
export function ServiceRoomChoice({ rooms, space, roomIds, onChange }: Props) {
  return (
    <div className="block-form-chips" role="group" aria-label="Onde acontece">
      <button
        type="button"
        className="block-form-chip"
        aria-pressed={space === 'none'}
        onClick={() => (space === 'none' ? onChange('unset', []) : onChange('none', []))}
      >
        Sem espaço definido
      </button>
      {rooms
        .filter((r) => r.active || roomIds.includes(r.id))
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
        .map((r) => {
          const selected = space === 'rooms' && roomIds.includes(r.id)
          return (
            <button
              key={r.id}
              type="button"
              className="block-form-chip"
              aria-pressed={selected}
              onClick={() => {
                const base = space === 'rooms' ? roomIds : []
                const next = selected ? base.filter((id) => id !== r.id) : [...base, r.id]
                onChange(next.length > 0 ? 'rooms' : 'unset', next)
              }}
            >
              {r.active ? r.name : `${r.name} (inativa)`}
            </button>
          )
        })}
    </div>
  )
}
