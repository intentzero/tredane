import {
  AlertTriangle,
  Ban,
  Inbox,
  LoaderCircle,
  SearchX,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from 'react-aria-components'

type Props = {
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
  /** Código técnico, só dentro de «Detalhes para o suporte». */
  detail?: string | null
}

function Frame({
  tone = 'empty',
  icon,
  title,
  description,
  actionLabel,
  onAction,
  detail,
}: Props & { icon: ReactNode; tone?: 'empty' | 'error' | 'blocked' | 'warn' }) {
  return (
    <div className="panel-status" role="status">
      <div className={`panel-status-icon panel-status-icon--${tone}`} aria-hidden="true">
        {icon}
      </div>
      <h2 className="panel-title">{title}</h2>
      <p className="panel-status-desc">{description}</p>
      {actionLabel && onAction ? (
        <Button className="panel-btn-primary panel-status-action" onPress={onAction}>
          {actionLabel}
        </Button>
      ) : null}
      {detail ? (
        <details className="panel-status-detail">
          <summary>Detalhes para o suporte</summary>
          <code>{detail}</code>
        </details>
      ) : null}
    </div>
  )
}

/** Só para o que está a caminho: o texto termina em «…». Um fim (erro, rota inválida) usa um dos estados abaixo. */
export function LoadingState({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div className="panel-status" role="status" aria-live="polite" aria-busy="true">
      <LoaderCircle className="panel-spin" aria-hidden="true" size={28} strokeWidth={2} />
      <p className="panel-status-desc">{label}</p>
    </div>
  )
}

export function EmptyState(props: Props) {
  return (
    <Frame
      {...props}
      icon={<Inbox aria-hidden="true" size={28} strokeWidth={2} />}
    />
  )
}

/** Endereço que não leva a nenhuma tela: é um fim, nunca um carregando. */
export function NotFoundState(props: Props) {
  return (
    <Frame
      {...props}
      icon={<SearchX aria-hidden="true" size={28} strokeWidth={2} />}
    />
  )
}

/**
 * Falha. O ícone por defeito é o de falha (`triangle-alert`, docs/design/icons.md): o estado
 * não sabe a causa, por isso nunca desenha uma (o wi-fi cortado dizia «sem rede» a um convite
 * com outro e-mail). Quem conhece a causa passa o ícone dela em `icon`.
 */
export function ErrorState({ icon: Icon = TriangleAlert, ...props }: Props & { icon?: LucideIcon }) {
  return (
    <Frame
      {...props}
      tone="error"
      icon={<Icon aria-hidden="true" size={28} strokeWidth={2} />}
    />
  )
}

export function ForbiddenState(props: Props) {
  return (
    <Frame
      {...props}
      tone="blocked"
      icon={<Ban aria-hidden="true" size={28} strokeWidth={2} />}
    />
  )
}

export function AccessEndedState(props: Props) {
  return (
    <Frame
      {...props}
      tone="warn"
      icon={<AlertTriangle aria-hidden="true" size={28} strokeWidth={2} />}
    />
  )
}
