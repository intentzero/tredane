/**
 * DEC-246(6), camada léxica (sem custo, corre sempre): o léxico só reconhece o serviço pelo nome
 * e pelos sinónimos gravados; quando reconhece, nunca é o serviço errado (gate). O que fica por
 * reconhecer é o que vai ao classificador com a lista fechada (`service.llm.eval.test.ts`).
 */
import { describe, expect, it } from 'vitest'
import { servicesCitedInText } from '../../../../clientweb/route-intent'
import { SERVICE_CORPUS, catalogHints } from './service-corpus'

describe('nome de serviço fora do cadastro — léxico (DEC-246(6))', () => {
  it('o léxico nunca escolhe o serviço errado; mede o que fica para o classificador', () => {
    const wrong: string[] = []
    let decided = 0
    let toClassifier = 0
    for (const sample of SERVICE_CORPUS) {
      const cited = servicesCitedInText(catalogHints(sample.catalog), sample.text)
      if (cited.length === 0) {
        toClassifier += 1
        continue
      }
      decided += 1
      const picked = cited.length === 1 ? cited[0]!.name : null
      if (picked !== sample.expected) {
        wrong.push(`«${sample.text}» [${sample.catalog}] → ${cited.map((c) => c.name).join(' | ')} (esperado ${sample.expected ?? 'nenhum'})`)
      }
    }
    process.stdout.write(
      [
        '',
        `Serviço fora do cadastro (léxico): ${SERVICE_CORPUS.length} amostras; o léxico decide ${decided}, ${toClassifier} vão ao classificador.`,
        ...(wrong.length ? wrong.map((w) => `  errado: ${w}`) : ['  errados: nenhum']),
        '',
      ].join('\n'),
    )
    expect(wrong, 'DEC-244/246: o léxico decide só com precisão total').toEqual([])
  })
})
