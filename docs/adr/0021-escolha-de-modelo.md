# ADR-0021 — Escolha de modelo: registo, papéis, pedido neutro e medida

- **Estado:** **Direção Confirmada** (Paulo, 10/12/2026, respostas às seis perguntas da secção 8, uma a uma, na mesma sessão). Nada está implementado. Escrito a pedido do Paulo a 10/12/2026 («Write the ADR»), depois da pergunta do mesmo dia sobre trocar de fornecedor, listar modelos, custos e medir eficiência. O que continua **Em aberto** está no fim da secção 8 (DEC-271).
- **Origem:** leitura do código de `main` a 10/12/2026 (`src/ai/`, `src/clinic/ai/`, `src/clinic/ai/evals/`). **Não** houve corrida com o modelo real, nem teste com outro fornecedor, nem consulta à documentação do AI Gateway.
- **Relacionados:** DEC-011, DEC-117, DEC-126, DEC-188, DEC-202, DEC-221, DEC-239, DEC-244; [ADR-0004](0004-ai-human-in-loop.md); [ADR-0019](0019-roteamento-por-precisao.md); [ADR-0020](0020-plano-de-resposta.md); [metodologia de avaliação](../implementation/metodologia-avaliacao-conversacional.md) (G-03); [gates do piloto](../product/pilot-gates.md) (GATE-04, GATE-06).
- **Escopo:** como se escolhe, se troca e se mede o modelo que serve cada chamada. **Não** muda o que vai ao provedor (DEC-011), o que o modelo pode fazer (DEC-239), nem nenhuma mensagem à cliente.

## 1. Problema

O [ADR-0004](0004-ai-human-in-loop.md) escolheu o AI Gateway para permitir «troca de provedor sem mudar o domínio» e propôs que «o modelo exato é configuração, não código». Nenhuma das duas coisas vale hoje.

**Confirmado (código em `main`, 10/12/2026):**

1. **Há um só adaptador real.** `buildAiAdapter` (`src/ai/index.ts`) devolve sempre `AiGatewayAnthropicAdapter` ou o simulado. O endereço é o da rota Anthropic do gateway (`src/ai/gateway/anthropic.ts`).
2. **O pedido «neutro» tem a forma da Anthropic.** `AiGenerateInput` (`src/ai/types.ts`) leva `tools[].input_schema`, `toolChoice` no formato Anthropic e `promptCache`, que o adaptador traduz em `cache_control`. O limite de saída em `src/ai/budgets.ts` foi subido por causa do raciocínio dos modelos 5-5.
3. **O modelo é uma constante por local de chamada.** Vive em `src/ai/budgets.ts`; trocar é um deploy. `AI_MODEL_EXCEPTION` serve o classificador (`intent-classifier.ts`) e o redator (`llm-queue-consumer.ts`, `exception-reply.ts`): não se troca um sem o outro. `AI_MODEL_EXTRACT` ficou sem uso depois da DEC-202. Os campos `replyModel` e `summaryModel` da configuração existem e ninguém os preenche.
4. **Os preços só existem nos testes.** `src/clinic/ai/evals/l2/cost.ts` tem quatro modelos Claude com taxas **Propostas**. Um modelo desconhecido é cobrado, em silêncio, à taxa do Sonnet.
5. **O uso lido está incompleto.** `extractUsage` lê tokens de entrada e de saída. O classificador corre com cache de prompt ligado e os tokens lidos ou escritos em cache não são contados.
6. **Produção regista tokens, não custo.** Os eventos `ai.intent_llm` e `ai.turn_decided` e a coluna `request_meta_json` de `ai_suggestions` guardam modelo, tokens e latência. Não há custo por conversa nem por clínica. O teto diário (`AI_DAILY_DRAFT_CAP`) conta chamadas, não dinheiro.
7. **A avaliação não compara modelos.** Os runners L2 e L3 aceitam `agentModel` e `judgeModel`, mas a linha de comando não os expõe, e o juiz e a cliente simulada usam por omissão o mesmo modelo do agente. O L2 e o L3 com o modelo real nunca correram e o juiz não está calibrado (metodologia, G-03).

**Classe e camada (DEC-244).** A classe é: *quem serve a chamada está escrito em quem a pede.* O identificador do modelo, o formato do fornecedor e o preço estão espalhados por locais de chamada, por um tipo partilhado e por um ficheiro de testes. A camada é a fronteira entre «o que o domínio pede» (classificar, redigir, resumir) e «quem responde e quanto custa», que hoje não existe como dado. Trocar uma constante quando for preciso resolve um caso; não deixa comparar, nem medir, nem sair da Anthropic.

## 2. O que a pergunta vale

**Proposto (leitura do agente).** A escolha do modelo pesa menos aqui do que num produto em que o modelo conduz a conversa. Pela DEC-202 e pela DEC-239, o modelo só classifica o turno numa etiqueta fechada e redige a pergunta aberta, com validador atrás. O que o modelo muda é custo, latência, acerto do classificador e taxa de recusa do validador. Por isso o alvo deste ADR é poder **medir um candidato com pouco esforço**, não oferecer uma lista de modelos a escolher num ecrã.

## 3. Opções

| Opção | Resumo | Estado |
| --- | --- | --- |
| (a) Trocar a constante quando for preciso | Editar `budgets.ts` e fazer deploy. | **Descartada pelo agente:** só troca dentro da Anthropic, não separa papéis, não mede |
| (b) Um adaptador só, no formato compatível do gateway | Falar com todos os fornecedores por um formato único do AI Gateway. | **Em aberto:** não verificado se esse formato cobre ferramenta forçada e cache de prompt, de que o classificador depende. Pode ser a forma de implementar 4.3; não dispensa 4.1, 4.2, 4.4 nem 4.5 |
| (c) Roteador de terceiros | Pôr um serviço externo de roteamento entre o Tredane e os fornecedores. | **Descartada pelo agente:** mais um operador a receber conversas, contra o recorte da DEC-011 |
| **(d) Registo, papéis, pedido neutro e medida** | Secção 4. | **Confirmado** (Paulo, 10/12/2026) |
| (e) A clínica escolhe o modelo | Seletor no painel. | **Fora do MVP** (Paulo, 10/12/2026): a responsável não tem como julgar a escolha e cada combinação teria de ser testada |

## 4. Desenho (direção Confirmada; detalhes Propostos)

### 4.1 Registo de modelos

Um ficheiro (`src/ai/models.ts`) com uma entrada por modelo conhecido:

| Campo | O que é |
| --- | --- |
| `id`, `fornecedor` | Identificador que vai no pedido e quem o serve |
| Capacidades | Saída estruturada forçada, cache de prompt, raciocínio que conta no limite de saída |
| `estado` | `producao` ou `avaliacao` |

É a «lista de modelos disponíveis»: curta, escrita à mão. Não se lê dos fornecedores em tempo de execução. Um identificador fora do registo é **erro**.

**Sem preços (revisto, Paulo, 13/12/2026, America/Sao_Paulo — «Tabela do admin»).** A primeira versão deste desenho punha as taxas no registo. Entretanto entrou a tabela de preços do admin (DEC-269, PA-25, D1 `cost_rates`, com vigência e auditoria), e as duas eram duas fontes do mesmo preço. Fica uma só: **o preço de cada modelo vive só na tabela do admin**, que se muda sem deploy. O uso com cache vem no `AiUsage` da DEC-269. As avaliações, que correm no CI sem D1, usam uma cópia fixa marcada como tal (`src/clinic/ai/evals/l2/eval-rates.ts`): só serve para o teto de uma corrida, um teste exige que cada modelo do registo a tenha, e não conta para nenhuma clínica. **Em aberto:** o escalão de prompt longo do Haiku 5.5 (acima de 100K tokens) não existe na tabela do admin nem na cópia; hoje nenhuma chamada do Tredane passa desse tamanho.

### 4.2 Papéis

Os locais de chamada pedem um **papel**, não um modelo:

`classificador` · `redator` · `sugestao_painel` · `resumo` · `juiz` · `cliente_simulada`

(O papel `gerar_outra` da primeira versão saiu: a constante `AI_MODEL_REGENERATE` não tinha nenhum uso no código.)

Uma tabela papel → modelo tem o valor por omissão no código (os de hoje) e pode ser trocada por ambiente com uma variável por papel (`AI_MODEL_<PAPEL>`), sem deploy de código. O valor tem de estar no registo e, em produção, com `estado: producao`; caso contrário vale o valor por omissão e fica um aviso no log. O classificador e o redator deixam de partilhar a constante.

### 4.3 Pedido neutro

`AiGenerateInput` deixa de levar formas de fornecedor:

- `tools` e `toolChoice` → «saída estruturada»: nome, esquema, forçada ou não;
- `promptCache` → «o prefixo estável pode ser guardado»;
- cada adaptador traduz para o seu fornecedor. Se o modelo não tem uma capacidade que o papel exige (saída forçada no classificador), o registo recusa a combinação ao arrancar, não a meio de uma conversa; se a capacidade é só economia (cache), o adaptador segue sem ela.

A fábrica escolhe o adaptador pelo `fornecedor` do registo. Os cabeçalhos do gateway que proíbem o registo do conteúdo e a reutilização de respostas são comuns a todos os adaptadores.

### 4.4 Registo de uso

**Revisto (Paulo, 13/12/2026, America/Sao_Paulo — «Papel no medidor»).** O custo de cada chamada já se grava no D1 pelo medidor da DEC-269 (`tenant_ai_usage`) e o preço vem da tabela do admin. Para não haver duas contas do mesmo gasto:

- **Medidor (D1):** cada linha de `tenant_ai_usage` leva o **papel** do pedido (`role`, migração D1 `0049`; `NULL` nas linhas antigas e quando o local não o disse). O custo por clínica, modelo **e papel** sai daí com os preços do dia (`computeAiCostMonth`, campo `roles`).
- **Linha `ai.call` (logs):** uma por chamada ao gateway, falhas incluídas, sem texto e **sem custo**: papel, ids da clínica, conversa, mensagem e job, modelo, latência, código do resultado e tokens. Leva o que o D1 não guarda de propósito (latência, falhas, ids de conversa). Fica por baixo do medidor e do interruptor (DEC-285): `Gated(Metered(CallLogging(gateway)))`.

O desfecho do turno (etiqueta, recusa do validador, frase DEC-107) já está em `ai.turn_decided` e `ai.intent_llm`; liga-se pelo identificador do job ou da mensagem. A medida de eficiência que interessa é **custo e latência por turno resolvido**, por papel, não custo por token: a latência e as falhas por papel saem de `npm run report:ai-call` sobre os logs; o custo por papel, do D1.

### 4.5 Comparação de um candidato

1. **Em avaliação.** `EVAL_AGENT_MODEL` e `EVAL_JUDGE_MODEL` na linha de comando do L2, do L3 e do `eval:intent`. O juiz e a cliente simulada ficam **fixos num modelo que não é o candidato**, para a régua não mudar com o que se mede. O relatório põe lado a lado: pass^N com intervalo, acerto do classificador no corpus do ADR-0019, taxa de recusa do validador, taxa de frase DEC-107, latência (mediana e percentil 95) e custo por mil turnos.
2. **Em sombra no staging.** O modo sombra que o classificador já tem (`classifyShadow`) passa a aceitar um modelo candidato: responde o modelo atual, o candidato só é medido. Só com a clínica demo.

### 4.6 O que não muda

- DEC-239 e DEC-202: o modelo só conversa; o chat não marca.
- DEC-011 e DEC-118: o que pode ir ao provedor.
- DEC-188: as chamadas do caminho aberto correm no Worker, pela fila.
- Isolamento por clínica: o registo e os papéis são da plataforma; nenhuma clínica escolhe modelo.

## 5. Consequências

- **Outro fornecedor em produção revê a DEC-011.** A DEC-011 confirma Claude pelo AI Gateway. A não retenção e o contrato (GATE-06) e o parecer de transferência (GATE-04) são por fornecedor. Este ADR torna a troca possível no código; não a autoriza.
- **Outro fornecedor em avaliação: OpenAI (8(2)).** Só nas corridas de avaliação, com diálogos fictícios e dentro do teto de US$ 10 por execução (DEC-117, DEC-126). É uma conta, um gasto e um operador novos; nenhuma conversa real lá chega.
- **O prompt também é do modelo.** Os prompts de hoje foram afinados para o Claude. Um candidato pode precisar do seu; nesse caso compara-se o par modelo e prompt, e o relatório tem de o dizer.
- **A sombra duplica o custo** das chamadas medidas enquanto estiver ligada.
- **A tabela de preços é manual.** Um preço desatualizado dá um custo errado; por isso cada taxa leva a data.
- **Sem a primeira corrida real não há comparação.** O G-03 (L2 e L3 nunca correram com o modelo real, juiz sem calibração) passa a bloquear o passo 5.

## 6. Plano (Confirmado na direção; implementação por passos)

Cada passo é um PR com scorecard. Os passos 1 a 5 não mudam nenhuma mensagem nem nenhum fornecedor.

1. **Registo de modelos**, sem preços; tokens de cache no uso. Prova: identificador desconhecido falha; o custo das corridas em dry-run não muda. (Feito a 11/12/2026 e refeito a 13/12/2026 sobre a DEC-269: `src/ai/models.ts` guarda fornecedor, capacidades e estado; o preço vem da tabela do admin e, nas avaliações, da cópia `eval-rates.ts`, com a leitura de cache do Sonnet 5.5 a 0,05×. Sai o Sonnet 4.5, retirado a 30/11/2026; o Sonnet 5.5 fica marcado sem ferramenta forçada, que o classificador usa.)
2. **Papéis** e variável por ambiente. Prova: um teste que falha se um local de chamada fora do registo escrever um identificador de modelo. (Feito a 11/12/2026: `src/ai/roles.ts`, variáveis `AI_MODEL_<PAPEL>`; saem as constantes `AI_MODEL_*` de `budgets.ts`; o classificador e, desde o ADR-0020 §3.4, o redator recusam um modelo sem ferramenta forçada.)
3. **Papel no medidor e linha `ai.call`**, e relatório por papel. (Feito a 11/12/2026 e refeito a 13/12/2026 sobre a DEC-269: o medidor grava o papel em `tenant_ai_usage.role` e o custo por papel sai do D1 com os preços do admin; `src/ai/call-log.ts` emite uma linha por chamada, sem texto nem custo; `npm run report:ai-call -- eventos.ndjson` soma chamadas, falhas, tokens e latência p50/p95 por papel, modelo, clínica e modo. O modo simulado não emite.)
4. **Pedido neutro**, com o adaptador Anthropic a traduzir. Prova: o corpo enviado ao gateway é igual ao de hoje, byte a byte, para cada papel (alarga `gateway-body-m6.test.ts`). (Feito a 11/12/2026, junto à main a 13/12/2026 com os corpos regravados sobre ela: `structuredOutput` e `cacheStablePrefix` substituem `tools`, `toolChoice` e `promptCache`; o adaptador Anthropic traduz e só põe cache se o registo disser que o modelo a tem; `gateway/vendor-router.ts` escolhe o adaptador pelo fornecedor e recusa, sem rede, um modelo fora do registo; os cabeçalhos de privacidade do gateway ficam em `gateway/headers.ts`. Sete corpos gravados antes da mudança, um por papel e o redator no DO, em `src/ai/gateway/__golden__/`.)
5. **Comparação em avaliação:** variáveis na linha de comando, juiz fixo, relatório lado a lado, e a primeira linha de base real com os modelos de hoje (G-03). (Ferramenta feita a 11/12/2026: `EVAL_AGENT_MODEL`, `EVAL_JUDGE_MODEL` e `EVAL_CLIENT_MODEL` no L2, no L3 e no `eval:intent`; o juiz e a cliente simulada não podem ser o candidato; `npm run eval:compare` dá o veredicto de 8(3); a L2 e a L3 passam a responder com o modelo pedido, que antes só mudava o rótulo. Linha de base real feita a 11/12/2026, a pedido do Paulo: [resultados](../implementation/evals/linha-de-base-2026-12-11/README.md); a primeira tentativa não mediu porque o juiz e a cliente simulada iam com o prompt do painel, corrigido. **Em aberto:** a calibração do juiz contra notas humanas. Guia: [metodologia §4.3](../implementation/metodologia-avaliacao-conversacional.md).)
6. **Segundo adaptador (OpenAI)**, usado só em avaliação, depois da linha de base do passo 5. (Código feito a 11/12/2026: `src/ai/gateway/openai.ts` traduz o pedido neutro para as Chat Completions pelo gateway, com `reasoning_effort: none`; o registo ganha `gpt-6-luna` com `status: avaliacao`; o roteador recusa, sem rede, qualquer modelo de avaliação fora das avaliações. **Bloqueado** por uma chave OpenAI: nem o GitHub (`OPENAI_API_KEY`) nem, que se saiba, o gateway a têm; a corrida live espera o Paulo a pôr. Três detalhes da API (forma do `tool_choice`, `max_completion_tokens`, campos de uso) vêm da forma estável das Chat Completions, porque a referência deu 404; confirma-os a primeira corrida.)
7. **Sombra no staging** com um candidato que tenha passado o critério de 8(3) em avaliação.

## 7. O que este ADR não afirma

- Que outro modelo é melhor ou mais barato. Só o passo 5 em diante o mede.
- Que as taxas em `cost.ts` estão certas. Estão marcadas como **Propostas** no próprio ficheiro.
- Que o formato compatível do gateway serve o classificador. Não foi verificado (opção (b)).
- Que a classe fica fechada só com os passos 1 e 2. Esses separam papéis e dão preço; sair da Anthropic só fecha com o passo 4.

## 8. Decisões do Paulo (DEC-271, 10/12/2026)

Respondidas uma a uma na sessão de 10/12/2026.

| # | Pergunta | Decisão | Estado |
| --- | --- | --- | --- |
| 1 | Aprovar a opção (d) | Aprovada | **Confirmado** |
| 2 | Segundo fornecedor para avaliação | OpenAI, só em avaliação, com diálogos fictícios, dentro do teto por execução. O adaptador vem depois da primeira linha de base real com o Claude | **Confirmado** |
| 3 | Critério de troca do modelo de um papel | Piso de qualidade e ganho de 20 % (abaixo) | **Confirmado**; os 20 % são valor de partida |
| 4 | Onde se soma o uso | Só logs e relatório. Sem tabela por clínica e dia | **Confirmado** |
| 5 | A clínica escolhe o modelo | Não | **Fora do MVP** |
| 6 | Fornecedor novo em produção | Fora deste ADR. Pede decisão própria que reveja a DEC-011 e os GATE-04 e GATE-06 para esse fornecedor, e só quando a avaliação mostrar um candidato que passe o critério | **Confirmado** |

**Critério de troca (8(3)).** Um candidato substitui o modelo de um papel só se cumprir as duas partes:

- **Piso de qualidade:** nenhuma falha de invariante a mais; acerto do classificador no corpus do ADR-0019 não inferior, caso a caso; taxa de recusa do validador e taxa de frase DEC-107 não superiores.
- **Ganho:** pelo menos 20 % mais barato por mil turnos **ou** 20 % mais rápido no percentil 95.

Os 20 % reveem-se depois da primeira linha de base real (passo 5).

**Em aberto:**

- Que modelo da OpenAI se avalia. **Proposto** ao construir o passo 6 (11/12/2026): `gpt-6-luna`, o modelo pequeno atual da OpenAI, com as mesmas taxas do Haiku 5.5 (US$ 0,10 entrada, 0,01 cache, 0,50 saída por milhão; páginas oficiais lidas nesse dia). Outro modelo mede-se com `agent_model` no workflow, depois de entrar no registo.
- Se o formato compatível do gateway serve o classificador (opção (b)); verifica-se no passo 4 ou 6.
- O teto de latência e de custo por turno do ADR-0019 6(4), que este critério não substitui.
- O início da implementação: a direção está aprovada; nenhum passo foi pedido ainda.
