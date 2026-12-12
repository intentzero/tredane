import { LoaderCircle } from 'lucide-react'

/**
 * Carregando dentro de uma folha, de um campo ou de uma lista curta (DEC-272):
 * o mesmo ícone e o mesmo tom em todas as áreas, anunciado ao leitor de tela.
 * Para uma tela inteira, `ListSkeleton`, `ClinicSkeleton` ou `LoadingState`.
 */
export function InlineLoading({ label }: { label: string }) {
  return (
    <p className="panel-inline-loading" role="status" aria-live="polite">
      <LoaderCircle className="panel-spin" aria-hidden="true" size={16} strokeWidth={2} />
      {label}
    </p>
  )
}
