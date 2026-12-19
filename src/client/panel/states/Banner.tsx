import { CircleAlert, CircleCheck, Clock, Info, type LucideIcon } from 'lucide-react'
import { useId, type ReactNode } from 'react'

export type BannerTone = 'error' | 'warn' | 'ok' | 'info'

/**
 * Aviso que uma tela guarda depois de uma ação, com o tom ao lado do texto: `error` quando a
 * ação pedida falhou, `warn` quando foi feita mas algo ficou por sair ou por confirmar, `ok`
 * quando ficou tudo feito (DEC-377 (c)). Um só estado de texto sem tom pintava a falha e o
 * sucesso com a mesma cor.
 */
export type Notice = { text: string; tone: BannerTone }

const ICONS = {
  error: CircleAlert,
  warn: Clock,
  ok: CircleCheck,
  info: Info,
} as const

type Props = {
  tone: BannerTone
  /** Diz o que aconteceu. Um aviso de uma frase só (`inline`, `plain`) pode ir sem título. */
  title?: string
  /** Diz o que fazer. Pode ter parágrafos, listas e links (em `plain`, só uma frase). */
  children?: ReactNode
  /** No máximo uma ação principal. */
  action?: ReactNode
  /** Erro usa role="alert" por padrão; os demais não anunciam sozinhos. */
  role?: 'alert' | 'status' | 'note'
  /**
   * Aviso em linha: dentro de uma folha, de um cartão ou ao lado de um campo. Recuo e raio
   * menores e nunca vai de borda a borda no celular (a faixa da tela vai, DEC-307). É a caixa
   * tingida para o aviso que pede ação.
   */
  inline?: boolean
  /**
   * Aviso só texto (DEC-377 (5)): ícone pequeno e uma frase na cor do tom, sem fundo nem
   * contorno. Para a nota por baixo de um campo ou no pé de um cartão; o que pede ação vai
   * em `inline`. Sem título.
   */
  plain?: boolean
  /** Ícone próprio do caso (ex.: e-mail errado); o do tom por defeito. */
  icon?: LucideIcon
  /** Para `aria-describedby` de um campo. */
  id?: string
  testId?: string
}

/**
 * Aviso de estado dentro da tela. Erro = algo parou e pede ação; aviso = vai
 * parar ou pede atenção; ok = só depois de concluir algo; info = explicação.
 * Código técnico nunca entra aqui (use «Detalhes para o suporte»).
 * É o único aviso do painel, em caixa ou só texto: não desenhar outro em `panel.css`
 * (`ui/component-fence.test.ts`).
 */
export function Banner({ tone, title, children, action, role, inline, plain, icon, id, testId }: Props) {
  const titleId = useId()
  const Icon = icon ?? ICONS[tone]
  const resolvedRole = role ?? (tone === 'error' ? 'alert' : undefined)
  if (plain) {
    return (
      <p
        id={id}
        className={`panel-banner panel-banner-${tone} panel-banner--plain`}
        role={resolvedRole}
        data-testid={testId}
      >
        <Icon className="panel-banner-icon" aria-hidden size={16} strokeWidth={2} />
        <span className="panel-banner-body">
          {children}
          {action ? <> {action}</> : null}
        </span>
      </p>
    )
  }
  return (
    <section
      id={id}
      className={`panel-banner panel-banner-${tone}${inline ? ' panel-banner--inline' : ''}`}
      aria-labelledby={title ? titleId : undefined}
      role={resolvedRole}
      data-testid={testId}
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
