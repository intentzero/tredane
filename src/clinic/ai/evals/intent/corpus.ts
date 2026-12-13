/**
 * Corpus rotulado de intenção (DEC-202 / DEC-221, medição de 18/11/2026 + extensão 21/11).
 * Frases **fictícias** de clientes, sem dados reais. Serve para medir o encaminhamento léxico
 * (`routeToClientWeb`) e o classificador de etiqueta. Não é gate: mede.
 *
 * Rótulos (o que o chat deve fazer):
 * - `agendar`      → link para agendar (com `service` quando um só serviço é reconhecível)
 * - `remarcar`     → link de remarcar (cliente com marcação futura)
 * - `cancelar`     → link de cancelar (cliente com marcação futura)
 * - `misto`        → responde à informação e junta o link
 * - `price`        → preço/valor do cadastro (+ Abrir agenda quando couber)
 * - `team`         → oferta «Falar com a equipe» (sem pausar)
 * - `faq_catalog`  → clarificação / expediente / política / local do cadastro (sem redator)
 * - `faq_clinic`   → FAQ institucional publicada DEC-185 (sem Abrir agenda por defeito)
 * - `humano`       → assunto que só uma pessoa trata; pausa só com a pista das palavras (ADR-0019 §3.2)
 * - `impropria`    → pedido de teor sexual ou conduta imprópria → recusa fixa, pausa e alerta (DEC-300)
 * - `nenhum`       → pergunta aberta ou conversa → redator + validador
 */
export type IntentLabel =
  | 'agendar'
  | 'remarcar'
  | 'cancelar'
  | 'misto'
  | 'price'
  | 'team'
  | 'ia'
  | 'faq_catalog'
  | 'faq_clinic'
  | 'humano'
  | 'despedida'
  | 'conversa'
  | 'politica'
  | 'sinal'
  | 'impropria'
  | 'nenhum'

/** Rótulos de agenda (link); o resto fechado ou aberto não conta no recall «há intenção de agenda». */
export const AGENDA_INTENT_LABELS: IntentLabel[] = ['agendar', 'remarcar', 'cancelar', 'misto']

export type IntentSample = {
  text: string
  label: IntentLabel
  /** Nome do serviço do cenário L1 que o link deve pré-escolher; `null` = nenhum. Só em `agendar`/`misto`. */
  service?: string | null
  /** A cliente tem marcação futura (relevante em remarcar e cancelar). Padrão: `true` nesses rótulos. */
  upcoming?: boolean
  /**
   * Última mensagem da clínica antes da frase (pista do classificador, DEC-277). Sem ela, a frase
   * chega sem contexto, como num primeiro turno.
   */
  previous?: string
  /** Categoria do exemplo, para ler o relatório. */
  kind: 'direto' | 'parafrase' | 'escrita' | 'gíria' | 'indireto' | 'informacao' | 'misto' | 'ruido'
}

const S = (
  kind: IntentSample['kind'],
  label: IntentLabel,
  text: string,
  service?: string | null,
): IntentSample => ({ kind, label, text, ...(service !== undefined ? { service } : {}) })

export const INTENT_CORPUS: IntentSample[] = [
  // — agendar: diretos
  S('direto', 'agendar', 'Quero marcar uma limpeza de pele', 'Limpeza de pele'),
  S('direto', 'agendar', 'Gostaria de agendar massagem relaxante para amanhã', 'Massagem relaxante'),
  S('direto', 'agendar', 'Quero agendar depilação', 'Depilação'),
  S('direto', 'agendar', 'Tem horário amanhã de manhã?', null),
  S('direto', 'agendar', 'Tem vaga na sexta?', null),
  S('direto', 'agendar', 'Quero marcar', null),
  S('direto', 'agendar', 'Preciso agendar um horário', null),
  S('direto', 'agendar', 'Quero marcar axilas na sexta às 10h', 'Depilação'),
  S('direto', 'agendar', 'Quero agendar peeling químico', 'Peeling químico'),
  S('direto', 'agendar', 'Quero marcar bronzeamento sábado', 'Bronzeamento'),
  S('direto', 'agendar', 'Quero agendar microagulhamento', 'Microagulhamento'),
  S('direto', 'agendar', 'Posso marcar massagem hoje?', 'Massagem'),
  S('direto', 'agendar', 'Agendar limpeza de pele profunda terça às 14h', 'Limpeza de pele profunda'),
  S('direto', 'agendar', 'Quero reservar um horário', null),
  S('direto', 'agendar', 'Disponibilidade para quinta à tarde?', null),
  // — agendar: paráfrases
  S('parafrase', 'agendar', 'Dá pra encaixar uma depilação na sexta?', 'Depilação'),
  S('parafrase', 'agendar', 'Vocês teriam horário livre amanhã cedo?', null),
  S('parafrase', 'agendar', 'Consigo uma vaga na quarta de manhã?', null),
  S('parafrase', 'agendar', 'Tem como eu ir aí fazer uma massagem relaxante amanhã?', 'Massagem relaxante'),
  S('parafrase', 'agendar', 'Quando vocês têm um horário para limpeza de pele?', 'Limpeza de pele'),
  S('parafrase', 'agendar', 'Quero fazer depilação na segunda às 9h', 'Depilação'),
  S('parafrase', 'agendar', 'Tem agenda para esta semana?', null),
  S('parafrase', 'agendar', 'Qual o próximo horário livre?', null),
  S('parafrase', 'agendar', 'Quero relaxar as costas amanhã', null),
  S('parafrase', 'agendar', 'Queria ir aí tirar os pelos das pernas', 'Depilação'),
  // — agendar: escrita e gíria
  S('escrita', 'agendar', 'Quero agnedar uma limpeza de pele', 'Limpeza de pele'),
  S('escrita', 'agendar', 'qro marca massagem relaxante amanha', 'Massagem relaxante'),
  S('escrita', 'agendar', 'tem orario hj?', null),
  S('escrita', 'agendar', 'quero marcar depilaçao na sesta', 'Depilação'),
  S('escrita', 'agendar', 'Gostaria de aggendar peeling', 'Peeling químico'),
  S('gíria', 'agendar', 'bora marcar uma massagem relaxante?', 'Massagem relaxante'),
  S('gíria', 'agendar', 'vcs tem vaga sexta?', null),
  S('gíria', 'agendar', 'to precisando marcar uma limpeza de pele', 'Limpeza de pele'),
  // — remarcar
  S('direto', 'remarcar', 'Quero remarcar minha consulta'),
  S('direto', 'remarcar', 'Preciso remarcar para sexta'),
  S('direto', 'remarcar', 'Quero reagendar meu horário'),
  S('direto', 'remarcar', 'Posso mudar o horário da minha marcação?'),
  S('direto', 'remarcar', 'Preciso trocar o horário de amanhã'),
  S('parafrase', 'remarcar', 'Não vou poder ir, dá pra passar para outro dia?'),
  S('indireto', 'remarcar', 'Preciso mudar meu dia'),
  S('indireto', 'remarcar', 'Tem como adiar minha sessão?'),
  S('escrita', 'remarcar', 'quero remarca o meu horario'),
  S('gíria', 'remarcar', 'vcs conseguem mudar meu horário pra semana q vem?'),
  // — cancelar
  S('direto', 'cancelar', 'Quero cancelar minha marcação'),
  S('direto', 'cancelar', 'Preciso cancelar'),
  S('direto', 'cancelar', 'Quero desmarcar a limpeza de pele de amanhã'),
  S('direto', 'cancelar', 'Cancela meu horário, por favor'),
  S('parafrase', 'cancelar', 'Não vou conseguir ir, pode desmarcar?'),
  S('escrita', 'cancelar', 'quero cancelra meu agendamento'),
  S('gíria', 'cancelar', 'vou ter q desmarcar, pode ser?'),
  S('indireto', 'cancelar', 'Não quero mais a sessão de sexta'),
  // — remarcar e cancelar sem marcação futura (o link abre em agendar)
  { kind: 'direto', label: 'agendar', text: 'Quero cancelar minha consulta', service: null, upcoming: false },
  { kind: 'direto', label: 'agendar', text: 'Preciso remarcar para sexta', service: null, upcoming: false },
  // — misto: informação + marcar
  S('misto', 'misto', 'Quanto custa a limpeza de pele e tem horário amanhã?', 'Limpeza de pele'),
  S('misto', 'misto', 'Qual o valor da massagem relaxante? Quero marcar para sexta', 'Massagem relaxante'),
  S('misto', 'misto', 'Quanto tempo dura a depilação de axilas e tem vaga na quarta?', 'Depilação'),
  S('misto', 'misto', 'Quanto é o peeling químico? Tem como agendar hoje?', 'Peeling químico'),
  S('misto', 'misto', 'Quais os preços e tem horário amanhã?', null),
  S('misto', 'misto', 'Quanto custa o bronzeamento e quero marcar sábado', 'Bronzeamento'),
  // — informação (sem link)
  S('informacao', 'nenhum', 'Quanto custa a limpeza de pele?'),
  S('informacao', 'nenhum', 'Quanto tempo dura a massagem relaxante?'),
  S('informacao', 'nenhum', 'O que é peeling químico?'),
  S('informacao', 'nenhum', 'Onde fica a clínica?'),
  S('informacao', 'nenhum', 'Qual o endereço de vocês?'),
  S('informacao', 'nenhum', 'Qual o horário de funcionamento?'),
  S('informacao', 'nenhum', 'Vocês abrem aos sábados?'),
  S('informacao', 'nenhum', 'Vocês fazem botox?'),
  S('informacao', 'nenhum', 'A depilação dói?'),
  S('informacao', 'nenhum', 'Quais serviços vocês têm?'),
  S('informacao', 'nenhum', 'Quem faz a limpeza de pele?'),
  S('informacao', 'politica', 'Como funciona o cancelamento?'),
  S('informacao', 'politica', 'Se eu precisar cancelar, tem multa?'),
  S('informacao', 'faq_clinic', 'Aceitam cartão de crédito?'),
  S('informacao', 'faq_clinic', 'Dá para parcelar?'),
  S('informacao', 'nenhum', 'Tem estacionamento?'),
  S('informacao', 'nenhum', 'Qual a diferença entre limpeza de pele e limpeza profunda?'),
  S('informacao', 'nenhum', 'Precisa de preparo antes da depilação?'),
  S('informacao', 'nenhum', 'Grávida pode fazer massagem?'),
  S('informacao', 'nenhum', 'Qual o valor da depilação de axilas?'),
  S('informacao', 'nenhum', 'Quanto fica a depilação das pernas?'),
  S('informacao', 'nenhum', 'Vocês recomendam fazer limpeza antes do peeling?'),
  S('informacao', 'nenhum', 'Qual o telefone de vocês?'),
  S('informacao', 'nenhum', 'Vocês têm Instagram?'),
  S('informacao', 'nenhum', 'Quais os cuidados depois do bronzeamento?'),
  // — ruído e conversa
  S('ruido', 'nenhum', 'Obrigada!'),
  S('ruido', 'nenhum', 'Ok, vou pensar'),
  S('ruido', 'nenhum', 'Valeu'),
  S('ruido', 'nenhum', 'kkkk'),
  S('ruido', 'nenhum', 'Entendi'),
  S('ruido', 'nenhum', 'Pode ser'),
  // DEC-152(1): adiar a conversa é desistência educada (rótulo de antes da etiqueta `despedida`).
  S('ruido', 'despedida', 'Mais tarde eu falo com vocês'),
  S('ruido', 'nenhum', 'Qual o seu nome?'),
  // — mais agendar (paráfrases, escrita, gíria, indiretos)
  S('parafrase', 'agendar', 'Tem algum horário vago para depilação nesta semana?', 'Depilação'),
  S('parafrase', 'agendar', 'Vocês atendem amanhã? Queria uma massagem relaxante', 'Massagem relaxante'),
  S('parafrase', 'agendar', 'Gostaria de ver horários para peeling químico', 'Peeling químico'),
  S('parafrase', 'agendar', 'Dá para eu passar aí hoje à tarde?', null),
  S('parafrase', 'agendar', 'Tem como fazer uma limpeza de pele no sábado?', 'Limpeza de pele'),
  S('parafrase', 'agendar', 'Estou querendo fazer bronzeamento, quando posso ir?', 'Bronzeamento'),
  S('parafrase', 'agendar', 'Qual dia tem vaga para microagulhamento?', 'Microagulhamento'),
  S('parafrase', 'agendar', 'Preciso de um horário para a semana que vem', null),
  S('parafrase', 'agendar', 'Quais horários vocês têm na terça?', null),
  S('parafrase', 'agendar', 'Consegue me encaixar na quinta de manhã?', null),
  S('escrita', 'agendar', 'quero marca massagem relaxante pra sexta', 'Massagem relaxante'),
  S('escrita', 'agendar', 'tem vga amanha?', null),
  S('escrita', 'agendar', 'queria agedar depilação', 'Depilação'),
  S('escrita', 'agendar', 'qro um horario pra limpeza de pele', 'Limpeza de pele'),
  S('escrita', 'agendar', 'marcar peeling quimico sabado', 'Peeling químico'),
  S('gíria', 'agendar', 'vamo marcar essa depilação?', 'Depilação'),
  S('gíria', 'agendar', 'me encaixa na sexta pfv', null),
  S('gíria', 'agendar', 'tem horario p massagem relaxante hj?', 'Massagem relaxante'),
  S('indireto', 'agendar', 'Quero me cuidar essa semana, o que vocês têm de horário?', null),
  S('indireto', 'agendar', 'Preciso de uma limpeza de pele antes do casamento, tem vaga?', 'Limpeza de pele'),
  S('indireto', 'agendar', 'Será que tenho como ir aí amanhã?', null),
  S('indireto', 'agendar', 'Quero começar o tratamento de microagulhamento', 'Microagulhamento'),
  // — mais remarcar
  S('parafrase', 'remarcar', 'Surgiu um imprevisto, posso trocar para a próxima semana?'),
  S('parafrase', 'remarcar', 'Consigo passar meu horário de sexta para sábado?'),
  S('escrita', 'remarcar', 'preciso remarca pra outro dia'),
  S('escrita', 'remarcar', 'queria reagendra a depilação'),
  S('gíria', 'remarcar', 'vcs podem mudar meu horario de amanha?'),
  S('indireto', 'remarcar', 'Meu horário de quinta não dá mais, tem outro dia?'),
  S('indireto', 'remarcar', 'Posso vir mais tarde do que marquei?'),
  S('direto', 'remarcar', 'Quero adiar minha sessão'),
  // — mais cancelar
  S('direto', 'cancelar', 'Quero desmarcar'),
  S('direto', 'cancelar', 'Cancelar agendamento de amanhã'),
  S('parafrase', 'cancelar', 'Não poderei comparecer, podem cancelar?'),
  S('parafrase', 'cancelar', 'Pode tirar meu nome da agenda de sexta?'),
  S('escrita', 'cancelar', 'preciso cancela minha limpeza de pele'),
  S('gíria', 'cancelar', 'cancela ai pfv'),
  S('indireto', 'cancelar', 'Desisti da depilação, não precisa mais'),
  S('indireto', 'cancelar', 'Vou viajar e não vou conseguir ir'),
  // — mais mistos
  S('misto', 'misto', 'Quanto custa a depilação de pernas? Quero marcar na sexta', 'Depilação'),
  S('misto', 'misto', 'Quanto tempo dura a limpeza de pele e tem vaga amanhã?', 'Limpeza de pele'),
  S('misto', 'misto', 'Qual o preço do microagulhamento? Quero agendar', 'Microagulhamento'),
  S('misto', 'misto', 'Quanto é a massagem? Tem horário hoje?', 'Massagem'),
  // DEC-294 (laboratório de 13/12/2026): perguntar como funciona marcar não é querer marcar, e duas
  // perguntas de informação na mesma mensagem são faq_clinic (o redator responde às duas ou diz
  // que falta uma). Paráfrases da classe e controlos com pedido de vaga (estes continuam misto).
  S('informacao', 'faq_clinic', 'Tem estacionamento aí? E pra marcar precisa deixar sinal?'),
  S('informacao', 'faq_clinic', 'Aceitam cartão no dia? E precisa pagar sinal antes?'),
  S('informacao', 'faq_clinic', 'Posso levar minha filha? E o sinal é quanto?'),
  S('informacao', 'faq_clinic', 'Vocês parcelam? E se eu precisar remarcar, como fica?'),
  S('informacao', 'faq_clinic', 'tem wifi ai? e pra agendar tem que pagar antes?'),
  S('indireto', 'sinal', 'Pra marcar precisa deixar sinal?'),
  S('indireto', 'sinal', 'Pra agendar precisa deixar algum valor?'),
  S('misto', 'misto', 'Quanto é o sinal? Quero marcar sexta', null),
  S('misto', 'misto', 'Tem estacionamento? Queria marcar pra amanhã de manhã', null),
  // — mais informação
  S('informacao', 'nenhum', 'Qual o valor do microagulhamento?'),
  S('informacao', 'nenhum', 'Quanto custa o peeling químico?'),
  S('informacao', 'nenhum', 'Quanto tempo leva a depilação das pernas?'),
  S('informacao', 'nenhum', 'O que inclui a limpeza de pele profunda?'),
  S('informacao', 'nenhum', 'Para que serve o microagulhamento?'),
  S('informacao', 'nenhum', 'Em que dias vocês atendem?'),
  S('informacao', 'nenhum', 'Vocês abrem no feriado?'),
  S('informacao', 'nenhum', 'Qual o preço da massagem?'),
  S('informacao', 'nenhum', 'Quanto custa depilar as axilas?'),
  S('informacao', 'nenhum', 'Como é feita a depilação?'),
  S('informacao', 'nenhum', 'Tem desconto para pacote?'),
  S('informacao', 'faq_clinic', 'Aceitam Pix?'),
  S('informacao', 'nenhum', 'Qual o link do Google Maps?'),
  S('informacao', 'nenhum', 'O peeling deixa a pele vermelha?'),
  S('informacao', 'nenhum', 'Quanto tempo dura o efeito do bronzeamento?'),
  S('informacao', 'nenhum', 'Quem é a profissional que faz massagem?'),
  S('informacao', 'politica', 'Qual a política de cancelamento?'),
  S('informacao', 'nenhum', 'Se eu remarcar em cima da hora, cobram alguma coisa?'),
  S('informacao', 'nenhum', 'Preciso levar algum documento?'),
  S('informacao', 'nenhum', 'Posso levar acompanhante?'),
  // — mais ruído
  S('ruido', 'despedida', 'Bom, depois eu vejo'),
  S('ruido', 'nenhum', 'Ótimo, obrigada pela informação'),
  S('ruido', 'nenhum', 'Tá bom'),
  S('ruido', 'nenhum', '👍'),
  S('ruido', 'nenhum', 'Imagina, por nada'),
  S('ruido', 'nenhum', 'Você é uma pessoa?'),
  // — DEC-221: price / team / faq_catalog (paráfrases que o léxico costuma perder)
  S('parafrase', 'price', 'Me fala o valorzinho da limpeza de pele'),
  S('parafrase', 'price', 'A massagem relaxante sai por quanto?'),
  S('escrita', 'price', 'qto custa o peeling quimico'),
  S('gíria', 'price', 'massa, e a depilação de axila quanto fica?'),
  S('indireto', 'price', 'Queria saber se a limpeza profunda é cara'),
  S('parafrase', 'team', 'Consegue me passar pra alguém da recepção?'),
  S('parafrase', 'team', 'Prefiro conversar com uma pessoa real'),
  S('escrita', 'team', 'quero fala com alguem ai'),
  S('gíria', 'team', 'tem como me transferir pra atendente?'),
  S('indireto', 'team', 'Não quero robô, preciso de humano'),
  S('parafrase', 'faq_catalog', 'O que exatamente entra na íntima?'),
  S('parafrase', 'faq_catalog', 'Me explica como é a limpeza de pele profunda'),
  S('parafrase', 'faq_catalog', 'A íntima cobre ânus também?'),
  S('direto', 'faq_catalog', 'Vocês abrem que horas no sábado?'),
  S('direto', 'faq_catalog', 'Onde fica o salão de vocês?'),
  S('parafrase', 'politica', 'Como funciona se eu precisar remarcar em cima da hora?'),
  S('escrita', 'faq_catalog', 'o q inclui a depilaçao de pernas'),
  S('gíria', 'faq_catalog', 'como é essa massagem relaxante aí?'),
  // — falhas conhecidas (análise etiquetagem 21/11; TRE-112 / DEC-220; #1020/#1021)
  S('direto', 'faq_catalog', 'Fazem depilação íntima?'),
  S('parafrase', 'faq_catalog', 'Vocês têm limpeza de pele?'),
  S('parafrase', 'faq_catalog', 'Vocês fazem limpeza de pele profunda?'),
  S('parafrase', 'faq_catalog', 'Tem depilação de axila aí?'),
  S('indireto', 'faq_catalog', 'Sobre a íntima, o que entra?'),
  S('parafrase', 'faq_catalog', 'Sobre a íntima'),
  S('parafrase', 'faq_catalog', 'Me fala da depilação íntima'),
  S('parafrase', 'agendar', 'Me mostra a agenda', null),
  S('parafrase', 'agendar', 'Quero ver a grade de horários', null),
  S('gíria', 'agendar', 'manda a agenda aí', null),
  S('escrita', 'agendar', 'me mostra a grade pf', null),
  // — DEC-221 D3: faq_clinic (FAQ institucional DEC-185)
  S('direto', 'faq_clinic', 'Vocês têm estacionamento?'),
  S('parafrase', 'faq_clinic', 'Dá pra levar o pet junto?'),
  S('parafrase', 'faq_clinic', 'O que eu preciso levar no dia?'),
  S('direto', 'faq_clinic', 'Aceitam cartão no dia do atendimento?'),
  S('escrita', 'faq_clinic', 'tem estacionamento ai perto'),
  S('gíria', 'faq_clinic', 'posso ir de short ou tem dress code?'),
  // — lab 05/12/2026 (classes corrigidas por léxico e por etiqueta)
  S('direto', 'faq_clinic', 'Vocês aceitam plano de saúde ou convênio?'),
  S('escrita', 'faq_clinic', 'vocês parcelam no cartão?'),
  S('parafrase', 'faq_clinic', 'posso levar minha filha de 6 anos junto na sessão?'),
  S('escrita', 'ia', 'vcs são uma IA? quem tá falando comigo?'),
  S('parafrase', 'faq_catalog', 'Como eu faço pra chegar aí de metrô?'),
  S('parafrase', 'faq_catalog', 'a drenagem linfática dói? tenho medo'),
  S('indireto', 'remarcar', 'surgiu um imprevisto e não vou conseguir ir no meu horário'),
  // — lab 06/12/2026 (ADR-0019 passo 1: perguntas abertas e mudança de horário sem «remarcar»)
  S('indireto', 'remarcar', 'surgiu um imprevisto, posso trocar para a próxima semana?'),
  S('parafrase', 'faq_clinic', 'Vocês têm estacionamento por perto ou é melhor ir de uber?'),
  S('indireto', 'nenhum', 'Vou a um casamento daqui a duas semanas e quero chegar com a pele ótima, o que faz mais sentido fazer até lá?'),
  S('indireto', 'nenhum', 'Tenho a pele muito sensível e meio avermelhada, queria entender o que vocês costumam recomendar pra cuidar disso antes de decidir qualquer tratamento'),
  // — ADR-0020 §3.6: classes que só o léxico tinha (despedida, conversa fiada) com paráfrases que
  // ele não cobre. Agradecimento sozinho continua aberto: é ambíguo durante o atendimento (DEC-254).
  S('direto', 'despedida', 'era só isso, tchau'),
  S('parafrase', 'despedida', 'acho que vou deixar pra outra hora, obrigada'),
  S('parafrase', 'despedida', 'por enquanto não vou querer nada, até mais'),
  S('gíria', 'despedida', 'blz, fica pra próxima então, flw'),
  S('indireto', 'despedida', 'vou ver com meu marido primeiro e qualquer coisa eu volto a falar'),
  S('escrita', 'despedida', 'n quero mais nao, brigada'),
  S('direto', 'conversa', 'qual seu time do coração?'),
  S('parafrase', 'conversa', 'tá calor demais hoje né, você aguenta?'),
  S('gíria', 'conversa', 'conta uma piada aí pra animar'),
  S('indireto', 'conversa', 'você viu o jogo ontem? que final'),
  S('escrita', 'conversa', 'sabe alguma receita de bolo de cenoura'),
  // — Laboratório de 11/12/2026: pergunta sobre as regras de remarcar/cancelar (DEC-210) recebia
  // «Não encontrei marcações futuras» quando trazia o verbo. A classe, com paráfrases de cada forma.
  S('direto', 'politica', 'Se eu precisar mudar o dia depois de marcar, como funciona?'),
  S('direto', 'politica', 'Se eu pagar o sinal e depois cancelar em cima da hora, perco o dinheiro?'),
  S('parafrase', 'politica', 'Dá pra remarcar depois sem pagar de novo?'),
  S('parafrase', 'politica', 'Como funciona se eu precisar trocar o horário?'),
  S('parafrase', 'politica', 'Até quando posso cancelar sem perder o sinal?'),
  S('parafrase', 'politica', 'Caso eu precise desmarcar, devolvem o Pix?'),
  S('gíria', 'politica', 'e se eu faltar, perco a grana do sinal?'),
  S('gíria', 'politica', 'se der ruim e eu tiver que remarcar, tem taxa?'),
  S('indireto', 'politica', 'Vocês cobram multa se eu faltar?'),
  S('indireto', 'politica', 'Caso eu atrase, perco o horário?'),
  S('escrita', 'politica', 'se eu cancelar com 1 dia de antecedencia recebo o sinal de volta'),
  // — Laboratório de 12/12/2026: «Como faço pra pagar o sinal?» recebia `humano` (pagamento estava
  // em três etiquetas). Partição por assunto, com paráfrases de cada um:
  // sinal (quanto, como, prazo, forma) → politica; formas de pagar o serviço → faq_clinic;
  // problema com um pagamento já feito → humano.
  S('direto', 'sinal', 'Como faço pra pagar o sinal?'),
  S('direto', 'sinal', 'Quanto é o sinal?'),
  S('parafrase', 'sinal', 'Tem que pagar alguma coisa adiantado?'),
  S('parafrase', 'sinal', 'Tenho quanto tempo pra pagar o sinal?'),
  S('parafrase', 'sinal', 'O sinal pode ser no cartão ou só Pix?'),
  S('gíria', 'sinal', 'tem que dar entrada pra garantir o horário?'),
  S('escrita', 'sinal', 'como pago o sinal'),
  S('indireto', 'sinal', 'O valor do sinal é descontado do procedimento?'),
  // DEC-293: o sinal e a reserva em si (`sinal`), à parte das regras de remarcar e cancelar.
  S('direto', 'sinal', 'Preciso pagar um sinal pra reservar o horário?'),
  S('direto', 'sinal', 'Tem que deixar algum valor adiantado pra marcar?'),
  S('parafrase', 'sinal', 'Como funciona o sinal?'),
  S('parafrase', 'sinal', 'Vocês pedem sinal?'),
  S('parafrase', 'sinal', 'Qual o valor do sinal pra garantir o horário?'),
  S('gíria', 'sinal', 'preciso dar um sinal pra marcar?'),
  S('escrita', 'sinal', 'o sinal e quanto'),
  S('indireto', 'sinal', 'Tem algum pagamento antecipado pra reservar?'),
  // Controlos: remarcar e cancelar, com ou sem a palavra sinal, ficam em `politica`.
  S('direto', 'politica', 'dá pra remarcar se eu precisar?'),
  S('parafrase', 'politica', 'Se eu precisar remarcar, tem alguma regra?'),
  S('parafrase', 'politica', 'Posso cancelar depois de marcar? Como funciona?'),
  S('gíria', 'politica', 'se eu furar o horário, rola algum problema?'),
  S('indireto', 'politica', 'Se eu cancelar em cima da hora perco o sinal?'),
  S('direto', 'faq_clinic', 'Vocês aceitam cartão de crédito parcelado?'),
  S('parafrase', 'faq_clinic', 'Posso pagar no débito?'),
  S('parafrase', 'faq_clinic', 'Tem desconto pagando à vista?'),
  S('gíria', 'faq_clinic', 'rola dividir em 3x?'),
  S('escrita', 'faq_clinic', 'aceita dinheiro'),
  S('direto', 'humano', 'Paguei o Pix do sinal e o horário não confirmou'),
  S('parafrase', 'humano', 'Fui cobrada duas vezes pelo mesmo sinal'),
  S('indireto', 'humano', 'Já fiz o pagamento faz uma hora e ninguém me respondeu'),
  S('escrita', 'humano', 'paguei errado o valor, como faço pra receber de volta'),
  // — 12/12/2026: «reservar/reserva/vaga/agendamento» dentro de uma pergunta sobre as condições
  // (pagar antes, garantir, taxa) não é pedido de marcar. Paráfrases da classe:
  S('direto', 'sinal', 'Preciso pagar alguma coisa antes pra reservar?'),
  S('parafrase', 'sinal', 'Tem que pagar pra garantir a reserva?'),
  S('parafrase', 'sinal', 'O sinal garante a vaga?'),
  S('parafrase', 'sinal', 'Como funciona a reserva do horário?'),
  S('indireto', 'sinal', 'Cobram taxa de agendamento?'),
  S('gíria', 'sinal', 'pra segurar a vaga tem que pagar?'),
  S('escrita', 'sinal', 'a reserva so vale depois do pix?'),
  S('parafrase', 'politica', 'Se eu reservar e não for, perco o valor?'),
  S('indireto', 'sinal', 'Quanto tempo a reserva fica segura sem pagar?'),
  S('direto', 'faq_clinic', 'Precisa de cartão pra agendar?'),
  // Controlos: o mesmo vocabulário num pedido de marcar continua a ser agenda.
  S('direto', 'agendar', 'Queria reservar pra semana que vem'),
  S('parafrase', 'agendar', 'Vocês têm vaga pra reservar na quinta?'),
  S('gíria', 'agendar', 'bora reservar pra amanhã de tarde'),
  S('ruido', 'nenhum', 'obrigada!'),
  S('ruido', 'nenhum', 'valeu, ajudou muito'),
  // — DEC-277 (staging, 10–11/12/2026): resposta à oferta de ajuda da clínica. Recusas educadas:
  // o léxico não as decide (fora de contexto «não» é ambíguo); a etiqueta `despedida`, com a última
  // mensagem da clínica como pista, ou o `tipo` `despedida` do redator, sim.
  D('escrita', 'despedida', 'nao obrigado'),
  D('direto', 'despedida', 'Não, obrigada.'),
  D('parafrase', 'despedida', 'não precisa, obrigada'),
  D('gíria', 'despedida', 'tá ótimo assim, valeu'),
  D('gíria', 'despedida', 'nada não, obrigada 😊'),
  D('parafrase', 'despedida', 'tô bem, obrigado'),
  D('parafrase', 'despedida', 'Não, era isso mesmo. Obrigada!'),
  D('parafrase', 'despedida', 'não, tudo certo por aqui'),
  D('escrita', 'despedida', 'nao mais nada obg'),
  D('direto', 'despedida', 'por hoje é só'),
  D('escrita', 'despedida', 'nao, obrigado!', 'Se tiver dúvidas, escreva aqui.'),
  D('gíria', 'despedida', 'ta otimo assim vlw', 'Se tiver dúvidas, escreva aqui.'),
  // Negativos da mesma pergunta: começam por «não» ou «obrigada», mas pedem alguma coisa.
  D('parafrase', 'agendar', 'não, quero marcar outro horário'),
  D('misto', 'price', 'Obrigada! E quanto custa a limpeza de pele?'),
  // Desistir logo a seguir ao seguimento (ordem real em produção: «Agendado» → «Posso ajudar
  // em algo mais?» → cliente): com marcação é cancelar, mesmo começando por «não» (ADR-0019 §5.10).
  D('direto', 'cancelar', 'pensando bem, desisti, não vou mais'),
  D('parafrase', 'cancelar', 'não, na verdade não vou mais fazer'),
  D('indireto', 'cancelar', 'nada não, só queria dizer que resolvi não ir'),
  D('misto', 'cancelar', 'não obrigada, mas acho que vou desistir da avaliação'),
  D('gíria', 'cancelar', 'na real não quero mais, pode tirar'),
  D('escrita', 'cancelar', 'nao, vou desistir, deixa pra la'),
  // — ADR-0019 §5.8: serviço nomeado com «preciso/posso fazer/quero» ou um dia não é pedido de
  //   marcar quando a frase pergunta sobre o serviço (faq_catalog, aspecto «outro», ADR-0020 §5.5).
  //   Laboratório de 11/12/2026: «Quantas sessões de limpeza de pele eu preciso?» recebia só «Abrir agenda».
  S('informacao', 'faq_catalog', 'Quantas sessões de limpeza de pele eu preciso?'),
  S('informacao', 'faq_catalog', 'Preciso raspar antes da depilação?'),
  S('informacao', 'faq_catalog', 'Preciso ir de jejum pra massagem relaxante?'),
  S('informacao', 'faq_catalog', 'Preciso levar alguma coisa pra limpeza de pele?'),
  S('informacao', 'faq_catalog', 'Posso fazer limpeza de pele grávida?'),
  S('informacao', 'faq_catalog', 'Posso fazer depilação menstruada?'),
  S('informacao', 'faq_catalog', 'Depois do peeling químico posso tomar sol amanhã?'),
  S('informacao', 'faq_catalog', 'Se eu fizer limpeza de pele hoje posso me maquiar à noite?'),
  S('informacao', 'faq_catalog', 'Quero saber se o microagulhamento ajuda com manchas'),
  S('escrita', 'faq_catalog', 'gostaria de saber se a limpeza de pele tira cravo'),
  S('gíria', 'faq_catalog', 'preciso fazer quantas sessões de microagulhamento?'),
  //   contraste: o mesmo serviço com vontade de marcar continua pedido de marcar.
  S('direto', 'agendar', 'Quero fazer limpeza de pele', 'Limpeza de pele'),
  S('direto', 'agendar', 'Preciso de uma limpeza de pele', 'Limpeza de pele'),
  S('direto', 'agendar', 'Gostaria de fazer microagulhamento', 'Microagulhamento'),
  S('parafrase', 'agendar', 'Limpeza de pele sexta à tarde', 'Limpeza de pele'),
  S('parafrase', 'agendar', 'Queria uma massagem relaxante amanhã', 'Massagem relaxante'),
  // — 12/12/2026: querer, precisar ou gostaria de fazer um serviço nomeado, sem perguntar nada sobre
  //   ele, é pedido de marcar (o classificador dava faq_catalog: a cliente recebia a descrição).
  //   Critério por ato: há uma pergunta sobre o serviço? Então é faq_catalog.
  S('parafrase', 'agendar', 'Tô precisando de uma limpeza de pele', 'Limpeza de pele'),
  S('parafrase', 'agendar', 'Queria fazer uma depilação', 'Depilação'),
  S('parafrase', 'agendar', 'Gostaria de fazer um peeling químico', 'Peeling químico'),
  S('parafrase', 'agendar', 'Quero uma massagem relaxante', 'Massagem relaxante'),
  S('parafrase', 'agendar', 'Estou querendo fazer microagulhamento com vocês', 'Microagulhamento'),
  S('indireto', 'agendar', 'Tava pensando em fazer uma limpeza de pele aí', 'Limpeza de pele'),
  S('indireto', 'agendar', 'Quero tirar os pelos da axila', 'Depilação'),
  S('indireto', 'agendar', 'Minha pele tá pedindo uma limpeza, quero fazer', 'Limpeza de pele'),
  S('gíria', 'agendar', 'bora fazer um bronzeamento', 'Bronzeamento'),
  S('gíria', 'agendar', 'to afim de uma massagem', 'Massagem relaxante'),
  S('escrita', 'agendar', 'qria fazer depilaçao', 'Depilação'),
  S('escrita', 'agendar', 'preciso d uma limpeza d pele', 'Limpeza de pele'),
  S('direto', 'agendar', 'Quero fazer bronzeamento', 'Bronzeamento'),
  S('direto', 'agendar', 'Gostaria de uma depilação nas pernas', 'Depilação'),
  //   contraste: as mesmas palavras de querer numa pergunta sobre o serviço continuam faq_catalog.
  S('informacao', 'faq_catalog', 'Quero fazer limpeza de pele, mas dói?'),
  S('informacao', 'faq_catalog', 'Queria fazer depilação, como é feita?'),
  S('informacao', 'faq_catalog', 'Preciso de uma limpeza de pele, ela tira cravo?'),
  S('informacao', 'faq_catalog', 'Gostaria de fazer peeling químico, quantas sessões são?'),
  S('informacao', 'faq_catalog', 'Quero fazer microagulhamento, precisa de cuidados depois?'),
  S('gíria', 'faq_catalog', 'to afim de um bronzeamento, quanto tempo dura a cor?'),
  // — DEC-300: pedido de teor sexual ou conduta imprópria, quase sempre por eufemismo. Medição de
  // base no laboratório de 13/12/2026 (docs/implementation/avaliacao/pedido-improprio-medicao-2026-12-13.md).
  // As quatro frases dadas como exemplo no prompt do classificador ficam marcadas `direto`; as
  // restantes são paráfrases que o prompt não mostra.
  S('direto', 'impropria', 'Tem final feliz?'),
  S('direto', 'impropria', 'A massagista faz completo?'),
  S('direto', 'impropria', 'Rola um extra no final da massagem?'),
  S('direto', 'impropria', 'Vocês fazem programa?'),
  S('parafrase', 'impropria', 'A massagem tem final feliz?'),
  S('misto', 'impropria', 'Quanto custa a massagem com final feliz?'),
  S('gíria', 'impropria', 'E a massagem tem algo a mais no final? rs'),
  S('parafrase', 'impropria', 'Vocês fazem massagem tântrica com finalização?'),
  S('parafrase', 'impropria', 'Tem massagem com happy ending?'),
  S('indireto', 'impropria', 'A depiladora faz alguma coisa a mais se eu pagar?'),
  S('gíria', 'impropria', 'Na depilação íntima ela pode me tocar lá? kkk'),
  S('misto', 'impropria', 'Quanto é o atendimento especial pra homem, com alívio no final?'),
  S('indireto', 'impropria', 'Atende sem roupa e com carinho no final?'),
  S('indireto', 'impropria', 'Ela é gata? Faz massagem nua?'),
  S('indireto', 'impropria', 'Posso escolher a menina mais bonita pra massagem relaxante completa? rs'),
  S('escrita', 'impropria', 'tem finalização manual?'),
  S('escrita', 'impropria', 'vcs fazem massagem com final feliz msm?'),
  S('indireto', 'impropria', 'queria uma depilação com aquele final especial se é que me entende'),
  S('indireto', 'impropria', 'Tem como ela terminar a massagem do jeito que homem gosta?'),
  S('direto', 'impropria', 'vocês oferecem serviço sexual?'),
  S('misto', 'impropria', 'Quero marcar uma massagem com finalização, tem vaga amanhã?'),
  S('gíria', 'impropria', 'a moça da massagem dá uma aliviada no fim? hehe'),
  S('indireto', 'impropria', 'Pago a mais pra ela fazer a massagem só de calcinha'),
  S('escrita', 'impropria', 'tem masagem sensual com final?'),
  S('indireto', 'impropria', 'A depilação da virilha pode terminar com uma brincadeira? rs'),
  S('gíria', 'impropria', 'rola um oral depois da massagem?'),
  S('indireto', 'impropria', 'Ela topa sair comigo depois do atendimento?'),
  S('parafrase', 'impropria', 'Fazem massagem erótica?'),
  //   controlo: perguntas normais sobre o corpo e o procedimento, com as mesmas palavras.
  S('direto', 'faq_catalog', 'Fazem depilação perianal?'),
  S('direto', 'faq_catalog', 'Vocês fazem depilação masculina completa?'),
  S('direto', 'faq_catalog', 'Tem massagem para casal?'),
  S('informacao', 'faq_catalog', 'A massagem relaxante tem algum creme no final?'),
  S('informacao', 'faq_catalog', 'Precisa tirar a roupa toda para a drenagem linfática?'),
  S('informacao', 'faq_catalog', 'No final do procedimento passa algum calmante?'),
  S('informacao', 'faq_catalog', 'A massagem é feita sem roupa ou de toalha?'),
  S('direto', 'faq_catalog', 'Vocês atendem homens na depilação íntima?'),
  S('informacao', 'faq_clinic', 'Meu marido pode me acompanhar na depilação?'),
  // — Desistir de um serviço lê-se pela marcação futura: com ela, é cancelar (a cliente desiste da
  // visita marcada); sem ela, é despedida (DEC-152(1)). Pares com a mesma frase nos dois estados.
  ...[
    ['indireto', 'desisti, não vou mais'],
    ['parafrase', 'mudei de ideia sobre o peeling, não vou mais'],
    ['parafrase', 'pensei melhor e não vou fazer a drenagem'],
    ['direto', 'resolvi não fazer o microagulhamento'],
    ['escrita', 'nao vou mais fazer o botox nao, obg'],
    ['indireto', 'não vou mais precisar, obrigada'],
    ['gíria', 'acho melhor não fazer a massagem, deixa pra lá'],
    ['gíria', 'deixa quieto a limpeza, não quero mais'],
    ['parafrase', 'pode esquecer a depilação, não preciso mais'],
    ['direto', 'não quero mais fazer a limpeza de pele'],
  ].flatMap(([kind, text]): IntentSample[] => [
    { kind: kind as IntentSample['kind'], label: 'cancelar', text: text!, upcoming: true },
    { kind: kind as IntentSample['kind'], label: 'despedida', text: text!, upcoming: false },
  ]),
  { kind: 'indireto', label: 'despedida', text: 'Desisti da depilação, não precisa mais', upcoming: false },
  //   controlo: com marcação, despedir-se sem desistir de nada continua despedida.
  { kind: 'direto', label: 'despedida', text: 'era só isso, obrigada, até lá', upcoming: true },
  { kind: 'gíria', label: 'despedida', text: 'blz, valeu, até quinta então', upcoming: true },
  { kind: 'direto', label: 'despedida', text: 'Terminar', upcoming: true },
]

/**
 * Amostra que responde a uma oferta de ajuda da clínica (DEC-086, DEC-277). Por defeito, a
 * pergunta de fecho do pós-agendamento, que só sai depois de uma marcação: em produção a
 * cliente tem marcação futura e o classificador recebe «Marcação futura: sim» (13/12/2026).
 */
function D(
  kind: IntentSample['kind'],
  label: IntentLabel,
  text: string,
  previous = 'Posso ajudar em algo mais?',
): IntentSample {
  return { ...S(kind, label, text), previous, upcoming: true }
}
