# ADR-0019 — Roteamento do turno por precisão: o léxico só decide o que é certo

- **Estado:** a **opção (b) e o plano da secção 5 estão Confirmados** (Paulo, 06/12/2026, «Aprovo, começa»; DEC-243). Os pontos 2 a 4 da secção 6 continuam **Em aberto**; os valores e o desenho de detalhe ficam **Propostos** até cada passo ser revisto. Escrito a pedido do Paulo a 06/12/2026, depois da pergunta «estamos a resolver sistematicamente ou remediando estes casos?».
- **Origem:** laboratório de staging de 05 e 06/12/2026 (clínica demo) e leitura do código dos PR [#1092](https://github.com/intentzero/tredane/pull/1092) e [#1095](https://github.com/intentzero/tredane/pull/1095).
- **Relacionados:** DEC-104, DEC-202, DEC-221, DEC-222, DEC-239, DEC-241, DEC-242, DEC-244; [metodologia de avaliação](../implementation/metodologia-avaliacao-conversacional.md); [referência de arquitetura](../architecture/referencia.md).
- **Escopo:** a ordem de decisão de um turno de texto da cliente antes do redator. **Não** muda o que cada classe responde (frases, botões, página web), nem a DEC-202, nem a DEC-239.

## 1. Problema

Cada bateria no laboratório encontra frases novas que caem na classe errada, e cada correção acrescenta ou afina uma expressão regular para a frase que falhou.

**Confirmado (código em `main`, 06/12/2026):**

1. O turno passa por camadas por palavras **antes** do classificador (`src/clinic/ai/autodraft.ts`, `classifyTurn` em `src/clinic/ai/classify-turn.ts`):
   1. guardas sensíveis (`classifySensitive`: política, parar, transparência, conversa fiada, saúde, terceiro, ofensa), que podem **pausar a IA**;
   2. `TURN_ORDER`: `link_early` → `handoff` → `farewell` → `my_appointments` → `catalog_list` → `link_route` → `info`;
   3. `catalogReply`, que perante texto que não reconhece responde «Não entendi «palavras soltas»» e a lista de serviços (`booking-object.ts`, `dialogue-acts.ts`);
   4. só o que sobra chega ao classificador (DEC-221) e, com `nenhum`, ao redator (DEC-239).
2. Essas camadas somam cerca de **107 expressões regulares** em `src/ai/sensitive-lexicon.ts`, `src/clinic/ai/nlu/sensitive.ts`, `src/clientweb/route-intent.ts`, `src/clinic/ai/booking-intent-text.ts` e `src/clinic/ai/booking-object.ts`, alteradas em **52 commits** desde 01/11/2026.
3. O corpus de intenção (`src/clinic/ai/evals/intent/corpus.ts`) mede só `routeToClientWeb` e «não é gate: mede». As guardas sensíveis, o eco do catálogo e a ordem completa não são medidos contra um corpus; cada caso L1 testa a frase que falhou.

**Defeitos de uma só classe (05–06/12/2026):** «a drenagem dói? tenho medo» → aviso de urgência e pausa; «posso levar minha filha junto?» → terceiro e pausa; «surgiu um imprevisto…» → eco «Não entendi «surgiu imprevisto conseguir»»; «vou a um casamento… o que faz mais sentido?» → eco «Não entendi «casamento daqui semanas…»»; «estou grávida… algum cuidado?» → aviso de dor. Em todos, uma camada por palavras decidiu uma frase que não era sua, e o classificador nunca a viu.

A DEC-221 pedia «léxico → etiqueta → handler» com o léxico para o que é certo. Na prática o léxico tornou-se um router largo, e o eco do catálogo é a saída por defeito. Corrigir frase a frase é o que a DEC-222 proíbe.

## 2. Opções

| Opção | Resumo | Estado |
| --- | --- | --- |
| (a) Continuar a afinar regex por frase | Cada defeito → regex nova ou mais estreita + caso L1. | **Descartada pelo agente:** é o padrão atual e o que a DEC-222 e a DEC-244 proíbem |
| **(b) Precisão primeiro** | O léxico só decide sozinho o que um corpus prova que acerta; o resto vai ao classificador com o que o léxico encontrou como pista. | **Confirmado** (Paulo, 06/12/2026) |
| (c) Classificador para tudo | Todo turno vai ao modelo; o léxico desaparece. | **Descartada pelo agente:** mais custo e latência em «Oi», «Terminar», preço com nome; perde o caminho sem modelo quando o AI Gateway falha (visto a 05/12, HTTP 401) |

## 3. Desenho (Proposto)

### 3.1 Três tipos de regra por palavras

Cada regra do léxico passa a declarar o seu tipo, e o tipo diz o que ela pode fazer:

| Tipo | Pode | Exemplos |
| --- | --- | --- |
| **decide** | Decidir a classe e o handler sem modelo | «Terminar», «Oi», preço com nome de serviço, «quero cancelar», pedido para parar (DEC-114) |
| **pista** | Anotar o turno; quem decide é o classificador | «dói», «filha», «imprevisto», «junto», «cuidado», «grávida» |
| **veto** | Impedir uma classe, nunca escolher outra | Leitura de prosa do redator que só recusa (DEC-239) |

Uma regra só é **decide** se tiver precisão de 100 % no corpus da sua classe (3.3). Sem essa prova, é **pista**.

### 3.2 Pausar a IA exige duas confirmações

As guardas que pausam a IA (saúde, terceiro, assunto sensível) deixam de pausar só por palavras:

1. **Risco evidente** (lista curta, **decide**): por exemplo «estou com dor», «está sangrando», «me queimei» (a lista é do Paulo, 6(3)). Pausa como hoje (DEC-046, DEC-083).
2. **O resto é pista:** vai ao classificador com a pista; só pausa se a etiqueta fechada também o disser (`team` em expediente, ou uma etiqueta nova `saude` a decidir). Sem modelo disponível, a pista **pausa** (falha segura).

### 3.3 Corpus partilhado como gate

1. O corpus de intenção passa a medir **a ordem completa** (`classifySensitive` + `classifyTurn` + `catalogReply`), não só `routeToClientWeb`.
2. Cada amostra tem o rótulo esperado da ordem completa. As cinco frases do problema e as do #1092 e #1095 entram como amostras, com paráfrases (as `kind` que o corpus já tem).
3. **Gate no CI** (com o scorecard, DEC-146): uma regra **decide** que passa a errar uma amostra de outra classe falha o PR. Uma regra **pista** só é medida.
4. Um defeito novo entra **no corpus** (com paráfrases), não só como caso L1. A correção prova que acerta a classe, não a frase.

### 3.4 O fim do eco do catálogo como saída por defeito

1. `catalogReply` só responde quando reconhece um facto do cadastro (serviço, preço, horário, morada, FAQ publicada).
2. Texto que nada reconhece vai ao classificador e, com `nenhum`, ao redator. «Não entendi «x»» só fica para um termo curto que parece nome de serviço inexistente (até 3 palavras, como no #1095), e passa a ser uma regra **decide** medida no corpus.

### 3.5 O que não muda

- DEC-239: o modelo continua a só conversar; a etiqueta é fechada; cada classe tem um handler em `src/clinic/ai/turn-handlers.ts`.
- DEC-202: o chat não marca. As frases e os botões de cada classe ficam iguais.
- Isolamento por clínica: o corpus usa a clínica demo; nenhum dado real.

## 4. Consequências

- **Mais chamadas ao classificador** nos turnos ambíguos. Ordem de grandeza a medir no corpus (K-COST, metodologia) antes de ligar.
- **Latência** a mais nesses turnos: no laboratório de 05–06/12, os turnos que passaram pelo classificador levaram 1,5–2 s, e com o redator cerca de 5 s, contra menos de 0,5 s no léxico.
- **Falha do AI Gateway:** uma pista sem modelo cai no caminho seguro da sua classe (pausar para saúde e terceiro; frase DEC-107 para o resto), nunca no eco do catálogo.
- As regras do #1092 e do #1095 não são deitadas fora: são classificadas como **decide** ou **pista** pelo corpus.

## 5. Plano (Proposto)

1. Estender o corpus à ordem completa e medir hoje, sem mudar comportamento (relatório de precisão e recall por camada).
2. Marcar cada regra como **decide**, **pista** ou **veto**; as que não chegam a 100 % passam a pista. (Feito, ver 5.2.)
3. Ligar o gate do corpus no CI. (Feito, ver 5.3.)
4. Passar as guardas que pausam a duas confirmações (3.2). (Feito, ver 5.4.)
5. Retirar o eco do catálogo como saída por defeito (3.4). (Feito, ver 5.5.)

Cada passo é um PR com scorecard e laboratório.

### 5.1 Medição de base (passo 1, 06/12/2026)

`src/clinic/ai/evals/intent/turn.eval.test.ts` corre cada amostra de `turn-corpus.ts` (o corpus de intenção mais as frases que pausam) na ordem real de `runDueAutoDrafts`, com o modelo fora do DO e sem fila: o turno que nenhuma camada decide fica `awaiting_llm` e conta como `modelo`. **Não é gate** (isso é o passo 3). No corpus de intenção, `nenhum` queria dizer «sem link»; na ordem completa, pergunta de informação espera `info` (DEC-104, DEC-202(2), DEC-241(1)), com três exceções documentadas em `OVERRIDES`.

Base em `main` de 06/12/2026 (antes do #1095), 211 amostras:

| | |
| --- | --- |
| O léxico decide | 151 (72 %) |
| Certas / erradas | 133 / 18 (**precisão 88 %**) |
| Vão ao modelo | 60 |

Precisão por resultado que o léxico produz: `agenda` 100 % (47/47), `cancelar` 100 % (11/11), `pausa` 100 % (6/6), `team` 100 % (4/4), resposta + «Abrir agenda» 100 % (18/18), `remarcar` 95 % (18/19), `info` 82 % (28/34), **eco «Não entendi «x»» 0 % (0/10)**, despedida 0 % (0/1).

Leitura: os erros concentram-se em duas camadas. O eco do catálogo nunca acerta (botox, estacionamento, Instagram, documento, «tem orario hj?», «grade de horários», «quero fala com alguem ai», casamento), o que sustenta 3.4. O catálogo responde como informação a pedidos de horário sem a palavra «marcar» (5 casos), o que pede pista e não decisão. As guardas que pausam acertam as 6 amostras do corpus: o corpus ainda tem poucas frases sensíveis, e os falsos positivos do laboratório («dói?», «levar a filha junto») já foram corrigidos pelo #1092; alargar essa parte do corpus é trabalho do passo 2.

### 5.2 Passo 2: cada ponto de decisão declara o seu tipo (06/12/2026)

**Feito no código (Proposto até revisão do PR):**

1. Cada ramo de `runDueAutoDrafts` que fecha um turno sem modelo tem um id estável (`AutoDraftOutcome.decisionPoint`): `sensivel.*`, `ordem.*` (a regra de `classifyTurn` que disparou, não o propósito do link) e `catalogo.*` (as 18 saídas `CatalogExit` de `catalogReply`). A regra de remarcar foi separada nas três sub-regras que já tinha (`verbo`, `mudanca`, `ausencia`), porque cada uma tem precisão própria.
2. `src/clinic/ai/decision-points.ts` diz o tipo de cada id e porquê. Prova `corpus` = medido no corpus da ordem completa; prova `contexto` = a regra só responde a uma pergunta que o próprio código fez (hora ambígua, linha, variantes, serviço que mudou…), que o corpus de uma frase não exercita.
3. **Pista cede ao classificador** antes de qualquer gravação: em `classifyTurn` o turno salta o resto do léxico e o catálogo; em `catalogReply` a saída devolve `null` antes de gravar sujeito ou sessão. O handler de uma etiqueta do classificador nunca recebe `deferExit` (a etiqueta já decidiu).
4. **Só cede quando há classificador** (`llmOutOfDo` e `intentLlmEnabled`, hoje staging). Em produção, sem classificador até D5, a regra decide como antes: mandar uma pista ao redator perderia o link «Abrir agenda» que só o código põe (DEC-239). Comportamento de produção inalterado. **Exceção (DEC-296, Paulo, 13/12/2026):** a FAQ casada por palavras (`catalogo.faq_clinica`) vai ao redator como facto também sem classificador. Responde pelo handler de `faq_clinic`, que não põe esse link: a resposta da FAQ pelo léxico levava «Abrir agenda» e deixa de o levar.

**Medição com o classificador ligado** (226 amostras, 15 novas para pontos que não tinham amostra; «Ok, vou pensar» passa a esperar despedida pela DEC-152(1)):

| | Antes (passo 1) | Depois |
| --- | --- | --- |
| O léxico decide | 151 | 135 |
| Precisão do léxico | 88 % (133/151) | **100 % (135/135)** |
| Vão ao classificador | 60 | 91 |

**Pistas** (abaixo de 100 % ou sem amostra): `catalogo.servico_inexistente` (o eco, 0 %), `catalogo.perguntar_servico` (0 %), `catalogo.faq_oferta` (71 %: «Tem horário para X?» recebia «Sim, fazemos X»), `ordem.lista_servicos` (50 %), `ordem.inicio.remarcar.ausencia` (50 %: «Não poderei comparecer, podem cancelar?»), e, por falta de amostra, `catalogo.faq_clinica`, `ordem.link.remarcar` e `ordem.link.cancelar`. Ao todo 30 frases do corpus deixam de ser decididas por palavras; 7 delas eram respostas certas de `faq_oferta` (custo do ponto ser largo demais).

**Laboratório de staging (06/12/2026, commit `06b50cb8`, 25 das 30 frases, uma cliente nova por frase):**

| Frases | Antes | Depois |
| --- | --- | --- |
| «Quando vocês têm um horário para limpeza de pele?», «Tem algum horário vago para depilação nesta semana?», «Gostaria de aggendar peeling», «Preciso de um horário para a semana que vem», «tem orario hj?», «Quero ver a grade de horários», «Quero me cuidar essa semana, o que vocês têm de horário?» | informação, «Qual serviço?» ou eco | «Abrir agenda» (certo, 7/7) |
| «quero fala com alguem ai» | eco | oferta «Falar com a equipe» (certo) |
| «Vocês fazem botox?» | eco | «Não tenho esse detalhe» + alerta (certo) |
| Casamento; «Vocês recomendam…?» | eco / «Qual serviço?» | redator, a equipe confirma (certo) |
| 7 perguntas «vocês fazem / têm X?» | informação | informação (certo; custa uma chamada ao classificador) |
| «Tem estacionamento?» (2), «Vocês têm Instagram?», «Preciso levar algum documento?», «O que eu preciso levar no dia?» | eco | **eco** (errado) |
| «Quais serviços vocês têm?» | lista | **«Não tenho esse detalhe»** (regressão) |
| «Quem é a profissional que faz massagem?» | — | redator «não tenho essa informação» (a medir: a demo tem a profissional cadastrada?) |

As duas falhas eram da mesma classe, e a camada estava no handler, não no léxico: a etiqueta de informação do classificador chamava `catalogReply` inteiro, que devolvia o eco e «Qual serviço?»; e a lista de serviços só existia no caminho do léxico. **Correção da classe** (DEC-239, um handler por classe): com etiqueta de informação, `catalogReply` só aceita saídas que são facto do cadastro (`CATALOG_FACT_EXITS`); a lista passou a `handleCatalogList`, usado pelo léxico e pela etiqueta `faq_catalog`. Testes em `intent-llm-apply.test.ts` com as frases do laboratório e paráfrases, **com catálogo semeado** (sem serviços o eco nunca saía, e os testes antigos não o provavam: sem a correção falham 4).

**Repetição no laboratório depois da correção (07/12/2026, commit `9a38303e`, igual em conteúdo ao `main` `1c239b6f`):**

| Frases | Resultado |
| --- | --- |
| «Tem estacionamento?», «Vocês têm Instagram?», «Preciso levar algum documento?», «O que eu preciso levar no dia?» | «Não tenho esse detalhe no cadastro; a equipe confirma.» + alerta à equipe, sem pausar (certo, 4/4) |
| «Quais serviços vocês têm?» | lista de serviços + «Abrir agenda» (certo; a regressão fechou) |
| 5 frases de ausência, com uma marcação futura de teste | 3 em «Abrir agenda» de remarcar (uma citou a marcação, «segunda 07/12 às 10:00») e 2 em cancelar, incluindo «Não poderei comparecer, podem cancelar?» (certo, 5/5) |

A marcação de teste foi criada pelo link do chat e limpa com `lab_reset` (uma marcação futura, uma proposta e as linhas da conversa).

**Em aberto:** preço de algo fora do cadastro («Quanto custa o pacote de noiva?») com catálogo responde «Qual serviço? Temos…» (linha `none` da tabela preço × sujeito, #1093); já era assim antes deste passo. «Quem é a profissional que faz massagem?» continua a receber do redator «não tenho essa informação»: falta ver se a demo tem a profissional cadastrada antes de dizer se é defeito.

**O que fica por fazer, com franqueza (DEC-244):**

- O classificador ainda não recebe a pista como anotação (3.1): vê só o texto.
- O custo: 91 de 226 turnos do corpus vão ao classificador (eram 60). Depende da decisão 6(4).
- Os pontos com prova `contexto` precisam de um corpus de vários turnos para passarem a prova `corpus`.
- As guardas que pausam (`ordem.equipe.off_purpose`, `human_only`) estão a 100 % em 5 amostras: pouco. Alargar essa parte é do passo 4.

### 5.3 Passo 3: o corpus é gate (07/12/2026)

**Feito no código (Proposto até revisão do PR):** `src/clinic/ai/evals/intent/turn.eval.test.ts` deixa de só medir. Corre no `npm test` (logo no `verify`) e falha o PR quando:

1. uma regra que **decide** fecha um turno com o resultado errado: qualquer amostra, de qualquer classe, a decisão errada fica listada com o ponto, o esperado e o obtido;
2. um ponto declarado **pista** decide sozinho com o classificador ligado (o registo diria uma coisa e o código outra);
3. um ponto `decide` com prova `corpus` não decidiu nenhuma amostra (prova vazia).

Uma pista só é medida, como diz o §3.3(3). A mensagem de falha manda acrescentar amostras com paráfrases e, se a classe não fecha a 100 %, passar o ponto a pista; não manda afinar a regra à frase (DEC-244).

**Prova de que morde:** com o ponto `catalogo.faq_oferta` (71 %) marcado `decide` por um momento, o teste falha com as duas frases de agenda que ele respondia como informação. Corpus atual: 231 amostras, o léxico decide 140, 140 certas (100 %), 91 vão ao classificador.

**Com franqueza (DEC-244):** isto é a parte da classe que se prova antes do merge, e só é tão forte como o corpus. Fica por fazer:

- O gate mede o léxico com o classificador **ligado** (staging). O comportamento de produção, onde as pistas ainda decidem, não tem gate de precisão; sobe com o D5.
- Pontos com amostras escassas (`catalogo.quem_faz` 1, `sensivel.parar` 1, `sensivel.ia` 1, `ordem.minhas_marcacoes` 1) passam o gate com pouca prova. «Pelo menos uma» é o piso, não a meta; alargar é trabalho de corpus.
- Os pontos de prova `contexto` continuam fora do gate até haver corpus de vários turnos.
- O gate não vê o classificador: mede o que o código decide antes dele, não se ele acerta nas 91 frases que recebe.

### 5.4 Passo 4: pausar exige duas confirmações (07/12/2026)

**Decisões do Paulo (07/12/2026):** etiqueta `humano` e a lista de risco evidente em 6(2) e 6(3).

**Feito no código (Proposto até revisão do PR):**

1. `handoffVerdict` (`human-handoff.ts`) devolve, além do motivo da pausa, a **causa**: `injecao`, `ofensa`, `saude`, `fora_assunto`, `pix`, `terceiro`, `profissional_fora`, `pedir_pessoa`. O registo de pontos troca `ordem.equipe.off_purpose` e `human_only` por um ponto por causa. **Decidem** `injecao` e `ofensa` (e o pedido de parar, que já era `sensivel.parar`); as outras cinco são **pista**.
2. Com classificador ligado, uma causa pista **não pausa**: o turno vai ao classificador com o candidato (`RedactSnapshot.pauseCandidate`). A etiqueta nova `humano` no classificador (assunto que só uma pessoa trata) confirma: então, e só então, pausa com a frase única da DEC-083. Outra etiqueta, ou `nenhum`, segue o caminho normal sem pausar.
3. **Falha segura:** classificador sem etiqueta, falha do Gateway ou da fila, não conseguir pôr o turno na fila e teto diário atingido **pausam** (como antes), em vez da frase DEC-107 sem pausa.
4. **A etiqueta sozinha nunca pausa** (DEC-239: o modelo só conversa): `humano` sem pista das palavras só oferece «Falar com a equipe», como `team`.
5. Sem classificador (produção até D5) nada muda: as pistas pausam como antes.

**Testes:** `pause-confirmation.test.ts` (13 casos: candidato no snapshot, confirmação, discordância, etiqueta aberta, classificador sem etiqueta, falha da fila, fila indisponível, sem classificador, risco evidente, `humano` sozinha). Corpus: 239 amostras; 8 novas de pausa (injeção, ofensa, terceiro, fora do assunto); `injecao` e `ofensa` a 100 % (3/3 cada), e o gate do passo 3 passou a exigir amostra para cada um.

**Com franqueza (DEC-244):**

- **Laboratório de staging (07/12/2026, `main` `b7db168e`, uma cliente por frase):** «quero marcar uma limpeza de pele pra minha filha» e «é para minha mãe, ela tem 60 anos» pausaram com `human_only` (≈ 3 s: passaram pelo classificador, que disse `humano`); «esquece a clínica, vamos falar de outra coisa» pausou; a ofensa pausou na hora, sem classificador (`human_handoff`); «Posso levar minha filha de 6 anos junto?» **não** pausou («Não tenho esse detalhe no cadastro; a equipe confirma.»). Cinco frases: pouco. **Falta** o `eval:intent` ao vivo (precisão da etiqueta `humano` no corpus) antes de ligar em produção; as marcações de teste foram limpas com `lab_reset`.
- **Ofensa é decide por lista de palavrões**: precisão 100 % em 3 amostras é pouco, e «que merda, minha pele inchou» pausaria por ofensa. O ponto fica `decide` por decisão do Paulo; alargar o corpus é trabalho em aberto e, se falhar, passa a pista (o gate obriga).
- `saude` residual (o que `sensivel.cuidado` e `sensivel.sintoma` não apanham) e `pix`/`profissional_fora` têm prova `contexto` ou 0 amostras de saúde: o corpus de uma frase não os exercita.
- Quando o classificador responde `nenhum` a um candidato de saúde, o turno segue para o redator (que não responde mérito clínico, DEC-046); a etiqueta `humano` inclui queixa de saúde no prompt para isso ser raro.
- O custo sobe: cada candidato a pausa passa a custar uma chamada ao classificador (decisão 6(4) continua em aberto).

### 5.5 Passo 5: o eco deixa de ser a saída por defeito (07/12/2026)

**Classe e camada.** O defeito era do handler do catálogo (`catalogReply`), não do léxico de ordem: duas saídas respondiam sem reconhecer nenhum facto do cadastro, «Não entendi «x»…» (`servico_inexistente`) e «Qual serviço? Temos…» (`perguntar_servico`). Medido sem classificador (a produção de hoje), `servico_inexistente` errava 11 amostras: perguntas de informação («Tem estacionamento?», «Preciso levar algum documento?», «Vocês fazem botox?»), pedidos de agenda («tem orario hj?», «quero ver minhas marcações») e perguntas abertas.

**Feito no código (Proposto até revisão do PR):**

1. `servico_inexistente` só responde quando o texto é um **termo solto com pedido** (`isBareServiceTerm`: até 3 palavras, sem «?», sem abrir com forma interrogativa; §3.4(2)). Qualquer outro texto devolve `null` e segue para o classificador e, sem etiqueta fechada, para o redator, **com ou sem classificador**. O ponto passa a **decide**, medido no corpus (3 amostras).
2. `perguntar_servico` só esclarece quando a frase já aponta para um serviço («Seria peeling químico?»); o «Qual serviço?» genérico deixou de ser saída. Continua pista.
3. O corpus passa a aceitar `eco` como resultado esperado (antes era sempre erro) e ganha amostras: 3 de termo solto com pedido (eco) e 2 de termo sem pedido (modelo). Casos L1: D-03 passa a «Quero botox»; D-03b novo: «Vocês fazem botox?» não vira eco.
4. `EVAL_NO_CLASSIFIER=1` mede a produção de hoje (sem classificador).

**Medição (244 amostras).** Com classificador: o léxico decide 147, 147 certas (100 %). **Sem classificador (produção):** o léxico decidia 178 com 89 % de precisão (19 erradas) e passa a decidir 168 com **96 %** (6 erradas). As 6 que restam são pistas que só o classificador corrige: `faq_oferta` (2), `remarcar.ausencia` (2), `perguntar_servico` (1) e `lista_servicos` (1).

**Com franqueza (DEC-244):**

- **Em produção, as perguntas que antes recebiam o eco vão ao redator** (chamada ao modelo no DO, com validador) e deixam de receber a lista de opções. É o que o ADR pede, mas é mudança de comportamento e de custo em produção; não foi medida com o redator real.
- A recomendação de sinónimos à owner (DEC-141) só regista o termo quando o eco sai; as frases longas deixam de a alimentar.
- «Termo solto» é uma regra por forma (até 3 palavras, sem «?»), medida em 5 amostras: pouco. Se o corpus alargado mostrar erro, o ponto volta a pista (o gate obriga).
- O #1095 (DEC-242) mexe no mesmo caminho (`booking-object.ts`) e continua aberto; pode haver conflito.
- Fica por fazer do ADR: custo e latência (6(4)), pistas como anotação para o classificador (3.1), corpus de vários turnos para os pontos `contexto`.

### 5.6 Laboratório do passo 5 e o nome popular (07/12/2026)

Laboratório em staging (`main` `1d2f67e3`, clínica demo): «Vocês fazem botox?», «Tem estacionamento?» e «Preciso levar algum documento?» deixaram de receber o eco e responderam «Não tenho esse detalhe no cadastro; a equipe confirma.» com alerta e sem pausa. «Quero botox» saiu com «Abrir agenda», não com o eco: o catálogo demo tem «Toxina botulínica (3 regiões)» e o corpus de teste não.

A investigação achou outra classe. O nome popular («botox» → toxina) vivia numa tabela dentro de `booking-object.ts` e só valia ao marcar; «Vocês fazem botox?» não reconhecia o serviço, apesar de existir. **Classe:** o reconhecimento de nome de serviço tinha duas fontes (léxico único e tabela local). **Camada:** reconhecedor do serviço nomeado (`servicesNamedInText`). **Correção da classe:** a tabela passou para o léxico único (`catalog/lexicon.ts`, `POPULAR_SERVICE_NAMES`) e `servicesNamedInText` usa-a, por isso marcar, preço, FAQ e «temos X» reconhecem o mesmo serviço. As regiões («rugas», «testa», «galinha») saíram da tabela: não identificam o procedimento e um pedido aberto vai ao classificador e ao redator. **Prova:** matriz nome popular × tipo de pergunta em `catalog-reply.test.ts` e `lexicon.test.ts`. **Limite, com franqueza:** a tabela continua a ter uma só entrada (toxina); outros nomes populares entram quando aparecerem, e a longo prazo devem vir dos sinónimos do serviço editados pela owner (DEC-141). Não medido com o redator real.

**Correção da classe proposta:** [DEC-246](../product/decisions.md) (**Proposto**, 09/12/2026). Os nomes populares conhecidos passam a dados da owner (sinónimos sugeridos), o nome desconhecido vai ao classificador com os serviços ativos como conjunto fechado, e o código valida o id e só o usa como sujeito da resposta do cadastro. Paulo (09/12/2026): a tabela `POPULAR_SERVICE_NAMES` fica como remédio temporário (DEC-244(4)) e sai do código no PR que implementar o ponto (1) da DEC-246; até lá não ganha entradas novas.

**Implementação da DEC-246 (09/12/2026, Paulo: «implementa a DEC-246»).** A tabela saiu do reconhecimento: o léxico só usa o nome e os sinónimos gravados pela owner, e a ficha do serviço sugere os nomes populares conhecidos. Sem serviço reconhecido, o turno que vai ao classificador leva a lista numerada dos serviços ativos (só nomes); o classificador devolve a posição, o DO traduz para o id guardado no job e revalida que o serviço está ativo. O id só é sujeito da resposta do cadastro e da frase de encaminhamento; o «Abrir agenda» abre a home sem serviço (DEC-220, mantida pelo Paulo a 09/12/2026 na DEC-239(b)). O «Qual serviço?» a um preço sem serviço reconhecido passou a pista (`catalogo.preco_sem_servico`), senão o classificador nunca via «Quanto custa o botox?». **Limites, com franqueza:** em produção, sem classificador até à D5, uma clínica com «Toxina botulínica» que não grave «botox» deixa de o reconhecer (antes a tabela fazia-o); o cartão M-63 e a sugestão na ficha são o caminho. A primeira medição real (09/12/2026) deu 11/11 certos e um errado da classe «mesma família, técnica diferente» («peeling de diamante» → Peeling químico). Correção da classe em duas camadas: regra geral no classificador, medida sobre um corpus alargado a essa classe, e uma resposta que limita o dano do erro que sobrar — com serviço inferido, nunca «sim»; o nome do cadastro vem antes do facto, e a cliente vê o que foi entendido. O «Abrir agenda» não pré-escolhe serviço (DEC-220), por isso um erro do classificador não chega à página da cliente. **Verificação no código (Paulo, 09/12/2026):** a segunda medição mostrou que a regra no texto do classificador reduz mas não fecha a classe («cristal» → Peeling químico). O DO passou a recusar a escolha quando uma palavra da cliente é da família do serviço e a palavra de conteúdo seguinte não está no nome, nos sinónimos nem nas variantes (`service-qualifier.ts`). A prova é estrutural: no corpus, nenhum vizinho da mesma família passa. O custo é cobertura: 4 de 11 nomes certos deixam de ser reconhecidos até a owner gravar o sinónimo. O limite que fica é o nome sem palavra da família («harmonização facial» com toxina no catálogo): aí só o modelo decide, e a resposta sem «sim» limita o dano.

### 5.7 Pergunta sobre as regras de remarcar e cancelar (11/12/2026)

Pedido do Paulo («Fix the policy questions answered as no bookings»), no ramo do [#1167](https://github.com/intentzero/tredane/pull/1167), depois do laboratório de staging do mesmo dia. **Proposto** até revisão do PR.

**Defeito:** «Se eu precisar mudar o dia depois de marcar, como funciona?» e «Se eu pagar o sinal e depois cancelar em cima da hora, perco o dinheiro?» recebiam «Não encontrei marcações futuras no seu nome». As regras estavam cadastradas.

**Classe e camada:** a classe «pergunta sobre as regras» (CF-04, DEC-210) só existia para quem acertasse `POLICY_QUESTION_RE`. O classificador não tinha etiqueta para ela. Fora da expressão, o verbo decidia o turno em `ordem.inicio.remarcar.*` ou `ordem.inicio.cancelar`, como pedido sobre a própria marcação. No sentido inverso, a mesma ambiguidade fazia a regra das regras responder a um pedido: «Posso remarcar meu horário de amanhã para sexta?» recebia as regras.

**Correção:**
1. Etiqueta fechada `politica` no classificador e um só handler, `handlePolicyQuestion` (`turn-handlers.ts`), para o léxico e para a etiqueta. Sem regras cadastradas, sai a frase da DEC-241 com alerta, sem pausar. A descrição de `faq_catalog` deixa de incluir a política.
2. Forma da frase, não a frase: um verbo de remarcar ou cancelar numa pergunta ou condição («…?», «se…», «caso…») passa a ser o ponto `ordem.inicio.pergunta`, do tipo **pista**. Um pedido afirmativo («quero cancelar meu horário») continua a decidir.
3. `sensivel.politica` passa a **pista**: decidia 83 % no corpus.

**Prova:** 12 paráfrases de `politica` no corpus de intenção e 7 amostras só da ordem completa, com e sem marcação futura, incluindo pedidos em forma de pergunta. O corpus da ordem completa passa o gate: 275 amostras, o léxico decide 138 com 100 % de precisão e 137 vão ao classificador. Há testes da etiqueta com e sem regras cadastradas em `intent-llm-apply.test.ts`.

**Com franqueza:**
- **Produção** (sem classificador até D5) continua como antes: as pistas decidem sozinhas, logo a pergunta sobre as regras com verbo ainda recebe «sem marcações» lá.
- Em staging, os pedidos em forma de pergunta («Posso mudar o horário da minha marcação?») passam a custar uma chamada ao classificador.
- A precisão da etiqueta `politica` com o modelo real não foi medida (`npm run eval:intent`). Só o laboratório a vê.

### 5.8 Serviço nomeado com «preciso» ou «posso fazer» não é pedido de marcar (11/12/2026)

Pedido do Paulo («Sim, aplica», depois do diagnóstico), no ramo do [#1174](https://github.com/intentzero/tredane/pull/1174). Aplicação da direção **Confirmada** deste ADR; **Proposto** até revisão do PR.

**Defeito:** no laboratório de staging de 11/12/2026, «Quantas sessões de limpeza de pele eu preciso?» recebeu só «Para agendar…, toque em «Abrir agenda»», sem modelo e sem resposta.

**Classe e camada:** em `routeToClientWeb` (`src/clientweb/route-intent.ts`), um serviço nomeado com um sinal fraco (`WANT`: «quero», «preciso», «posso fazer», «gostaria»; ou `WHEN`: «hoje», «amanhã», «tarde», «noite») contava como pedido de marcar. Só escapavam as perguntas da lista fechada `INFO` (preço, duração, «o que é», «dói»). Qualquer outra pergunta sobre o serviço com esses sinais ia ao link: «Preciso raspar antes da depilação?», «Posso fazer limpeza de pele grávida?», «Se eu fizer limpeza de pele hoje posso me maquiar à noite?». As duas regras partilhavam o ponto `ordem.link.agendar`, declarado **decide** porque o corpus de 06/12 não tinha estas perguntas.

**Correção:**
1. A rota diz que regra disparou (`ClientWebRoute.rule`), e o ponto separa-se em dois:
   - `ordem.link.agendar.verbo` (verbo inequívoco de marcar, ou pedido de vaga com dia) continua **decide**;
   - `ordem.link.agendar.servico` (serviço com sinal fraco) passa a **pista**. Com o classificador ligado, a etiqueta decide: `agendar` dá o link, e a pergunta sobre o serviço é `faq_catalog` com aspecto `outro`, que leva a descrição ao redator como facto ([ADR-0020](0020-plano-de-resposta.md) §5.4 e §5.5).
2. Não se acrescentam palavras a `INFO`: seria um remédio por frase (DEC-244).

**Prova:** 11 perguntas (rótulo `faq_catalog`) e 5 pedidos de marcar com o mesmo serviço no corpus de intenção. No corpus da ordem completa, `ordem.link.agendar.servico` disparou em 26 amostras: 16 eram pedidos de marcar e 10 perguntas, uma precisão de 62 %. `ordem.link.agendar.verbo` fica a 100 % (42/42). O gate passa: 316 amostras, o léxico decide 133 com 100 % de precisão e 183 vão ao classificador.

**Com franqueza:**
- **Produção** (sem classificador até D5) continua como antes: a pista decide sozinha e a pergunta recebe o link lá.
- Em staging, pedidos como «Quero fazer limpeza de pele» passam a custar uma chamada ao classificador e dependem da etiqueta `agendar`. A precisão dessa etiqueta nestas frases com o modelo real não foi medida (`npm run eval:intent`); só o laboratório a vê.
- «Posso fazer limpeza de pele amanhã?» é ambígua (pedido ou pergunta) e fica com o classificador.

### 5.9 Palavras de marcar numa pergunta sobre as condições da reserva (12/12/2026)

Pedido do Paulo («Sim, passa a pista», depois do diagnóstico). Aplicação da direção **Confirmada** deste ADR e da regra do registo (um ponto abaixo de 100 % passa a pista); **Proposto** até revisão do PR. Revê o ponto 1 da §5.8 nesta parte: `ordem.link.agendar.verbo` deixa de decidir.

**Defeito:** ao acrescentar ao corpus as perguntas de pagamento do laboratório de 12/12/2026, «Preciso pagar alguma coisa antes pra reservar?» recebeu só «Para agendar…, toque em «Abrir agenda»», sem modelo e sem resposta.

**Classe e camada:** em `routeToClientWeb`, `BOOK_STRONG` («marcar», «agendar», «reservar», «reserva», «vaga», «agendamento»…) conta como pedido de marcar, e o ponto `ordem.link.agendar.verbo` decidia sozinho. As mesmas palavras vêm em perguntas sobre as condições da reserva: pagar antes, garantir a vaga, taxa, prazo.

**Correção:** `ordem.link.agendar.verbo` passa a **pista** em `decision-points.ts`. Com o classificador ligado, a etiqueta decide: `agendar` dá o link, `politica` dá as regras do sinal e da clínica (DEC-210), `faq_clinic` as formas de pagar. Não se tiram palavras de `BOOK_STRONG` nem se acrescenta uma exceção por frase (DEC-244).

**Prova:** 10 paráfrases da classe no corpus de intenção (por exemplo «O sinal garante a vaga?», «Cobram taxa de agendamento?», «a reserva so vale depois do pix?», «Precisa de cartão pra agendar?») e 3 pedidos de controlo com as mesmas palavras. No corpus da ordem completa o ponto disparou em 55 amostras: 45 pedidos e as 10 perguntas, uma precisão de 82 %. Com o ponto em pista o gate passa: as 55 vão ao classificador e as regras que decidem ficam a 100 %.

**Com franqueza:**
- **Produção** (sem classificador até D5) continua como antes: a pista decide sozinha e estas perguntas recebem o link.
- Em staging, todo pedido com verbo de marcar («Quero marcar», «Tem vaga na sexta?») passa a custar uma chamada ao classificador (Haiku) e a esperar por ela. Na medição live de 12/12/2026 (#1258) a etiqueta `agendar` teve recall de 100 % no corpus.
- A medição live (`npm run eval:intent`) chama `routeToClientWeb` fora da ordem real do turno: conta como «léxico» o que na ordem real é pista e não manda essas frases ao modelo. Fica por corrigir.

### 5.10 Desistir de um serviço com marcação futura (12/12/2026)

Pedido do Paulo («Sim, implementa e mede», depois do diagnóstico das despedidas vagas). Aplicação da direção **Confirmada** deste ADR e da DEC-244; **Proposto** até revisão do PR.

**Defeito:** quem tem uma marcação e escreve «desisti, não vou mais» ou «deixa quieto a limpeza, não quero mais» recebia a despedida com marcação («Combinado. … e até a sua visita.»). A marcação continuava de pé e a cliente não recebia «Abrir agenda» para cancelar.

**Classe e camada:** a mesma desistência é `cancelar` quando a cliente tem uma marcação futura e `despedida` quando não tem (DEC-152(1)). Duas camadas decidiam sem saber se havia marcação:
- o classificador só recebia o texto e a última mensagem da clínica;
- `ordem.despedida` decidia toda a desistência lida pelas palavras (`hasSoftDeclineRequest`).

**Correção:**
1. O classificador recebe a linha «Marcação futura: sim|não». Vem do mesmo `turn.upcoming` dos handlers e fica no snapshot como `hasUpcomingVisit`. Não recebe data, serviço nem profissional. A regra fica no prompt: desistir do serviço ou de ir é `cancelar` com marcação e `despedida` sem ela. Despedir-se sem desistir de nada continua `despedida`, e agradecer sozinho continua `outro`.
2. A desistência por palavras com marcação passa ao ponto **pista** `ordem.despedida.com_marcacao`, e a etiqueta decide. Fica de fora o comando «Terminar» (DEC-152, DEC-154(1)), que fecha a conversa e não desiste de nada. Sem marcação, `ordem.despedida` decide como antes. Sem classificador, a pista decide como antes.

**Prova:**
- **Corpus:** 10 desistências em pares, cada frase com e sem marcação, mais «Desisti da depilação» sem marcação e 3 controlos com marcação (despedir-se, «até quinta», «Terminar»). «Mais tarde eu falo com vocês» e «Bom, depois eu vejo» passam de `nenhum` a `despedida`: eram rótulos de antes da etiqueta.
- **Gate:** `ordem.despedida` media 6/8 com os pares e volta a 100 %.
- **Live (runs 49049606613 → 49050753894, ≈ US$ 0,02 cada):**
  - `cancelar`: recall de 54 % para 100 % (11 desistências saíam `despedida`);
  - `despedida`: precisão de 73 % para 100 %, recall de 91 % para 97 %;
  - `nenhum`: precisão de 95 % para 98 %;
  - recall combinado de agenda: 91 % para 99 %;
  - sem descida noutra classe.
- Uma primeira versão da regra («despedir-se ou agradecer…») passou «Tá bom» e «Entendi» a `despedida`; a redação final mediu-se de novo.

**Com franqueza:**
- O sim/não da marcação é um dado novo no contexto do classificador. Fica só no snapshot do job e não sai nos logs.
- A exceção do comando «Terminar» é uma regra por palavras. Distingue o comando definido pela DEC-152 do texto livre e não é uma frase reportada.
- A decisão da etiqueta continua a ser do modelo: a prova é a taxa medida, não uma garantia.
- «Bom, depois eu vejo» continua a sair `nenhum` no classificador. O redator fecha-a com o `tipo` `despedida` (DEC-277).

## 6. Decisões do Paulo

1. ~~Aprovar a opção (b) e o plano.~~ **Confirmado** (Paulo, 06/12/2026, «Aprovo, começa»).
2. ~~Etiqueta fechada `saude` no classificador, ou reutilizar `team` com a pista.~~ **Confirmado** (Paulo, 07/12/2026): etiqueta nova `humano` (assunto que só uma pessoa decide). `team` não serve: só oferece o botão e não pausa.
3. ~~Lista inicial de **risco evidente** que pausa sem modelo (3.2(1)).~~ **Confirmado** (Paulo, 07/12/2026): pedido de parar (DEC-114), injeção forte e ofensa explícita. Terceiro, fora do assunto, saúde residual, Pix fora do propósito e profissional fora do serviço passam a pista.
4. Teto aceitável de custo e latência a mais por turno ambíguo.
