/**
 * Tela de resultado da página da cliente (marcado, remarcado, cancelado, pedido à equipe, erro).
 *
 * O que chega depois da tela já estar à vista (a pergunta «Foi fácil?», que espera o servidor) entra em
 * `after`: fica abaixo do botão e a tela é ancorada em cima (`cw-result`), por isso nada do que a cliente
 * está a ler ou prestes a tocar muda de lugar. Não pôr conteúdo assíncrono em `children`.
 */
import type { ReactNode } from 'react'

export function ResultLayout({
  tone,
  title,
  onExit,
  children,
  after,
}: {
  tone: 'ok' | 'warn'
  title: string
  onExit: () => void
  /** Conteúdo já conhecido quando a tela abre (texto, andamento, ligações). */
  children?: ReactNode
  /** Conteúdo que pode chegar depois; fica sempre abaixo do botão. */
  after?: ReactNode
}) {
  return (
    <main className="cw-main cw-result" role="status">
      <span className={`cw-icon ${tone === 'ok' ? 'cw-icon-ok' : 'cw-icon-warning'}`} aria-hidden="true">
        {tone === 'ok' ? '✓' : '!'}
      </span>
      <h1 className="cw-title">{title}</h1>
      {children}
      <button type="button" className="cw-btn cw-btn-primary" onClick={onExit}>
        Ver minhas marcações
      </button>
      {after}
    </main>
  )
}
