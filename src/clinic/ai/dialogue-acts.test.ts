/**
 * #414 M4: atos de diálogo — hash estável, INV-05 e forma.
 * Dados fictícios. Frases ainda Propostas (ok Paulo).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DIALOGUE_ACTS,
  dialogueActIndex,
  renderDialogueAct,
  renderEveryVariant,
  sayAct,
  setDialogueVariantForTests,
  type DialogueActId,
} from './dialogue-acts'
import { forbiddenClientTermsIn } from './client-copy'
import { MODEL_FALLBACK_TEXT } from './model-fallback'

const ALL_ACTS = Object.keys(DIALOGUE_ACTS) as DialogueActId[]

describe('#414 dialogue acts', () => {
  it('cada ato tem 1–5 redações', () => {
    for (const act of ALL_ACTS) {
      const n = DIALOGUE_ACTS[act].length
      expect(n, act).toBeGreaterThanOrEqual(1)
      expect(n, act).toBeLessThanOrEqual(5)
    }
  })

  it('dialogueActIndex é estável e cobre 0..n-1', () => {
    expect(dialogueActIndex('cnv_a', 'oferecer_horarios', 3)).toBe(dialogueActIndex('cnv_a', 'oferecer_horarios', 3))
    const seen = new Set<number>()
    for (let i = 0; i < 40; i++) {
      seen.add(dialogueActIndex(`cnv_${i}`, 'oferecer_horarios', 3))
    }
    expect(seen.size).toBeGreaterThan(1)
    for (const i of seen) expect(i).toBeGreaterThanOrEqual(0)
    for (const i of seen) expect(i).toBeLessThan(3)
  })

  it('todas as redações preenchidas passam INV-05 e saem bem formadas (J-09)', () => {
    const samples: Array<[DialogueActId, Record<string, string>]> = [
      ['perguntar_linha', { serviço: 'Depilação' }],
      ['perguntar_variantes', { serviço: 'Depilação', tipo: 'zonas', lista: 'Axila, Pernas, Buço', assunto: 'depilação feminina' }],
      ['oferecer_horarios', { assunto: 'Limpeza de pele', quando: 'amanhã ', lista: '09:00, 10:00, 14:00' }],
      ['sem_vaga_alternativas', { hora: '16:00', lista: '15:00, 14:30 ou amanhã às 10:00' }],
      ['informar_preco', { preço: 'R$ 180,00', duração: '60' }],
      ['informar_servicos_disponiveis', { lista: 'Massagem: R$ 150,00, 60 min.' }],
      ['informar_preco_sem_cadastro', {}],
      ['informar_duracao', { duração: '60' }],
      ['informar_duracao_faixa', { serviço: 'Depilação', mínimo: '15', máximo: '35' }],
      ['informar_expediente', { lista: 'Seg–Sex 09:00–18:00' }],
      ['informar_local_link', { link: 'https://maps.example.invalid/clinica' }],
      ['informar_local_sem_cadastro', {}],
      ['informar_quem_faz', { pessoas: 'Gi' }],
      ['informar_quem_faz', { pessoas: 'Gi e Ana' }],
      ['informar_explicacao', { explicação: 'A limpeza remove impurezas da pele.' }],
      ['informar_oferta_explicacao', { serviço: 'Limpeza de pele', explicação: 'Remove impurezas da pele.' }],
      ['informar_servico_inferido', { serviço: 'Limpeza de pele', explicação: 'Remove impurezas da pele.' }],
      ['esclarecer', {}],
      // Leva 2 (Proposta): funil de marcação.
      ['perguntar_variantes', { serviço: 'Depilação', tipo: 'zonas', lista: 'Axila, Pernas', hora: '10:00' }],
      ['perguntar_servico', { lista: 'Massagem, Limpeza de pele' }],
      ['confirmar_servico', { serviço: 'Massagem' }],
      ['confirmar_hora_ambigua', { hora24: '15:00' }],
      ['sem_horario_periodo', { assunto: 'Massagem', período: 'de manhã' }],
      ['sem_horario_dia', { assunto: 'Massagem', dia: 'na sexta (06/11)' }],
      ['sem_horario_dia', { assunto: 'Massagem', dia: 'amanhã' }],
      ['sem_horario_visita_longa', { dia: 'terça (17/11)', n: '7', outro_dia: 'quarta (18/11)' }],
      ['sem_horario_semana', { assunto: 'Massagem' }],
      ['sem_vaga_sem_alternativa', { hora: '16:00' }],
      ['informar_preco_variante', { variante: 'Axila feminina', preço: 'R$ 40,00', duração: '15' }],
      ['informar_preco_soma', { preço: 'R$ 160,00', duração: '45' }],
      ['informar_preco_tabela', { serviço: 'Depilação', lista: 'Axila — R$ 50,00 (15 min)\nPernas — R$ 140,00 (30 min)' }],
      ['informar_preco_faixa', { serviço: 'Depilação', mínimo: 'R$ 25,00', máximo: 'R$ 140,00' }],
      ['informar_preco_unico', { serviço: 'Depilação', preço: 'R$ 30,00' }],
      ['informar_combos', { lista: 'Combo Verão (Axila + Buço) — R$ 55,00 (25 min)' }],
      ['informar_preco_soma_combo', { combo: 'Verão (Axila + Buço)', preço: 'R$ 55,00', duração: '25' }],
      ['recusar_mistura', {}],
      ['servico_inexistente', {}],
      ['varios_servicos', {}],
      ['historico_indisponivel', {}],
      ['catalogo_mudou', {}],
      ['nao_consegui_fechar', { serviço: 'Massagem', hora: '10:00' }],
      ['orientar_terminar', {}],
    ]
    for (const [act, vars] of samples) {
      const all = renderEveryVariant(act, vars)
      expect(all.length, act).toBeGreaterThan(0)
      for (const text of all) {
        expect(forbiddenClientTermsIn(text), `${act}: ${text}`).toEqual([])
        expect(text.length).toBeGreaterThan(0)
        expect(text.length).toBeLessThanOrEqual(1000)
        // Começa em maiúscula (ou número): uma variável no início não pode deixá-la em minúscula.
        expect(text, `${act}: ${text}`).toMatch(/^[\p{Lu}\d]/u)
        // Sem buracos nem pontuação partida por variável em falta.
        expect(text, `${act}: ${text}`).not.toMatch(/[{}]|,\s*[.!?]|\s[,.!?]|\.\.|:\s*$/)
      }
    }
  })

  it('nenhum ato diz uma faixa com as duas pontas iguais (ADR-0020 §5.8)', () => {
    // Propriedade sobre o catálogo inteiro: qualquer redação com {mínimo} e {máximo}, hoje ou futura.
    const RANGE_ACTS = ALL_ACTS.filter((act) =>
      DIALOGUE_ACTS[act].some((t) => t.includes('{mínimo}') && t.includes('{máximo}')),
    )
    expect(RANGE_ACTS.length).toBeGreaterThan(0)
    const SAME = /\b(?:de|entre)\s+(R\$\s?[\d.,]+|\d+)\s+(?:a|e)\s+\1(?!\d)/
    for (const act of RANGE_ACTS) {
      for (const valor of ['R$ 30,00', '45']) {
        const vars = { serviço: 'Depilação', mínimo: valor, máximo: valor, preço: valor, duração: valor }
        for (const text of renderEveryVariant(act, vars)) expect(text, `${act}: ${text}`).not.toMatch(SAME)
        for (let n = 0; n < 8; n++) {
          expect(sayAct(act, `cnv_faixa_${n}`, vars, 'literal'), act).not.toMatch(SAME)
        }
      }
      // Pontas diferentes continuam a sair como faixa.
      const differ = renderEveryVariant(act, { serviço: 'Depilação', mínimo: '15', máximo: '35' })
      expect(differ.length, act).toBeGreaterThan(0)
    }
  })

  it('todo o ato do catálogo é exercitado pelo teste de forma', () => {
    // Impede um ato novo de ficar sem verificação (cada ato tem de aparecer nas amostras acima).
    const src = readFileSync(new URL('./dialogue-acts.test.ts', import.meta.url), 'utf8')
    for (const act of ALL_ACTS) expect(src, `ato ${act} sem amostra`).toContain(`['${act}',`)
  })

  it('a leva 2 (DEC-123) está aprovada: todos os atos se podem usar em produção', () => {
    const leva2: DialogueActId[] = ['perguntar_servico', 'confirmar_servico',
      'confirmar_hora_ambigua', 'sem_horario_periodo', 'sem_horario_dia', 'sem_horario_semana', 'sem_vaga_sem_alternativa',
      'informar_preco_variante', 'informar_preco_soma', 'recusar_mistura', 'servico_inexistente', 'varios_servicos',
      'historico_indisponivel', 'catalogo_mudou', 'nao_consegui_fechar']
    expect(leva2).toHaveLength(15)
    const vars = {
      serviço: 'Massagem',
      lista: 'Axila — R$ 40,00 (15 min)\nMassagem, Limpeza de pele',
      pergunta: 'Quais zonas você quer?',
      assunto: 'Massagem',
      hora: '10:00',
      hora24: '15:00',
      período: 'de manhã',
      dia: 'na sexta (06/11)',
      variante: 'Axila feminina',
      preço: 'R$ 40,00',
      duração: '15',
    }
    for (const act of leva2) {
      expect(() => renderDialogueAct(act, 'cnv_1', vars), act).not.toThrow()
    }
    // A redação «Para fechar às {hora}» (num ato da leva 1) pode agora ser escolhida.
    const seen = new Set<string>()
    for (let i = 0; i < 80; i++) {
      seen.add(renderDialogueAct('perguntar_variantes', `cnv_${i}`, { serviço: 'Depilação', tipo: 'zonas', lista: 'Axila, Pernas', hora: '10:00', assunto: 'depilação' }).slice(0, 14))
    }
    expect([...seen].some((x) => x.startsWith('Para fechar às'))).toBe(true)
  })

  it('correções da revisão da leva 2: preposição, crase, género e voz', () => {
    const dia = renderEveryVariant('sem_horario_dia', { assunto: 'Massagem', dia: 'na sexta (06/11)' })
    expect(dia).toContain('Para Massagem, na sexta (06/11) não tenho horário livre.')
    expect(dia.every((x) => !/\bem (na|no|sexta|sábado)\b/i.test(x))).toBe(true)
    expect(renderEveryVariant('confirmar_hora_ambigua', { hora24: '13:00' })).toEqual(['Você quis dizer 13:00, à tarde?'])
    const periodo = renderEveryVariant('sem_horario_periodo', { assunto: 'Massagem', período: 'de manhã' })
    expect(periodo.every((x) => /^[\p{Lu}]/u.test(x))).toBe(true)
    // «Juntas» fixa o feminino, mas o tipo da variante é texto livre (DEC-079).
    for (const x of DIALOGUE_ACTS.informar_preco_soma) expect(x).not.toMatch(/^Juntas/)
    for (const x of DIALOGUE_ACTS.servico_inexistente) expect(x).not.toMatch(/a clínica oferece/)
  })

  it('o eco só sai quando há {assunto}; localização (opção B) não leva URL no corpo', () => {
    const semAssunto = renderEveryVariant('perguntar_variantes', { serviço: 'Depilação', tipo: 'zonas', lista: 'Axila, Pernas' })
    // Sem {assunto} e sem {hora} ficam de fora o eco e a variante «Para fechar às {hora}».
    expect(semAssunto.length).toBe(DIALOGUE_ACTS.perguntar_variantes.length - 2)
    expect(semAssunto.every((t) => !t.startsWith('Perfeito') && !t.includes('Para fechar às'))).toBe(true)
    const comAssunto = renderEveryVariant('perguntar_variantes', { serviço: 'Depilação', tipo: 'zonas', lista: 'Axila, Pernas', assunto: 'depilação feminina' })
    expect(comAssunto.some((t) => t.startsWith('Perfeito, depilação feminina.'))).toBe(true)
    // Opção B: corpo sem URL — redacções utilizáveis sem {link}.
    const localBodies = renderEveryVariant('informar_local_link', {})
    expect(localBodies.length).toBe(DIALOGUE_ACTS.informar_local_link.length)
    for (const t of localBodies) {
      expect(t).not.toMatch(/https?:\/\//i)
      expect(t.toLocaleLowerCase('pt-BR')).toMatch(/mapa/)
    }
  })

  it('correções do Paulo (02/11): crase, concordância e sem género fixo', () => {
    const all = Object.values(DIALOGUE_ACTS).flat()
    expect(all.some((t) => /^As \{hora\}|Posso \{lista\}/.test(t))).toBe(false)
    expect(DIALOGUE_ACTS.sem_vaga_alternativas.some((t) => t.startsWith('Às {hora} já está ocupado. Tenho {lista}.'))).toBe(true)
    // «fazem» não concorda com uma só pessoa («Ana fazem»).
    expect(DIALOGUE_ACTS.informar_quem_faz.some((t) => /\bfazem\b/.test(t))).toBe(false)
    for (const t of renderEveryVariant('informar_quem_faz', { pessoas: 'Ana' })) expect(t).not.toMatch(/Ana fazem/)
    // Frase que abre por número não ganha maiúscula a meio («60 Min.»).
    for (const t of renderEveryVariant('informar_duracao', { duração: '60' })) expect(t).not.toMatch(/\bMin\b/)
    // Sem imperativo seco nas perguntas das variantes.
    for (const t of DIALOGUE_ACTS.perguntar_variantes) expect(t).not.toMatch(/^Me diga/)
  })

  it('o documento de copy tem todas as redações do código (sem deriva)', () => {
    const doc = readFileSync(new URL('../../../docs/product/copy-dialogo-atos.md', import.meta.url), 'utf8')
    for (const act of ALL_ACTS) {
      expect(doc, `ato ${act} em falta no documento`).toContain(`### ${act}\n`)
      for (const t of DIALOGUE_ACTS[act]) {
        expect(doc, `${act}: «${t}» em falta no documento`).toContain(`\`${t.replace('{nome}', '{, nome}').replace(/\n/g, '\\n')}\``)
      }
    }
  })

  it('fallback DEC-107 permanece o texto confirmado', () => {
    expect(MODEL_FALLBACK_TEXT).toBe(
      'Não consegui entender bem. Pode me dizer de outro jeito, ou prefere falar com a equipe?',
    )
  })

  it('sayAct captura erro e não propaga (#448)', () => {
    const warn = console.warn
    const seen: string[] = []
    console.warn = (line: unknown) => {
      seen.push(String(line))
    }
    try {
      // Ato sem variáveis obrigatórias: sayAct devolve a redação (não cai no fallback).
      const out = sayAct('informar_local_link', 'cnv_x', {}, 'Literal anterior.')
      expect(out).toMatch(/mapa/i)
      expect(out).not.toBe('Literal anterior.')
      expect(seen.length).toBe(0)
      // Ato com variáveis em falta (ex. preço) ainda cai no fallback literal.
      const missing = sayAct('informar_preco', 'cnv_x', {}, 'Literal anterior.')
      expect(missing).toBe('Literal anterior.')
      expect(seen.length).toBe(1)
      const payload = JSON.parse(seen[0]!) as { event: string; act: string; reason: string }
      expect(payload.event).toBe('ai.dialogue_act_fallback')
      expect(payload.act).toBe('informar_preco')
      expect(payload.reason).toBe('missing_vars')
      expect(seen[0]).not.toMatch(/Literal/)
      const toFallback = sayAct('informar_preco', 'cnv_x', {}, '   ')
      expect(toFallback).toBe(MODEL_FALLBACK_TEXT)
    } finally {
      console.warn = warn
    }
  })

  it('setDialogueVariantForTests força a redação (#448)', () => {
    setDialogueVariantForTests(0)
    try {
      expect(renderDialogueAct('oferecer_horarios', 'cnv_force', {
        assunto: 'Massagem',
        quando: '',
        lista: '09:00, 10:00',
      })).toBe('Para Massagem, tenho 09:00, 10:00. Qual fica melhor?')
      setDialogueVariantForTests(1)
      expect(renderDialogueAct('oferecer_horarios', 'cnv_force', {
        assunto: 'Massagem',
        lista: '09:00, 10:00',
      })).toBe('Os próximos horários para Massagem são 09:00, 10:00. Algum serve?')
    } finally {
      setDialogueVariantForTests(null)
    }
  })

  it('nome de serviço no meio da frase sai como a clínica o escreveu (DEC-378, regra 3)', () => {
    setDialogueVariantForTests(1)
    try {
      expect(renderDialogueAct('perguntar_linha', 'cnv_case', { serviço: 'Depilação' })).toBe(
        'Para Depilação, é na versão feminina ou masculina?',
      )
      setDialogueVariantForTests(0)
      expect(renderDialogueAct('perguntar_linha', 'cnv_case', { serviço: 'Depilação' })).toBe(
        'Para Depilação, prefere a opção feminina ou masculina?',
      )
      // Depois de ponto, o nome abre a frase.
      setDialogueVariantForTests(2)
      expect(renderDialogueAct('perguntar_linha', 'cnv_case', { serviço: 'Depilação' })).toBe(
        'Claro. Depilação feminina ou masculina?',
      )
      setDialogueVariantForTests(2)
      // Ask-tipo: builders passam `{lista}` como no cadastro (DEC-378, regra 3).
      const zones = renderDialogueAct('perguntar_variantes', 'cnv_case', {
        serviço: 'Depilação',
        tipo: 'zonas',
        lista: 'axila, pernas, tórax e abdômen',
      })
      expect(zones).toBe(
        'Para Depilação, quais zonas? axila, pernas, tórax e abdômen. Escreva uma ou várias (ex.: axila e pernas). Também pode dizer todas.',
      )
    } finally {
      setDialogueVariantForTests(null)
    }
  })

  it('{quando} vazio mantém a 1.ª redação de oferecer_horarios', () => {
    const all = renderEveryVariant('oferecer_horarios', {
      assunto: 'Massagem',
      quando: '',
      lista: 'sexta 06/11 às 09:00',
    })
    expect(all).toContain('Para Massagem, tenho sexta 06/11 às 09:00. Qual fica melhor?')
    // Sem {dia}: a 5.ª redação (oferta com dia já pedido) fica de fora.
    expect(all.length).toBe(DIALOGUE_ACTS.oferecer_horarios.filter((t) => !t.includes('{dia}')).length)
    expect(all.every((t) => !t.includes('disponíveis para'))).toBe(true)
  })
})
