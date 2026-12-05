import { AlertCircle, ChevronDown } from 'lucide-react'
import { useState, type ComponentProps } from 'react'
import { NeedsYouList, needsSummary, needsTitle } from './NeedsYouList'

/**
 * DEC-238: «Precisa de você» no celular. Uma linha («2 precisam de você · 1 presença · 1 Pix»)
 * que abre a mesma lista da coluna do desktop. Sem itens, não aparece.
 */
export function AgendaNeedsStrip(props: ComponentProps<typeof NeedsYouList>) {
  const [open, setOpen] = useState(false)
  const n = props.attendance.length + props.pendingPix.length
  if (n === 0) return null
  return (
    <section className="agenda-needs-strip" aria-label="Precisa de você">
      <button
        type="button"
        className="agenda-needs-strip-head"
        aria-expanded={open}
        aria-controls="agenda-needs-strip-body"
        onClick={() => setOpen((v) => !v)}
      >
        <AlertCircle aria-hidden size={18} strokeWidth={2} />
        <strong>{needsTitle(n)}</strong>
        <span className="agenda-needs-strip-sum">{needsSummary(props.attendance.length, props.pendingPix.length)}</span>
        <ChevronDown aria-hidden size={16} strokeWidth={2} className="agenda-needs-strip-chev" />
      </button>
      {open ? (
        <div id="agenda-needs-strip-body" className="agenda-needs-strip-body">
          <NeedsYouList {...props} />
        </div>
      ) : null}
    </section>
  )
}
