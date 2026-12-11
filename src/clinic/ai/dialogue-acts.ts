/**
 * Atos de diálogo M4 (#414 / #448): 3–5 redações por ato, escolha por hash estável.
 * Levas 1–2 Confirmadas (DEC-122, DEC-123). DEC-107 e handoffs DEC ficam nos módulos próprios.
 */
import { createHash } from 'node:crypto'
import { MODEL_FALLBACK_TEXT } from './model-fallback'
import { validateClientOutbound } from './outbound-validate'

/** Índice forçado em testes (null = hash da conversa). Só para vitest. */
let forcedVariantForTests: number | null = null

/**
 * Força a n-ésima redação utilizável (módulo n). `null` restaura o hash.
 * O harness L1 e os testes de call-site usam isto para cobrir cada variante.
 */
export function setDialogueVariantForTests(n: number | null): void {
  forcedVariantForTests = n
}

export type DialogueActId =
  | 'perguntar_linha'
  | 'perguntar_variantes'
  | 'oferecer_horarios'
  | 'sem_vaga_alternativas'
  | 'informar_preco'
  | 'informar_servicos_disponiveis'
  | 'informar_preco_sem_cadastro'
  | 'informar_duracao'
  | 'informar_duracao_faixa'
  | 'informar_expediente'
  | 'informar_local_link'
  | 'informar_local_sem_cadastro'
  | 'informar_quem_faz'
  | 'informar_explicacao'
  | 'informar_oferta_explicacao'
  | 'informar_servico_inferido'
  | 'esclarecer'
  | 'perguntar_servico'
  | 'confirmar_servico'
  | 'confirmar_hora_ambigua'
  | 'sem_horario_periodo'
  | 'sem_horario_dia'
  | 'sem_horario_visita_longa'
  | 'sem_horario_semana'
  | 'sem_vaga_sem_alternativa'
  | 'informar_preco_variante'
  | 'informar_preco_soma'
  | 'informar_preco_tabela'
  | 'informar_preco_faixa'
  | 'informar_preco_unico'
  | 'informar_combos'
  | 'informar_preco_soma_combo'
  | 'recusar_mistura'
  | 'servico_inexistente'
  | 'varios_servicos'
  | 'historico_indisponivel'
  | 'catalogo_mudou'
  | 'nao_consegui_fechar'
  /** DEC-152 — hint one-shot mid-funnel («diga terminar»). */
  | 'orientar_terminar'

/**
 * Convite na pergunta de variantes em modo `varias`
 * (DEC-191 — só texto livre + eco DEC-137; Meta lista não permite multi-seleção).
 * Modo `uma` não usa este sufixo (DEC-145; lista Opções mantém-se).
 * Revê DEC-178 (Opções + Mais|Pronto em `varias`).
 */
export const MULTI_VARIANT_ASK_HINT =
  'Escreva uma ou várias (ex.: axila e pernas). Também pode dizer todas.'

/** Redações propostas — docs/product/copy-dialogo-atos.md. */
export const DIALOGUE_ACTS: Record<DialogueActId, readonly string[]> = {
  perguntar_linha: [
    'Para {serviço}, prefere a opção feminina ou masculina?',
    'Para {serviço}, é na versão feminina ou masculina?',
    'Claro. {serviço} feminina ou masculina?',
  ],
  perguntar_variantes: [
    `Quais {tipo}? Temos {lista}. ${MULTI_VARIANT_ASK_HINT}`,
    `Quais {tipo} você quer? {lista}. ${MULTI_VARIANT_ASK_HINT}`,
    `Para {serviço}, quais {tipo}? {lista}. ${MULTI_VARIANT_ASK_HINT}`,
    `Perfeito, {assunto}. Quais {tipo}? Temos {lista}. ${MULTI_VARIANT_ASK_HINT}`,
    `Para fechar às {hora}, quais {tipo}? Temos {lista}. ${MULTI_VARIANT_ASK_HINT}`,
  ],
  oferecer_horarios: [
    'Para {assunto}, {quando}tenho {lista}. Qual fica melhor?',
    'Os próximos horários para {assunto} são {lista}. Algum serve?',
    'Tenho {lista} para {assunto}. Qual prefere?',
    'Perfeito, {assunto}. Os próximos horários são {lista}. Algum serve?',
    // Dia já pedido (Paulo 08/11/2026): sem «próximos… para {serviço}».
    'Os horários disponíveis para {dia} são {lista}. Algum serve?',
  ],
  sem_vaga_alternativas: [
    'Nesse horário das {hora} já não tenho vaga. Tenho {lista}. Qual fica melhor?',
    'Às {hora} já está ocupado. Tenho {lista}. Qual fica melhor?',
    'Nesse horário das {hora} já não tenho vaga e o dia está cheio nesse período. No próximo com vaga tenho {lista}. Qual fica melhor?',
  ],
  informar_preco: [
    // DEC-202: o chat não oferece horários; o botão «Abrir agenda» junto da resposta é que leva à página.
    '{preço}, {duração} min.',
    'Fica {preço} e dura {duração} min.',
    'O valor é {preço} ({duração} min).',
  ],
  // «Vocês têm massagem?» (DEC-202: sem «Quer que eu veja horários?»).
  informar_servicos_disponiveis: ['Sim, temos {lista}', 'Temos estes serviços:\n{lista}'],
  informar_preco_sem_cadastro: ['A equipe confirma o valor.'],
  informar_duracao: ['{duração} min.', 'A sessão dura {duração} min.'],
  // Duração de serviço com zonas/tipos sem opção escolhida (matriz de catálogo, 05/12/2026).
  informar_duracao_faixa: [
    '{serviço} leva de {mínimo} a {máximo} min, conforme a opção.',
    'A sessão de {serviço} dura de {mínimo} a {máximo} min, conforme a opção.',
  ],
  informar_expediente: [
    'Funcionamos assim:\n{lista}',
    'Nosso horário:\n{lista}',
    'Abrimos assim:\n{lista}',
  ],
  // DEC-211 (Paulo 20/11/2026; revisão um toque): corpo sem URL; cta_url «Abrir mapa» na 1.ª bolha.
  informar_local_link: [
    'Estamos aqui — abra o mapa para ver o caminho.',
    'Para chegar, abra o mapa e veja o caminho.',
  ],
  // DEC-211: sem link da localização no cadastro, a equipe confirma. Ato próprio: antes usava
  // `esclarecer`, cujas variantes («Pode me dizer de outro jeito…») tapavam esta frase (staging
  // 05/12/2026: «Onde fica a clínica?» recebia um pedido para reformular).
  informar_local_sem_cadastro: ['Não tenho a localização cadastrada; a equipe confirma.'],
  informar_quem_faz: [
    'Quem atende: {pessoas}.',
    'Esse atendimento é feito por {pessoas}.',
    'Nesse serviço, quem atende é {pessoas}.',
  ],
  informar_explicacao: ['{explicação}', 'Sobre isso: {explicação}'],
  // DEC-246(3) (Proposto, 09/12/2026): oferta diz «sim» e o nome do cadastro antes da explicação.
  informar_oferta_explicacao: [
    'Sim, fazemos {serviço}. {explicação}',
    'Fazemos {serviço}, sim. {explicação}',
  ],
  // DEC-246(3) (Proposto, 09/12/2026): o serviço veio do classificador, não das palavras da cliente.
  // Diz o que o cadastro tem, sem «sim» ao termo dela: se o classificador errou a técnica, a cliente
  // vê o nome e corrige; o «sim» afirmaria o que ela pediu.
  informar_servico_inferido: [
    'Aqui temos {serviço}. {explicação}',
    'No nosso cadastro está {serviço}. {explicação}',
  ],
  esclarecer: [
    'Pode me dizer de outro jeito, ou prefere falar com a equipe?',
    'Não peguei bem — prefere reformular ou chamar a equipe?',
  ],
  // — Leva 2 (Confirmada, DEC-123): funil de marcação. A 1.ª redação de cada ato é, quando existe,
  //   o texto que o código já envia hoje; as restantes são novas. Ver docs/product/copy-dialogo-atos.md.
  perguntar_servico: [
    'Qual serviço você quer? Temos {lista}.',
    'Claro! Qual serviço? Temos {lista}.',
    'Qual serviço você gostaria de agendar?',
  ],
  confirmar_servico: ['É {serviço} que você quer agendar?', 'Seria {serviço}?'],
  confirmar_hora_ambigua: ['Você quis dizer {hora24}, à tarde?'],
  // Paulo 09/11/2026: sem wait «Sim» — T1 Manhã|Tarde|Outro dia no outbound.
  sem_horario_periodo: [
    'Para {assunto}, {período} não tenho horário livre.',
    '{período} não tenho nada livre para {assunto}.',
  ],
  sem_horario_dia: [
    'Para {assunto}, {dia} não tenho horário livre.',
    'Não tenho horário livre para {assunto} {dia}.',
  ],
  sem_horario_visita_longa: [
    'Na {dia} não cabem as {n} zonas; quer dividir em 2 visitas ou ver {outro_dia}?',
    'Na {dia} não cabe tudo de uma vez ({n} zonas). Quer dividir em 2 visitas ou ver {outro_dia}?',
    '{dia} não tem bloco livre para as {n} zonas juntas; prefere 2 visitas ou {outro_dia}?',
  ],
  sem_horario_semana: [
    'Para {assunto}, no momento não tenho horário livre.',
    'No momento não tenho horário livre para {assunto}.',
  ],
  sem_vaga_sem_alternativa: [
    'Nesse horário das {hora} já não tenho vaga.',
    'Às {hora} já está ocupado e não tenho outra opção nesse dia.',
  ],
  informar_preco_variante: [
    '{variante} custa {preço} e dura {duração} min.',
    'Para {variante}, o valor é {preço} e a duração, {duração} min.',
  ],
  informar_preco_soma: [
    'No total, ficam {preço} e {duração} min de atendimento.',
    'Somando tudo, ficam {preço} e {duração} min de atendimento.',
  ],
  informar_preco_tabela: [
    'Para {serviço}:\n{lista}',
    'Valores de {serviço}:\n{lista}',
    'Para {serviço} temos:\n{lista}',
  ],
  // FAQ de preço com zonas/variantes sem escolha: faixa do catálogo (DEC-142 / TRE-94).
  informar_preco_faixa: [
    'Para {serviço}, os valores vão de {mínimo} a {máximo}, conforme a opção.',
    '{serviço} fica entre {mínimo} e {máximo}, conforme a zona ou o tipo.',
    'Os valores de {serviço} vão de {mínimo} a {máximo}.',
  ],
  // Serviço com opções que custam todas o mesmo: um só valor, nunca «de R$ 30,00 a R$ 30,00».
  informar_preco_unico: [
    'Para {serviço}, o valor é {preço}.',
    'O valor de {serviço} é {preço}.',
  ],
  // DEC-080 (4): combos que valem hoje, junto da resposta de preço (uma linha por combo).
  informar_combos: ['Também temos combos:\n{lista}', 'Em combo:\n{lista}'],
  // DEC-080 (1): as opções escolhidas formam um combo; o total já leva o desconto.
  informar_preco_soma_combo: [
    'Com o combo {combo}, ficam {preço} e {duração} min de atendimento.',
    'Essas opções formam o combo {combo}: ficam {preço} e {duração} min de atendimento.',
  ],
  recusar_mistura: [
    'Não dá para juntar masculino e feminino na mesma visita. Quer escolher só um dos dois?',
    'Masculino e feminino não entram na mesma visita. Qual dos dois prefere?',
  ],
  // DEC-151 (Paulo, 08/11/2026): tom de mal-entendido, não cumprimento novo.
  // Copy provisória — alternativas no PR / nota interna.
  servico_inexistente: [
    'Não entendi bem esse pedido. Quer ver as opções que temos?',
    'Não entendi esse pedido por aqui. Quer ver as opções que temos?',
  ],
  varios_servicos: [
    'Neste momento marcamos um serviço de cada vez. Qual você quer primeiro?',
    'Marcamos um serviço de cada vez. Por qual quer começar?',
  ],
  historico_indisponivel: [
    'Não tenho o detalhe da sua visita anterior aqui. Qual serviço você quer agora?',
    'Não consegui ver a sua visita anterior por aqui. Qual serviço você quer agora?',
  ],
  catalogo_mudou: ['Nossas opções mudaram. Pode dizer de novo qual serviço e opção você quer?'],
  nao_consegui_fechar: ['Não consegui fechar {serviço} às {hora} agora. A equipe confirma em seguida.'],
  // DEC-152 (Paulo, 08/11/2026): uma redação fixa; one-shot no funil.
  orientar_terminar: ['Se quiser parar, use o botão Terminar quando aparecer.'],
  // DEC-153 (Paulo, 09/11/2026, opção 3): dica na 1.ª oferta de slots; sem handoff automático.
}

export type DialogueVars = Record<string, string | undefined>

/** Índice estável 0..n-1 a partir do id da conversa (replay determinístico). */
export function dialogueActIndex(conversationId: string, act: DialogueActId, n: number): number {
  if (n <= 1) return 0
  const dig = createHash('sha256').update(`${conversationId}\0${act}`).digest()
  return dig[0]! % n
}

export { serviceNameInProse } from '../catalog/prose-name'
import { serviceNameInProse } from '../catalog/prose-name'

function placeholderStartsSentence(template: string, offset: number): boolean {
  const before = template.slice(0, offset)
  if (before.trim() === '') return true
  return /[.!?…]\s*$/.test(before) || /\n\s*$/.test(before)
}

function fill(template: string, vars: DialogueVars): string {
  return template.replace(
    /\{([a-zçãáéíóúâêôõü_0-9]+)\}/gi,
    (_match: string, key: string, offset: number) => {
      if (key === 'nome') {
        const n = vars.nome?.trim()
        return n ? `, ${n}` : ''
      }
      const raw = vars[key] ?? ''
      if (key === 'serviço') return serviceNameInProse(raw, placeholderStartsSentence(template, offset))
      return raw
    },
  )
}

/**
 * Variáveis que a redação exige.
 * `{nome}` e `{quando}` são opcionais: nome só no 1.º contacto; quando = período com
 * espaço final ou vazio («de manhã » / «»).
 */
function requiredVars(template: string): string[] {
  const out = new Set<string>()
  for (const m of template.matchAll(/\{([a-zçãáéíóúâêôõü_0-9]+)\}/gi)) {
    if (m[1] !== 'nome' && m[1] !== 'quando') out.add(m[1]!)
  }
  return [...out]
}

/**
 * Redações que se podem usar com estas variáveis. Uma redação cujo dado falta (por
 * exemplo, o eco `{assunto}` ou o `{link}`) fica de fora: nunca sai uma frase com buraco.
 * Se `{quando}` veio preenchido (período pedido), preferimos as redações que o ecoam.
 */
/**
 * Faixa com as duas pontas iguais («de R$ 30,00 a R$ 30,00», «de 30 a 30 min») não é faixa:
 * nenhuma redação que leve `{mínimo}` e `{máximo}` se usa. Sem outra redação o ato lança e o
 * call-site cai no literal, que diz um só valor. Vale para qualquer ato de faixa, presente ou futuro.
 */
function isDegenerateRange(template: string, vars: DialogueVars): boolean {
  if (!template.includes('{mínimo}') || !template.includes('{máximo}')) return false
  return (vars.mínimo ?? '').trim() === (vars.máximo ?? '').trim()
}

function usableTemplates(act: DialogueActId, vars: DialogueVars): string[] {
  const base = DIALOGUE_ACTS[act].filter(
    (t) => requiredVars(t).every((k) => (vars[k] ?? '').trim() !== '') && !isDegenerateRange(t, vars),
  )
  const quando = (vars.quando ?? '').trim()
  if (!quando) return base
  const withQuando = base.filter((t) => t.includes('{quando}'))
  return withQuando.length > 0 ? withQuando : base
}

function finish(template: string, vars: DialogueVars): string {
  const text = fill(template, vars).replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').trim()
  // Início de frase em maiúscula, mesmo quando abre por uma variável («de manhã não tenho…»).
  // Frase que abre por número fica como está: «60 min.», não «60 Min.» (matriz, 05/12/2026).
  return text.replace(/^([^\p{L}\p{N}]*)(\p{L})/u, (_m, lead: string, c: string) => lead + c.toLocaleUpperCase('pt-BR'))
}

/** Filtra redações por substring do template (ex.: «próximo com vaga» só no rollover). */
export type DialogueActPick = {
  /** Só templates que contenham todos estes trechos. */
  requireInTemplate?: readonly string[]
  /** Exclui templates que contenham algum destes trechos (se sobrar pelo menos um). */
  avoidInTemplate?: readonly string[]
}

function pickTemplates(act: DialogueActId, vars: DialogueVars, pick?: DialogueActPick): string[] {
  let templates = usableTemplates(act, vars)
  if (pick?.requireInTemplate?.length) {
    const req = templates.filter((t) => pick.requireInTemplate!.every((s) => t.includes(s)))
    if (req.length > 0) templates = req
  }
  if (pick?.avoidInTemplate?.length) {
    const avoid = templates.filter((t) => pick.avoidInTemplate!.every((s) => !t.includes(s)))
    if (avoid.length > 0) templates = avoid
  }
  return templates
}

/**
 * Todas as redações utilizáveis, preenchidas. Para testes: cada uma tem de passar o
 * validador, e não só a que o hash da conversa escolhe.
 */
export function renderEveryVariant(
  act: DialogueActId,
  vars: DialogueVars = {},
  pick?: DialogueActPick,
): string[] {
  return pickTemplates(act, vars, pick).map((t) => finish(t, vars))
}

/**
 * Escolhe e preenche uma redação. Corre o validador único (INV-04/05/11, forma J-07).
 * Lança se faltarem variáveis ou se o validador recusar — nos fluxos use `sayAct`.
 */
export function renderDialogueAct(
  act: DialogueActId,
  conversationId: string,
  vars: DialogueVars = {},
  pick?: DialogueActPick,
): string {
  const templates = pickTemplates(act, vars, pick)
  if (templates.length === 0) throw new Error(`dialogue-act ${act}: faltam variáveis para qualquer redação`)
  const n = templates.length
  const idx =
    forcedVariantForTests != null
      ? ((forcedVariantForTests % n) + n) % n
      : dialogueActIndex(conversationId, act, n)
  const text = finish(templates[idx]!, vars)
  const check = validateClientOutbound(text, { source: 'phrase', requireSingleQuestion: false })
  if (!check.ok) {
    throw new Error(`dialogue-act ${act}: ${check.reason}${check.detail ? ` (${check.detail})` : ''}: ${text}`)
  }
  return text
}

/**
 * Call-site seguro (#448): captura erro do catálogo, regista sem texto da conversa,
 * e devolve o literal anterior (ou a frase DEC-107). O erro nunca propaga à cliente.
 */
export function sayAct(
  act: DialogueActId,
  conversationId: string,
  vars: DialogueVars,
  fallbackLiteral: string,
  pick?: DialogueActPick,
): string {
  try {
    return renderDialogueAct(act, conversationId, vars, pick)
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    const reason = msg.includes('faltam variáveis')
      ? 'missing_vars'
      : msg.includes('dialogue-act')
        ? 'validate_or_render'
        : 'error'
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'ai.dialogue_act_fallback',
        act,
        reason,
      }),
    )
    const fb = fallbackLiteral.trim()
    return fb.length > 0 ? fb : MODEL_FALLBACK_TEXT
  }
}
