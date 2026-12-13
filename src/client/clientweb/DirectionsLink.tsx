import { MapPin } from 'lucide-react'

/**
 * DEC-211: «Como chegar» — o link do Google Business cadastrado pela clínica.
 * Só aparece com https; sem link, não ocupa espaço. `quiet` só muda a aparência (ligação discreta).
 */
export function DirectionsLink({ url, quiet = false }: { url?: string | null; quiet?: boolean }) {
  const href = url?.trim()
  if (!href || !href.startsWith('https://')) return null
  return (
    <a className={`cw-btn ${quiet ? 'cw-btn-text' : 'cw-btn-secondary'}`} href={href} target="_blank" rel="noopener noreferrer">
      <MapPin aria-hidden="true" className="cw-i" />
      Como chegar
    </a>
  )
}
