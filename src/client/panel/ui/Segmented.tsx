import type { ReactNode } from 'react'
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components'

export type SegmentedOption<K extends string = string> = {
  id: K
  label: ReactNode
  /** Ícone pequeno antes do texto (decorativo: leva `aria-hidden`). */
  icon?: ReactNode
  isDisabled?: boolean
}

type Naming =
  | { 'aria-label': string; 'aria-labelledby'?: never }
  | { 'aria-labelledby': string; 'aria-label'?: never }

type Props<K extends string> = Naming & {
  options: ReadonlyArray<SegmentedOption<K>>
  value: K | null
  onChange: (value: K | null) => void
  /** Tocar de novo no escolhido limpa a escolha (só onde a tela o explica). */
  allowEmpty?: boolean
  isDisabled?: boolean
  /** Lugar na tela (margens, `flex`); a pele é sempre a de `.panel-segmented`. */
  className?: string
}

/**
 * Seletor de segmentos do painel (DEC-377 (2), Paulo, 18/12/2026): o único. Escolha única entre
 * duas a quatro opções curtas (Dia · Semana, Em andamento · Todas, Profissionais · Salas…).
 *
 * - React Aria `ToggleButtonGroup` com seleção única: `radiogroup` com um `radio` por opção;
 *   as setas movem o foco e Espaço ou Enter escolhem.
 * - Pele de `.panel-segmented` em `ui/panel.css`: trilho afundado, o escolhido em cartão com e1;
 *   trilho de 48 px no celular (DEC-357), segmento de `--size-control-default` a partir de 768 px.
 * - Uma tela não desenha outra pele: a cerca `ui/component-fence.test.ts` recusa as classes antigas.
 */
export function Segmented<K extends string>({
  options,
  value,
  onChange,
  allowEmpty = false,
  isDisabled,
  className,
  ...naming
}: Props<K>) {
  const ids = new Set<string>(options.map((o) => o.id))
  return (
    <ToggleButtonGroup
      {...naming}
      className={className ? `panel-segmented ${className}` : 'panel-segmented'}
      selectionMode="single"
      disallowEmptySelection={!allowEmpty}
      isDisabled={isDisabled}
      selectedKeys={value === null ? [] : [value]}
      onSelectionChange={(keys) => {
        const next = [...keys][0]
        if (next === undefined) {
          if (allowEmpty) onChange(null)
          return
        }
        if (typeof next === 'string' && ids.has(next)) onChange(next as K)
      }}
    >
      {options.map((o) => (
        <ToggleButton key={o.id} id={o.id} className="panel-segmented-item" isDisabled={o.isDisabled}>
          {o.icon ? (
            <span className="panel-segmented-icon" aria-hidden>
              {o.icon}
            </span>
          ) : null}
          {o.label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  )
}
