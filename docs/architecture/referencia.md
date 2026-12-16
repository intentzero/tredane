# Referência de arquitetura para quem altera código

**Para quem:** um agente que vai mudar código e precisa de não violar invariantes.

**O que é:** um índice curto. Cada regra está resumida e aponta para a DEC, o ADR ou o ficheiro. O texto longo fica na fonte.

**O que não decide:** não cria DEC nem ADR, não promove proposta e não descreve topologia que não esteja num ADR. Se este ficheiro divergir de uma DEC ou de um ADR, vale a DEC ou o ADR, e este ficheiro corrige-se.

**Base lida:** `main` @ `0e75888` (merge do [#574](https://github.com/intentzero/tredane/pull/574), 06/11/2026). As regras da conversa (0, 4 a 9 e as secções «Conversa», «O que continua proposto» e «Fora») foram revistas contra `main` @ `76778529` a 12/12/2026, para a DEC-202 e as DEC-196 a DEC-201.

## Onde está a verdade

- **Confirmado** ([`docs/MVP.md`](../MVP.md)): objetivo, recorte, decisões e limites do MVP. Mantém-se curto; o detalhe está nos documentos que ele aponta.
- **Confirmado** ([`docs/product/decisions.md`](../product/decisions.md)): registo das DEC. O estado é o da linha. Uma proposta não passa a decisão porque encaixa no código.
- **Confirmado** ([`docs/adr/`](../adr/)): desenho de engenharia. O estado está no cabeçalho de cada ADR.
- **Confirmado** ([issue #1](https://github.com/intentzero/tredane/issues/1), [`AGENTS.md`](../../AGENTS.md)): checkboxes de issue não substituem especificação aprovada. Hipóteses em [`docs/implementation/plan.md`](../implementation/plan.md), [`docs/product/states.md`](../product/states.md) e no validation-register cedem às decisões confirmadas ([issue #14](https://github.com/intentzero/tredane/issues/14)).
- **Confirmado** como mapa de 23/10/2026, com mecanismos abaixo do cabeçalho ainda sujeitos a validação ([`overview.md`](overview.md)): decisões posteriores prevalecem sobre a lista «em aberto» desse mapa.
- **Proposto** ([`nucleo-deterministico-conversacional.md`](nucleo-deterministico-conversacional.md)): análise de engenharia pedida em 01/11/2026. Não é o comportamento do código. Não o implementes como se a tese já fosse o produto.

## O que não podes partir

0. **Confirmado** (**DEC-202**, Paulo, 17/11/2026): o chat não marca, não remarca e não cancela. Marcar, remarcar e cancelar são só na página web da cliente ([ADR-0018](../adr/0018-pagina-web-cliente.md)), sempre ligada; o chat informa e envia o link «Abrir agenda» com uma frase fixa (`src/clientweb/route-intent.ts`, `src/clinic/ai/autodraft.ts`). O funil conversacional (listas M5, eco, proposta com Confirmar no chat, `tryAiAutoBook`), o Flow, o extrator e a sombra do interpretador foram removidos. As regras 4 a 9 abaixo já estão escritas a partir desta; as que descreviam o funil ficam marcadas **Substituído** e não se implementam.

0a. **Confirmado** (**DEC-239**, Paulo, 05/12/2026): o modelo só conversa; toda decisão é do código. (i) A saída do redator é `{mensagem, notas, tipo}` com `tipo` fechado; só o `tipo` chega a um efeito e quem age é `src/clinic/ai/redactor-reply.ts`. Regex sobre a prosa do modelo só pode **recusar** (frase DEC-107), nunca disparar alerta, botão ou estado. O redator não recebe links. (ii) No classificador (DEC-221) a rota sai da etiqueta fechada, não da confiança que o modelo declara. (iii) Cada classe de turno tem um só handler em `src/clinic/ai/turn-handlers.ts`; o léxico (`autodraft.ts`) e o classificador (`llm-apply.ts`) entregam a etiqueta e mais nada.

1. **Confirmado** (DEC-038, [ADR-0012](../adr/0012-clinic-durable-object-sqlite.md)): um Durable Object por clínica, com SQLite nativo para o operacional. O D1 central é administrativo. O SQLite do DO não é um D1. Um DO por clínica não isola D1, R2, Queues nem Workflows.
2. **Confirmado** (DEC-017, [ADR-0006](../adr/0006-clerk-platform-admin.md)): Clerk sem Organizations. `privateMetadata.superadmin` só é autoritativo no backend. Membership e role vivem no D1. A clínica activa é explícita. Cada contexto revalida e não reaproveita cache nem WebSocket de outro tenant.
3. **Confirmado** (DEC-038, ADR-0012, [ADR-0015](../adr/0015-estado-persistente-da-conversa.md)): o painel recebe tempo real por WebSocket do DO da clínica. A fonte de verdade operacional é o SQLite desse DO. Memória e WebSocket não a substituem.
4. **Confirmado** (DEC-197, DEC-202): o que marca é o toque em **Confirmar** na página web da cliente, numa proposta montada e versionada pelo backend, com a transação a revalidar vaga, Tempo e antecedência. No chat, texto livre nunca marca (DEC-061(2)), e o botão do WhatsApp deixou de ser canal de confirmação (a DEC-202 revê a DEC-061(1)). Remarcar e cancelar pela cliente também são só na página (DEC-198).
5. **Confirmado** (DEC-104, DEC-202(2)): o modelo não escolhe serviço, zona, hora nem marcação. Preço, horário de funcionamento e FAQ saem do cadastro sem IA. A IA classifica a intenção (DEC-221) e redige só perguntas abertas, com validador; se falhar, frase DEC-107 e alerta à equipe.
5a. **Confirmado** (DEC-188): o classificador e o redator do atendimento automático correm no Worker pela fila `tredane-llm-*`; o Clinic DO só prepara o snapshot e faz `claim`/`apply`/`fail`. Não chames o AI Gateway de dentro do DO nesse caminho. `suggestReply` do painel fica no DO neste recorte. O extrator e a sombra do interpretador saíram com a DEC-202.
5b. **Proposto, fase 1 implementada** (DEC-285): toda chamada paga ao provedor nasce em `buildAiAdapter` e só sai com medidor (`tenant_ai_usage`, DEC-269) e com o interruptor de emergência (`ai_switches`, `src/ai/switch.ts`); sem um dos dois o adaptador recusa. Não construas `AiGatewayAnthropicAdapter` diretamente nem acrescentes um caminho ao provedor fora de `buildAiAdapter`. Runbook: [`custos-emergencia.md`](../implementation/runbooks/custos-emergencia.md).
6. **Substituído** (DEC-196, DEC-202): o Flow foi removido e o [ADR-0016](../adr/0016-whatsapp-flow-agendamento.md) está Substituído. O `BookingFrame` (tabela `schedule_sessions`, [ADR-0015](../adr/0015-estado-persistente-da-conversa.md)) continua no código e é lido pelo autodraft e pelo catálogo, mas o chat já não o preenche para marcar.
7. **Substituído** (DEC-202): as quatro leituras de 06/11/2026 eram regras do funil de marcação no chat, que foi removido. A secção seguinte guarda só a nota histórica.
8. **Substituído** (DEC-202): o extrator e a fatia serviço da DEC-190 saíram com o funil. O nome de serviço que não é o do cadastro segue a **DEC-246** (secção «O que continua proposto»).
9. **Substituído** (DEC-202) no que toca a marcar no chat: o grafo do [núcleo determinístico](nucleo-deterministico-conversacional.md) e o actualizador único do quadro (`apply-booking-update.ts`, já não existe). A ordem do turno que vale hoje é a do [ADR-0019](../adr/0019-roteamento-por-precisao.md).
10. **Confirmado** (Paulo, 09/12/2026, «Yes, build it», seguimento do #1123): toda escrita na auditoria central (`central_audit_events`, D1) passa por `src/db/admin/central-audit.ts` (`centralAuditStatement`, `centralAuditInsert` ou `writeAudit`). A ação é do tipo fechado `CentralAuditAction`; acrescentar uma ação é acrescentá-la a `CENTRAL_AUDIT_ACTIONS` e dar-lhe texto em `AUDIT_ACTION_LABEL` (`Record<CentralAuditAction, string>`), senão não compila. Não escrevas `INSERT INTO central_audit_events` noutro módulo: `central-audit.test.ts` falha.

## O que o Tredane é

- **Confirmado** ([`docs/MVP.md`](../MVP.md)): SaaS multi-tenant de atendimento para clínicas de estética, com pipeline comercial, agenda própria e assistência por IA.
- **Confirmado** (DEC-009, MVP): o canal é a API oficial do WhatsApp Business. A owner liga a conta da clínica por Embedded Signup, com assistência do Tredane no piloto. Cadastro Tech Provider, modelos reais e autorização Meta continuam gates externos ([`docs/product/pilot-gates.md`](../product/pilot-gates.md)).
- **Confirmado** (MVP; DEC-104 para o atendimento automático): o primeiro recorte de IA é assistivo, com sugestão e revisão humana no painel. Mensagem que sai sozinha no caminho normal é frase do backend. Resposta ou agendamento autónomos ficam fora, salvo o compromisso que a própria cliente confirma na página web (DEC-197; revê a DEC-060 e a DEC-061 nesse canal). O chat não marca (DEC-202).

## Onde vive cada dado

**Confirmado** (DEC-038, [ADR-0012](../adr/0012-clinic-durable-object-sqlite.md); campos em [`data-model.md`](data-model.md)):

| Sítio | O que guarda |
| --- | --- |
| D1 central | Tenants, memberships N:N e roles, convites, pedidos e sessões de suporte, auditoria administrativa. |
| SQLite do Durable Object da clínica | Operacional: contactos, conversas, mensagens, pipeline, serviços, recursos, agenda, propostas, deduplicação e outbox. Não é D1. |
| R2 privado | Anexos da clínica, servidos depois de autorização. Metadados operacionais ficam no SQLite da clínica. |

**Confirmado** (ADR-0012): não há transacção única entre D1, SQLite do DO, R2 e provedores. O Worker escolhe a instância do DO pelo id interno do tenant, depois de validar identidade ou integração. Nenhum `tenant_id` livre do cliente concede acesso.

**Limite da plataforma** (SQLite do Durable Object, visto em staging a 12/12/2026): uma consulta liga no máximo **100 parâmetros**. Lista `IN (...)` feita de dados (ids de contatos, conversas) passa por `allInChunks` (`src/clinic/sql-in.ts`); o `fromNodeSqlite` dos testes aplica o mesmo teto e `sql-in.test.ts` recusa um `IN (${...})` de dados fora do helper. Não montes listas sem esse caminho.

**Em aberto** (ADR-0012): protocolo de revogação D1/DO, migrações por instância e recuperação. Não inventes esse protocolo. O índice que resolve número WhatsApp para tenant, e o sítio das credenciais, continuam **Proposto/Em aberto** no mesmo ADR.

**Confirmado** (ADR-0012): efeito externo em Queue ou Workflow leva o tenant e uma chave idempotente. Não fica isolado por existir um DO por clínica. **Confirmado** (DEC-188): a chamada Claude do autodraft é esse tipo de efeito — fila dedicada `tredane-llm-*`, não dentro do isolate do Clinic DO. **Em aberto** ([`overview.md`](overview.md)): se a primeira fatia já corre Workflows. Não acrescentes um motor novo por inferência.

## Identidade

**Confirmado** (DEC-017, [ADR-0006](../adr/0006-clerk-platform-admin.md); contratos em [`identity-and-admin.md`](identity-and-admin.md)):

- Clerk autentica a sessão. Sem Organizations, sem `orgId` e sem impersonação Clerk.
- `privateMetadata.superadmin === true` só o backend consulta. O browser, `publicMetadata` e uma claim antiga não autorizam.
- Membership N:N e role por tenant estão no D1. A flag de superadmin não abre o conteúdo da clínica.
- A pessoa escolhe e troca a clínica activa. Cada pedido e cada WebSocket revalidam o membership vigente. Cache e socket de outro tenant não se reaproveitam (DEC-017, DEC-026).
- Recusa e falha ao verificar são respostas diferentes (`authErrorResponse`, `src/auth/middleware.ts`). Recusa (`AuthError`) dá 401/403 com o código. Qualquer outra exceção (D1 em baixo, `admin_schema_state` à frente do Worker num deploy a meio) dá 503 `authority_unavailable`, sem conceder nada. Não devolver 403 por falha de infraestrutura: o painel lê-o como falta de permissão e o tempo real deixa de religar.
- A Platform Admin é outra aplicação: rota `/admin` no mesmo SPA e Worker, com bundle à parte (DEC-192, [platform-admin.md](../product/platform-admin.md)); a separação é de autorização. O suporte usa sessão própria do Tredane no D1, com actor e subject distintos ([ADR-0007](../adr/0007-support-impersonation.md)). Handoff, retenção e política de mutação do suporte ficam por especificar antes de uso real (MVP).

## Tempo real

**Confirmado** (MVP, DEC-038, ADR-0012): o painel actualiza-se por WebSocket, com hibernação no Durable Object. Há um DO por clínica; essa instância coordena os sockets dela.

**Confirmado** ([`overview.md`](overview.md), ADR-0015): o evento sai depois do commit no SQLite, só para sessões autorizadas daquele tenant. Ao ligar ou religar, o painel relê a API. O WebSocket não é fonte de verdade.

**Confirmado** (troca de área sem recarregar; Paulo, 09/12/2026, «Yes, confirm it», com o #1124 em produção): cada área visitada fica montada e escondida em `<Activity>` (`src/client/panel/shell/KeptAreas.tsx`). Escondida, os efeitos param, e com eles o WebSocket e os relógios dessa área. Ao voltar, a tela relê a API por cima do que já mostra, sem esqueleto. As áreas guardadas caem ao mudar a clínica, a geração ou o papel (DEC-017). Quem escreve uma tela não volta ao estado «a carregar» no efeito de montagem se as dependências não mudaram.

**Confirmado** (pré-busca do arranque; Paulo, 15/12/2026, «Implement option A»): a primeira visita a cada área também abre sem esqueleto. Cerca de 1,5 s depois de a primeira área abrir, `useAreaPrefetch` (`src/client/panel/shell/prefetchAreas.ts`) pede em segundo plano os dados com que abrem as outras áreas que o papel vê. Fica de fora quem está sem rede ou com «poupar dados». A resposta fica no cliente da API (`authFetch` em `src/client/panel/api.ts`, opção `prefetch`) e serve uma vez só, ao primeiro GET com o mesmo caminho. O caminho leva a clínica, e uma resposta de outra geração nunca é servida (DEC-017). Apagam-na: qualquer escrita, qualquer evento de tempo real, uma religação, a troca de clínica, geração ou papel, e o prazo de 2 min. Um POST que só lê leva `readOnly` e não a apaga (bilhete do tempo real, conferir horário). As telas e a pré-busca montam os pedidos pelas mesmas funções (`src/client/panel/areaQueries.ts`). Quem muda o pedido de abertura de uma área muda-o aí, nunca à mão na tela. Um pedido que não coincida só perde a pré-busca. Testes em `src/client/panel/prefetch.test.ts`.

Regra de implementação (12/12/2026, correção de defeito; não é decisão de produto nova): uma tela que mostra o estado de uma conversa ou de um contato subscreve `useInboxRealtime` e relê quando o evento é dela. Os eventos da conversa (`conversation.assigned`, `conversation.ai_pause`, …) só trazem `conversationId`, por isso um resumo do contato reconhece-os com `eventConcernsContact` (`src/client/panel/realtime/InboxRealtime.tsx`), passando as conversas que conhece. Os horários chegam por `useAgendaChangedTick`, porque `appointment.*` não é evento do inbox. O painel do contato não fazia isto até 12/12/2026 e mostrava «Atendendo» desatualizado depois de assumir ou devolver.

**Confirmado** (DEC-026): revogar um membership corta API e WebSocket desse tenant, incluindo ligações hibernadas, sem encerrar a sessão Clerk nem os outros memberships. **Em aberto** (ADR-0012): o protocolo que prova essa revogação entre D1 e DO. Não o substituas por cache com TTL.

## Conversa

**Confirmado** (DEC-202, [ADR-0018](../adr/0018-pagina-web-cliente.md); mocks em `docs/design/cliente/`): marcar, remarcar e cancelar são só na página web da cliente, aberta pelo link pessoal do WhatsApp e sempre ligada. No chat, um pedido de marcar, remarcar, cancelar ou de vaga recebe uma frase fixa do backend e o botão «Abrir agenda» (`cta_url` único, DEC-220) com o propósito certo. O botão **nunca** pré-escolhe o serviço, venha do léxico ou do classificador (DEC-220, DEC-239(b); revê a DEC-202(4)). Com a pausa da owner, o pedido passa à equipe e a página só mostra as marcações (DEC-202(5)). A equipe também envia o link pelo painel. Quem implementa a página não põe `tenant_id` nem `contact_id` nos pedidos: a clínica e o contacto saem da sessão (ADR-0018; DEC-199).

**Confirmado** (DEC-202(2), DEC-239, [ADR-0019](../adr/0019-roteamento-por-precisao.md)): o turno de texto passa pelas guardas sensíveis, pela ordem do léxico (`classifyTurn`, `TURN_ORDER`) e pelo catálogo; só o que nenhum deles decide vai ao classificador e, sem etiqueta fechada, ao redator. Cada classe tem um handler em `turn-handlers.ts`, o mesmo para o léxico e para o classificador.

**Confirmado** (DEC-127, [ADR-0015](../adr/0015-estado-persistente-da-conversa.md)): uma conversa tem um `BookingFrame` no SQLite do DO da clínica (tabela `schedule_sessions`). O funil que o preenchia para marcar saiu com a DEC-202; o quadro continua a ser lido pelo autodraft e pelo catálogo. Memória, WebSocket e releitura do texto enviado não são a fonte desse quadro. O estado informativo entre turnos é o `ActiveCatalogSubject` (DEC-223), separado do quadro.

**Proposto** (DEC-148; lido no código a 12/12/2026): a tabela `booking_sessions` no mesmo SQLite é a projecção analítica do funil (`booking_session.opened` / `.ended`, `outcome`, `dropStep`), sem corpo de mensagem. Não substitui o `BookingFrame`. Janela W de abandono **Confirmado** **24 h** (Paulo P4, 07/11/2026; alinhada à DEC-127). Depois da DEC-202 a sessão abre quando o catálogo grava o quadro (`saveBookingFrame`, motivo `catalog_mid_booking` por defeito) e fecha no Confirmar → Agendado (`scheduling/booking.ts`), na passagem à equipe ou por abandono; já não há funil de marcação no chat a abri-la. **T2:** `ai.turn_decided` leva `sessionId`, `step` e friction flags mínimas (`turn-friction.ts`); algumas flags nomeiam passos do funil removido. **T3 sem efeito:** `recordBookingSessionFlow` (`booking_session.flow`, `flowUsed`) continua no código mas não tem chamadores desde que o Flow saiu (DEC-196, DEC-202); `flowUsed` fica sempre falso. Não o religues a outro canal sem DEC. **T4 e T5:** `scripts/booking-session-funnel.mjs` e `scripts/booking-session-weekly-sample.mjs` com os runbooks ([funil](../implementation/runbooks/booking-session-funnel.md), [ritual semanal](../implementation/runbooks/booking-session-weekly-ritual.md)); sem UI de transcript, sem auto-apply (DEC-141). **Em aberto:** a proposta de a sessão analítica passar a medir a jornada até à página web da cliente e de retirar o código do T3 é a **DEC-278** (**Proposto**; nada decidido); decide o Paulo. Até lá, não mudes o que a sessão mede.

**Confirmado** (DEC-157; UI revista por DEC-159; comentário opcional DEC-166; append DEC-167; botões Continuar|Terminar no ack TRE-29): comando WhatsApp `avaliar`/`feedback` (+ texto livre opcional) + auto-flag em friction `nao_encontrei` no DO; ack com **Continuar** (retoma marcação) e **Terminar** (encerra sessão, DEC-086/087); API tenant `/review/*` pode permanecer. Filtro/⋮ «Para revisão» no painel **removidos** (DEC-159). Não pausa a IA no ack (orthogonal a DEC-083). Cada comentário em re-avaliar é appendado (DEC-167); metadados do flag continuam first-flag-wins.

**Confirmado** (DEC-158, Paulo prefs 10/11/2026; **substituído** na superfície MCP por DEC-159): MCP tenant-scoped `/api/mcp/review` foi removido.

**Confirmado** (DEC-159, Paulo 11/11/2026; `client_comment` DEC-166; `client_comments` DEC-167): amostras de revisão no **D1 central** (`review_samples` + mensagens); cópia no instante do flag **e** no append de comentário; MCP `POST /api/mcp/review-central` cross-tenant **sem** `tenantId` obrigatório; OAuth MCP (Workers OAuth Provider) + fallback Bearer Clerk **superadmin**; TTL 30 dias (cron); painel Conversas sem filtro/⋮ «Para revisão». Desenho: store `docs/review-mcp-central-store.md`.

**Substituído** (DEC-196, DEC-202): o WhatsApp Flow (DEC-138, [ADR-0016](../adr/0016-whatsapp-flow-agendamento.md)), o eco «Entendi: … Certo?» (DEC-137), as listas M5 e a proposta com Confirmar no WhatsApp foram removidos. Não os voltes a pôr.

**Confirmado** (DEC-104, DEC-239): o modelo não escolhe zona, hora nem marcação. A frase automática das classes fechadas sai do backend; o modelo só chega a um efeito pela etiqueta fechada do classificador ou pelo `tipo` fechado do redator.

**Confirmado** (DEC-142): pedido de listar o catálogo («quais serviços você tem?», «quero outro serviço» e equivalentes) é frase do backend. Sem audiência nesta conversa, lista interativa com as linhas Feminino e Masculino, que não é botão de resposta. Com audiência, texto com os nomes ativos dessa audiência ou qualquer. Não marca.

**Confirmado** (DEC-221/222; Paulo 05/12/2026: «soluções sistemáticas, nem que impliquem revisões arquiteturais»): o reconhecimento de nomes do catálogo (serviço, variante/zona, sinónimo) passa por um só módulo, [`src/clinic/catalog/lexicon.ts`](../../src/clinic/catalog/lexicon.ts): sem acentos, plural leve e erro de uma edição (troca de vizinhas incluída) em palavras longas. Não escrevas um `fold`, uma regex de palavra inteira nem uma distância de edição noutro módulo; usa `textCitesTerm`, `findTermHits` ou `textHasEveryWord`. As zonas comparam sem plural nem erro de escrita (o caminho aproximado que confirmava pelo eco da DEC-137 saiu com a DEC-202). O serviço nomeado é um só reconhecedor, `servicesNamedInText` (link e preço usam o mesmo).

**Confirmado** (Paulo 06/12/2026, «Sim, avança» à revisão): preço e duração respondem-se numa tabela, [`src/clinic/ai/catalog-info-table.ts`](../../src/clinic/ai/catalog-info-table.ts). O turno reduz-se a dois valores: o pedido (`price`, `duration`, `price_duration`, lido por `catalogInfoAsk`) e o sujeito (`none`, `services`, `simple`, `variants_need_line`, `variants`, `named_variants`). Há uma célula por par e o tipo obriga a que nenhuma falte; `catalog-info-table.test.ts` percorre-as. Não acrescentes um ramo de preço ou duração em `catalog-reply.ts`: muda a célula, ou cria um tipo de sujeito novo. A tabela é pura; `catalog-reply.ts` resolve o sujeito e grava o estado.

**Confirmado** (mesma decisão): quando a resposta é uma pergunta («Qual serviço?», «Feminina ou masculina?», «Qual tipo?»), o backend grava em `catalog_pending_asks` (migração 0084, [`catalog-pending-ask.ts`](../../src/clinic/ai/catalog-pending-ask.ts)) o pedido, o que espera de volta e a frase exacta enviada. A pergunta vale enquanto for a última mensagem enviada (no máximo 2 h) e só quando o turno lhe responde (nomeia um serviço, a linha ou uma opção). Não deduzas a pergunta pendente por regex sobre o texto enviado.

**Confirmado** (DEC-202; guarda de 06/12/2026): nenhuma frase do backend nem texto do modelo convida a ver horários ou a marcar no chat. O validador único ([`outbound-validate.ts`](../../src/clinic/ai/outbound-validate.ts), `CHAT_BOOKING_OFFER_RE`) recusa essas formas e o INV-12 bloqueia-as no L1 e na matriz. Não tires o convite depois de o escrever: não o escrevas no ato nem no prompt.

**Confirmado** (DEC-197): na página web, o único commit do horário é o toque em Confirmar numa proposta versionada e ainda válida, revalidada na transação e idempotente por `clientRequestId`. Serviço com sinal segue o Pix no chat e não reserva antes do pagamento (DEC-047).

## Quatro leituras de 06/11/2026

**Substituído** (DEC-202). As quatro leituras (zona desconhecida, eco que suspende o Confirmar, hora sem vaga, evidência do extrator; [#575](https://github.com/intentzero/tredane/issues/575)–[#578](https://github.com/intentzero/tredane/issues/578)) eram regras do funil de marcação no chat. O funil, o eco e o extrator foram removidos; o texto está em `docs/product/decisions.md` (DEC-137) e no histórico deste ficheiro.

## Como medir uma alteração conversacional

**Confirmado** (DEC-139; [metodologia](../implementation/metodologia-avaliacao-conversacional.md)): o atendimento tem testes de diálogo (L1) e um scorecard com linha de base. Quem muda `src/clinic/ai/`, `src/clientweb/` ou `src/clinic/proposals/`:

1. Corre `npm run eval:scorecard` (o CI também o corre e comenta o veredicto no PR, DEC-146). Só as invariantes INV-01..11 bloqueiam (DEC-108). Qualquer outra regressão assinalada tem de ser explicada ou corrigida no PR (DEC-139).
2. Acrescenta um diálogo L1 por comportamento novo ou corrigido, com o ID da família (`A-`, `FL-`, `CC-`…) e sem renumerar os existentes. Testes unitários não substituem o diálogo: a interação entre rotas só se vê no L1.
3. Não relaxa uma invariante para um caso passar. Uma invariante que o caminho novo desmente corrige-se à parte e com razão escrita (lição G-08 da metodologia).
4. Um defeito conhecido que ainda não se corrige entra como `knownFailure` (o caso tem de falhar até haver correção) e como achado CF no [plano de testes](../implementation/plano-testes-conversacional.md). Copy nova à cliente exige aprovação (DEC-104).
5. A matriz de catálogo (`src/clinic/ai/evals/catalog-matrix/`) gera um caso por serviço × forma de o nomear (nome, minúsculas, início do nome, erro de uma letra) × intenção (preço, preço depois de «Qual serviço?», «fazem?», «fazem?» → preço, «fazem?» → duração, preço e duração juntos, preço de uma opção, preço com a linha F/M, marcar, duração, «o que é?») sobre a fotografia do catálogo da demo de staging. Uma classe ainda aberta entra em `KNOWN_FAILURES`; um serviço novo na demo entra na fotografia.
6. `npm run eval:baseline` só depois do merge e com a árvore limpa; recusa corridas parciais ou com falhas.

## O que continua proposto

- **Confirmado na direção** ([ADR-0019](../adr/0019-roteamento-por-precisao.md), DEC-243, Paulo 06/12/2026; detalhes Em aberto, implementação por passos): o léxico só decide sozinho o que um corpus prova que acerta; o resto é pista para o classificador. Pausar a IA exige risco evidente ou pista + etiqueta. O corpus mede a ordem completa do turno e é gate desde o passo 3 (`turn.eval.test.ts`, no `npm test`: uma regra que decide e erra uma amostra falha o PR). O eco «Não entendi «x»» deixa de ser a saída por defeito. Enquanto os passos não entram, **não** acrescentar regex afinadas à frase que falhou: a DEC-244 (**Confirmado**) proíbe remédios. Passo 2 (Proposto, ADR-0019 §5.2): cada ramo antes do modelo tem um id em `src/clinic/ai/decision-points.ts` com tipo **decide** ou **pista**; um ramo novo antes do modelo entra no registo com amostras no corpus, e uma pista só cede ao classificador quando ele está ligado (produção decide como antes). Passo 4 (Proposto, §5.4): só parar, injeção forte e ofensa pausam por palavras; as outras causas são pista e só pausam se a etiqueta `humano` do classificador também o disser, e qualquer falha do caminho pausa. A etiqueta sozinha nunca pausa. Passo 5 (Proposto, §5.5): `catalogReply` só dá o eco «Não entendi «x»» a um termo solto com pedido (`isBareServiceTerm`); o resto vai ao classificador e ao redator. `EVAL_NO_CLASSIFIER=1` mede a produção de hoje. **DEC-246** (Confirmado na direção, Paulo 09/12/2026): nome de serviço que não é o do cadastro. Não acrescentar sinónimos no código: o léxico só usa o nome e os sinónimos gravados pela owner (`popular-synonyms.ts` só sugere na ficha). Sem serviço reconhecido, o classificador escolhe uma posição na lista fechada (`serviceChoices`), validada em `classifierServiceIdFor`; o id só é sujeito da resposta do cadastro e da frase de encaminhamento, nunca marca; o «Abrir agenda» abre a home sem serviço (DEC-220). O DO recusa a escolha quando a cliente acrescenta à palavra da família um qualificador que o serviço não tem (`service-qualifier.ts`); com o serviço inferido, a resposta nunca diz «sim» (`informar_servico_inferido`).

- **Proposto** ([ADR-0020](../adr/0020-plano-de-resposta.md), DEC-267; nada decidido): o handler devolve um plano tipado e o modelo redige a partir dele, conferido pelo validador. Reveria a DEC-104. Até o Paulo decidir, não implementar a redação pelo modelo. Exceção decidida: a FAQ da clínica (DEC-295, opção (A), §5.21 do ADR): o modelo só escolhe unidades da entrada e uma abertura, o código copia as unidades e valida a abertura, e qualquer falha envia a entrada inteira. Não alargar este caminho a outros atos sem decisão. Os passos 1 a 3 (plano tipado do catálogo, envelope fechado do redator, etiquetas `despedida` e `conversa`) estão em `main`.
- **Proposto** ([ADR-0022](../adr/0022-consultas-do-modelo-estado-e-next.md), DEC-276; nada decidido): nas perguntas de informação, o modelo pediria o facto por consulta fechada e só de leitura, com resposta «estado + next» escrita pelo código; o alerta à equipe e o botão do mapa sairiam do registo das consultas. Tocaria a DEC-239. Até o Paulo decidir, o modelo não tem ferramentas de consulta: não implementar.
- **Proposto** ([ADR-0023](../adr/0023-migracao-d1-sem-janela-de-recusa.md); nada decidido): a guarda de versão do D1 central (`admin_schema_state.version` igual a `ADMIN_SCHEMA_VERSION`, em cinco cópias) põe o Worker antigo a recusar pedidos entre a migração e a publicação (29–56 s em staging, horas numa migração à mão em produção). A proposta aceita um intervalo `min_reader_version ≤ código ≤ version` com migrações expand/contract. Até o Paulo decidir, a guarda estrita e a ordem migrate → smoke → deploy mantêm-se: não afrouxar a igualdade numa cópia só.
- **Direção Confirmada, F0 implementada** ([ADR-0024](../adr/0024-porta-do-canal.md), DEC-335, Paulo 15/12/2026): o domínio da clínica passa a emitir intenção (propósito, texto, ações) e a perguntar ao canal se pode falar; o WhatsApp passa a adaptador que declara capacidades, renderiza e traduz estados, e o laboratório é o segundo adaptador. Fases F0 a F5, por ordem, cada uma no seu PR; nomes das operações e lista de propósitos ainda **Propostos**. Sem segundo canal decidido. Código novo em `src/clinic/` não acrescenta dependências de `src/whatsapp/` nem formatos da Cloud API, e a cerca `src/clinic/channel-fence.test.ts` (F0, implementada) recusa-o contra uma linha de base que só desce; até a fase respetiva chegar, o envio continua por `SendOutboundInput` e pela janela de `src/clinic/inbox/window.ts`.
- **Substituído** (DEC-202) no que toca a marcar no chat: o grafo do [núcleo determinístico](nucleo-deterministico-conversacional.md) e o `applyBookingUpdate` com os intents PR-D e o Flow. O ficheiro `apply-booking-update.ts` já não existe.

## Fora

Não implementes isto. Não está no recorte e não se infere das propostas.

- **Fora** (DEC-061(2), DEC-202): marcar, remarcar ou cancelar no chat. «Sim», 👍, «pode ser» ou um pedido completo não criam nem mudam um compromisso; recebem o «Abrir agenda».
- **Fora** (DEC-104, DEC-202(1)): o LLM oferecer horas, montar propostas ou escolher zona, hora ou slot, no chat ou na página. Pertencer ao catálogo não é escolha da cliente.
- **Fora** (DEC-196(4)): a página web mostrar QR, pedir pagamento, senha ou dados de saúde. O Pix continua no chat.
- **Fora** (DEC-196, DEC-202): voltar a pôr o WhatsApp Flow, o eco, as listas M5 ou o extrator.
