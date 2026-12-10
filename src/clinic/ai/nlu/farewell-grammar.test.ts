/**
 * DEC-254 / DEC-228 — corpus da gramática de despedida (`FAREWELL_RE`): sequência de unidades de
 * fecho com pelo menos uma despedida. Os não-casos cobrem pedido, pergunta ou sobra junto da
 * despedida e agradecimento/saudação sem despedida.
 */
import { describe, expect, it } from 'vitest'
import { classifySensitive, FAREWELL_RE, hasSoftDeclineRequest } from './sensitive'

const FAREWELLS = [
  // uma unidade (já reconhecidas antes)
  'tchau',
  'Tchau!',
  'xau',
  'adeus',
  'até logo',
  'até mais',
  'até breve',
  'até amanhã',
  'falamos depois',
  'nos falamos',
  'era só isso',
  'só isso por enquanto',
  'por agora é só',
  'não preciso de mais nada',
  'Obrigada, tchau!',
  'ok, valeu, tchau',
  // compostas (staging 10/12/2026: «era só isso, tchau» ia ao modelo)
  'era só isso, tchau',
  'Era só isso obrigada, tchau',
  'era só isso mesmo, obrigada!',
  'só isso, obrigado',
  'tchau, obrigada',
  'tchau obrigada 😊',
  'Obrigada! Tchau tchau',
  'tchau e obrigada',
  'ok obrigada, até mais',
  'até amanhã, beijos',
  'Até logo! Bom fim de semana',
  'muito obrigada pela atenção, até breve',
  'perfeito, era só isso. Boa tarde!',
  'Combinado, até a próxima',
  'valeu, a gente se fala',
  'beleza, até depois 👍',
  'obg, tchauzinho',
  'Gratidão! Até mais 🙏',
  'era só isso por hoje, boa noite',
]

const NOT_FAREWELLS = [
  // agradecimento ou saudação sem despedida (ambíguo durante o atendimento)
  'obrigado',
  'obrigada',
  'valeu',
  'bom dia',
  'boa noite',
  'obrigada, boa noite',
  'ok, beijos',
  // despedida com pedido, pergunta ou sobra
  'quero agendar, tchau',
  'tchau, mas antes quanto custa a axila?',
  'era só isso? e o preço?',
  'até amanhã tem horário?',
  'falamos depois do preço',
  'o serviço valeu cada centavo',
  'não preciso de mais nada no rosto, só pernas',
  'só isso de depilação ou tem laser?',
  'até logo mais eu passo aí',
  'obrigada, vou pensar e tchau',
  'não quero mais, tchau',
  '',
]

describe('gramática de despedida (DEC-254)', () => {
  it.each(FAREWELLS)('despedida: %s', (t) => {
    expect(FAREWELL_RE.test(t.trim())).toBe(true)
    expect(hasSoftDeclineRequest(classifySensitive(t))).toBe(true)
  })
  it.each(NOT_FAREWELLS)('não é despedida pura: %s', (t) => {
    expect(FAREWELL_RE.test(t.trim())).toBe(false)
  })
})
