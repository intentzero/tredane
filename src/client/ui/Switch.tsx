import type { ReactNode } from 'react'
import { Switch as AriaSwitch, type SwitchProps as AriaSwitchProps } from 'react-aria-components'
import './switch.css'

/**
 * Interruptor do painel e da página do cliente (DEC-377 (1), Paulo 18/12/2026).
 *
 * O único interruptor: o `Switch` do React Aria com a pele de `panel-switch` (pista de 44 × 26,
 * botão de 20). A pista e o botão nascem aqui, nunca na tela. O texto vai em `children` e a
 * pista fica antes dele (`trackAt="start"`, por defeito) ou no fim da linha (`trackAt="end"`).
 * `className` acrescenta a disposição da linha onde ele vive (`panel-switch-row`, …), nunca
 * outra pele: a cerca `component-fence.test.ts` recusa outro interruptor feito à mão.
 */
export type SwitchProps = Omit<AriaSwitchProps, 'children' | 'className' | 'style'> & {
  children?: ReactNode
  className?: string
  trackAt?: 'start' | 'end'
}

export function Switch({ children, className, trackAt = 'start', ...props }: SwitchProps) {
  const track = (
    <span className="panel-switch-track" aria-hidden>
      <span className="panel-switch-thumb" />
    </span>
  )
  return (
    <AriaSwitch {...props} className={className ? `panel-switch ${className}` : 'panel-switch'}>
      {trackAt === 'start' ? track : null}
      {children}
      {trackAt === 'end' ? track : null}
    </AriaSwitch>
  )
}
