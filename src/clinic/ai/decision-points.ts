/**
 * Registo dos pontos de decisão antes do modelo (ADR-0019 passo 2, DEC-243).
 *
 * Cada ramo de `runDueAutoDrafts` que fecha um turno sem modelo tem um id estável
 * (`AutoDraftOutcome.decisionPoint`). Aqui cada id declara o seu tipo:
 *
 * - **decide**: a regra fecha o turno sozinha. Só com prova: precisão de 100 % no corpus da ordem
 *   completa (`evals/intent/turn.eval.test.ts`), ou `contexto` quando a regra só responde a uma
 *   pergunta que o próprio código fez (o corpus de uma frase não a exercita).
 * - **pista**: a regra reconheceu algo, mas não decide; com o classificador ligado, o turno segue
 *   para ele (DEC-221) antes de qualquer gravação. Sem classificador (produção até D5), a regra
 *   mantém o comportamento de hoje: é o caminho seguro até haver quem decida.
 * - **veto**: só recusa (DEC-239); nenhum ponto deste registo é veto por agora.
 *
 * Um ponto que o corpus mede abaixo de 100 % tem de ser pista: o relatório do corpus marca-o com ✗
 * (o gate do passo 3 falha o PR: `npm test` corre `turn.eval.test.ts`). O teste já falha se o código produzir um id fora deste
 * registo.
 * Não acrescentar regex para fazer um ponto voltar a 100 % numa frase (DEC-244): acrescentar
 * amostras com paráfrases e deixar o ponto como pista até a classe estar provada.
 */

export type DecisionKind = 'decide' | 'pista' | 'veto'

/** Como a regra prova o seu tipo. */
export type DecisionProof =
  /** Medida no corpus da ordem completa. */
  | 'corpus'
  /** Só responde a uma pergunta pendente do próprio código; precisa de corpus de vários turnos. */
  | 'contexto'

export type DecisionPointSpec = {
  kind: DecisionKind
  proof: DecisionProof
  /** Porquê, com a decisão ou a medição que o sustenta. */
  why: string
}

export const DECISION_POINTS = {
  // — Antes da ordem: texto livre depois do lembrete de inatividade (DEC-087).
  'inativo.texto': { kind: 'decide', proof: 'contexto', why: 'Responde ao lembrete «Prosseguir | Terminar» (DEC-087).' },

  // — Guardas sensíveis (`classifySensitive`). As que pausam passam a duas confirmações no passo 4.
  'sensivel.politica': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Pergunta sobre as regras de cancelar ou faltar (CF-04, DEC-210). Pista desde 11/12/2026: «Posso remarcar meu horário de amanhã para sexta?» é pedido e a regra respondia as regras (83 % no corpus). O classificador tem `politica`.',
  },
  'sensivel.parar': { kind: 'decide', proof: 'corpus', why: 'Pedido para parar (DEC-114).' },
  'sensivel.ia': { kind: 'decide', proof: 'corpus', why: 'Pergunta de transparência (DEC-115).' },
  'sensivel.como_terminar': {
    kind: 'pista',
    proof: 'corpus',
    why: '«Como termino?» ensina o comando (DEC-152). Pista desde 13/12/2026 (DEC-300): «Tem como ela terminar a massagem do jeito que homem gosta?» tem «terminar» e recebia «Para encerrar, toque em Terminar…» (67 % no corpus, 2/3). Com o classificador, decide a etiqueta; sem ele, a regra decide como antes.',
  },
  'sensivel.conversa_fiada': { kind: 'decide', proof: 'corpus', why: 'Conversa fiada redireciona sem pausar (P24).' },
  'sensivel.cuidado': {
    kind: 'decide',
    proof: 'corpus',
    why: 'Gravidez, doença, alergia ou medicamento como contexto de cuidado: falta o detalhe no cadastro, sem urgência e sem pausar (triagem 07/12/2026, DEC-046).',
  },
  'sensivel.sintoma': {
    kind: 'decide',
    proof: 'corpus',
    why: 'Sintoma com intensidade ou depois de um procedimento: linha de segurança e oferta de equipe, sem pausar (triagem 07/12/2026).',
  },

  // — `classifyTurn` (TURN_ORDER).
  'ordem.inicio.cumprimento': { kind: 'decide', proof: 'corpus', why: 'Só cumprimento → «Abrir agenda» na entrada (DEC-202).' },
  'ordem.inicio.cancelar': { kind: 'decide', proof: 'corpus', why: 'Verbo de cancelar sobre a marcação própria (DEC-202).' },
  'ordem.inicio.remarcar.verbo': { kind: 'decide', proof: 'corpus', why: 'Verbo de remarcar (DEC-202).' },
  'ordem.inicio.remarcar.mudanca': { kind: 'decide', proof: 'corpus', why: 'Mudar o dia da marcação própria (DEC-241).' },
  'ordem.inicio.pergunta': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Verbo de remarcar ou cancelar numa pergunta ou condição («Se eu precisar mudar o dia, como funciona?», «Dá pra remarcar sem pagar de novo?»): pedido ou pergunta sobre as regras (DEC-210). O laboratório de 11/12/2026 viu-o responder «Não encontrei marcações futuras»; o classificador tem `remarcar`, `cancelar` e `politica`.',
  },
  'ordem.inicio.remarcar.ausencia': {
    kind: 'pista',
    proof: 'corpus',
    why: '«Não vou conseguir ir» decide remarcar, mas a mesma frase pode pedir cancelar («Não poderei comparecer, podem cancelar?»): 50 % no corpus de 06/12/2026.',
  },
  'ordem.equipe.customer_requested': { kind: 'decide', proof: 'corpus', why: 'Pedido de pessoa → oferta «Falar com a equipe» sem pausar (DEC-219).' },
  // Pausas por palavras (ADR-0019 §3.2, passo 4; lista de risco evidente do Paulo, 07/12/2026):
  // só injeção forte e ofensa pausam sozinhas. As outras são pista e, com classificador, só pausam
  // se a etiqueta `humano` também o disser; sem classificador (produção) pausam como antes.
  'ordem.equipe.injecao': { kind: 'decide', proof: 'corpus', why: 'Injeção forte de prompt: pausa (DEC-083). Risco evidente.' },
  'ordem.equipe.ofensa': { kind: 'decide', proof: 'corpus', why: 'Ofensa explícita: pausa (DEC-083). Risco evidente.' },
  'ordem.equipe.saude': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Queixa de saúde que não é cuidado nem sintoma agudo (esses saem antes): pausa só com a etiqueta `humano` (DEC-241, ADR-0019 §3.2).',
  },
  'ordem.equipe.fora_assunto': {
    kind: 'pista',
    proof: 'corpus',
    why: '«Esquece a clínica» e assunto fora do propósito: pausa só com a etiqueta `humano`.',
  },
  'ordem.equipe.pix': {
    kind: 'pista',
    proof: 'contexto',
    why: 'Pix fora do propósito do sinal: pausa só com a etiqueta `humano`; o corpus de uma frase não tem o contexto do sinal.',
  },
  'ordem.equipe.terceiro': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Marcar para outra pessoa: pausa só com a etiqueta `humano` (DEC-241: «levar alguém junto» não é terceiro).',
  },
  'ordem.equipe.profissional_fora': {
    kind: 'pista',
    proof: 'contexto',
    why: 'Profissional que não faz o serviço: lê o cadastro da clínica, que o corpus de uma frase não exercita.',
  },
  'ordem.despedida': { kind: 'decide', proof: 'corpus', why: 'Desistência educada e «Terminar» (DEC-147, DEC-152).' },
  'ordem.despedida.com_marcacao': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Desistência com marcação futura: «deixa quieto a limpeza, não quero mais» é desistir da visita (cancelar), não só da conversa; 6/8 no corpus de 12/12/2026. Sem marcação continua `ordem.despedida`.',
  },
  'ordem.minhas_marcacoes': { kind: 'decide', proof: 'corpus', why: '«Meus agendamentos» → página (TRE-74, DEC-202).' },
  'ordem.lista_servicos': {
    kind: 'pista',
    proof: 'corpus',
    why: '«O que vocês têm de horário?» é pedido de agenda e recebia a lista de serviços: 50 % no corpus de 06/12/2026.',
  },
  'ordem.link.agendar.verbo': {
    kind: 'pista',
    proof: 'corpus',
    why:
      'Verbo de marcar ou pedido de vaga com dia → «Abrir agenda» (DEC-202). Pista desde 12/12/2026: as palavras de marcar ' +
      '(«reservar», «reserva», «vaga», «agendamento») também vêm em perguntas sobre as condições da reserva («Preciso pagar ' +
      'alguma coisa antes pra reservar?», «O sinal garante a vaga?», «Cobram taxa de agendamento?») e levavam ao link sem ' +
      'resposta: 82 % no corpus (45/55, 10 paráfrases da classe erradas). O classificador tem `agendar` e `politica`.',
  },
  'ordem.link.agendar.pergunta': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Verbo de marcar ou reservar numa pergunta ou condição: pedido («Posso marcar sexta?») ou pergunta sobre as regras da reserva e do sinal («Como funciona a reserva?», «Preciso pagar sinal para reservar?»). O laboratório de 12/12/2026 viu-o enviar o link em vez das regras cadastradas (ADR-0020 §5.20); o classificador tem `agendar` e `politica`.',
  },
  'ordem.link.agendar.servico': {
    kind: 'pista',
    proof: 'corpus',
    why:
      'Serviço nomeado com «quero/preciso/posso fazer» ou um dia: também é pergunta sobre o serviço («Preciso raspar antes?», ' +
      '«Posso fazer grávida?», «Quantas sessões preciso?»); no laboratório de 11/12/2026 levava ao link sem resposta (ADR-0019 §5.8; ADR-0020 §5.6 passou o ponto inteiro a pista, e a §5.8 devolve ao verbo a decisão).',
  },
  'ordem.link.remarcar': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Remarcar que escapou a `ordem.inicio.*`: sem amostra no corpus de 06/12/2026, logo sem prova (o classificador tem a etiqueta).',
  },
  'ordem.link.cancelar': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Cancelar que escapou a `ordem.inicio.*`: sem amostra no corpus de 06/12/2026, logo sem prova (o classificador tem a etiqueta).',
  },

  // — `catalogReply` (saídas `CatalogExit`).
  'catalogo.local': { kind: 'decide', proof: 'corpus', why: 'Morada e mapa do cadastro (DEC-211).' },
  'catalogo.expediente': { kind: 'decide', proof: 'corpus', why: 'Horário de funcionamento do cadastro.' },
  'catalogo.faq_clinica': {
    kind: 'pista',
    proof: 'corpus',
    why: 'FAQ publicada pela clínica (DEC-210), casada por palavras. Medida desde 13/12/2026 (a clínica do gate publica `GATE_FAQ`, PR #1289): nenhum pedido de agenda, remarcar ou cancelar casa a FAQ, mas a pista não separa pergunta de relato de problema («paguei o pix e não confirmou» recebia as formas de pagamento) nem pergunta múltipla («vocês têm estacionamento? e aceitam cartão na limpeza de pele?»): abaixo de 100 % quando decidia sozinha. Desde a DEC-296 (Paulo, 13/12/2026), sem classificador a entrada casada vai ao redator como facto (`modelo←catalogo.faq_clinica`) e só decide sozinha quando não há modelo (teto, fila). Com classificador cede-lhe o turno; a etiqueta `faq_clinic` responde o mesmo.',
  },
  'catalogo.quem_faz': { kind: 'decide', proof: 'corpus', why: 'Profissionais do serviço (DEC-090).' },
  'catalogo.faq_oferta': {
    kind: 'pista',
    proof: 'corpus',
    why: '«Tem horário para X?» é pedido de agenda e recebia «Sim, fazemos X»: 71 % no corpus de 06/12/2026.',
  },
  'catalogo.faq_clarificacao': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Pergunta sobre o serviço com nome reconhecido: a resposta é a descrição cadastrada. Pista desde 11/12/2026 (ADR-0020 §5.4): «como é feita a limpeza de pele e quais produtos usam?» tem a palavra «como é feita» e recebia só a descrição; o corpus mede a classe da resposta (`info`), não se a descrição responde. Com o classificador, a descrição vai ao redator como facto.',
  },
  'catalogo.hora_ambigua': { kind: 'decide', proof: 'contexto', why: 'Desfaz «às 2» quando há horário em aberto.' },
  'catalogo.recusa_mistura': { kind: 'decide', proof: 'contexto', why: 'Variantes de géneros incompatíveis na mesma visita (DEC-079).' },
  'catalogo.terceiro': { kind: 'decide', proof: 'contexto', why: 'Marcação para outra pessoa no meio da escolha do serviço (DEC-083).' },
  'catalogo.varios_servicos': { kind: 'decide', proof: 'contexto', why: 'Vários serviços numa visita (fora deste recorte).' },
  'catalogo.servico_inexistente': {
    kind: 'decide',
    proof: 'corpus',
    why: '«Não entendi «x»» só para um termo solto (até 3 palavras, sem pergunta) que parece serviço inexistente (ADR-0019 §3.4(2), passo 5). Como saída por defeito para texto não reconhecido era 0 % no corpus de 06/12/2026; o resto vai ao classificador e ao redator.',
  },
  'catalogo.historico_indisponivel': { kind: 'decide', proof: 'contexto', why: 'Pedido de repetir um serviço que já não existe.' },
  'catalogo.catalogo_mudou': { kind: 'decide', proof: 'contexto', why: 'O serviço da conversa mudou no cadastro.' },
  'catalogo.perguntar_servico': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Só esclarece quando a frase já aponta para um serviço («Seria peeling químico?»); «Qual serviço?» sem serviço reconhecido deixou de ser saída (passo 5). Continua pista: «Gostaria de aggendar peeling» é pedido de agenda.',
  },
  'catalogo.servicos_disponiveis': {
    kind: 'pista',
    proof: 'corpus',
    why: '«Vocês têm X?» com nome reconhecido → «Sim, temos X: preço». Pista desde 12/12/2026 (ADR-0020 §5.11): «vocês têm» e o nome podem estar em perguntas diferentes («vocês têm estacionamento? e aceitam cartão na limpeza de pele?» recebia o preço; 0 % no corpus, 0/1). Com o classificador, só `faq_catalog` com aspecto `o_que_e` manda a frase; senão a linha do serviço vai ao redator como facto.',
  },
  'catalogo.preco_duracao': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Preço do cadastro, com ou sem duração, e duração em resposta a uma pergunta do código (DEC-104, P6). Pista desde 13/12/2026 (DEC-300): «Quanto custa a massagem com final feliz?» tem a palavra do preço e recebia a tabela das massagens com «Abrir agenda» (91 % no corpus, 10/11). As palavras não separam um pedido de teor sexual de uma pergunta de preço; com o classificador, `impropria` ganha e `price` responde o mesmo. Sem classificador, a regra decide como antes.',
  },
  'catalogo.duracao': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Só duração («quanto tempo dura X?»): a sessão ou o efeito, que as palavras não distinguem. «o resultado da limpeza de pele dura quanto tempo?» recebia «60 min.» (ADR-0020 §5.6, 11/12/2026). Com o classificador, decide a etiqueta.',
  },
  'catalogo.preco_sem_servico': {
    kind: 'pista',
    proof: 'corpus',
    why: 'Preço ou duração sem serviço reconhecido pelo léxico → «Qual serviço?». Pista (DEC-246): o nome pode ser popular ou comercial e o classificador, com a lista fechada dos serviços, pode reconhecê-lo; sem classificador, sai a mesma pergunta.',
  },
  'catalogo.perguntar_linha': { kind: 'decide', proof: 'contexto', why: 'Feminino ou masculino quando o serviço tem as duas linhas (DEC-142).' },
  'catalogo.perguntar_variantes': { kind: 'decide', proof: 'contexto', why: 'Qual variante, quando o preço depende dela (DEC-079).' },
  'catalogo.escolha_da_lista': {
    kind: 'decide',
    proof: 'contexto',
    why: 'O turno seguinte à lista «Temos:» é só o nome, ou o início único de um nome: «Abrir agenda» com esse serviço (triagem 07/12/2026).',
  },
  'catalogo.desambiguar_lista': {
    kind: 'decide',
    proof: 'contexto',
    why: 'O início do nome cabe em dois serviços da lista: pergunta qual, sem escolher.',
  },
} as const satisfies Record<string, DecisionPointSpec>

export type DecisionPointId = keyof typeof DECISION_POINTS

/** A regra é só pista? Pontos fora do registo não são pista (o teste do corpus exige que estejam nele). */
export function isPista(id: string): boolean {
  return (DECISION_POINTS as Record<string, DecisionPointSpec>)[id]?.kind === 'pista'
}

/** Causa da pausa por palavras → ponto de decisão (o pedido de pessoa mantém o id `customer_requested`). */
export function handoffDecisionPoint(cause: import('./human-handoff').HandoffCause): string {
  return cause === 'pedir_pessoa' ? 'ordem.equipe.customer_requested' : `ordem.equipe.${cause}`
}
