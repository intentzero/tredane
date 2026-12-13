# ADR-0020 — Plano de resposta: o código decide o ato e os fatos, o modelo redige

- **Estado:** **Proposto.** Nada neste ADR está decidido. Escrito a pedido do Paulo a 10/12/2026 («Draft the ADR»), depois da revisão do motor conversacional do mesmo dia. As decisões que faltam estão na secção 7 (DEC-267).
- **Origem:** leitura do código de `main` a 10/12/2026 (`src/ai/`, `src/clinic/ai/`). **Não** houve reprodução no laboratório de staging nem corrida com o modelo real; os números de latência citados são os do [ADR-0019](0019-roteamento-por-precisao.md) §4.
- **Relacionados:** DEC-104, DEC-107, DEC-122, DEC-123, DEC-202, DEC-221, DEC-239, DEC-244, DEC-246; [ADR-0019](0019-roteamento-por-precisao.md); [copy dos atos de diálogo](../product/copy-dialogo-atos.md); [metodologia de avaliação](../implementation/metodologia-avaliacao-conversacional.md); [referência de arquitetura](../architecture/referencia.md); PR [#1165](https://github.com/intentzero/tredane/pull/1165) (correções de segurança da mesma revisão).
- **Escopo:** como se escreve a mensagem que sai à cliente depois de o código saber a classe do turno. **Não** muda quem decide a classe (ADR-0019), o que cada classe faz (botões, alertas, pausa), a DEC-202 (o chat não marca) nem a DEC-239 (o modelo só conversa).

## 1. Problema

A DEC-239 diz que o modelo só conversa e que toda decisão é do código. A segunda metade está quase cumprida. A primeira está cumprida de um modo que deixa a conversa rígida: o modelo quase não fala, e quando fala o código não confere o que ele afirma.

**Confirmado (código em `main`, 10/12/2026):**

1. **O modelo só escreve no caminho residual.** Toda classe fechada (preço, horário, lista de serviços, remarcar, cancelar, equipe, transparência) sai com frase fixa do backend (DEC-104). O redator só é chamado quando nenhuma classe fecha (`autodraft.ts`, `llm-apply.ts`).
2. **O redator quase não tem o que dizer.** Recebe o nome da clínica, o expediente e as políticas (`buildExceptionClinicFacts`, `src/ai/exception-prompt.ts`). Não recebe o catálogo, as explicações dos serviços nem as respostas publicadas da clínica (DEC-185). O campo `computedFacts` existe e nunca é preenchido no caminho automático. A pergunta aberta acaba quase sempre em «a equipe confirma».
3. **O redator certifica a própria resposta.** O `tipo` (`resposta` | `nao_sei` | `localizacao`) é declarado pelo modelo. O código confere preços, horas, afirmação de reserva, palavras de saúde, links e identificadores (`outbound-validate.ts`, `reply-facts.ts`). Um fato inventado sem número («temos estacionamento») passa. Um «não sei» escrito sem a palavra «equipe» sai como `resposta`, sem alerta: o ADR-0019 §5.2 registou um («não tenho essa informação»).
4. **A saída do redator é JSON em prosa com recuperação tolerante.** `guardReplyOutput` e `parseReplyOutput` (`src/ai/reply-output.ts`) recuperam JSON truncado, aceitam prosa solta e dão `resposta` ao `tipo` em falta. O classificador já usa ferramenta forçada com enumeração (`intent-classifier.ts`).
5. **O código relê a própria prosa para decidir efeitos.** `handleCatalogInfo` (`turn-handlers.ts`) decide botões por expressões regulares sobre o texto que `catalogReply` devolveu (`R$`, «No total, ficam», a frase do mapa, «De qual serviço?»). `autodraft.ts` reconhece a lista de serviços pelo corpo da última mensagem enviada. A [referência](../architecture/referencia.md) já proíbe esse padrão para a pergunta pendente.
6. **As classes do léxico são mais do que as etiquetas do classificador.** Despedida e conversa fiada têm ramos próprios em `autodraft.ts` e nenhuma etiqueta. (Correção de 10/12/2026: o agradecimento sozinho não é classe do léxico durante o atendimento; a DEC-254 trata-o como ambíguo de propósito.) Uma paráfrase que o léxico não apanha vira `outro`, vai ao redator, recebe «Abrir agenda» e o atendimento não é encerrado (DEC-254). A regra «um handler por classe» (DEC-239 (iii)) não vale para estas classes.
7. **As frases fixas repetem-se.** A redação de um ato é escolhida por hash da conversa e do ato (`dialogueActIndex`, `dialogue-acts.ts`): dentro da mesma conversa, o mesmo ato sai sempre igual, e nenhuma frase responde ao que a cliente acabou de dizer.
8. **O texto do modelo não segue as regras de voz das frases.** O redator corre com a regra de uma pergunta por mensagem desligada e com o limite subido para 1000 caracteres (`decideRedactorOutput`); o padrão do validador para texto do modelo é 300 (J-07).

**Classe e camada (DEC-244).** Os pontos 3 a 6 são uma classe: *o que chega à cliente depende de prosa que ninguém tipou* — a do modelo (3, 4) ou a do próprio código (5, 6). A camada é a fronteira entre «decidir a resposta» e «escrever a resposta», que hoje é uma `string`. Os pontos 1, 2, 7 e 8 são a consequência para a voz: como a única forma segura de escrever é a frase fixa, tudo o que é seguro soa a formulário, e o pouco que é livre não é conferido.

## 2. Opções

| Opção | Resumo | Estado |
| --- | --- | --- |
| (a) Mais redações por ato | Aumentar de 3–5 para mais redações e variar por turno. | **Descartada pelo agente:** não responde ao que a cliente disse, não fecha os pontos 3 a 6, e cada redação continua a pedir aprovação (DEC-104) |
| **(b) Plano de resposta** | O handler produz um plano tipado (ato, fatos, efeito, frase de reserva). O modelo redige a partir do plano. O validador confere o texto contra o plano. Se falhar, sai a frase de reserva. | **Proposto** |
| (c) Modelo com ferramentas | O modelo conduz a conversa e chama ferramentas (preço, agenda, equipe). | **Descartada pelo agente:** o modelo passaria a escolher efeitos, contra a DEC-239 e a DEC-202 |

## 3. Desenho (Proposto)

### 3.1 O plano de resposta

Cada handler deixa de devolver uma `string` e passa a devolver um plano:

| Campo | Quem preenche | O que é |
| --- | --- | --- |
| `ato` | código | Identificador fechado do ato (os de `DialogueActId`, mais os que faltarem) |
| `fatos` | código | Pares chave → valor lidos do cadastro e da agenda: preço, duração, nome do serviço, expediente, política. Cada chave é de uma lista fechada |
| `efeito` | código | Botão, alerta à equipe, encerramento: o que o handler faz hoje, sem mudança |
| `reserva` | código | A frase fixa de hoje para este ato (`sayAct`), já validada |
| `fixo` | código | Verdadeiro quando o ato nunca vai ao modelo (3.5) |

`catalogReply` devolve o plano com a saída (`CatalogExit`, que já existe) e o sujeito. `handleCatalogInfo` lê `ato` e `fatos`, não o corpo. Isto fecha o ponto 5 sem mudar nenhuma mensagem.

### 3.2 A redação

Com o plano na mão e o ato não fixo, o código pede ao modelo a frase, por ferramenta forçada:

- **Entra:** o ato, os fatos (chave e valor), as últimas mensagens da conversa (redigidas e cercadas, como no #1165), as regras de voz do catálogo de atos e se é o primeiro contato.
- **Sai:** `{ mensagem, fatos_usados: [chave, …] }`. Nada mais. O modelo não devolve ato, botão nem tipo.

O modelo não escolhe o que responder. Escolhe as palavras para dizer o que o código já decidiu.

### 3.3 O validador de fecho

O texto só sai se passar, por esta ordem:

1. os vetos que já existem (reserva afirmada, jargão, saúde, link, contato, identificador, convite a marcar no chat);
2. **fecho sobre os fatos:** todo preço, hora, duração, data e nome de serviço que aparece no texto está em `fatos`. Um número que não está no plano recusa o texto;
3. **presença:** os fatos que o ato exige aparecem no texto (o ato `informar_preco` sem o preço é recusado);
4. as regras de voz do ato: tamanho, uma pergunta, pergunta só quando o ato pergunta;
5. `fatos_usados` é subconjunto das chaves do plano.

Se qualquer passo falhar, ou o provedor falhar, sai `reserva` com o mesmo `efeito`. **A falha deste caminho é o comportamento de hoje.** A frase DEC-107 continua só para o turno em que o código não tem resposta.

### 3.4 A pergunta aberta passa a usar o mesmo envelope

O redator de exceção deixa de ter um caminho à parte:

- recebe fatos com chave (clínica, catálogo, respostas publicadas da DEC-185), não um bloco de texto;
- responde por ferramenta forçada com `fatos_usados`. A enumeração `tipo` deixa de ser declarada pelo modelo;
- **`fatos_usados` vazio = o código trata como falta de detalhe:** sai a frase aprovada da DEC-241 e abre-se o alerta à equipe. Quem decide «sei» ou «não sei» é o código, pela presença de fatos, não o modelo pela palavra «equipe»;
- a localização já é uma classe do código (botão do mapa), não um `tipo` do modelo.

Isto fecha os pontos 3 e 4. `parseReplyOutput` tolerante fica só para a sugestão do painel, que uma pessoa revê.

### 3.5 Atos que ficam sempre fixos

Não vão ao modelo, por risco ou porque a frase é ela própria a decisão: a linha de segurança de sintoma (DEC-245), a frase de pausa e de passagem à equipe (DEC-083, DEC-113), o pedido para parar (DEC-114), a transparência sobre IA (DEC-115), a frase DEC-107, a confirmação «Agendado» e tudo o que fala de Pix ou sinal (DEC-047, DEC-233), a confirmação de presença (DEC-234) e o texto de política publicado pela owner (DEC-210). A lista final é decisão do Paulo (7(2)).

### 3.6 Uma etiqueta para cada classe que o léxico já tem

Despedida, agradecimento e conversa fiada passam a ter etiqueta no classificador e handler em `turn-handlers.ts`, usado pelas duas vias. Fecha o ponto 6 e é independente do resto.

### 3.7 O que não muda

- DEC-202: o chat não marca, não remarca e não cancela.
- DEC-239: o modelo não chega a nenhum efeito. Com este ADR chega a **menos** do que hoje: perde o `tipo`.
- ADR-0019: quem decide a classe do turno, e o gate do corpus.
- DEC-011, DEC-118: o que pode ir ao provedor. Horários livres continuam fora.
- Isolamento por clínica: o plano é montado no Durable Object da clínica; à fila vai o plano, não um acesso.

## 4. Consequências

- **Revê a DEC-104.** «A mensagem à cliente é uma frase determinística do backend» passa a «o conteúdo é determinado pelo backend; a redação pode ser do modelo, conferida contra o plano». É a decisão principal deste ADR.
- **A aprovação de copy muda de objeto.** Hoje o Paulo aprova cada redação (DEC-104, DEC-122). Com (b) aprova as regras de voz, a lista de atos redigidos e a frase de reserva de cada um. Como se aprova uma voz, e não frases, está **Em aberto** (7(5)).
- **Latência e custo.** Cada turno redigido custa uma chamada ao modelo a mais. O ADR-0019 mediu 1,5–2 s para o classificador e cerca de 5 s para o redator, contra menos de 0,5 s do léxico. Um «Quanto custa X?» que hoje sai sem modelo passaria a esperar. O teto diário é de 300 chamadas por clínica. Sem teto de latência e de custo decidido (7(3), e ADR-0019 6(4)), este caminho não deve ligar.
- **Mais fatos no provedor.** O redator passaria a receber o catálogo e as respostas publicadas. Os dois já vão ao provedor na sugestão do painel; no atendimento automático é novo e pede confirmação (7(4)).
- **A medição que falta passa a bloquear.** O L2 com o modelo real nunca correu (metodologia, G-03) e o juiz não está calibrado. Naturalidade não se prova no L1. Ligar a redação sem L2 ao vivo seria ligar sem medida.
- **Produção sem classificador.** A redação não depende do classificador, mas a classe errada redigida com naturalidade engana mais do que a classe errada em frase fixa. A ordem recomendada é o D5 do ADR-0019 antes de ligar a redação em produção.

## 5. Plano (Proposto)

Cada passo é um PR com scorecard. Os passos 1 a 3 não mudam nenhuma mensagem e cabem nas decisões que já existem; do 4 em diante dependem da DEC-267.

1. **Resposta tipada do catálogo** (3.1): `catalogReply` devolve plano; os handlers deixam de ler o corpo. Prova: as mesmas mensagens no L1 e na matriz de catálogo, e um teste que falha se um handler voltar a decidir por expressão regular sobre o corpo.
2. **Envelope fechado no redator** (3.4): ferramenta forçada, `fatos_usados`, falta de detalhe decidida pelo código. Prova: matriz fato fornecido × fato usado × texto.
3. **Etiquetas em falta** (3.6): despedida, agradecimento, conversa fiada. Prova: amostras com paráfrases no corpus do ADR-0019.
4. **Redação em sombra:** o modelo redige, o validador confere, **sai a frase fixa**. Regista-se taxa de recusa por passo do validador, latência e custo, sem corpo de mensagem.
5. **Ligar em staging** para atos de baixo risco (preço, duração, expediente, encaminhar para a agenda), com L2 ao vivo e juiz.
6. **Alargar** ato a ato, pela medida.

### 5.1 Estado dos passos 1 a 3 (10/12/2026)

Implementados a pedido do Paulo («Start steps 1 to 3 of the ADR plan»), num ramo por cima do #1165. O resto do ADR continua **Proposto**. Nenhuma frase fixa mudou; o que mudou de comportamento está assinalado.

**Passo 1, resposta tipada do catálogo.** `catalogReplyPlan` (`catalog-reply.ts`) devolve o texto e o que ele é (`reply-plan.ts`: facto do serviço, total, mapa, «De qual serviço?», falta de facto, vários preços), dito por quem monta a frase. `handleCatalogInfo` decide botões e alerta pelo plano e já não relê o corpo.
- Prova: durante a mudança, a decisão tipada foi comparada com a leitura antiga do corpo em toda a suíte, sem diferença; fica a matriz permanente pedido × sujeito × redação em `catalog-info-table.test.ts` e a guarda de estrutura em `reply-plan.test.ts`.
- **Muda:** texto escrito pela owner (FAQ, política) que diga «a equipe confirma» deixa de abrir alerta por coincidência; horário não cadastrado abre sempre o alerta, qualquer que seja a redação do ato.
- **Fica por fazer:** `autodraft.ts` ainda reconhece a lista de serviços pelo corpo da última mensagem enviada. Tipar isso pede gravar estado, que a DEC-202 não prevê para a lista.
- **Achado:** uma redação de `informar_preco_faixa` escreve «os valores vão de R$ 30,00 a R$ 30,00» quando todas as opções custam o mesmo. Corrigido na §5.8.

**Passo 2, envelope fechado no redator.** O redator responde pela ferramenta forçada `redigir_resposta` (`exception-prompt.ts`), com os fatos por chave e `fatos_usados`. A leitura da saída é estrita (`guardRedactorOutput`): o objeto exato, sem recuperar JSON de dentro de prosa. `fatos_usados` só aceita chaves enviadas no pedido.
- **Retirado depois do laboratório (11/12/2026):** a primeira versão tratava uma `resposta` sem nenhum fato usado como `nao_sei` (alerta à equipe). Em staging, «obrigada!» recebeu «De nada!…», sem fato e corretamente, e a regra abriu um alerta falso, cuja nota dizia que a IA prometera a equipe. A regra saiu. Os fatos usados ficam só no registo (`ai.redactor_output`: tipo, chaves usadas, chaves enviadas, motivo de recusa) até se medir com que frequência uma `resposta` sem fato informa de facto algo do cadastro. O efeito continua a ser o `tipo` declarado, como antes do passo 2. Caso L1 CC-37b.
- **Fica por fazer:** o `tipo` continua no esquema. Em produção não há classificador, e `tipo: localizacao` é o único caminho das paráfrases de «onde fica?»; sai com o D5 do ADR-0019. O redator continua sem catálogo nem respostas publicadas (decisão 7(4)).
- `fatos_usados` é declarado pelo modelo. O código confere que as chaves existem, não que o texto dependa delas.
- Prova: as formas recusadas pela leitura estrita e as chaves de `fatos_usados` em `redactor-reply.test.ts`.

**Passo 3, etiquetas em falta.** O classificador ganha `despedida` e `conversa`. `handleFarewell` e `handleSmallTalk` (`turn-handlers.ts`) servem o léxico e a etiqueta.
- **Em aberto (Paulo):** a etiqueta `despedida` encerra o atendimento e fecha a oportunidade sem marcação futura, como o léxico, só com a palavra do classificador. A pausa pede duas confirmações (ADR-0019 §3.2); o encerramento hoje não. Só vale em staging (classificador desligado em produção).
- Agradecimento sozinho fica sem etiqueta (DEC-254).
- Prova: paráfrases no corpus de intenção e testes dos dois handlers pela etiqueta. O prompt do classificador mudou e **não foi medido com o modelo real**.

### 5.2 Pergunta de informação sem facto escolhido pelo texto (11/12/2026)

Pedido do Paulo («sim» a corrigir as perguntas sobre factos cadastrados respondidas como em falta), no ramo do [#1167](https://github.com/intentzero/tredane/pull/1167). **Proposto** até revisão do PR.

**Defeito (laboratório de staging, 11/12/2026):** «Vocês estão abertos agora?» e «Qual é o nome da clínica?» recebiam «Não tenho esse detalhe no cadastro; a equipe confirma.» e um alerta à equipe. O nome e o expediente estavam cadastrados.

**Classe e camada:** a etiqueta de informação (`price`, `faq_catalog`, `faq_clinic`) entrega o turno ao handler do catálogo. Esse handler escolhe o facto pelas palavras da pergunta e, quando nenhuma palavra o escolhe, conclui a falta (DEC-241). Quem conclui a falta não vê todos os factos. Quem os vê é o redator (`nome`, `localizacao`, `agora`, `expediente`, regras), mas uma etiqueta fechada nunca chegava a ele.

**Correção:** quando a etiqueta de informação não escolhe facto pelo texto (sem plano, ou um plano que só diz que falta), o handler devolve `open_reply` sem efeito nenhum. O DO reabre o mesmo job sem classificador (`reopenLlmJobForOpenReply`), e o consumer chama o redator logo a seguir, uma só vez. O redator responde com o envelope fechado e o validador (preços, horários e factos usados conferidos contra os cadastrados). A falta só se conclui se ele devolver `nao_sei`: aí sai a resposta dele e abre-se o alerta, sem pausar, como na DEC-241. Quando o texto escolhe um facto, nada muda e o redator não é chamado.

**Prova:** em `intent-llm-apply.test.ts`, as 13 paráfrases de 05/12 (convênio, estacionamento, Instagram, documentos, preço fora do cadastro) passam pelo redator e, com `nao_sei`, mantêm a frase de falta com alerta. As frases do laboratório e paráfrases («como chama o lugar de vocês?», «tá aberto agora?») recebem a resposta do redator sem alerta. Uma pergunta de preço com facto cadastrado não chama o redator. Em `llm-queue-consumer.test.ts`, o consumer faz o segundo passo uma só vez, sem classificador.

**Com franqueza:**
- **Custo:** cada pergunta de informação sem facto pelo texto custa uma chamada a mais ao modelo (classificador e redator) e mais um ou dois segundos.
- **Produção** não tem classificador até D5: o léxico decide e o caminho aberto já chegava ao redator, por isso lá nada muda.
- O caso L1 não cobre isto: o runner L1 não corre o caminho do classificador. A prova são os testes de integração acima e o laboratório.
- Fora desta correção: «Quais marcas de produto na limpeza de pele?» recebe a descrição do serviço. O texto escolhe um facto, só que o errado; é outra classe.

### 5.3 O validador lia o expediente pelas palavras (11/12/2026)

Pedido do Paulo («fix the open-now fallback too»), no mesmo ramo. **Proposto** até revisão do PR.

**Defeito (laboratório, depois da §5.2):** «tá aberto agora?» e «vcs tão funcionando agora?» recebiam a frase DEC-107 («Não consegui entender bem…»). «Vocês estão abertos agora?» passava, porque a resposta dizia «funcionamos das 09:00 às 19:00». Os logs do DO não chegaram à consulta; a causa provável vem da reprodução local abaixo e o laboratório confirma-a ou não.

**Classe e camada:** o validador do redator (`validateReplyFacts`) só aceitava uma hora do expediente se a frase tivesse uma palavra de uma lista curta (`funciona…`, `abre`, `fecha`, `atendemos`, `expediente`). «Estamos abertos até as 18h» não tem nenhuma. A hora era lida como oferta de vaga não livre, e a resposta certa era recusada.

**Correção:** uma hora do expediente escrita como intervalo («das 9h às 18h», «09:00–18:00», «até as 18h», «a partir das 9h») é expediente, qualquer que seja a redação. Um ponto solto («às 09:00», «09:00 e 13:00 livres») continua a ser oferta. É a parte da classe. Também entram `abert…` e `encerr…` na lista de palavras, para «Abertos agora! Encerramos às 18h.», que não tem intervalo; isto é extensão léxica, não classe.

**Prova:** em `reply-facts.test.ts`, 10 redações do expediente passam (antes, 7 eram recusadas) e 4 ofertas continuam recusadas.

**Segunda volta no laboratório:** «vcs tão funcionando agora?» passou a responder certo; «tá aberto agora?» continuou recusado com `time_not_free` (confirmado nos logs, 4 turnos). O redator recebe o facto «Agora: … 10:40» e repete a hora; o validador não a contava entre as horas que se podem repetir. Correção da classe «hora que o próprio código deu ao redator»: a hora de agora pode ser repetida numa frase sobre agora (`agora`, a palavra do próprio facto). Uma oferta noutro dia à mesma hora continua recusada. Prova: 3 redações passam, 2 ofertas continuam recusadas, e os testes existentes de ofertas às 10:00 seguem verdes.

**Com franqueza:** uma oferta escrita como intervalo numa hora de abertura («tenho vaga a partir das 09:00») passa a ser aceite. O chat não marca (DEC-202) e a página decide a disponibilidade, por isso o risco é baixo, mas existe.

### 5.4 A descrição do serviço respondia a qualquer pergunta sobre ele (11/12/2026)

Pedido do Paulo («item 1 and then wrong-fact answers»), no mesmo ramo. **Proposto** até revisão do PR.

**Defeito (laboratório):** «Quais marcas de produto na limpeza de pele?» recebia a descrição cadastrada da limpeza de pele.

**Classe e camada:** com a etiqueta `faq_catalog`, o handler do catálogo (`answerFaqFromCatalog`) resolve o serviço e devolve a descrição, seja qual for o aspecto perguntado. A descrição diz o que o serviço é. Não diz a marca, o produto, o aparelho, a dor, o número de sessões, o resultado nem os cuidados, e o código não sabe se ela responde. A forma de oferta tem o mesmo defeito: «tem limpeza de pele com produto vegano?» recebia «Sim, fazemos limpeza de pele», que afirmava o aspecto. Pelo léxico, a palavra «como é feita» também decidia sozinha em «como é feita a limpeza de pele e quais produtos usam?».

**Correção:** no caminho da etiqueta, a descrição (do serviço ou da opção nomeada) e a afirmação de oferta deixam de sair do catálogo. O plano leva-as como facto (`redactorFact`), o turno volta ao redator (o mesmo `open_reply` da §5.2), e o redator responde só com o que a descrição diz, ou devolve `nao_sei` (alerta à equipe, sem pausar). O mesmo vale com dois serviços nomeados, que antes recebiam «De qual serviço?»: os dois vão como facto. Com o serviço escolhido pelo classificador (DEC-246(3)), o facto pede que o redator diga o nome do cadastro. Continua a sair do catálogo, sem redator, só o que o código prova: a cobertura por sinónimo da opção («A íntima inclui virilha?»). `catalogo.faq_clarificacao` passa a pista: com o classificador ligado, cede-lhe o turno.

**Prova:** matriz em `intent-llm-apply.test.ts` com 22 perguntas: 15 sobre um aspecto que a descrição não diz (paráfrases, forma de oferta, opção nomeada) e 7 de controlo. Em todas nada sai do catálogo, e o facto enviado tem a descrição. A cobertura por sinónimo continua sem redator. `nao_sei` abre o alerta; `resposta` com `calculado` sai sem alerta. Antes da correção, as 15 recebiam a descrição.

**Com franqueza:**
- **Custo.** As perguntas a que a descrição responde («o que é limpeza de pele?») também passam pelo redator: mais uma chamada e mais latência no caminho do classificador.
- **Só staging.** Sem classificador (produção até D5), o léxico continua a responder com a descrição quando reconhece a palavra.
- **Instrução, não prova.** A frase DEC-246(3) com o nome do cadastro passa a depender de o redator obedecer ao facto; antes era texto fixo.
- **Antecipa a §7(4).** Esta secção manda ao redator as descrições do cadastro, que a §7(4) deixa Em aberto. Se o Paulo decidir de outra forma, a alternativa é uma etiqueta fechada de aspecto no classificador («o que é» × outro aspecto), sem descrição para o modelo.
- **Fora desta classe.** «o resultado da limpeza de pele dura quanto tempo?», pelo léxico, responde a duração da sessão.

**Laboratório (11/12/2026, 5 turnos):** «Quais marcas…», «a limpeza de pele dói?», «tem limpeza de pele com produto vegano?» e «Como é a depilação e a massagem?» responderam certo; os três primeiros com `nao_sei` (alerta à equipe), o último com as duas descrições. «o que é a limpeza de pele?» recebeu a frase DEC-107. O redator respondeu com a descrição, juntou «a equipe confirma» e usou o tipo `resposta`; o envelope recusou-a com `team_promise_without_kind`, e recusar está certo (DEC-239). Duas respostas falavam à cliente da «descrição cadastrada». Correção no prompt: o tipo de uma resposta parcial, e a proibição de falar de cadastro à cliente. É instrução ao modelo, não prova; o laboratório mede-a.

**Segunda volta (prompt novo, 6 turnos):**
- Sem recusa nos 6 turnos.
- «Quais marcas…» e «a limpeza de pele dói?» responderam `nao_sei` sem inventar; «vocês fazem limpeza de pele?» respondeu sim com a descrição.
- **Novo defeito:** «o que é a limpeza de pele?» e «como funciona…?» responderam com a descrição e acrescentaram «a equipe confirma mais detalhes» com `nao_sei`, o que abriu um alerta à equipe que ninguém precisava (`review_flagged`, 1 verificado). «como funciona» juntou ainda uma frase que a descrição não diz («ajuda a deixar a pele mais limpa e uniforme»).
- **Fora desta classe:** «quantas sessões de limpeza de pele eu preciso?» não chegou ao classificador. `ordem.link.agendar` leu «preciso» como pedido de marcar e mandou só «Abrir agenda».

Conclusão: a classe «descrição dada como resposta a qualquer pergunta» fechou nas 6 perguntas de aspecto. O preço é um alerta falso nas perguntas a que a descrição responde, porque o modelo prefere prometer a equipe. Mais instruções no prompt não dão prova. A alternativa da §5.4 resolve isto no código: uma etiqueta de aspecto no classificador («o que é» × outro), com a descrição dada sem redator quando a etiqueta for «o que é». Decisão do Paulo.

### 5.5 Etiqueta de aspecto no classificador (11/12/2026)

Pedido do Paulo («Yes, add the label»), resposta à alternativa da §5.4. **Proposto** até revisão do PR.

**Problema:** depois da §5.4, «o que é a limpeza de pele?» passava pelo redator. Ele respondia com a descrição e juntava «a equipe confirma», o que abria um alerta à equipe sem motivo.

**Desenho:** o classificador devolve um campo fechado `aspecto` (`o_que_e` | `outro`), só com `faq_catalog`. `o_que_e` quer dizer que a pergunta só pede o que o serviço é, como funciona, o que inclui ou se a clínica o faz. Com `o_que_e`, o código manda a descrição do catálogo sem redator, como antes da §5.4. Com `outro`, sem o campo ou com um valor inválido, a descrição vai ao redator como facto (§5.4). Dois serviços nomeados vão sempre ao redator. O modelo só etiqueta; quem decide é o código (DEC-239).

**Assimetria:** o único erro que repõe o defeito da §5.4 é uma pergunta de outro aspecto marcada `o_que_e`. Na dúvida, o prompt pede `outro`, e o parser só aceita o valor exato com `faq_catalog`. O erro contrário só custa uma chamada ao redator.

**Prova:**
- Parser: `o_que_e` só vale com `faq_catalog`.
- Handler: 5 perguntas «o que é» com `o_que_e` saem do catálogo sem alerta; `outro` e a falta do campo vão ao redator; dois serviços vão ao redator.
- Classificador: medição em `evals/intent/aspect.llm.eval.test.ts`, com 8 perguntas «o que é» e 16 de outro aspecto. Falha se alguma das 16 sair `o_que_e`. Só corre com as chaves do gateway (`EVAL_INTENT_LLM=live`); não corri aqui, por falta das chaves. A medição feita é a do laboratório, abaixo.

**Laboratório (11/12/2026, 24 turnos, classificador real em staging):**

| Grupo | Turnos | Resultado |
|---|---|---|
| «o que é» | 8 | 8 certos. 5 receberam a descrição do catálogo, sem redator e sem alerta. Os outros 3 (íntima ×2, massagem relaxante) não têm descrição no demo e receberam «a equipe confirma» pela §5.2, como devem. |
| Outro aspecto | 16 | Nenhum recebeu a descrição como resposta. 15 foram ao redator: respondeu só com o que a descrição diz («laser de diodo», «inclui anestesia tópica», «inclui extração») ou disse que a equipe confirma. O 16.º («o resultado da limpeza de pele dura quanto tempo?») não chegou ao classificador: a regra de preço e duração respondeu «60 min.», defeito já registado na §5.4 como fora desta classe. |

Resta:
- Duas respostas ainda dizem «o que temos cadastrado é», apesar da instrução no prompt. É tom, não facto errado.
- A medição com as chaves (`aspect.llm.eval.test.ts`) continua por correr.

### 5.6 Regras por palavras que tiravam a pergunta ao classificador (11/12/2026)

Pedido do Paulo («Yes, fix those»), no mesmo ramo. **Proposto** até revisão do PR.

**Defeitos (laboratório):**
- «quantas sessões de limpeza de pele eu preciso?» recebia só «Abrir agenda».
- «o resultado da limpeza de pele dura quanto tempo?» recebia «60 min.».

**Classe e camada:** uma regra por palavras decidia sozinha um turno em que não é exata (ADR-0019 §3.2), antes do classificador.
- `ordem.link.agendar` lê «preciso» como pedido de marcar.
- `catalogo.preco_duracao` lê «dura quanto tempo» como a duração da sessão. As palavras não distinguem a sessão do efeito.

**Medição (corpus da ordem completa):** com 8 amostras novas (4 de sessões, 4 de duração do efeito), `ordem.link.agendar` ficou em 95 % (52/55) e `catalogo.preco_duracao` em 92 % (12/13).

**Correção:**
- `ordem.link.agendar` passa a pista. Com o classificador, a etiqueta `agendar` dá o mesmo link.
- A duração sozinha, pedida neste turno, ganha uma saída própria, `catalogo.duracao`, que é pista. O preço, e a duração em resposta a uma pergunta do próprio código, continuam a decidir (100 % no corpus).
- O classificador aprende que a duração da sessão é `price` e que a duração do efeito e «quantas sessões preciso?» são `faq_catalog` com aspecto `outro`.
- O facto do serviço para o redator (§5.4) leva a duração da sessão, dita como da sessão e não do efeito. Assim, «quanto tempo dura?» que chegue ao redator tem resposta.

**Prova:**
- Corpus da ordem completa sem ✗.
- Testes: o facto leva a duração (a da opção, se for nomeada; nenhuma, se houver várias opções sem nenhuma nomeada); com `price`, a tabela responde os minutos.

**Com franqueza:**
- **Custo.** No staging, todo pedido de marcar passa pelo classificador: mais uma chamada e mais latência no turno mais comum. Sem classificador (produção até D5), as duas regras continuam a decidir como antes.
- **Etiqueta errada.** Uma pergunta sobre o efeito etiquetada `price` ainda recebe os minutos da sessão.

**Laboratório (11/12/2026, 8 turnos):**
- «quantas sessões de limpeza de pele eu preciso?» e as duas perguntas sobre o efeito receberam «a equipe confirma». A do resultado juntou «A sessão em si dura 60 min.».
- «quanto tempo dura a limpeza de pele?» recebeu «60 min.», e «quanto custa…» recebeu «R$ 180,00, 60 min.».
- Os dois pedidos de marcar receberam «Abrir agenda» (agora pelo classificador).
- «preciso de quantas sessões de depilação a laser das axilas?» recebeu a frase DEC-107, recusada com `team_promise_without_kind`. A descrição diz «Recomendamos de 8 a 10 sessões». O redator respondeu com ela, juntou «a equipe confirma o ideal» e declarou `resposta`.

**Defeito em aberto (outra classe):** uma resposta parcial (o facto responde a uma parte, a equipe confirma o resto) não tem tipo no envelope. O modelo escolhe `resposta` ou `nao_sei`; com `resposta`, o envelope recusa, com razão (DEC-239: o efeito vem do tipo, não da prosa), e a cliente recebe DEC-107. A instrução no prompt da §5.4 não chegou: 2 recusas em cerca de 40 turnos do redator hoje. A correção da classe seria um quarto tipo fechado, `parcial` (responde e abre o alerta, sem pausar). Isso revê o tipo fechado da DEC-239 (Confirmado), por isso a decisão é do Paulo.

### 5.7 Tipo `parcial` (11/12/2026, DEC-273)

Decisão do Paulo («Yes, add «parcial»»), a fechar o defeito em aberto da §5.6. **Confirmado** (DEC-273).

- **Classe:** a resposta parcial não tinha tipo no envelope. **Camada:** o contrato da saída do redator.
- **Correção:** quarto tipo fechado, `parcial`. A mensagem dá a parte respondida e diz que a equipe confirma o resto. O código envia e abre o alerta sem pausar, como `nao_sei`. A promessa de equipe continua recusada com `resposta`.
- **Prova:** testes do envelope (`parcial` aceita a promessa; `resposta` com a mesma mensagem é recusada) e do efeito (a mensagem sai, abre o alerta, a IA não pausa). O laboratório fica abaixo.
- **Com franqueza:** a escolha entre `resposta` e `parcial` continua a ser do modelo. O tipo novo tira a recusa do caminho, mas um `resposta` com promessa de equipe ainda dá DEC-107.

**Laboratório (11/12/2026, 8 turnos):**
- **Sem recusas.** Nenhum turno recebeu a frase da DEC-107. Tipos declarados nos registos: `resposta`, `parcial` e `nao_sei`.
- **Perguntas compostas.** Aparelho e dor, anestesia e duração do efeito, retorno e unidades, como é feita e produtos: cada uma deu a parte que a descrição responde e disse que a equipe confirma o resto. Numa delas (aparelho e dor) verifiquei o estado: alerta aberto com a nota «respondeu a uma parte», IA não pausada.
- **«preciso de quantas sessões de depilação a laser das axilas?»** (o caso da §5.6): agora recebe «de 8 a 10 sessões, feitas com laser de diodo», como resposta completa.
- **Controlos.** «o que é» saiu do catálogo; «marcas» deu `nao_sei`; «é com anestesia?» deu «inclui anestesia tópica».

### 5.8 Faixa com pontas iguais e oferta da equipe sem alerta (11/12/2026)

Dois achados do laboratório da §5.7. **Proposto** (correção no PR #1167; as redações novas esperam a revisão da owner).

**Faixa com pontas iguais.**
- **Classe:** um ato de faixa (`{mínimo}` e `{máximo}`) preenchido com o mesmo valor nas duas pontas («os valores vão de R$ 30,00 a R$ 30,00»). **Camada:** o catálogo de redações (`dialogue-acts.ts`). O call-site já tratava o caso igual, mas passava `máximo = mínimo` ao mesmo ato, e o literal certo só saía se o ato falhasse.
- **Correção:** nenhuma redação com `{mínimo}` e `{máximo}` se usa quando as pontas são iguais, em qualquer ato de faixa, presente ou futuro. O preço único tem o seu ato, `informar_preco_unico` («Para {serviço}, o valor é {preço}.»). A redação perdida «Somando tudo…» saiu de `informar_duracao_faixa`, onde nunca se usava.
- **Prova:** propriedade sobre todo o catálogo de atos (cada ato de faixa, com preço e com minutos, em todas as redações e por `sayAct`) e a matriz da tabela de catálogo, que já tinha um serviço com opções do mesmo preço mas contava os valores sem repetição e escondia o defeito. Contra o código anterior, os dois testes falham.

**Oferta da equipe sem alerta.**
- **Classe:** uma mensagem do redator que diz que a equipe vai responder, orientar ou confirmar nesta conversa, declarada `resposta`. Nenhum alerta abre e ninguém da equipe vem. **Camada:** o leitor que recusa (`textPromisesTeamFollowUp`, DEC-239: a prosa só pode recusar). Ele conhecia uma lista de frases (TR-487); «a equipe pode te orientar por aqui» passava.
- **Correção:** a regra passa a ser de estrutura: a equipe, a recepção ou as atendentes como sujeito de um verbo de responder à cliente, frase a frase. Ficam de fora a lacuna DEC-090 («a equipe confirma o valor»), a oferta que espera a cliente («se preferir, chamo a equipe», «quer falar com a equipe?») e o que acontece no atendimento presencial («a equipe explica na avaliação»). O prompt do redator diz que «a equipe pode te orientar» já é promessa e pede `parcial`.
- **Prova:** corpus `promise-team-follow-up.corpus.test.ts`, 32 promessas e 25 frases que não o são, 100% nos dois lados. A lista antiga falhava 16 das 27 promessas da primeira versão do corpus. O laboratório acrescentou a promessa da IA na primeira pessoa («Vou pedir para confirmarem»), que a regra passou a ler.
- **Com franqueza:** é uma regra por palavras que só recusa; uma paráfrase fora do corpus pode passar. Reconhecer mais promessas também recusa mais saídas: se o modelo continuar a declarar `resposta`, a cliente recebe a frase da DEC-107 (com alerta à equipe) em vez de uma resposta parcial. O laboratório abaixo mede isso.

**Laboratório (11/12/2026, 8 turnos):**
- **Faixas.** «quanto custa a massagem?» deu a tabela dos quatro tipos (dois preços distintos); «quanto tempo dura a massagem?», com os quatro tipos de 60 min, deu «A sessão dura 60 min.», um só valor. A clínica demo não tem serviço com opções todas do mesmo preço; esse caso fica provado pela propriedade e pela matriz, não pelo laboratório.
- **Ofertas da equipe.** Cinco perguntas abertas (limpeza para acne, vermelhidão do microagulhamento, peeling no verão, retorno e efeito da toxina, drenagem no pós-operatório) saíram com `parcial` ou `nao_sei`; nenhuma como `resposta`. Numa delas verifiquei o estado: alerta aberto com a nota de `parcial`, IA não pausada.
- **Recusa nova, de outra classe.** «quantas sessões… e qual o intervalo entre elas?» deu a frase da DEC-107 com a recusa `intervalo`: o validador proíbe a palavra «intervalo» (o intervalo interno entre marcações), mesmo quando é a cliente que pergunta pelo intervalo entre sessões. Corrigido na §5.9.
- **Tom.** Uma resposta terminou em «Quer que eu te passe as informações de reserva?», que oferece reserva pelo chat (DEC-202). É uma oferta, não uma promessa da equipe; fica para a revisão do tom.

### 5.9 Jargão recusado pela palavra, não pelo sentido (11/12/2026)

Achado do laboratório da §5.8. **Proposto** (correção no PR #1167).

- **Classe:** a lista de termos internos (INV-05) recusava a palavra, e o modelo responde com as palavras da cliente. «qual o intervalo entre as sessões?» deu a frase da DEC-107; «linha de produtos», «ambos os lados» e «sala de espera» teriam o mesmo destino. **Camada:** o validador da saída (`client-copy.ts`, `outbound-validate.ts`).
- **Correção:** as frases do código ficam com a lista inteira (quem as escreve escolhe as palavras). No texto do modelo cada termo ambíguo é recusado só no sentido interno: intervalo em minutos ou entre marcações, sala com número ou letra, linha feminina ou masculina, «ambos» como valor de público. Os termos que só são jargão (variante, catálogo, buffer, Agendar, ids) continuam sempre recusados. O nome de sala do cadastro passa a ser recusado pelos dados do contexto, mesmo sem a palavra «sala».
- **Prova:** corpus `client-copy.jargon-corpus.test.ts`, 15 frases de sentido interno recusadas e 11 de português comum aceites, 100% nos dois lados. A lista antiga recusava 7 das 11 frases comuns.
- **Com franqueza:** os sentidos internos são escritos à mão; um uso interno com outra forma pode passar. O redator não recebe salas nem o intervalo da agenda (só os fatos da §3.4), por isso o risco que sobra é de vocabulário, não de dado.

**Laboratório (11/12/2026, 6 turnos):**
- **O caso da §5.8.** «quantas sessões… e qual o intervalo entre elas?» recebe agora «de 8 a 10 sessões» e diz que a equipe confirma o intervalo. «qual o intervalo entre as sessões de microagulhamento?» também responde. Nenhuma recusa nos registos; tipos `parcial` e `nao_sei`.
- **Palavras comuns.** «tem sala de espera?» saiu com «sala de espera» na resposta; «ambos os lados» respondeu sem recusa. «em qual sala é feito o peeling?» foi respondido pelo catálogo (quem faz), sem nome de sala.
- **Achados, de outras classes.** (1) A resposta sobre a sala de espera terminou em «Já te respondo com o que for possível sobre a limpeza de pele também»: a IA promete uma mensagem sua que não virá. O alerta abriu (`nao_sei`), mas a promessa à cliente fica no ar. (2) «a toxina ajuda nas linhas de expressão?» recebeu do código «Sobre isso: Testa, glabela e pés de galinha…», a descrição colada sem frase. (3) «o cadastro indica» ainda aparece (tom).

### 5.10 A IA promete uma mensagem sua depois (11/12/2026)

Achado do laboratório da §5.9. **Proposto** (correção no PR #1167).

- **Classe:** o redator escreve uma só mensagem por turno, mas pode prometer outra («Já te respondo com o que for possível…», «vou verificar e te aviso», «um momento»). Nada a envia, e a cliente fica à espera. Com `nao_sei` ou `parcial` o alerta abre, mas quem volta é a equipe, não a IA. **Camada:** o contrato do redator (prompt) e a validação da saída (`redactor-reply.ts`).
- **Correção:** o prompt diz que esta é a única mensagem e proíbe prometer outra. A validação recusa a promessa com qualquer `tipo` (`own_follow_up_promise`), com a leitura de prosa só a recusar (DEC-239). Ofertas que esperam a cliente («se quiser, te explico») e respostas dadas logo («te digo: são de 8 a 10 sessões») passam.
- **Prova:** corpus `promise-own-follow-up.corpus.test.ts`, 16 promessas e 16 frases que não o são, 100% nos dois lados; teste do envelope com `resposta`, `nao_sei` e `parcial`.
- **Com franqueza:** é uma regra por palavras que só recusa; uma promessa com outra forma pode passar. Quando o modelo ainda a escreve, a cliente recebe a frase da DEC-107 (com alerta) em vez da resposta; o prompt é a defesa principal e a recusa a rede.

**Laboratório (12/12/2026, 6 turnos):**
- **Sem promessa própria.** A mesma pergunta da §5.9 (sala de espera e a filha) recebe agora «A equipe confirma e te responde certinho», sem «já te respondo». «pode verificar se usa Juvederm e me avisar?», que pede à IA que volte, recebe «a equipe confirma esse detalhe», sem prometer aviso. Nenhuma recusa nos registos; tipos `resposta` e `nao_sei`.
- **Controlos.** «tem anestesia?» e «intervalo entre as sessões de drenagem» responderam.
- **Achados, de outras classes.** (1) «vocês têm estacionamento? e aceitam cartão de crédito na limpeza de pele?» recebeu do código «Sim, temos Limpeza de pele profunda: R$ 180,00», sem responder a nenhuma das duas perguntas: o léxico de «vocês têm…» decide antes do classificador (classe da §5.6). (2) «consegue ver pra mim se a Conceição tem experiência com pele negra?» recebeu só a oferta fixa de falar com a equipe, sem responder nem abrir alerta. (3) «o que temos cadastrado» continua (tom).

### 5.11 «Vocês têm» e um nome de serviço decidiam o turno (12/12/2026)

Achado (1) do laboratório da §5.10. **Proposto** (correção no PR #1167).

- **Classe:** a regra `catalogo.servicos_disponiveis` decidia sozinha quando a mensagem tinha «vocês têm» em qualquer lugar e um nome de serviço em qualquer lugar. As palavras não dizem se o objeto de «têm» é o serviço («vocês têm limpeza de pele?») ou outra coisa («vocês têm estacionamento?»), nem se a mensagem pergunta mais. A resposta «Sim, temos X: preço» não responde a essas. **Camada:** a regra por palavras antes do classificador (ADR-0019) e, com a etiqueta `faq_clinic`, o handler, que mandava a mesma frase.
- **Correção:** o ponto passa a **pista** em `decision-points.ts`; com o classificador ligado, a regra cede-lhe o turno. A saída leva a linha do serviço como facto (`redactorFact`). Só `faq_catalog` com aspecto `o_que_e` («fazem X?», §5.5) manda uma frase do catálogo sem redator. Com outra etiqueta, ou outro aspecto, a linha vai ao redator como facto, que responde ao resto ou devolve `nao_sei`/`parcial`.
- **Prova:** corpus da ordem completa (`turn-corpus.ts`) com 12 amostras novas, 11 que devem ir ao modelo («desconto», «promoção», «parcelamento», «vestiário… e é com óleo?», «maquininha… e a recuperação?», «café… e dói?»). A regra decidia 1 delas, errada (a do laboratório): 0 % (0/1). As outras já iam ao classificador por outras pistas (`faq_oferta`, `ordem.link.agendar`). Matriz em `intent-llm-apply.test.ts`: com `faq_clinic` o código antigo mandava «Sim, temos» (falha); agora o turno vai ao redator com a linha. `o_que_e` continua a responder do catálogo.
- **Com franqueza:** sem classificador (produção hoje), a pista decide como antes e o defeito continua lá; a correção vale onde o classificador está ligado (staging). O corpus tem poucas amostras que chegam a esta regra, porque a maioria das perguntas «vocês têm X?» é apanhada antes pela `faq_oferta`. A prova é pequena, mas a regra errava a única amostra que decidia.

**Laboratório (12/12/2026, 4 turnos):** «vocês têm estacionamento? e aceitam cartão de crédito na limpeza de pele?» já não recebe «Sim, temos…: R$ 180,00»: o turno chegou ao redator. Mas a resposta foi recusada (`price_not_in_catalog`) e a cliente recebeu a frase DEC-107; o mesmo com «vcs tem desconto na drenagem linfática?». Causa na §5.12. Controlo: «vocês têm massagem?» recebe «Sim, fazemos massagem.» com «Abrir agenda», sem redator.

### 5.12 O validador recusava valores que o código deu ao redator (12/12/2026)

Achado do laboratório da §5.11. **Proposto** (correção no PR do ramo `claude/adr-0020-passos-1-3`).

- **Classe:** o redator recebe como factos as políticas de cancelamento e remarcação e o valor calculado (`calculado`). O validador de preços aceitava só os preços dos serviços. Um valor que o próprio código deu ao redator (o sinal de R$ 50,00 na política da clínica demo) era recusado como inventado, e a cliente recebia DEC-107 em vez da resposta. É a classe da §5.3 com o expediente: os factos dados e os factos aceites vinham de listas diferentes. **Camada:** o validador (`reply-facts.ts`) e quem o chama no redator (`redactor-reply.ts`).
- **Correção:** o redator passa ao validador as linhas de facto que enviou ao modelo, construídas pela mesma função (`buildExceptionFacts`). Um valor em R$ que está numa dessas linhas é aceite, além dos preços do catálogo. As frases do código não mudam.
- **Prova:** matriz em `redactor-reply.test.ts` sobre cada facto que pode levar um valor (cancelamento, remarcação, valor calculado, catálogo). Com o código antigo, os três primeiros eram recusados; agora passam. Três valores que não estão em lado nenhum («O sinal é de R$ 70,00», um desconto, um parcelamento) continuam recusados.
- **Com franqueza:** o validador confere o número, não a frase. O redator pode citar um valor certo no lugar errado (o sinal como preço do serviço); isso já era assim com os preços do catálogo.

### 5.13 A etiqueta `humano` sem pista deixava a pergunta sem dono (12/12/2026, DEC-279)

Achado (2) do laboratório da §5.10, reproduzido a 12/12/2026. Decisão do Paulo (escolheu «frase fixa e alerta»). **Confirmado** (DEC-279).

- **Classe:** o classificador marca `humano` quando o assunto é de uma pessoa da equipe. Sem pista das palavras para pausar, o handler tratava-o como pedido de pessoa e mandava só o botão «Falar com a equipe». A cliente não recebia resposta nenhuma, e a equipe não era avisada, porque o alerta só abre quando a cliente toca no botão. «consegue ver pra mim se a Conceição tem experiência com pele negra?» recebeu `humano`. **Camada:** o handler da etiqueta (`handleClosedIntentLabel`).
- **Correção:** `humano` sem candidato a pausa responde a frase de falta de detalhe da DEC-241 e abre o alerta à equipe, sem pausar. Com candidato, pausa como antes (ADR-0019 §3.2). `team` não muda.
- **Prova:** `pause-confirmation.test.ts`, três perguntas com `humano` sem pista: frase, alerta e IA sem pausa. Com o código antigo as três falham.
- **Com franqueza:** a frase diz que falta um detalhe também quando o assunto não é um detalhe (uma queixa que as palavras não apanharam). O alerta põe a equipe a ler; a frase é a mesma da DEC-241. Se o classificador devia ter dado `faq_clinic` a esta pergunta (e o redator responderia o que se sabe da Conceição) fica por medir: o eval do classificador ao vivo não corre sem chaves.

### 5.14 Depois da descrição como facto, o redator decide e o código escreve (11/12/2026)

Pedido do Paulo («corrige o redator que acrescenta prosa», «Sim, usa o #1167», «Sim, aplica»), no [#1174](https://github.com/intentzero/tredane/pull/1174) sobre este ramo. **Proposto** até revisão do PR.

**Defeito (laboratório de staging, 11/12/2026):**
- «A limpeza de pele tira cravo?» (`outro`) recebeu a descrição mais «então ela trabalha a remoção de cravos». A descrição diz «extração», não que tira cravos.
- «Quantas sessões de limpeza de pele eu preciso?» recebeu «Quer que eu registre sua pergunta para retornarem?». O alerta já estava aberto e não havia botão.

**Classe e camada:** no caminho da §5.4, a prosa do redator sai à cliente e só o fecho sobre números, horas e nomes (§3.3(2)) a confere. Inferências, ofertas que o sistema não cumpre e elogios passam. A camada é a mesma da §5.4: o redator recebe a descrição como facto, e a sua prosa é o que sai.

**Correção:** neste caminho (etiqueta `faq_catalog` reaberta com a descrição em `calculado`), do redator só conta a decisão:
- `resposta` com `calculado` em `fatos_usados` → **responde**: o handler da etiqueta (o mesmo do léxico, DEC-239) envia a descrição do cadastro; com dois serviços, uma linha por serviço com descrição.
- `nao_sei`, ou `resposta` sem `calculado` (afirmação que nenhum facto sustenta) → **falta**: a frase da DEC-241 com o alerta à equipe, sem pausar.
- A prosa não é lida nem enviada, por isso não se valida (um «a equipe confirma» junto de `resposta` deixa de ser recusa). O envelope continua a ser conferido: marcadores de papel, conteúdo privilegiado, chaves e tipos.

**Prova:** matriz em `intent-llm-apply.test.ts`: 4 perguntas (tira cravo, sessões, marcas, dois serviços) × 6 decisões (com `parcial` da DEC-273, depois do rebase) (`resposta` com e sem `calculado`, `nao_sei` com e sem) × 3 redações com inferência, oferta indevida e elogio. Em todas sai só a descrição do cadastro ou a frase de falta, com o alerta certo, e nenhuma palavra das redações.

**Com franqueza:**
- **Perde-se a resposta parcial.** «Tira cravo?» já não recebe «sim, inclui extração», mas a descrição inteira; a cliente tira a conclusão. É a troca: só sai o que o cadastro diz.
- **`parcial` com a descrição:** revisto na §5.18; conta como falta.
- **Revê a §5.4 neste ponto.** A §5.4 dava a redação ao modelo; aqui o modelo só decide. A redação livre a partir do plano continua a ser a §3.2, à espera da DEC-267.
- **Fora desta correção:** o caminho da §5.2 (etiqueta de informação sem facto escolhido, que vai ao redator com os factos da clínica) continuava a enviar a prosa do modelo; fechado na §5.15.

### 5.15 Na pergunta de informação sem facto pelo texto, o redator escolhe os factos e o código escreve (11/12/2026)

Pedido do Paulo («corrige também o caminho §5.2»), no [#1174](https://github.com/intentzero/tredane/pull/1174). **Proposto** até revisão do PR.

**Classe e camada:** a mesma da §5.14, no caminho da §5.2. A etiqueta de informação (`price`, `faq_catalog`, `faq_clinic`) reabre o turno ao redator com os factos da clínica, e a prosa dele saía à cliente. Só o fecho (§3.3(2)) a conferia. A camada é a saída do redator num turno reaberto por uma etiqueta.

**Correção:** num turno reaberto por uma etiqueta (`openAfterLabel`), a regra da §5.14 vale para todos os factos.
- O redator diz que factos respondem (`fatos_usados`). Para cada um, o código escreve a partir do cadastro:
  - nome: «A clínica se chama …»;
  - agora: «Estamos abertos agora. Hoje: …» ou «Agora estamos fechados. Abrimos … às …», pelo expediente e pelos bloqueios;
  - expediente: a lista da semana;
  - remarcação e cancelamento: o texto da owner;
  - localização: o corpo fixo do mapa e o botão.
- Os factos saem nesta ordem, no handler da etiqueta (DEC-239).
- `nao_sei`, `resposta` sem facto, ou um facto citado que não está no cadastro (mapa por cadastrar) → a frase da DEC-241 com o alerta, sem pausar.
- O `tipo` `localizacao` conta como o facto de localização; `despedida` segue o fecho da DEC-277.
- `parcial` (DEC-273, §5.7): o código escreve os factos citados, como em `resposta`, e junta a frase fixa «O resto não tenho no cadastro; a equipe confirma.», com o alerta. O mesmo vale na §5.14 (a descrição e a mesma frase). Sem facto citado, `parcial` é falta.
- O prompt passa a pedir em `fatos_usados` só os factos que respondem, não os que a mensagem só menciona.

**Prova:** matriz em `intent-llm-apply.test.ts`.
- 12 combinações de pergunta, `tipo` (com `parcial`) e factos, cada uma com 2 redações (inferência, oferta indevida, facto inventado, emoji).
- 3 combinações com o mapa cadastrado.
- Em todas sai só o texto do cadastro ou a frase de falta, com o alerta certo, e nenhuma palavra das redações.

**Com franqueza:**
- **O facto certo, a pergunta errada:** se o redator citar um facto que não responde («tem wifi?» com `nome`), sai um facto verdadeiro mas inútil. É menos grave do que a invenção que este caminho deixava passar, e o prompt pede só os factos que respondem. A medição é o laboratório.
- **Respostas mais secas:** «tá aberto agora?» recebe a frase do código, sem «Sim!». A cortesia do modelo não sai.
- **Fora desta correção:** o caminho aberto sem etiqueta (produção, sem classificador até D5, ADR-0019) continua a enviar a prosa do redator com o validador. A redação livre a partir do plano continua a ser a §3.2, à espera da DEC-267. A §5.16 fecha a parte deste caminho em que a resposta são factos.

### 5.16 No turno aberto, sem etiqueta, os factos citados também são escritos pelo código (11/12/2026)

Pedido do Paulo («Sim, aplica», depois da investigação do caminho aberto), no [#1174](https://github.com/intentzero/tredane/pull/1174). **Proposto** até revisão do PR.

**Achado (laboratório de staging, 11/12/2026, uma cliente nova por pergunta):**
- «Qual é o nome da clínica?» (2×) e «como chama aí a clínica de vocês?» saíram em prosa; 2 das 3 tiraram o «(demo)» ao nome do cadastro.
- «vocês tão abertos agora?»: prosa com os factos certos, escritos pelo modelo.
- «quem é a dona da clínica?», «a clínica é nova?», «melhor época pra laser?»: prosa «Vou pedir para a equipe confirmar…», com o alerta pelo `tipo`.
- «funcionando hoje?» e «até que horas…?»: o léxico respondeu com o texto fixo.

**Classe e camada:** a mesma da §5.15, num turno que não leva etiqueta de informação. O classificador não tem classe para o nome nem para «aberto agora», e manda essas perguntas para `informacao`; em produção, sem classificador até D5, todo turno que o léxico não decide vem para aqui. A camada é a mesma: quem escreve a resposta. Acrescentar «nome» e «agora» à classe `faq_clinic` seria uma lista por frase e só corrigia o staging.

**Correção:** `writeOpenTurnReply` (em `redactor-reply.ts`), chamada pelos dois caminhos que enviam a saída do redator (a fila, `llm-apply.ts`, e o autodraft no DO, `exception-reply.ts`). Decide pelo envelope, antes do validador da prosa:
- `resposta` ou `parcial` com factos que o código sabe escrever → o texto do cadastro, como na §5.15 (`parcial` com a frase fixa do resto e o alerta); com `localizacao` e mapa cadastrado, junta o botão do mapa;
- `nao_sei`, `parcial` sem facto, ou facto citado vazio no cadastro → a frase da DEC-241, com o alerta, sem pausar;
- `resposta` sem facto (cortesia, conversa, pergunta que nenhum facto responde e que o modelo julga saber) → a prosa sai, com o validador, como hoje (DEC-104);
- `localizacao`, `despedida`, envelope inválido ou turno com a descrição de um serviço → o caminho de antes.

**Prova:**
- Matriz em `intent-llm-apply.test.ts`: 10 combinações de pergunta, `tipo` e factos, com 2 redações cada (a cortesia com a sua), mais o mapa com dois factos.
- L1: CC-35 (o `nao_sei` que prometia «segunda-feira, a partir das 09:00» passa à frase de falta), CC-37 (facto citado, a prosa inventada não sai), CC-37c a CC-37f (nome, política, `parcial` com e sem facto).
- O simulador do harness deixa de citar todos os factos que recebe: a sua mensagem não sai de nenhum, e citar factos passou a mudar o texto.

**Com franqueza:**
- **A pergunta errada:** CC-37 mostra o limite. Se o redator inventa («temos pacotes») e cita um facto que não responde (`nome`), sai «A clínica se chama …»: verdadeiro e inútil, em vez de uma invenção. Só a medição no laboratório diz com que frequência.
- **A prosa que resta:** `resposta` sem facto continua a ser texto do modelo. É onde fica a cortesia («De nada!») e também qualquer resposta de conhecimento geral; fechar isso é a §3.4 e espera a DEC-267.
- **Mais secas:** «Oi!», «Sim!» e o emoji deixam de sair nestas respostas.
- **Com a §5.10:** a recusa da promessa de mensagem própria só lê a prosa que sai. Quando o código escreve os factos, a prosa do modelo não sai e não há promessa a recusar.

### 5.17 A IA oferecia passos da marcação com palavras fora da lista (12/12/2026)

Achado de um laboratório anterior («Quer que eu te passe as informações de reserva?»). **Proposto** (correção no PR #1194).

- **Classe:** a mensagem oferece fazer no chat um passo da marcação: ver horários, marcar, reservar, segurar uma vaga, mandar as informações para agendar, perguntar que dia ela prefere. O chat não marca (DEC-202). A cliente responde «sim» a uma coisa que ninguém vai fazer. A verificação era uma lista de frases (`CHAT_BOOKING_OFFER_RE`), e qualquer verbo fora dela passava. **Camada:** o contrato do redator (prompt) e a verificação INV-12 em `outbound-validate.ts`, que vale para as frases do código e para o texto do modelo.
- **Correção:** `chat-booking-offer.ts` lê a estrutura de cada oração. Recusa quando tem uma forma de oferta («quer que eu», «posso» (não «posso ajudar com»/«posso te explicar»), «se quiser», «é só me dizer», «me diga qual», «vou reservar», «Quer agendar?») e, na mesma oração, um objeto da marcação (agendar, marcar, reservar, horário, vaga, agenda, dia, data). Não recusa uma oração que manda para o botão ou para a página, «posso te explicar», nem «se quiser» no fim da oração. O prompt passa a nomear os passos que não se oferecem. A leitura de prosa só recusa (DEC-239).
- **Prova:** corpus `chat-booking-offer.corpus.test.ts`, 22 ofertas e 17 frases que não o são, 100 % nos dois lados. Todas as redações do catálogo do código passam, e o scorecard corre as frases do código fora do catálogo: a primeira versão recusava «Posso ajudar com os serviços e os horários da clínica» (redirecionamento P24), que é informação; ficou no corpus. A lista antiga falhava 12 das 21 primeiras ofertas, a do laboratório incluída, e não recusava nenhuma das frases que passam.
- **Com franqueza:** continua a ser uma regra por palavras que só recusa, agora por estrutura e não por frase. Uma oferta com outra forma pode passar. Quando o modelo ainda a escreve, a cliente recebe DEC-107 com alerta em vez da resposta; o prompt é a defesa principal.

### 5.18 A descrição não se dá a meias (12/12/2026)

Achado do laboratório de staging de 12/12/2026, depois do #1174. Decisão do Paulo («Sim, aplica B», entre B e A). **Proposto** até revisão do PR.

**Defeito:** «Quantas sessões de limpeza de pele eu preciso?» recebeu a descrição inteira («Higienização, esfoliação, extração e máscara calmante.») e «O resto não tenho no cadastro; a equipe confirma.». A descrição não diz quantas sessões. Nos registos (`ai.redactor_output`), o redator devolveu `parcial` com `calculado`. Na semana até 12/12, nos turnos com a descrição, `parcial` foi perto de 1 em 6 (amostra dos registos: 20 `resposta`, 20 `nao_sei`, 10 `parcial`, 10 `resposta` sem facto).

**Classe:** `parcial` diz que os factos respondem a uma parte da pergunta, mas não a que parte. Com os factos da clínica a chave basta, porque cada uma é estreita: em «qual o nome de vocês e quem é a dona?», `nome` responde a uma parte que se vê. A descrição é um bloco largo, e o modelo usa `parcial` quando tem algo relacionado para dizer. Enquanto o modelo escrevia, a prosa enquadrava essa parte; desde a §5.14 o código envia a descrição inteira, que não responde. **Camada:** o contrato entre o redator e o código no caminho da descrição (`redactorVerdictOnFacts`).

**Correção (B):** com a descrição (`calculado`), só há duas saídas. `resposta` com `calculado` → a descrição do cadastro. Tudo o resto, `parcial` incluído → a frase de falta da DEC-241, com o alerta à equipe, sem pausar. O prompt diz o mesmo: a descrição responde a tudo o que a cliente perguntou (`resposta`) ou o tipo é `nao_sei`. O `parcial` mantém-se com os factos da clínica (§5.15 e §5.16).

**Opção não escolhida (A):** o redator diria, por parte da pergunta, que facto a responde, e o código escreveria só as partes respondidas. Guarda as respostas a meias, mas muda mais o contrato e continua a depender de o modelo ligar bem cada parte ao facto; só a medição com o modelo real a provaria.

**Prova:** a matriz da §5.14 em `intent-llm-apply.test.ts` (4 perguntas × 6 decisões × 3 redações) passa a esperar a frase de falta, sem a descrição e sem a frase do resto, em `parcial` com `calculado`; o teste da DEC-273 neste caminho passa a esperar a falta e o alerta. A decisão sai do código, para qualquer pergunta, sem ler a prosa.

**Com franqueza:**
- **Perde-se a meia resposta pela descrição.** «Tira cravo? e dói?» já não recebe a descrição com «o resto…»: recebe a frase de falta, e a equipe responde às duas.
- **O que fica com o modelo:** dizer `resposta` quando a descrição não responde continua possível (o limite da §5.16, um facto verdadeiro e inútil). O prompt pede `nao_sei` nesse caso; só a medição diz com que frequência falha.

### 5.19 O pedido de agenda com dia ou hora perdia o expediente (12/12/2026)

Achado do laboratório de 11/12/2026: «Se eu sair do trabalho às 18h30 numa sexta, ainda consigo ser atendida aí?» recebeu só «Para agendar, toque em «Abrir agenda»…», sem dizer que a clínica fecha às 19h. **Proposto** (correção no PR #1194).

- **Classe:** o turno vai para a agenda (léxico ou etiqueta `agendar`) e a cliente nomeia um dia ou uma hora. O expediente desse dia e o lugar da hora pedida são factos do cadastro, mas só saíam quando a frase casava com a lista de perguntas de expediente (`isOpeningHoursFaqAsk`). Com outras palavras, ou com a etiqueta do classificador, ficava só o botão. **Camada:** o handler da rota de agenda (`handleLinkRoute`), comum ao léxico e ao classificador (DEC-239), e a resposta de expediente (`opening-hours-reply.ts`).
- **Correção:** `buildNamedDayTimeHoursReply` usa o leitor de datas e horas que já existe (`parseTemporal`) em vez de uma lista de frases. Com dia nomeado, sai o expediente desse dia (ou «fechado» e a próxima abertura). Com uma hora, sai também onde ela cai, só quando cai fora: «Às 18h30 já estamos fechados.», «Às 7h ainda não abrimos.», «Às 12h30 não atendemos.» (intervalo) ou, sem dia, «… não atendemos em nenhum dia.». Dentro do expediente não se afirma vaga: as vagas são da agenda, e o botão segue na mesma bolha. A resposta de expediente pelo léxico ganha a mesma frase da hora.
- **Prova:** matriz em `intent-llm-apply.test.ts` com a etiqueta `agendar`. Seis paráfrases com dia e hora (fora do expediente, no intervalo, em dia fechado, dentro do expediente, hora sem dia) e um controlo sem dia nem hora, que continua só com o botão. O código antigo falha as seis. Os casos L1 GU-01 e GU-04 recusavam qualquer «HH:MM» para provar que o chat não oferece horários; com dia nomeado sai agora o intervalo do expediente («09:00–12:00»), que é facto e não oferta (o TRE-77 já o enviava). A verificação passou a recusar só a hora solta.
- **Com franqueza:** a classe fecha para dia e hora que o `parseTemporal` lê. Uma hora escrita de forma que ele não lê («depois do expediente», «à noitinha») continua sem a frase. «Às 7» sem manhã ou tarde é ambíguo e não gera frase. Se a pergunta chega com a etiqueta `faq_catalog` em vez de `agendar`, segue o caminho do catálogo, que ainda exige a lista de perguntas de expediente; não foi medido no modelo real.

### 5.20 Laboratório de 12/12/2026 (staging, commit a1806868)

Sete turnos na clínica demo, cada um com uma cliente fictícia nova, depois do deploy do ramo do PR #1194.

| Turno | Resposta | Leitura |
|---|---|---|
| «Vocês têm estacionamento? E aceitam cartão?» | «Não tenho esse detalhe no cadastro; a equipe confirma.» | Certo: a demo não cadastra nenhum dos dois (DEC-241). |
| «Tem desconto se eu fizer o pacote de drenagem?» | Frase de falta de detalhe com «Abrir agenda» | Certo no texto; não há desconto cadastrado. |
| «consegue ver pra mim se a Conceição tem experiência com pele negra?» | Frase de falta de detalhe, sem botão | Certo (DEC-279, §5.13). |
| «vocês têm massagem?» | «Sim, fazemos massagem.» com «Abrir agenda» | Certo (§5.11). |
| «Como funciona a reserva com sinal? Queria entender antes de decidir.» | Frase de falta de detalhe + «Para agendar, toque em «Abrir agenda»…» | **Errado:** a demo tem a política do sinal cadastrada. Ver abaixo. |
| «Se eu sair do trabalho às 18h30 numa sexta, ainda consigo ser atendida aí?» | Expediente de sexta (09:00–19:00) com «Abrir agenda» | Certo: 18h30 cai dentro do expediente, por isso não sai a frase da hora (§5.19). |
| «Vocês trabalham com quais marcas de produto na limpeza de pele?» | Frase de falta de detalhe com «Abrir agenda» | Certo: a descrição crua já não sai (§5.4, §5.5, §5.18). |

Nenhum turno ofereceu passos da marcação no chat (§5.17).

**Defeito encontrado:** a pergunta sobre como funciona a reserva ou o sinal não chegava às regras (DEC-210, `handlePolicyQuestion`). Reproduzido localmente com o texto do sinal gravado:

- «Como funciona a reserva com sinal?…», «Como funciona a reserva?» e «Preciso pagar sinal para reservar?» eram decididas pela regra de palavras `ordem.link.agendar.verbo` (tipo `decide`), com ou sem classificador: ia o link de agenda, às vezes com a frase de falta de detalhe à frente.
- «O sinal da reserva é devolvido se eu desistir?» encerrava a conversa pela palavra «desistir» (`ordem.despedida`).
- «Como funciona o sinal?» sem classificador sai pelo catálogo com a frase de falta de detalhe; com classificador já ia ao modelo.

**Classe:** pergunta sobre as regras da reserva e do sinal decidida pelas palavras antes do classificador, como pedido de marcar ou como despedida. **Camada:** duas regras de `decide` sem prova a 100 % no corpus (ADR-0019 §3.1): o verbo de marcar numa pergunta e a despedida por palavra numa pergunta. É a mesma classe que a §5.6 fechou para remarcar e cancelar (`ordem.inicio.pergunta`). **Proposto** (correção no PR #1194):

- **Verbo de marcar em pergunta passa a pista:** `ordem.link.agendar.pergunta` (pergunta ou condição, `isQuestionForm`, o mesmo critério da `ordem.inicio.pergunta`). Com classificador, o turno vai a ele: `politica` responde as regras cadastradas, `agendar` envia o mesmo link. O verbo fora de pergunta continua a decidir.
- **Despedida por palavra respeita o veto da DEC-277(4):** um turno com «?» nunca é despedida, agora também pelo léxico (`farewellVetoedByQuestion`, o mesmo veto da etiqueta e do `tipo`).
- **Prova:** 9 amostras novas no corpus da ordem completa (7 perguntas sobre a reserva ou o sinal, 2 pedidos em forma de pergunta); todos os pontos `decide` voltam a 100 %, e a pista nova mede 34 amostras (27 pedidos, 7 perguntas de regras). Em `intent-llm-apply.test.ts`, as 7 perguntas cedem ao classificador e a etiqueta `politica` responde o sinal; os 2 pedidos com `agendar` recebem o link; sem classificador, a pergunta com «desistir» não encerra. O código antigo falha os 10.
- **Com franqueza:** sem classificador (produção até D5) a pista decide como antes: as perguntas sobre a reserva continuam a receber o link e «Como funciona o sinal?» a frase de falta de detalhe. Só o veto da despedida muda a produção. Os 27 pedidos em forma de pergunta passam a custar uma chamada ao classificador em staging. A resposta de `politica` só traz o sinal com o sinal ligado (`signal_enabled`); a configuração do laboratório mostra o texto do sinal mas não se ele está ligado na demo, por isso o próximo laboratório confirma o texto que sai.

**Laboratório da correção (12/12/2026, staging com o commit e14a54a0).** Dois deploys anteriores do ramo saíram «superseded» (o workflow saltou a publicação porque outro deploy estava na fila): o laboratório que correu sobre eles não mediu esta correção e não conta.

| Turno | Etiqueta | Resposta |
|---|---|---|
| «Como funciona a reserva com sinal? Queria entender antes de decidir.» | `politica` | «Não tenho esse detalhe no cadastro; a equipe confirma.», sem link |
| «Preciso pagar sinal para reservar?» | `faq_clinic` | «Cancelamento: Para reservar, pague o sinal de R$ 50,00 por Pix…» |
| «O sinal da reserva é devolvido se eu desistir?» | `politica` | Frase de falta de detalhe; a conversa continua aberta |
| «Posso marcar uma limpeza de pele para sexta?» | `agendar` | Expediente de sexta e «Abrir agenda» |
| «Como funciona o sinal?» | `politica` | Frase de falta de detalhe |

A classe desta secção fecha em staging: nenhuma pergunta sobre as regras recebeu o link nem a despedida, e o pedido em forma de pergunta recebeu o link pela etiqueta `agendar`.

**Defeito encontrado (Em aberto, anterior a este PR):** o mesmo facto, o texto do sinal, é lido com duas regras. A resposta de `politica` (`buildCancellationPolicyReply`) só usa o texto com o sinal ligado, como manda a DEC-210 (parte A «só com o sinal ligado»). O contexto das outras respostas (`schedule-context.ts`, que alimenta `faq_clinic` e o redator) usa `effectiveSignalCancellationPolicy`, que devolve o texto gravado mesmo com o sinal desligado. Na demo o texto está gravado e, pelas respostas de `politica`, o sinal está desligado (inferido; a configuração do laboratório não mostra `signal_enabled`). Resultado: perguntas da mesma classe recebem «pague o sinal de R$ 50,00» ou «não tenho esse detalhe» conforme a etiqueta. **Classe:** um facto do cadastro com duas fontes. **Camada:** a leitura do texto do sinal fora da resposta de `politica`. **Proposto** (correção no PR #1194):

- **Correção:** a regra da DEC-210 passa para dentro de `effectiveSignalCancellationPolicy` (`src/clinic/pix/signal-settings.ts`): com o sinal desligado devolve vazio, mesmo com texto gravado. A resposta de `politica` deixa de ter a sua própria verificação e lê a mesma função; o contexto do redator, o facto `cancelamento` escrito pelo código (§5.15) e a FAQ seguem a mesma regra. A cobrança Pix não muda: só lê o texto quando cobra, ou seja, com o sinal ligado.
- **Prova:** matriz em `intent-llm-apply.test.ts`, sinal ligado e desligado × etiquetas `politica` e `faq_clinic` (pelo redator, com o facto `cancelamento`) × 3 paráfrases. Verifica o que a cliente lê e o que o modelo recebe (snapshot do job). O código antigo falha os 6 casos com o sinal desligado, incluindo os de `politica`: a resposta escondia o texto, mas o modelo recebia-o.
- **Com franqueza:** não decide o que dizer a quem pergunta pelo sinal numa clínica que não o cobra. Hoje sai a frase de falta de detalhe com alerta à equipe (DEC-241), não «não cobramos sinal»: afirmar a ausência seria um facto novo, que fica para o Paulo.

**Resposta à clínica sem sinal (DEC-291, Confirmado pelo Paulo a 12/12/2026):** a ressalva acima fica decidida. Com o sinal desligado, a pergunta pelo sinal ouve «Não pedimos sinal para marcar.», sem alerta, pelos dois caminhos:

- **Correção:** `cancellationPolicyReplyParts` (`policy-reply.ts`) põe essa frase no lugar do texto do sinal e diz se ela sai sozinha. Sem regras gerais, a resposta de `politica` junta a frase da parte em falta e abre o alerta sem pausar (DEC-273), porque quem perguntou por cancelar fica sem resposta. O léxico `sensivel.politica` só decide com regras cadastradas, como antes. O redator recebe o facto fechado `sinal` só com o sinal desligado (`exception-prompt.ts`), e o código escreve-o com a mesma frase (`fact-reply.ts`). O facto `cancelamento` não leva a frase, para que uma pergunta de cancelar não seja respondida com o sinal.
- **Prova:** a matriz de cima passa a exigir, com o sinal desligado, «Não pedimos sinal para marcar.» nas 6 combinações de etiqueta e paráfrase (antes só exigia a ausência do texto do sinal). Mais 2 testes da resposta de `politica`: só a frase com a marca de parcial, e a frase junto das regras gerais.
- **Com franqueza:** a classe é «o mesmo facto dito de duas maneiras conforme a etiqueta», e fecha pelas duas saídas que existem. A frase em si é texto fixo, não classe. A mesma decisão troca a frase da falta de facto para «Não tenho essa informação aqui; a equipe confirma com você.».
- **Laboratório em staging (a60df4a5, 22:28 UTC):** com o sinal da clínica demo ligado, «Como funciona o sinal?» e «Tem que deixar algum valor adiantado pra marcar?» receberam o texto do sinal pela etiqueta `politica`. «Preciso pagar sinal para reservar?» foi para `faq_clinic`, e o redator recebeu o facto `cancelamento`, mas o provedor devolveu `rate_limit` e saiu a frase da DEC-107. A medição do classificador com o modelo real (corrida 49034095679, na mesma hora) também ficou inválida: 94 das 152 chamadas deram `rate_limit`. As duas voltam a correr.
- **Laboratório em staging (123ff4a8, 22:55 UTC):** com o sinal da clínica demo ligado, «Preciso pagar sinal para reservar?» (pelo redator) e «Tem que deixar algum valor adiantado pra marcar?» (pela etiqueta `politica`) receberam o mesmo texto do sinal. «Vocês têm estacionamento?» recebeu a frase nova da falta de facto. O caminho com o sinal desligado não corre no laboratório, que não tem ferramenta para desligar o sinal; fica provado só pela matriz. **Defeito encontrado (Em aberto, de §5.15):** pelo redator, o texto sai com o rótulo interno do facto à frente («Cancelamento: Para reservar, pague o sinal…»). A nova medição do classificador (corrida 49035299483) voltou a ficar inválida: 92 das 152 chamadas deram `rate_limit`.

**Rótulo do facto à frente do texto (corrigido):** o defeito acima tinha a classe «o rótulo que o modelo lê para escolher o facto chega à cliente», na camada que escreve os factos citados (`clinicFactsPlan`, `fact-reply.ts`). Só `remarcacao` e `cancelamento` levavam o rótulo; os outros factos já saíam como frase.

- **Correção (Proposto):** o texto das regras é da clínica e está escrito para a cliente, por isso sai como está. Com os dois factos citados, usa a mesma junção da resposta de `politica` (`joinPolicyParts`), e as duas etiquetas passam a dizer o mesmo.
- **Prova:** `fact-reply.test.ts` corre todos os 128 subconjuntos das chaves que o código escreve, com o sinal ligado e desligado. Exige que nenhum parágrafo comece por um rótulo das linhas de facto que o modelo recebe (tirados de `buildExceptionFacts`, não de uma lista à mão) e que o texto da clínica saia inteiro. O código antigo falha os 3 testes.
- **Com franqueza:** cobre a classe nesta camada. Se uma chave nova de facto for escrita com rótulo, o teste apanha-a, porque os rótulos vêm do próprio prompt.

**Laboratório do rótulo (72afefaa, 23:10 UTC) e facto oferecido sem ser enviado:** «dá pra remarcar se eu precisar?», «E se eu precisar desmarcar ou mudar o dia, como funciona?» e «Tem que deixar algum valor adiantado pra marcar?» receberam as regras sem rótulo. «Preciso pagar sinal para reservar?» foi para `faq_clinic`. A resposta do redator foi recusada com `invalid_types` e saiu a frase da DEC-107.

- **Classe e camada:** o enum de `fatos_usados` na ferramenta do redator era fixo (`EXCEPTION_FACT_KEYS`) e oferecia chaves que o pedido não levava. O código recusa, com razão, um facto citado que não enviou, e a resposta inteira perdia-se. A DEC-291 tornou isto mais frequente: com o sinal ligado, a chave `sinal` é oferecida mas não enviada, e a pergunta pelo sinal cita-a. A classe é anterior, porque `remarcacao`, `expediente`, `cancelamento` e `calculado` também podem faltar no pedido.
- **Correção (Proposto):** `redactToolRequest` (`exception-prompt.ts`) monta a ferramenta de cada pedido com o enum das chaves enviadas. É usada no DO (`exception-reply.ts`) e na fila (`llm-queue-consumer.ts`). A recusa em `guardRedactorOutput` fica como segunda barreira.
- **Prova:** `redact-tool.test.ts` corre 96 combinações do cadastro (sinal ligado, desligado e sem campo; regras; expediente; mapa; facto calculado) e exige que o enum seja exactamente o conjunto enviado. `gateway-body-m6.test.ts` confere o mesmo no corpo real enviado ao gateway pelo DO. O código antigo oferecia 8 chaves com 5 enviadas e falha.
- **Com franqueza:** a fila usa a mesma expressão, mas não tem teste de corpo próprio. A ferramenta deixa de ser igual em todos os pedidos, e a cache do prompt passa a ter uma entrada por conjunto de factos; na prática são poucas por clínica, porque o cadastro muda pouco. Não verifiquei o que o modelo citou: o registo da recusa não guarda os factos citados, e a causa vem do enum e dos factos enviados («nome, localizacao, agora, expediente, cancelamento»).

**Merge do main (12/12/2026, noite):** o main trouxe em paralelo a mesma família de correções (#1251, #1254). O texto do sinal parte-se em factos com o seu rótulo (`sinal`, `remarcacao`, `cancelamento`, `regras`, em `src/ai/clinic-policy-facts.ts`), e a regra «só com o sinal ligado» vive em `signalPolicyInForce`. Ficou o desenho do main:

- A minha mudança em `effectiveSignalCancellationPolicy` saiu, porque a proposta de um serviço com sinal continua a ler essa função.
- A remoção do rótulo saiu, porque o main escreve à cliente o rótulo do que cada parte diz («Sinal:», «Regras gerais da clínica:»), não «Cancelamento:» sobre tudo. A classe do rótulo enganador fica fechada pelo #1251. O teste `fact-reply.test.ts` saiu com ela.
- A DEC-291 entra como o facto `sinal` com o sinal desligado, em `clinicPolicyFacts`. A resposta de `politica` usa `signalPolicyInForce` com a frase «sem sinal».
- A ferramenta por pedido (`redactToolRequest`) fica, e cobre também as chaves novas do main.
- Os testes do main que esperavam «nenhum facto do sinal» com o sinal desligado passam a esperar a frase da DEC-291, que é posterior. O texto antigo continua sem chegar.

**Laboratório depois do merge (589d1832, versão e8e416ae, 00:00 UTC de 13/12):** com o sinal da clínica demo ligado, «Preciso pagar sinal para reservar?» (etiqueta `politica`), «dá pra remarcar se eu precisar?» e «Tem que deixar algum valor adiantado pra marcar?» receberam o mesmo texto do sinal. «Vocês têm estacionamento?» recebeu a frase nova da falta de facto. Não houve recusa nem frase da DEC-107. O caminho do redator com a chave `sinal` não voltou a ser escolhido neste turno, por isso a ferramenta por pedido continua provada só nos testes. O caminho com o sinal desligado também, porque o laboratório não desliga o sinal.

**Medição do classificador com o modelo real (corrida 49043361958, 07ef2883, 13/12/2026):** as duas corridas anteriores (49034095679 e 49035299483) saíram antes do código do #1258 chegar ao ramo, que espera e tenta de novo no limite do provedor e põe o que continua a falhar numa lista «não medidas». Com esse código: 169 frases sem decisão do léxico, 0 saídas inválidas, 0 não medidas, custo cerca de US$ 0,012.

- **Resultado:** recall de agenda 99%; informação tratada como agenda 0/174 (0/146 das que chegaram ao modelo). `team` e `price` 100% de recall, `humano` 100%, `faq_clinic` 95%, `agendar`, `remarcar` e `misto` 100% de recall.
- **O que a medição não prova:** a matriz junta o léxico e o modelo, mas o léxico decide primeiro, como em produção sem classificador. As 13 perguntas de `politica` que saem como `agendar` e as 11 de `faq_catalog` são decisões do léxico, que com o classificador ligado cedem (ADR-0019, pistas). Esse caminho, léxico a ceder, só o teste de turnos e o laboratório o medem. Muitas das 46 divergências do modelo são frases de informação que o corpus antigo rotula `nenhum` e o modelo rotula bem (`price`, `faq_catalog`): são convenção do corpus, não erro.
- **Para a decisão do classificador em produção (decisão 2):** a medição que faltava existe e não mostra informação tratada como agenda. Continua **Em aberto** para o Paulo ligá-lo com o piloto.

**Laboratório com o sinal desligado (8c3e633e, versão 7f1ad4d2, 00:35 UTC de 13/12, com `lab_config_signal`):** a demo sem sinal e sem regras gerais. «Tem que deixar algum valor adiantado pra marcar?», «Preciso pagar sinal para reservar?» e «Como funciona o sinal?» receberam «Não pedimos sinal para marcar.» e a frase da parte em falta, sem alerta de pausa. O sinal voltou a ligar no fim, com o mesmo valor e as mesmas regras.

- **Defeito encontrado (Em aberto, desta DEC-291):** «dá pra remarcar se eu precisar?» recebeu a mesma resposta, que começa por «Não pedimos sinal para marcar.». A frase não responde à pergunta, e a cliente pode entender que remarcar também não tem regras. Classe e camada: a etiqueta `politica` junta sinal, remarcar e cancelar, e o handler (`handlePolicyQuestion`, `cancellationPolicyReplyParts`) não sabe de qual das três a cliente perguntou. A correção não é uma palavra a ler na frase (DEC-244): é a etiqueta distinguir a pergunta pelo sinal das de remarcar e cancelar, ou o handler dizer «sem sinal» só quando a pergunta é sobre o sinal. Fica **Em aberto** para o Paulo escolher; até lá a frase sai antes das regras gerais, como a DEC-291 manda.
- **O que o laboratório não viu:** as quatro perguntas foram pela etiqueta `politica`. O caminho do redator com o facto `sinal` e a ferramenta por pedido continuam provados só pelos testes.

**Etiqueta `sinal` à parte de `politica` (DEC-293, 94d4c24e, versão 833a4bc0):** o defeito do laboratório anterior («dá pra remarcar se eu precisar?» ouvia «Não pedimos sinal para marcar.») vinha de uma etiqueta que juntava assuntos com respostas diferentes. A correção é da classe: `sinal` responde só pelo sinal, `politica` só pelas regras de remarcar e cancelar, e com o sinal desligado `politica` nunca diz «sem sinal».

- **Medição com o modelo real (corrida 49047628799):** 0 saídas inválidas, 0 não medidas; `sinal` 24 de 24 e `politica` 21 de 21, sem troca entre as duas; informação tratada como agenda 0/193.
- **Laboratório com o sinal desligado:** «Tem que deixar algum valor adiantado pra marcar?» e «Vocês pedem sinal?» → «Não pedimos sinal para marcar.», sem alerta; «dá pra remarcar se eu precisar?» e «Se eu cancelar em cima da hora, o que acontece?» → «Não tenho essa informação aqui; a equipe confirma com você.». Com o sinal ligado, a pergunta do sinal deu o texto do sinal; a de remarcar deu o mesmo texto completo (DEC-210 junta as partes).
- **Em aberto:** o léxico (`sensivel.politica`) ainda decide pelo verbo; sem classificador, em produção, as duas classes não se separam. O caminho do redator com o facto `sinal` continua provado só por testes.

**Lacunas da DEC-293 e perguntas com duas partes (DEC-294, aead3acf, versão 48d06fea, 13/12/2026):**

- **Léxico em produção (sem classificador):** propriedade sobre as 47 amostras `sinal` e `politica` × sinal ligado/desligado × com/sem regras gerais. O léxico decide 7, todas de regras e todas certas; nenhuma do sinal. Fechada sem mudar código; o teste falha se o léxico passar a apanhar o sinal.
- **Redator com o facto `sinal` (produção sem classificador), modelo real** (`eval-intent.yml`, passo novo): primeira corrida 91/94 (duas recusas `privileged_content` em «como pago o sinal»: a prosa dizia «chave Pix» e a recusa bloqueava o envelope num caminho em que a prosa não sai). Depois da correção (só o envelope se confere onde o código escreve a mensagem, §5.16), corrida 49052403181: **94/94**, 0 não medidas.
- **Classificador:** `misto` exige pedir vaga; duas perguntas de informação são `faq_clinic`. Corrida 49052403181: `sinal` 26/26, `politica` 21/21, `misto` 12/12, `faq_clinic` 22/24.
- **FAQ publicada com duas perguntas (classe e camada):** a resposta publicada vai ao redator como facto `calculado` inteiro e `parcial` vale para ela. A primeira corrida no laboratório ainda dava «Não tenho essa informação» (modelo a dizer `nao_sei` por ler a entrada como descrição), corrigida com o rótulo «Resposta publicada pela clínica» e uma linha no prompt. A segunda ficou por reproduzir com o texto real do laboratório (sinal + remarcar + cancelar em três parágrafos, medição `redactor-two-part`): 19/21, e os dois erros eram `parcial` citando o facto `sinal` em vez de `calculado`. **Classe:** duas chaves com o mesmo conteúdo, e o código só aceitava uma; a escolha do modelo decidia se a resposta se perdia. **Camada:** a lista de factos do pedido. **Correção da classe** (`buildExceptionFacts`): o facto da clínica cujo texto já está inteiro na resposta publicada não vai à parte, por isso só há `calculado` para citar; propriedade testada (sinal e remarcação saem, expediente fica; uma descrição de serviço não esconde nenhum facto). Corrida 49109855822: duas partes 21/21, uma parte 12/12, sinal e regras 94/94, 0 inválidas. Laboratório (versão ff9099fe): «Aceitam cartão no dia? E precisa pagar sinal antes?» e «Posso levar minha filha? E o sinal é quanto?» → texto do sinal e «O resto não tenho aqui; a equipe confirma com você.».
- **Em aberto (não tratado):** erros do classificador «Vocês parcelam? E se eu precisar remarcar, como fica?» → `misto`, «Precisa de cartão pra agendar?» → `sinal`; a pergunta sobre devolver o sinal ao cancelar, com regras que não falam de devolução, fica sem resposta (a frase de falta é honesta; o juiz da medição era estrito).

### 5.21 A FAQ da clínica redigida segundo a conversa (12/12/2026, DEC-295)

Pedido do Paulo: «quero considerar uma mudança na utilização do knowledgebase da clínica […] para não saírem respostas genéricas»; aprovou a opção (A) da [DEC-295](../product/decisions.md) («aprovo a opção A, pode implementar»). **Confirmado** o desenho; ligado **só em staging** (`FAQ_FRAMING_ENABLED`). Produção espera os pontos (3) e (4) da DEC-295.

- **Classe e camada (DEC-244):** a resposta da FAQ não respondia ao que a cliente disse (ponto 7 do §1): a entrada saía inteira e igual para «tem estacionamento?» e para «tem estacionamento perto? vou de carro». A camada é a mesma da §5.14: quem escreve a resposta. A classe que não se pode abrir ao corrigir é a do §1(3): o modelo afirmar um facto que ninguém confere.
- **Correção:** o handler do catálogo marca o plano com a entrada (`faqEntry`). Com a variável ligada, o turno não envia logo: vai ao Worker num job da fila com a entrada dividida em unidades (`faqUnits`; uma frase que começa por ressalva ou retoma cola-se à anterior). O modelo responde por ferramenta forçada (`enquadrar_resposta`) só com os números das unidades e uma abertura; não recebe o contexto da clínica (DEC-120), só a pergunta cercada e a entrada. O DO escreve: abertura validada mais as unidades copiadas da entrada, na ordem dela (`composeFaqFraming`). A abertura é recusada com número que a cliente não escreveu (cada sequência de algarismos tem de estar na pergunta; Paulo, 13/12/2026), moeda, link, pergunta, várias frases, palavra de polaridade ou existência, ou palavra de conteúdo que não esteja na pergunta nem na entrada. Qualquer recusa, falha do provedor, da fila, do lease ou o teto diário → a entrada inteira, pelo mesmo handler e com os mesmos botões do modo A, sem a frase DEC-107 e sem alerta. Os dois caminhos chegam ao mesmo sítio: o léxico (produção, sem classificador) cria o job; a etiqueta `faq_clinic` (staging) reabre o job com a entrada (`faq_framing`, como o `open_reply` da §5.2).
- **Prova:** `faq-framing.test.ts`: os cortes em unidades, 17 aberturas hostis (sim, claro, infelizmente, grátis, aceitamos, sempre, pode, número, valor, link, valet, shopping, pergunta, duas frases, duas linhas, comprida) e uma propriedade sobre 2000 saídas aleatórias: o que sai é a entrada inteira ou unidades dela, palavra por palavra, com uma abertura que passa a regra. Mais seis casos de números: o da cliente passa; outro número, um maior que o contém, um a mais, um da entrada e um valor da cliente com «R$» são recusados. `faq-framing-apply.test.ts`: cinco paráfrases de duas entradas vão ao enquadramento pelo léxico e saem com unidades da entrada; seis saídas hostis ou inválidas, a falha do provedor, a saída ilegível e a falha da fila dão a entrada inteira, sem DEC-107; desligada, sai a entrada sem job; a etiqueta `faq_clinic` reabre o job e o enquadramento escreve. `llm-queue-consumer.test.ts`: uma só chamada, sem classificador nem redator.
- **Com franqueza:**
  - **O que é da classe e o que é regra:** que nada fora da entrada sai como facto é da classe (as unidades são copiadas, não escritas). A abertura fecha-se por uma lista de polaridade e por exigir que as palavras de conteúdo venham da pergunta ou da entrada; uma palavra nova recusa, mas uma abertura feita de palavras conhecidas pode ainda soar a afirmação («Sobre a vaga na rua:» antes de uma entrada que diz que há vagas na rua é eco, não invenção). As listas são parte da regra, não remédio por frase; mudam-se com prova.
  - **Omissão:** o modelo pode deixar de fora uma unidade que importava. Ressalvas e retomas ficam coladas à frase anterior, mas uma entrada com duas frases independentes pode sair só com uma. Medir no laboratório.
  - **Mais recusas do que precisa:** a regra das palavras novas recusa aberturas inofensivas («junto», «formas» antes de entrar na lista). A recusa dá a entrada inteira, que é o comportamento de antes.
  - **Custo e latência:** uma chamada ao modelo por resposta da FAQ, mais um a três segundos; conta no teto diário e passa pelo medidor e pelo interruptor da DEC-285.
  - **L1:** o runner L1 corre sem fila, por isso não passa por este caminho; a prova são os testes acima e o laboratório. Em staging, a fila só está ligada para a clínica demo (`LLM_OUT_OF_DO=demo`); as outras clínicas de staging continuam no modo A.
  - **Duas partes no enquadramento (DEC-298, opção A, Paulo 13/12/2026):** o enquadramento devolve `partes`; parte não coberta → frase fixa e alerta sem pausar, e a abertura do modelo não sai. Prova: matriz de aberturas, propriedade com 3000 saídas e teste de aplicação com o alerta. **Com franqueza:** o que fecha a classe é o código (sem abertura não há promessa falsa; sem `partes` válidas vai a entrada inteira); a declaração `coberta` é do modelo e não se confere. Medido com o modelo real a 13/12/2026: parte fora da entrada 36/36 com a frase, coberta ou de uma parte 21/21 sem ela.
- **Fora desta correção:** uma pergunta de FAQ que nomeia um período do dia («vou de carro à noite») não chega à FAQ: o catálogo salta a FAQ quando há período, para o pedido de horário, e o turno vai ao redator. É outra classe, anterior a esta.

## 6. O que este ADR não afirma

- Que a conversa fica mais natural. É a hipótese; só o passo 5 a mede.
- Que o fecho sobre os fatos apanha tudo. Apanha números e nomes do cadastro. Uma afirmação falsa sem número nem nome («é indolor») só é limitada pela regra de presença e pelos vetos; esse resto fica por medir.
- Que os defeitos da secção 1 foram vistos em produção. Foram lidos no código.

## 7. Decisões do Paulo (Em aberto, DEC-267)

1. Aprovar a opção (b) e a revisão da DEC-104 que ela implica.
2. A lista de atos sempre fixos (3.5) e a de atos que podem ser redigidos.
3. Teto de latência e de custo por turno redigido (junto com o ADR-0019 6(4)).
4. Que fatos o redator recebe no atendimento automático: catálogo, explicações, respostas publicadas (DEC-185). Para as respostas publicadas, a [DEC-295](../product/decisions.md) decidiu a opção (A) (Paulo, 12/12/2026): o modelo escolhe as unidades da entrada e escreve uma abertura; o código copia as unidades e valida a abertura (§5.21). Implementada e ligada só em staging; produção espera o teto de custo e latência e a decisão de quando liga.
5. Como se aprova a voz: regras e exemplos em vez de frase a frase.
6. Se a redação só liga em produção depois do classificador (D5).

Os passos 1 a 3 do plano podem começar sem estas decisões, se o Paulo o disser.

### 5.22 `parcial` com facto da clínica: o facto pode não responder à pergunta (13/12/2026, DEC-297)

Laboratório de 13/12/2026: «Vocês têm estacionamento? E aceitam cartão?» recebeu o texto do sinal mais «O resto não tenho aqui; a equipe confirma com você.». Nenhuma das duas partes é sobre o sinal. As perguntas com uma parte só se comportam bem. A causa ficou **confirmada** no mesmo dia pelo `lab_state.llmJobs` (PR #1294): o modelo declarou `parcial` com `fatos_usados: ["sinal"]` e escreveu, na prosa descartada, «não tenho essa informação» sobre o cartão e o sinal só como extra; o código escreve o facto citado inteiro (§5.15) e perde essa ressalva, porque só lê o `tipo`. É a classe que a §5.18 fechou para a descrição do serviço.

A [DEC-297](../product/decisions.md) (Paulo, 13/12/2026) **confirma a opção (B)**: o envelope ganha `partes` (`trecho` da pergunta e `fato` que o responde, ou `null`), e com `parcial` o código só escreve os factos ligados a uma parte cujo trecho existe na pergunta (`factsForPartial`); sem partes que valham, frase de falta com alerta. Revê a DEC-273 só neste ponto; `resposta` não muda. Não se acrescenta filtro por palavras entre a pergunta e o facto (DEC-244).

**`partes` obrigatório (Paulo, 13/12/2026).** O eval do sinal e das regras com o juiz por pergunta (#1323) mostrou `parcial` sem `partes` a perder respostas que o modelo tinha («como pago o sinal»). `partes` passa a obrigatório na ferramenta com qualquer `tipo`. O leitor do envelope fica como estava: sem `partes`, um `parcial` dá a frase de falta. **Com franqueza:** isto fecha só a omissão do campo, e só na medida em que o modelo cumpre o esquema. Os outros erros do mesmo eval (o modelo liga um facto a uma parte que ele não responde, ou diz `null` onde responde) são juízo do modelo, e o código não os confere.

### 5.23 Perguntas de duas partes noutros caminhos (13/12/2026, DEC-298 e DEC-299, Proposto)

Depois da DEC-297 medi o `parcial` com o modelo real: «Aceitam cartão?» já dá a frase de falta e o modelo preenche `partes`. As perguntas de duas partes que tentei não passaram pelo redator e perdem uma parte em silêncio, sem alerta:

- **Enquadramento da FAQ (DEC-298):** «estacionamento? E aceitam cartão?» responde só o estacionamento; «sinal? E estacionamento?» abre a falar do sinal e dá só o estacionamento.
- **Resposta única do sinal (DEC-299):** «Quanto tempo… o Pix do sinal? E aceitam cartão?» recebe o texto do sinal e o cartão some.

É a classe da §5.18, da DEC-294 e da DEC-297: uma parte da pergunta fica sem resposta e sem sinal de que ficou. Nada está decidido; a recomendação do agente é levar estes dois casos ao contrato de `partes` (§5.22), e as opções e a prova exigida estão nas duas DEC.
