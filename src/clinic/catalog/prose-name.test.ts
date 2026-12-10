/**
 * Classe: frase fixa do código que mete o nome do cadastro a meio da frase. O nome tem de sair em
 * minúsculas, como nos atos de diálogo (`{serviço}`); senão a mesma mensagem mostra «toxina» e
 * «Toxina» (staging 09/12/2026). Cobre cada frase fixa que interpola um nome em prosa.
 */
import { describe, expect, it } from 'vitest'
import { clientWebRouteBody } from '../../clientweb/offer'
import { teamConfirmsSoonReply } from '../ai/client-copy'
import { answerFaqFromCatalog } from '../ai/faq-clarification'
import type { ServiceRow } from '../config/types'
import { serviceNameInProse } from './prose-name'

const NAME = 'Toxina Botulínica (3 Regiões)'

describe('nome do cadastro em prosa (frases fixas do código)', () => {
  it('a regra: minúsculas a meio, maiúscula só no início da frase', () => {
    expect(serviceNameInProse(NAME)).toBe('toxina botulínica (3 regiões)')
    expect(serviceNameInProse(NAME, true)).toBe('Toxina botulínica (3 regiões)')
  })

  it('cada frase fixa usa a regra', () => {
    const bodies = [
      clientWebRouteBody({ purpose: 'agendar', serviceName: NAME }),
      teamConfirmsSoonReply(NAME, '10:00'),
      // «Sim, fazemos {serviço}.» sem explicação no cadastro.
      answerFaqFromCatalog({
        text: 'vocês fazem?',
        conversationId: 'c',
        service: { id: 's', name: NAME, clientExplanation: null, zones: [], synonyms: [] } as unknown as ServiceRow,
        zones: [],
        mode: 'offer',
      }).replyText,
    ]
    for (const body of bodies) {
      expect(body, body).toContain('toxina botulínica (3 regiões)')
      expect(body, body).not.toContain('Toxina')
    }
  })
})
