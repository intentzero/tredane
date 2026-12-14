/**
 * DEC-316 — a abertura do painel: um gesto do boneco e uma frase, sorteados a cada abertura.
 * Fonte única: o `index.html` (pintado antes do JavaScript, via plugin em `vite.config.ts`) e a
 * abertura do React (`ui/opening.tsx`) leem daqui. Não repetir estas listas noutro sítio.
 */
export const OPENING_GESTURES = ['acenar', 'pular', 'confluir', 'festejar'] as const
export type OpeningGesture = (typeof OPENING_GESTURES)[number]

export const OPENING_PHRASES = [
  'Cada mensagem respondida é um cliente bem cuidado.',
  'Agenda cheia começa com uma boa conversa.',
  'A assistente cuida do WhatsApp; você cuida dos clientes.',
  'Bom atendimento faz o cliente voltar.',
  'Hoje é um bom dia para encher a agenda.',
  'Menos tempo no celular, mais tempo com quem importa.',
  'Cuidar bem também é responder rápido.',
  'Quem é bem recebido volta e indica.',
] as const

/** Guarda a última frase para a seguinte nunca ser a mesma. */
export const OPENING_LAST_KEY = 'tredane.opening.last'
