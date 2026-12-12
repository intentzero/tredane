# ADR-0022 — Consultas de leitura pelo modelo, com resposta «estado + next»

- **Estado:** **Proposto.** Nada neste ADR está decidido. Escrito a pedido do Paulo a 12/12/2026 («Sim, escreve o ADR»), depois da comparação do mesmo dia entre o atendimento do Tredane e o POC de vendas a transportadoras feito na HappyRobot. As decisões que faltam estão na secção 7 (DEC-276).
- **Origem:** leitura do código de `main` a 12/12/2026 (`src/ai/`, `src/clinic/ai/`), dos ramos abertos [#1167](https://github.com/intentzero/tredane/pull/1167) e [#1174](https://github.com/intentzero/tredane/pull/1174) (ADR-0020 §5.4 a §5.14, ainda fora de `main`) e do repositório do POC (`intentzero/happyrobot-carrier-sales-poc`: ADR-0002, `src/apps/gateway/http/hints.ts`, `session/types.ts`, `docs/api.md`). **Não** houve laboratório de staging nem corrida com o modelo real. Os resultados de QA do POC não foram lidos.
- **Relacionados:** DEC-104, DEC-118, DEC-188, DEC-202, DEC-239, DEC-241, DEC-244, DEC-246, DEC-267, DEC-271; [ADR-0019](0019-roteamento-por-precisao.md); [ADR-0020](0020-plano-de-resposta.md) (opção (c), descartada pelo agente); ADR-0021 (escolha de modelo, [#1170](https://github.com/intentzero/tredane/pull/1170)).
- **Escopo:** como se escolhe o facto do cadastro que responde a uma pergunta de informação, e como o código fica a saber se o facto existia. **Não** muda quem decide a classe do turno (ADR-0019), quem escreve a mensagem (ADR-0020, DEC-267), nenhum efeito (botão, alerta, pausa, encerramento) nem a DEC-202 (o chat não marca).

## 1. Problema

### 1.1 O que o POC faz e o Tredane não

**Confirmado (leitura dos dois códigos, 12/12/2026):**

| | POC HappyRobot | Tredane (`main`) |
| --- | --- | --- |
| Quem conduz o turno | O modelo, que chama ferramentas | O código: léxico, classificador, handler, redator por último |
| Ferramentas do modelo | Oito, por HTTP, durante a chamada | Nenhuma. `classificar_intencao` e `redigir_resposta` são ferramentas forçadas de uma só chamada, para saída estruturada |
| Resposta da ferramenta | `status` ou `decision`, os dados e `next` (instrução curta derivada do estado do servidor) | Não se aplica: o modelo devolve uma etiqueta ou um `tipo` e o código age |
| Estado da sessão | Máquina linear que recusa rotas fora de ordem (403 sem `OTP_VERIFIED`) | Estado por conversa (`BookingFrame`, pausa, sujeito ativo, pergunta pendente), sem máquina que bloqueie o turno |
| Regra dura | No servidor; o teto da negociação nunca chega ao modelo | Na etiqueta fechada (DEC-239); o redator não recebe links nem horários livres |
| Fala do modelo | Não é conferida (o ADR-0002 do POC aceita esse risco) | Validador de saída; se falhar, frase DEC-107 |

A máquina de estado do POC existe para proteger uma transação dentro da conversa (identidade, negociação, reserva). No Tredane a transação saiu do chat (DEC-202) e a sessão da página web já é do servidor (ADR-0018). **Essa parte não se transfere**, e este ADR não a propõe.

### 1.2 A classe que fica aberta

Nas perguntas de informação, o código tem de escolher o facto **pelas palavras da cliente** antes de alguém entender a pergunta. Defeitos já registados dessa classe:

- «Vocês estão abertos agora?» e «Qual é o nome da clínica?» recebiam «Não tenho esse detalhe» com o facto cadastrado (ADR-0020 §5.2).
- «Vocês fazem botox?» não reconhecia o serviço que existia (ADR-0019 §5.6).
- «Quais marcas de produto na limpeza de pele?» recebe a descrição do serviço: o texto escolhe um facto, o errado (ADR-0020 §5.2, fora da correção).

**Classe e camada (DEC-244).** *Quem conclui que o facto falta não é quem entende a pergunta.* A camada é a escolha do facto: hoje é do handler do catálogo, por palavras, e o modelo só entra depois, por reabertura do job (§5.2) ou por `fatos_usados` (§5.13, nos ramos abertos).

**O que os ramos abertos já fazem.** No #1167 e no #1174, o redator recebe os factos, devolve as chaves que usou e **o código escreve** a resposta (§5.12 a §5.14). É meia ferramenta: o modelo escolhe o facto, mas só entre os que o código decidiu enviar, e sem parâmetro (não pede «o preço deste serviço»).

## 2. Opções

| Opção | Resumo | Estado |
| --- | --- | --- |
| (a) Ficar com ADR-0020 §5.13 | O código envia os factos que acha relevantes; o modelo devolve `fatos_usados`; o código escreve. | **Alternativa real.** Uma chamada, já implementada nos ramos. Não fecha a escolha por palavras do que se envia |
| (b) Catálogo inteiro no pedido | Todos os factos da clínica vão ao redator (ADR-0020 7(4)). | **Alternativa real** para catálogos pequenos. Mais dados no provedor a cada turno; a falta continua declarada pelo modelo |
| **(c) Consultas de leitura com «estado + next»** | O modelo pede o facto por ferramenta fechada e só de leitura; a resposta traz estado, factos e `next`; o código tira os efeitos do registo das consultas. | **Proposto** |
| (d) Agente que conduz a conversa, como no POC | O modelo escolhe também rota, botão e passagem à equipe. | **Descartada pelo agente:** o modelo escolheria efeitos, contra a DEC-239, e a fala sem conferência já produziu inferência clínica no laboratório (ADR-0020 §5.12, «tira cravo») |

## 3. Desenho (Proposto)

### 3.1 Onde entra

Só nos turnos que hoje chegam ao handler de informação ou ao redator: etiquetas `price`, `faq_catalog`, `faq_clinic`, `politica` e o turno aberto. Tudo o que vem antes fica igual: guardas sensíveis, regras que decidem (ADR-0019), rota para a página web, pausa, despedida. Com a IA pausada, o ciclo não corre.

### 3.2 As consultas

Lista fechada, só de leitura, sobre o cadastro da própria clínica. A lista final é decisão do Paulo (7(3)); ponto de partida:

| Consulta | Parâmetro | Devolve |
| --- | --- | --- |
| `consultar_servico` | posição na lista numerada de serviços ativos (como na DEC-246) e aspeto fechado: `preco`, `duracao`, `descricao`, `quem_faz` | o facto do cadastro |
| `consultar_clinica` | aspeto fechado: `nome`, `expediente`, `agora`, `localizacao` | o facto do cadastro |
| `consultar_politica` | `remarcacao` ou `cancelamento` | o texto publicado pela owner |
| `consultar_resposta_publicada` | chave de uma lista fechada das respostas da clínica (DEC-185) | o texto publicado |

Regras:

- Nenhuma consulta tem efeito, lê a agenda ou devolve horário livre (DEC-118), link ou identificador.
- O modelo nunca preenche `tenant_id`, `conversation_id` nem id de serviço. A clínica e a conversa vêm do job; o serviço vem por posição e o código traduz e revalida (DEC-246).
- Parâmetros são enumerações. Texto livre da cliente não entra em nenhuma consulta.
- Teto por turno: no máximo três consultas e uma volta. Passado o teto, vale a saída de falha (3.5).

### 3.3 A resposta: estado, factos e `next`

Cada consulta devolve `{ estado, fatos, next }`.

- `estado` é fechado: `encontrado`, `em_falta` (o cadastro não tem), `ambiguo` (mais de um candidato), `recusado` (parâmetro inválido ou teto).
- `fatos` são pares chave → valor, com as chaves do ADR-0020 §3.1.
- `next` é uma instrução curta **escrita pelo código**, de uma tabela fechada por consulta e estado, como o `hints.ts` do POC. Exemplos: `em_falta` → «Diga que não tem esse detalhe e que a equipe confirma. Não acrescente nada.»; `ambiguo` → «Pergunte qual destes, pelo nome.».
- `next` nunca traz link, identificador, horário livre nem texto da cliente. Um teste lê a tabela inteira e falha se trouxer (o POC faz o mesmo para o teto).

### 3.4 Os efeitos saem do registo das consultas

O código guarda o registo do turno: que consultas correram e com que estado. Os efeitos de hoje passam a ser lidos daí, sem depender de palavra do modelo:

- algum `em_falta` no registo → alerta à equipe, sem pausar (DEC-241);
- `localizacao` `encontrado` com link cadastrado → botão do mapa;
- serviço consultado → `ActiveCatalogSubject` (DEC-223);
- registo vazio → cortesia ou turno aberto, sem alerta.

É o que distingue esta opção de (a) e (b): **a falta é um resultado de leitura que o código viu**, não um `tipo` que o modelo declara. Uma regra que tentou deduzir a falta de `fatos_usados` vazio abriu alertas falsos e saiu (ADR-0020 §5.1).

### 3.5 A mensagem e a falha

Quem escreve não muda com este ADR. Os factos `encontrado` do registo são os `fatos` do plano do ADR-0020: enquanto a DEC-267 não for decidida, **o código escreve** a partir deles, como na §5.13. Se o modelo falhar, exceder o teto ou devolver consulta inválida, sai o comportamento de hoje (handler do léxico ou frase DEC-107 com alerta).

### 3.6 Onde corre

No Worker, pela fila `tredane-llm-*` (DEC-188). O Clinic DO põe no snapshot os factos que as consultas podem devolver; as consultas resolvem-se contra o snapshot, sem nova ida ao DO, e o DO aplica o resultado como hoje. Ao provedor só vai o que foi consultado.

## 4. Consequências

- **Toca a DEC-239.** «O modelo só conversa; toda decisão é do código» passa a ter uma exceção a ler pelo Paulo: o modelo escolhe **que leitura fazer**. Não escolhe efeito, rota nem texto. Se isso conta como decisão é a pergunta 7(2).
- **Reabre a opção (c) do ADR-0020** numa forma restrita. O motivo do descarte (o modelo escolheria efeitos) não se aplica a leituras; aplica-se à opção (d) daqui.
- **Latência e custo.** Um turno com consulta custa pelo menos duas voltas ao modelo. O ADR-0019 mediu 1,5 a 2 s para o classificador e cerca de 5 s para o redator. Não medido para este desenho. O teto diário é de 300 chamadas por clínica (`AI_DAILY_DRAFT_CAP`); falta dizer se cada volta conta.
- **Menos dados no provedor do que em (b)**, mais do que hoje: descrições e respostas publicadas passam a poder sair, uma a uma (ADR-0020 7(4)).
- **Depende do modelo.** Chamar ferramentas em português com enumerações é capacidade do modelo; o pedido neutro do ADR-0021 teria de as suportar.
- **Produção sem classificador** (até ao D5 do ADR-0019): só o turno aberto chegaria ao ciclo.
- **O léxico de catálogo não desaparece.** As regras que decidem com 100 % no corpus continuam a responder sem modelo.

## 5. Plano (Proposto)

Cada passo é um PR com scorecard. Nenhum muda mensagem antes do passo 4.

1. **Corpus de perguntas de informação com o facto esperado** (consulta, parâmetro e estado), com paráfrases, incluindo os defeitos de 1.2 e perguntas sem facto.
2. **Consultas como funções puras sobre o snapshot** e tabela de `next`, com teste de estrutura. Sem modelo.
3. **Sombra em staging:** o ciclo corre, sai a resposta de hoje. Regista-se, sem corpo de mensagem: consultas, estados, voltas, latência, custo, e se o facto escolhido coincide com o da opção (a) e com o esperado do corpus.
4. **Ligar em staging** para as etiquetas de informação, se a sombra mostrar ganho sobre (a) dentro do teto de 7(4).
5. **Produção** depois do D5 e da decisão de modelo (ADR-0021).

## 6. O que este ADR não afirma

- Que (c) é melhor do que (a). Com um catálogo pequeno, (a) pode acertar o mesmo com uma só chamada. É o que o passo 3 mede; sem essa medida, não se liga.
- Que o POC prova qualidade. É voz, em inglês, noutro domínio e noutra plataforma. Prova que o padrão «estado + next» mantém o fluxo fora do prompt, não que acerta factos de uma clínica em português.
- Que a conversa fica mais natural. Este ADR não muda quem escreve.
- Que os defeitos de 1.2 persistem em `main` hoje: alguns têm correção nos ramos abertos.

## 7. Decisões do Paulo (Em aberto, DEC-276)

1. Aprovar a opção (c) como direção, ou ficar com (a).
2. Se escolher uma leitura é uma decisão do modelo no sentido da DEC-239, e se é aceite.
3. A lista de consultas e de aspetos (3.2).
4. Teto de latência e custo por turno com consulta, e se cada volta conta no teto diário (junto com ADR-0019 6(4) e ADR-0020 7(3)).
5. Relação com o ADR-0020: este desenho substitui a §3.4 (pergunta aberta) ou fica ao lado.
6. Ordem em relação ao D5 e ao ADR-0021.

O passo 1 do plano (corpus) cabe nas decisões que já existem e pode começar sem estas, se o Paulo o disser.
