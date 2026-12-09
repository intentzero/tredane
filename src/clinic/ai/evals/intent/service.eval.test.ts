/**
 * DEC-246(6), camada léxica (sem custo, corre sempre): o léxico só reconhece o serviço pelo nome
 * e pelos sinónimos gravados; quando reconhece, nunca é o serviço errado (gate). O que fica por
 * reconhecer é o que vai ao classificador com a lista fechada (`service.llm.eval.test.ts`).
 */
import { describe, expect, it } from 'vitest'
import { servicesCitedInText } from '../../../../clientweb/route-intent'
import { qualifierNotInService, sharesFamilyWord } from '../../../catalog/service-qualifier'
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

  it('a verificação do código recusa todo vizinho da mesma família quando o catálogo não tem o procedimento', () => {
    const open: string[] = []
    const refused: string[] = []
    let modelOnly = 0
    for (const sample of SERVICE_CORPUS) {
      const services = catalogHints(sample.catalog)
      if (servicesCitedInText(services, sample.text).length > 0) continue
      if (sample.expected === null) {
        const family = services.filter((s) => sharesFamilyWord(sample.text, s))
        if (family.length === 0) modelOnly += 1
        for (const s of family) {
          if (!qualifierNotInService(sample.text, s)) open.push(`«${sample.text}» [${sample.catalog}] → ${s.name}`)
        }
      } else {
        const right = services.find((s) => s.name === sample.expected)!
        const q = qualifierNotInService(sample.text, right)
        if (q) refused.push(`«${sample.text}» → ${right.name} (qualificador «${q}»)`)
      }
    }
    process.stdout.write(
      [
        '',
        'Verificação do qualificador (DEC-246):',
        `  vizinhos da mesma família que passariam: ${open.length} (gate: 0)`,
        `  «nenhum» sem palavra da família (só o modelo decide): ${modelOnly}`,
        `  certos recusados (custo; a owner grava o sinónimo): ${refused.length}`,
        ...refused.map((r) => `    ${r}`),
        ...open.map((o) => `  aberto: ${o}`),
        '',
      ].join('\n'),
    )
    expect(open, 'mesma família, técnica diferente').toEqual([])
  })
})
