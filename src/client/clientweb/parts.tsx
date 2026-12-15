/**
 * Peças só de aparência da página do cliente (direção «Pele e luz», DEC-284).
 * Nada aqui decide regra nem fala com o servidor.
 */
import type { ReactNode } from 'react'
import { Boneco } from '../ui/Boneco'

/** Dia civil (`AAAA-MM-DD`) de um instante no fuso da clínica. */
export function civilDateOf(startsAt: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(
    new Date(startsAt),
  )
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/**
 * Selo do dia (dia da semana, número, mês). É enfeite: a data já está escrita ao lado,
 * por isso o selo fica fora da leitura de tela.
 */
export function DateTile({ date, outline = false }: { date: string; outline?: boolean }) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  if (!y || !m || !d) return null
  const at = new Date(Date.UTC(y, m - 1, d))
  const short = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pt-BR', { ...opts, timeZone: 'UTC' }).format(at).replace('.', '')
  return (
    <span className={`cw-tile${outline ? ' cw-tile--outline' : ''}`} aria-hidden="true">
      <span className="cw-tile-wd">{short({ weekday: 'short' })}</span>
      <span className="cw-tile-num">{String(d).padStart(2, '0')}</span>
      <span className="cw-tile-mo">{short({ month: 'short' })}</span>
    </span>
  )
}

/** Espera de tela inteira: o boneco, a frase e um cartão em esqueleto. A frase é de quem chama. */
export function Waiting({ children }: { children: ReactNode }) {
  return (
    <main className="cw-main cw-wait" aria-busy="true">
      <Boneco gesto="esperar" size={132} halo />
      <p role="status" className="cw-wait-title">
        {children}
      </p>
      <div className="cw-skeleton" aria-hidden="true">
        <div className="cw-skeleton-row">
          <span className="cw-shim cw-shim-tile" />
          <div className="cw-skeleton-lines">
            <span className="cw-shim cw-shim-line" />
            <span className="cw-shim cw-shim-line cw-shim-short" />
          </div>
        </div>
        <div className="cw-skeleton-row">
          <span className="cw-shim cw-shim-pill" />
          <span className="cw-shim cw-shim-pill" />
        </div>
      </div>
    </main>
  )
}
