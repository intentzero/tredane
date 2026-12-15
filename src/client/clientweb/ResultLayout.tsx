/**
 * Tela de resultado da página do cliente (marcado, remarcado, cancelado, pedido à equipe, erro).
 *
 * O que chega depois da tela já estar à vista (a pergunta «Foi fácil?», que espera o servidor) entra em
 * `after`: vem depois do botão no documento e a tela é ancorada em cima (`cw-result`). O botão fica
 * numa barra presa ao fundo (`cw-result-bar`), por isso nada do que o cliente está a ler ou prestes a
 * tocar muda de lugar quando a pergunta chega. Não pôr conteúdo assíncrono em `children`.
 */
import type { ReactNode } from 'react'
import { Boneco, type BonecoGesto } from '../ui/Boneco'

export function ResultLayout({
  tone,
  title,
  onExit,
  children,
  after,
  gesto,
  figure,
  card = false,
  exitLabel = 'Ver minhas marcações',
  icon,
  bar,
}: {
  tone: 'ok' | 'warn'
  title: string
  onExit: () => void
  /** Conteúdo já conhecido quando a tela abre (texto, andamento, ligações). */
  children?: ReactNode
  /** Conteúdo que pode chegar depois; no documento fica sempre depois do botão. */
  after?: ReactNode
  /** Gesto do boneco; sem ele, festeja no que correu bem e encolhe os ombros no que não correu. */
  gesto?: BonecoGesto
  /** Figura no lugar do boneco (p. ex. o relógio de «Falta só o sinal»). Só enfeite. */
  figure?: ReactNode
  /** C-42/C-53: título, texto e andamento num cartão, sem boneco; a saída é secundária. */
  card?: boolean
  exitLabel?: string
  /** Só no cartão: selo antes do título (p. ex. o visto de «Horário mudado»). Enfeite. */
  icon?: ReactNode
  /** Só no cartão: botões da barra de baixo no lugar da saída única. */
  bar?: ReactNode
}) {
  const pose = gesto ?? (tone === 'ok' ? 'festejar' : 'encolher')
  const halo = tone === 'warn' ? 'var(--color-warning-tint)' : pose === 'festejar' ? 'var(--color-success-tint)' : true
  if (card) {
    return (
      <main className="cw-main cw-result cw-result--card" role="status">
        <section className="cw-result-card">
          {icon}
          <h1 className="cw-title">{title}</h1>
          {children}
        </section>
        <div className="cw-result-bar">
          {bar ?? (
            <button type="button" className="cw-btn cw-btn-secondary" onClick={onExit}>
              {exitLabel}
            </button>
          )}
        </div>
        {after}
      </main>
    )
  }
  return (
    <main className="cw-main cw-result" role="status">
      {figure ?? <Boneco gesto={pose} size={108} halo={halo} />}
      <h1 className="cw-title">{title}</h1>
      {children}
      <div className="cw-result-bar">
        <button type="button" className="cw-btn cw-btn-primary" onClick={onExit}>
          Ver minhas marcações
        </button>
      </div>
      {after}
    </main>
  )
}
