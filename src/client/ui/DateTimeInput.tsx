import type { InputHTMLAttributes } from 'react'
import './datetime.css'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> & {
  type: 'time' | 'date' | 'month'
  /** `sm` só encolhe com rato; ao toque o campo tem sempre a altura do alvo de toque. */
  size?: 'md' | 'sm'
  /** `host`: a pele (contorno, fundo, espaço) é de quem hospeda o campo. */
  skin?: 'panel' | 'host'
}

/**
 * O campo nativo de hora, data ou mês. É o único lugar de `src/client` que escreve
 * `<input type="time|date|month">`: cada tela tinha a sua receita de CSS para o WebKit do
 * iPhone e elas divergiam (alturas diferentes no mesmo formulário, a hora fora do centro).
 * A receita única está em `datetime.css`.
 */
export function DateTimeInput({ type, size = 'md', skin = 'panel', className, ...rest }: Props) {
  return (
    <input
      {...rest}
      type={type}
      className={className ? `panel-datetime ${className}` : 'panel-datetime'}
      data-size={size}
      data-skin={skin === 'host' ? 'host' : undefined}
    />
  )
}
