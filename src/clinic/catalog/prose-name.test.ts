/**
 * Classe: frase fixa do código que mete o nome do cadastro a meio da frase. O nome sai como a
 * clínica o escreveu (DEC-378, regra 3), igual nos atos de diálogo (`{serviço}`) e nas frases
 * fixas, para a mesma mensagem não o mostrar de duas formas. Cobre cada frase fixa que
 * interpola um nome em prosa, com nomes que as minúsculas estragavam (sigla, nome próprio).
 */
import { describe, expect, it } from 'vitest'
import { clientWebRouteBody } from '../../clientweb/offer'
import { teamConfirmsSoonReply } from '../ai/client-copy'
import { answerFaqFromCatalog } from '../ai/faq-clarification'
import type { ServiceRow } from '../config/types'
import { serviceNameInProse } from './prose-name'

const NAMES = ['Toxina Botulínica (3 Regiões)', 'LED Facial', 'Laser Lavieen', 'limpeza de pele', 'Peeling de ATA 35%']

describe('nome do cadastro em prosa (frases fixas do código)', () => {
  it('a regra: o nome não muda', () => {
    for (const name of NAMES) {
      expect(serviceNameInProse(name)).toBe(name)
    }
    expect(serviceNameInProse('  LED Facial  ')).toBe('LED Facial')
  })

  it('cada frase fixa usa a regra, para cada nome', () => {
    for (const name of NAMES) {
      const bodies = [
        clientWebRouteBody({ purpose: 'agendar', serviceName: name }),
        teamConfirmsSoonReply(name, '10:00'),
        // «Sim, fazemos {serviço}.» sem explicação no cadastro.
        answerFaqFromCatalog({
          text: 'vocês fazem?',
          conversationId: 'c',
          service: { id: 's', name, clientExplanation: null, zones: [], synonyms: [] } as unknown as ServiceRow,
          zones: [],
          mode: 'offer',
        }).replyText,
      ]
      for (const body of bodies) expect(body, body).toContain(name)
    }
  })
})
