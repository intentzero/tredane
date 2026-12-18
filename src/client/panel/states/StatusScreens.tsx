import {
  AlertTriangle,
  Ban,
  Inbox,
  LoaderCircle,
  SearchX,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from 'react-aria-components'

type Props = {
  title: string
  description: string
  /** Só no vazio: o que mais a tela põe por baixo da frase (atalhos, um link). */
  children?: ReactNode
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
  children,
}: Props & { icon: ReactNode; tone?: 'empty' | 'error' | 'blocked' | 'warn' }) {
  return (
    <div className="panel-status" role="status">
      <div className={`panel-status-icon panel-status-icon--${tone}`} aria-hidden="true">
        {icon}
      </div>
      <h2 className="panel-title">{title}</h2>
      <p className="panel-status-desc">{description}</p>
      {children}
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
  const ref = useRef<HTMLDivElement>(null)
  // DEC-359 (iii): a roda segue um relógio comum; um carregando que substitui outro não a recomeça.
  const [spinDelay] = useState(spinPhaseDelay)
  const [shown, setShown] = useState(label)
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement ?? null
    // Mesmo lugar, mesmo commit (ou quase): é o mesmo carregamento, guarda o texto do primeiro.
    const prev = lastLoader
    const inherited =
      prev && parent && prev.parent === parent && now() - prev.at <= CHAIN_MS ? prev.label : null
    if (inherited && inherited !== label) setShown(inherited)
    else setShown(label)
    const chainLabel = inherited ?? label
    return () => {
      lastLoader = { parent, label: chainLabel, at: now() }
    }
  }, [label])
  return (
    <div ref={ref} className="panel-status" role="status" aria-live="polite" aria-busy="true">
      <LoaderCircle
        className="panel-spin"
        aria-hidden="true"
        size={28}
        strokeWidth={2}
        style={{ animationDelay: spinDelay }}
      />
      <p className="panel-status-desc">{shown}</p>
    </div>
  )
}

/** Duração de uma volta de `.panel-spin` (panel.css). */
const SPIN_MS = 900
/** Um carregando que monta até este tempo depois de outro sair no mesmo lugar continua-o. */
const CHAIN_MS = 120
let lastLoader: { parent: Element | null; label: string; at: number } | null = null
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
function spinPhaseDelay(): string {
  return `-${Math.round(now() % SPIN_MS)}ms`
}

/** Só para testes: esquece o último carregando. */
export function resetLoadingChainForTests(): void {
  lastLoader = null
}

/**
 * Vazio de lista ou de painel. É o único vazio do painel: não desenhar outro em `panel.css`
 * (`ui/component-fence.test.ts`). O ícone por defeito é a caixa; a tela pode passar o seu.
 * `compact` é a linha vazia de uma lista curta dentro de cartão ou folha (DEC-377 (4)).
 */
export function EmptyState(props: (Props & { icon?: LucideIcon; compact?: false }) | CompactEmptyProps) {
  if (props.compact) return <CompactEmpty {...props} />
  const { icon: Icon = Inbox, title, description, children, actionLabel, onAction, detail } = props
  return (
    <Frame
      title={title}
      description={description}
      actionLabel={actionLabel}
      onAction={onAction}
      detail={detail}
      icon={<Icon aria-hidden="true" size={28} strokeWidth={2} />}
    >
      {children}
    </Frame>
  )
}

type CompactEmptyProps = {
  /**
   * Vazio compacto (DEC-377 (4)): uma linha em texto secundário, sem ícone nem título, para
   * uma lista curta dentro de um cartão ou folha. A tela ou a coluna vazia usa a forma grande.
   */
  compact: true
  description: string
  /** Ação opcional, em botão fantasma ao lado da frase. */
  actionLabel?: string
  onAction?: () => void
  /**
   * `li` quando a linha vazia fica dentro da própria lista (`<ul>`); leva o recuo de uma linha.
   * Fora da lista, `p` (anuncia-se como `status`).
   */
  as?: 'p' | 'li'
  /** Recuo de linha de lista fora de um `<ul>` (ex.: por baixo do cabeçalho de uma tabela). */
  inset?: boolean
}

function CompactEmpty({ description, actionLabel, onAction, as = 'p', inset }: CompactEmptyProps) {
  const Tag = as
  const cls = `panel-empty-compact${as === 'li' || inset ? ' panel-empty-compact--inset' : ''}`
  return (
    <Tag className={cls} role={as === 'li' ? undefined : 'status'}>
      <span>{description}</span>
      {actionLabel && onAction ? (
        <Button className="panel-btn-ghost panel-btn-compact" onPress={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </Tag>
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
