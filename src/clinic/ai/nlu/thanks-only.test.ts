/**
 * DEC-254 — corpus de paráfrases de `isThanksOnly`: agradecimento ou emoji isolado (mensagem
 * inteira). Só é lido depois de um fim de atendimento; qualquer pedido junto não é agradecimento.
 */
import { describe, expect, it } from 'vitest'
import { FAREWELL_RE, isThanksOnly } from './sensitive'

const THANKS = [
  'Obrigada',
  'obrigado!',
  'Obrigada!!',
  'Muito obrigada',
  'muito obrigado mesmo',
  'Obrigada pela atenção',
  'obrigado por tudo!',
  'Gratidão!',
  'gratidão 🙏',
  'Grata',
  'muito grato',
  'Valeu',
  'valeu!!!',
  'obg',
  'brigada',
  'Agradeço',
  'Deus abençoe',
  'Deus te abençoe 🙏',
  'ok, obrigada',
  'Tá, obrigado',
  'Perfeito, obrigada!',
  'Combinado, obrigada 😊',
  'beleza valeu',
  '🙏',
  '👍',
  '❤️',
  '😊😊',
]

const NOT_THANKS = [
  'obrigada, quanto custa a axila?',
  'Obrigada mas quero remarcar',
  'obrigado, vocês aceitam cartão?',
  'Valeu, e o horário de sábado?',
  'Quero marcar',
  'oi',
  'Boa noite',
  'não obrigada',
  'obrigada por nada',
  'tem horário amanhã? 🙏',
  '',
  '   ',
]

describe('isThanksOnly (DEC-254)', () => {
  it.each(THANKS)('agradecimento isolado: %s', (t) => {
    expect(isThanksOnly(t)).toBe(true)
  })
  it.each(NOT_THANKS)('não é só agradecimento: %s', (t) => {
    expect(isThanksOnly(t)).toBe(false)
  })
  it('é disjunto de pedidos: nenhum agradecimento isolado casa uma despedida por engano', () => {
    // As duas classes podem coexistir («obrigada, tchau» é despedida); o agradecimento sozinho não.
    for (const t of THANKS) expect(FAREWELL_RE.test(t)).toBe(false)
  })
})
