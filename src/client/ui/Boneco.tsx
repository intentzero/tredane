import { BONECO_MARKUP, type BonecoGesto } from './boneco.generated'
import './boneco.css'

export type { BonecoGesto }

export interface BonecoProps {
  /** Gesto do boneco; cada um tem o seu ritmo (ver docs/design/tools/boneco.py). */
  gesto?: BonecoGesto
  /** Altura em px; a largura segue a proporção 80:84. */
  size?: number
  /**
   * Disco atrás do boneco: `true` usa o lilás; uma cor CSS (de preferência um token) troca-o.
   * Com disco, o boneco é um selo claro nos dois temas (DEC-290): o SVG leva `data-theme="light"`
   * e os tokens, o do disco incluído, resolvem-se com os valores do tema claro.
   */
  halo?: boolean | string
  /** Sobre fundo escuro (faixa em tinta): traço lilás claro e cabeça lima. */
  dark?: boolean
  /** Olhos só a partir de 88 px por defeito: abaixo disso viram ruído. */
  eyes?: boolean
  className?: string
}

/**
 * O boneco do símbolo (DEC-284). Só ilustra: é sempre `aria-hidden` e nunca substitui texto.
 * O miolo do SVG é gerado (boneco.generated.ts) e não contém dados; por isso entra por innerHTML.
 */
export function Boneco({ gesto = 'acenar', size = 96, halo = false, dark = false, eyes, className }: BonecoProps) {
  const withEyes = eyes ?? size >= 88
  const markup = BONECO_MARKUP[gesto][withEyes ? 'eyes' : 'plain']
  const haloFill = typeof halo === 'string' ? halo : undefined
  const html = (halo ? '<circle class="bn-halo" cx="40" cy="44" r="38"></circle>' : '') + markup
  return (
    <svg
      className={['bn', `bn-${gesto}`, dark ? 'bn-dark' : '', className ?? ''].filter(Boolean).join(' ')}
      viewBox="0 0 80 84"
      aria-hidden="true"
      focusable="false"
      data-theme={halo ? 'light' : undefined}
      width={Math.round((size * 80) / 84)}
      height={size}
      style={haloFill ? ({ '--bn-halo': haloFill } as React.CSSProperties) : undefined}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
