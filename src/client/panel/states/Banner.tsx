import { CircleAlert, CircleCheck, Clock, Info } from 'lucide-react'
import { useId, type ReactNode } from 'react'

export type BannerTone = 'error' | 'warn' | 'ok' | 'info'

const ICONS = {
  error: CircleAlert,
  warn: Clock,
  ok: CircleCheck,
  info: Info,
} as const

type Props = {
  tone: BannerTone
  /** Diz o que aconteceu. Um aviso de uma frase só (`inline`) pode ir sem título. */
  title?: string
  /** Diz o que fazer. Pode ter parágrafos, listas e links. */
  children?: ReactNode
  /** No máximo uma ação principal. */
  action?: ReactNode
  /** Erro usa role="alert" por padrão; os demais não anunciam sozinhos. */
  role?: 'alert' | 'status' | 'note'
  /**
   * Aviso em linha: dentro de uma folha, de um cartão ou ao lado de um campo. Recuo e raio
   * menores e nunca vai de borda a borda no celular (a faixa da tela vai, DEC-307).
   */
  inline?: boolean
}

/**
 * Aviso de estado dentro da tela. Erro = algo parou e pede ação; aviso = vai
 * parar ou pede atenção; ok = só depois de concluir algo; info = explicação.
 * Código técnico nunca entra aqui (use «Detalhes para o suporte»).
 * É o único aviso em caixa do painel: não desenhar outro em `panel.css`
 * (`ui/component-fence.test.ts`).
 */
export function Banner({ tone, title, children, action, role, inline }: Props) {
  const titleId = useId()
  const Icon = ICONS[tone]
  return (
    <section
      className={`panel-banner panel-banner-${tone}${inline ? ' panel-banner--inline' : ''}`}
      aria-labelledby={title ? titleId : undefined}
      role={role ?? (tone === 'error' ? 'alert' : undefined)}
    >
      <Icon className="panel-banner-icon" aria-hidden size={20} strokeWidth={2} />
      <div className="panel-banner-body">
        {title ? (
          <h2 id={titleId} className="panel-banner-title">
            {title}
          </h2>
        ) : null}
        {children}
        {action ? <div className="panel-banner-action">{action}</div> : null}
      </div>
    </section>
  )
}
