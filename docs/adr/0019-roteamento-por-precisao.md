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
2. Marcar cada regra como **decide**, **pista** ou **veto**; as que não chegam a 100 % passam a pista.
3. Ligar o gate do corpus no CI.
4. Passar as guardas que pausam a duas confirmações (3.2).
5. Retirar o eco do catálogo como saída por defeito (3.4).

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

## 6. Decisões do Paulo

1. ~~Aprovar a opção (b) e o plano.~~ **Confirmado** (Paulo, 06/12/2026, «Aprovo, começa»).
2. Etiqueta fechada `saude` no classificador, ou reutilizar `team` com a pista.
3. Lista inicial de **risco evidente** que pausa sem modelo (3.2(1)).
4. Teto aceitável de custo e latência a mais por turno ambíguo.
