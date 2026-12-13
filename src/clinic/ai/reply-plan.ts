/**
 * Plano de resposta do catálogo (ADR-0020 §3.1, passo 1).
 *
 * Quem monta a frase sabe o que ela é: falta de facto, total de preços, oferta do mapa, pergunta
 * «De qual serviço?». Esse saber viaja com o texto, tipado. O handler escolhe botões e alertas
 * pelo plano e nunca relê o corpo para o adivinhar: uma frase reescrita no catálogo de atos não
 * muda o efeito, e um texto da owner que por acaso diga «a equipe confirma» não abre alerta.
 */

/** O que a resposta é para efeitos de botões. Só um por resposta. */
export type CatalogReplyKind =
  /** Preço ou duração de um serviço, afirmado (não é pergunta). */
  | 'facto_servico'
  /** Soma de várias opções («No total, ficam…»): oferece Marcar outro | Terminar. */
  | 'preco_total'
  /** Localização com link no cadastro: botão «Abrir mapa». */
  | 'mapa'
  /** «De qual serviço?»: só esclarece, sem «Abrir agenda». */
  | 'qual_servico'
  /** Qualquer outra informação ou pergunta. */
  | 'outro'

export interface CatalogReplyPlan {
  /** Frase à cliente, já escolhida (ato de diálogo ou texto do cadastro). */
  text: string
  kind: CatalogReplyKind
  /** O cadastro não tem o facto e a frase diz que a equipe confirma: abre o alerta, sem pausar. */
  missing: boolean
  /** A resposta mostra mais de um preço (tabela, faixa, lista). */
  severalPrices: boolean
  /** Saída do catálogo que respondeu; null quando o plano vem de outro handler. */
  exit: string | null
  /**
   * ADR-0020 §5.4: o texto é a descrição (ou a existência) de um serviço, e o código não sabe se
   * ela responde ao que foi perguntado. Com o redator disponível, este facto vai a ele no lugar do
   * texto; sem redator, sai o texto.
   */
  redactorFact: string | null
  /**
   * DEC-294: o facto é a resposta inteira a uma das perguntas (entrada publicada da FAQ), não um
   * bloco que responde a meias à mesma pergunta (a descrição, §5.18): `parcial` do redator vale.
   */
  redactorFactWhole: boolean
  /**
   * Com `redactorFact` de vários serviços: o texto que o código envia se o redator disser que as
   * descrições respondem. Com um só serviço, esse texto é `text`.
   */
  descriptionText: string | null
  /**
   * DEC-295: o texto é uma entrada publicada da FAQ da clínica (DEC-185). Com a redação ligada, o
   * modelo escolhe as unidades que respondem e escreve a abertura; o texto é a reserva.
   */
  faqEntry: { id: string; answer: string } | null
}

export function catalogPlan(
  text: string,
  over: Partial<Omit<CatalogReplyPlan, 'text'>> = {},
): CatalogReplyPlan {
  return {
    text,
    kind: over.kind ?? 'outro',
    missing: over.missing === true,
    severalPrices: over.severalPrices === true,
    exit: over.exit ?? null,
    redactorFact: over.redactorFact ?? null,
    redactorFactWhole: over.redactorFactWhole === true,
    descriptionText: over.descriptionText ?? null,
    faqEntry: over.faqEntry ?? null,
  }
}
