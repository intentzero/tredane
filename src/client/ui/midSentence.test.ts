import { describe, expect, it } from 'vitest'
import { midSentence } from './midSentence'

describe('midSentence', () => {
  it('desce só a primeira letra de uma palavra comum', () => {
    expect(midSentence('Serviços')).toBe('serviços')
    expect(midSentence('Clínica pronta')).toBe('clínica pronta')
    expect(midSentence('Últimos 7 dias')).toBe('últimos 7 dias')
    expect(midSentence('E-mail')).toBe('e-mail')
    expect(midSentence('A versão ainda não saiu')).toBe('a versão ainda não saiu')
  })

  it('não toca em nome com maiúscula a meio, sigla ou nome próprio do produto', () => {
    for (const label of ['WhatsApp', 'IA ligada', 'CPU dos Workers (ms)', 'Pix pendente', 'Cloudflare · pedidos aos Workers', 'Meta recusou']) {
      expect(midSentence(label)).toBe(label)
    }
  })

  it('nunca muda o resto do rótulo', () => {
    expect(midSentence('Recebimento pelo WhatsApp e Pix')).toBe('recebimento pelo WhatsApp e Pix')
    expect(midSentence('Mínimo da Cloudflare')).toBe('mínimo da Cloudflare')
  })

  it('deixa como está o que não começa por letra maiúscula', () => {
    for (const label of ['', 'hoje', '7 dias', '«Zona»', ' Serviços']) {
      expect(midSentence(label)).toBe(label)
    }
  })

  // Propriedade da classe: seja qual for o rótulo, só a primeira letra pode ter mudado.
  it('para qualquer rótulo, tudo depois da primeira letra fica igual', () => {
    const words = ['WhatsApp', 'Serviços', 'LED', 'Pix', 'de', 'Pele', 'Lavieen', '3D', 'Ácido', 'iPhone', '·', 'IA']
    let seed = 7
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648)
    for (let i = 0; i < 500; i += 1) {
      const label = Array.from({ length: 1 + (next() % 4) }, () => words[next() % words.length]!).join(' ')
      const out = midSentence(label)
      expect(out.slice(1)).toBe(label.slice(1))
      expect(out.toLocaleUpperCase('pt-BR')).toBe(label.toLocaleUpperCase('pt-BR'))
    }
  })
})
