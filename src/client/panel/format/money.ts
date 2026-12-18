/**
 * Dinheiro e contagens do painel. É o único sítio de `src/client/panel` que formata um valor;
 * `dateFormatFence.test.ts` recusa `Intl.NumberFormat` e `toLocaleString` fora daqui.
 *
 * Valor em reais: sempre com centavos, «R$ 180,00», «R$ 0,00», «R$ 1.234,56» (17/12/2026).
 * A única exceção é o número estimado de um indicador (`formatMoneyEstimate`, «R$ 1.234»),
 * que não é um valor cobrado e tem de caber no cartão estreito.
 *
 * O espaço depois de «R$» é o comum: o texto copia-se e procura-se igual em todo o lado.
 */

function groupThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

/** «R$ 180,00», «R$ 0,00», «-R$ 12,50». */
export function formatMoney(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(Math.round(cents))
  return `${sign}R$ ${groupThousands(Math.trunc(abs / 100))},${String(abs % 100).padStart(2, '0')}`
}

/** «R$ 1.234»: reais inteiros de uma estimativa (indicadores do Início), nunca de um valor cobrado. */
export function formatMoneyEstimate(cents: number): string {
  const reais = Math.round(cents / 100)
  const sign = reais < 0 ? '-' : ''
  return `${sign}R$ ${groupThousands(Math.abs(reais))}`
}

/** «1.234,56»: o valor no campo de preço, sem «R$» (o prefixo fica fora do campo). */
export function formatMoneyAmount(cents: number): string {
  const abs = Math.abs(Math.trunc(cents))
  return `${groupThousands(Math.trunc(abs / 100))},${String(abs % 100).padStart(2, '0')}`
}

/** «12.345»: contagem com ponto de milhar. */
export function formatCount(n: number): string {
  const sign = n < 0 ? '-' : ''
  return `${sign}${groupThousands(Math.abs(Math.round(n)))}`
}
