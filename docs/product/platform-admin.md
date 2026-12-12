# Platform Admin — especificação do dashboard interno

**Estado:** recorte, topologia e ordem de trabalho **Confirmados** ([DEC-192](decisions.md), Paulo, 16/11/2026). Mocks PA-01 a PA-11 **Confirmados** (Paulo, 16/11/2026, «aprovado»); PA-01, PA-02 e PA-04 revistos e PA-20 (celular) acrescentado pela [DEC-247](decisions.md) (Paulo, 09/12/2026). Jornadas e requisitos seguem **Propostos** até virarem issues; Q-PA-03 e Q-PA-04 decididas em 17/11/2026 (ver a tabela de perguntas). Custos por clínica (JRN-27, REQ-124, mocks PA-22 a PA-30) **Propostos** pela [DEC-269](decisions.md), sem código; os mocks ainda não foram revistos pelo Paulo. **Data:** 16 de novembro de 2026.

Este documento especifica a interface da Platform Admin (ACT-05). A capacidade e as regras de segurança já estão confirmadas em [ADR-0006](../adr/0006-clerk-platform-admin.md), [ADR-0007](../adr/0007-support-impersonation.md), [ADR-0011](../adr/0011-owner-approval-for-support.md) e DEC-018 a DEC-037; este documento não as repete, só liga cada tela a elas. A spec do painel das clínicas ([ux-ui.md](ux-ui.md)) não se aplica aqui, exceto tokens, componentes e acessibilidade.

## 1. Ponto de partida

| Item | Estado | Notas |
| --- | --- | --- |
| API de tenants, owners, ciclo de vida e exclusão lógica (`/api/platform/tenants/*`) | **Implementado** (#24) | `src/platform/routes.ts`; testes em `f1-platform-admin.md`. |
| API de pedidos e sessões de suporte (`/api/platform/support-*`, `/api/support/*`) | **Implementado** (#26, #27) | `src/support/routes.ts`. |
| Snapshot operacional por clínica (`GET /api/f6/ops/tenants/:id/snapshot`), métricas de conversa, inventário de segredos | **Implementado** (F6) | `src/ops/routes.ts`; só contagens, sem conteúdo. |
| Amostras de revisão, métricas e relatório sombra H1 | **Implementado só por MCP** | `POST /api/mcp/review-central` (DEC-159). |
| Interface da Platform Admin | **Não existe** | Ficou fora de escopo em #24 e #22. É o objeto deste documento. |

## 2. Decisões que orientam a interface

- **Confirmado (DEC-192):** quatro áreas no primeiro recorte — clínicas, suporte, saúde operacional e qualidade da IA.
- **Confirmado (DEC-192):** rota `/admin` no mesmo SPA e Worker, com bundle carregado à parte. A separação exigida pelo ADR-0006 é de autorização, não de deploy; cada rota `/api/platform/*` continua a verificar a flag no Clerk a cada pedido.
- **Confirmado (DEC-192):** desktop primeiro (referência 1440×900). No celular a área só precisa funcionar (leitura e ações sem layout quebrado). É exceção à DEC-039 apenas para a Platform Admin.
- **Confirmado (DEC-192):** spec e mocks antes do código.
- **Confirmado (DEC-018, ADR-0006 §6):** a flag não dá acesso ao conteúdo da clínica. A Platform Admin mostra **metadados e contagens** (estado, membros, integrações, filas, métricas agregadas). Mensagens, contatos e agenda só aparecem dentro de uma sessão de suporte aprovada (DEC-029), na Clinic App, nunca na Platform Admin.
- **Proposto (DEC-269):** a Platform Admin mostra o custo medido de cada clínica a partir de quantidades de uso, nunca de conteúdo; o preço aplica-se na leitura. Ver 6.2.
- **Proposto:** sem WebSocket no primeiro corte; as telas recarregam por ação e por intervalo (30 s na visão geral e no suporte). Motivo: o volume é de um operador; o DO por clínica não tem canal de plataforma. Rever se o pedido de suporte precisar de aviso imediato de aprovação.

## 3. Ator e permissões

ACT-05, superadmin Tredane, conforme [actors-permissions.md](actors-permissions.md).

| Pode | Não pode |
| --- | --- |
| Ver e gerir clínicas, owners e estado (DEC-018, DEC-020/103) | Ler mensagens, contatos, agenda ou anexos fora de sessão de suporte |
| Ver membros (identidade Clerk, papel, estado) | Criar ou remover attendants (é da owner, DEC-103) |
| Pedir, ativar e encerrar sessão de suporte (DEC-029–037) | Prolongar sessão (DEC-033) ou ativar sem aprovação |
| Ver contagens operacionais e alertas por clínica | Ver texto de mensagens na tela de saúde |
| Ver métricas agregadas de IA e o relatório sombra | — ver Em aberto Q-PA-01 sobre amostras com texto |

Qualquer pessoa sem a flag que abra `/admin` vê a mesma resposta de rota inexistente; o cliente não é fonte de autorização.

## 4. Jornadas

### JRN-20 — Abrir a Platform Admin

- **Estado:** Proposto.
- **Ator:** superadmin. **Gatilho:** abre `/admin` ou o atalho no menu da conta.
- **Pré-condições:** sessão Clerk válida.
- **Fluxo:** cliente chama `GET /api/me` → backend devolve `isSuperadmin` verificado no Clerk → cliente carrega o bundle admin → visão geral (PA-01).
- **Alternativas:** sem flag → tela «Página não encontrada», sem pedir o bundle; verificação Clerk indisponível → erro com «Tentar de novo», nunca acesso (fail closed); sessão expira a meio → volta ao login e regressa a `/admin`.
- **Requisitos:** REQ-104, REQ-006.

### JRN-21 — Criar clínica com a primeira owner

- **Estado:** Proposto (capacidade Confirmada em JRN-10).
- **Fluxo:** PA-02 → «Nova clínica» (PA-03) → nome, fuso e e-mail da owner → o backend cria a clínica e **emite um convite de owner** (DEC-194) → abre o detalhe (PA-04) com o estado do convite. **Implementado (PR #848, #842):** `POST /api/platform/tenants` com `ownerEmail`; o `ownerClerkUserId` antigo continua a funcionar. No detalhe: reenviar, cancelar, «Emitir novo convite» (vencido) e «Convidar owner» (sem owner e sem convite em curso) — estes controlos ainda não têm mock (#835).
- **Estado «Em configuração» (DEC-194):** clínica ativa sem owner ativa até o convite ser aceite; é derivado, não existe no D1. O superadmin reenvia ou cancela o convite no detalhe; sem owner ativa não há aprovação de suporte.
- **Alternativas:** e-mail inválido ou já owner → erro no campo; falha a meio → nada criado (a API é atómica); duplo clique → uma só clínica.
- **Requisitos:** REQ-006, REQ-105.

### JRN-22 — Mudar o estado de uma clínica

- **Estado:** Proposto (capacidade Confirmada em JRN-10).
- **Fluxo:** PA-04 → Suspender / Reativar / Excluir → diálogo com motivo obrigatório → endpoint correspondente → estado e auditoria atualizados na mesma tela.
- **Alternativas:** excluir exige escrever o nome da clínica e resulta em `pending_deletion`, não em purga (ADR-0006 §7; purga em #43); suspensa mostra o efeito («equipe e WhatsApp bloqueados»); trocar a última owner usa `owners/replace`, nunca deixa a clínica sem owner.
- **Requisitos:** REQ-006, REQ-105, REQ-106.

### JRN-23 — Pedir e usar sessão de suporte

- **Estado:** Proposto (regras Confirmadas em JRN-11 e DEC-029–037).
- **Fluxo:** PA-04 aba Suporte ou PA-05 → «Pedir suporte» → escolher membro (subject) e motivo → pedido `pending` com prazo de 24 h → quando a owner aprova, botão «Entrar como …» → handoff à Clinic App com banner → contador de 30 min → «Encerrar».
- **Alternativas:** rejeitado, expirado ou revogado pela owner → estado final com motivo, sem botão de entrar; 30 min esgotados → só «Pedir de novo» (DEC-033); pedido de fim do subject (DEC-037) aparece na linha da sessão.
- **Requisitos:** REQ-007, REQ-060 a REQ-066, REQ-107.

### JRN-24 — Investigar uma clínica com problema

- **Estado:** Proposto.
- **Gatilho:** alerta na visão geral, queixa da clínica ou métrica fora do limite.
- **Fluxo:** PA-01 ou PA-06 → linha da clínica → PA-04 aba Saúde (outbox pendente/falhado, envios incertos, jobs LLM abertos/falhados, versão de schema, estado do WhatsApp) → se precisar de ver conteúdo, JRN-23.
- **Alternativas:** DO da clínica não responde → linha marcada «sem resposta» com hora da última leitura; clínica suspensa → saúde mostra só o último snapshot.
- **Requisitos:** REQ-108, REQ-109.

### JRN-25 — Rever a qualidade da IA

- **Estado:** Proposto.
- **Fluxo:** PA-07 → período e clínica (ou todas) → métricas de conversa e relatório sombra H1 → lista de amostras marcadas para revisão (ver Q-PA-01).
- **Requisitos:** REQ-110.

### JRN-26 — Ler as avaliações das clientes

- **Estado:** **Confirmado** (DEC-252, Paulo, 09/12/2026); mock PA-21 **Confirmado** (Paulo, 09/12/2026).
- **Objetivo:** encontrar o que torna a página web da cliente difícil, em todas as clínicas, para melhorar a plataforma.
- **Fluxo:** menu **Avaliações** → clínica ou todas e período (7, 30 ou 90 dias) → números, por propósito e por versão da página → comentários filtrados por resposta ou pesquisados no texto → opcional: Exportar CSV.
- **Dados:** cópia no D1 central, sem nome nem telefone da cliente; o texto do comentário sai aos 90 dias. Não abre sessão de suporte nem lê o DO da clínica.
- **Erros e estados:** sem respostas no filtro, «Nenhuma resposta neste período»; erro de leitura com «Tentar de novo» (PA-13).
- **Requisitos:** REQ-123.

### JRN-27 — Ver o custo de uma clínica e rever o preço

- **Estado:** **Proposto** (DEC-269). Mocks PA-22 a PA-30 **Propostos**.
- **Ator:** ACT-05, superadmin.
- **Objetivo:** saber quanto cada clínica custa por mês e comparar com as premissas de [unit-economics-assinatura.md](unit-economics-assinatura.md), para rever o modelo de preços com números medidos.
- **Gatilho:** fecho do mês, revisão do estudo de preços ou clínica com uso fora do esperado.
- **Pré-condições:** razão de uso a receber dados; tabela de preços com pelo menos uma vigência.
- **Fluxo:** menu **Custos** → mês → lista das clínicas com custo, mensalidade e sobra → linha da clínica → PA-23, aba Custos da PA-04 (custo por linha, premissa ao lado, custo por conversa e por marcação) → opcional: lançar minutos de onboarding ou de suporte por chat; Exportar CSV.
- **Alternativas e erros:** mês em curso mostra «parcial até» com a data da última leitura; linha sem medição mostra «não medido», nunca zero; clínica sem resposta do DO mantém o último total com a hora; sem preço vigente para um modelo, a linha mostra a quantidade e «sem preço», e o total avisa que está incompleto.
- **Resultado:** custo medido por clínica e por mês; nenhuma mudança na clínica.
- **Dados afetados:** razão de uso e lançamentos de tempo no D1 central; tabela de preços. Não lê o DO a pedido nem abre sessão de suporte.
- **Requisitos:** REQ-124.

## 5. Requisitos

| ID | Prioridade | Comportamento e aceite |
| --- | --- | --- |
| REQ-104 | MVP interno | `/admin` só carrega para quem o backend confirma superadmin no pedido atual. `GET /api/me` passa a devolver `isSuperadmin` verificado (hoje é sempre `false`, `src/auth/routes.ts`). **Aceite:** AC-81. |
| REQ-105 | MVP interno | Lista de clínicas com nome, estado, owners, WhatsApp, criação; busca por nome e filtro por estado; detalhe com membros e auditoria da clínica. **Aceite:** AC-82. |
| REQ-106 | MVP interno | Ações de ciclo de vida pedem confirmação com motivo; excluir pede o nome digitado. A tela só mostra o novo estado depois da resposta do servidor (princípio 1 da ux-ui). **Aceite:** AC-83. |
| REQ-107 | MVP interno | Tela de suporte lista pedidos e sessões com estado, prazo restante e owner que decidiu; entrar só aparece com aprovação válida; contador de 30 min vem do `expires_at` do servidor. **Aceite:** AC-84. |
| REQ-108 | MVP interno | Saúde por clínica e global, só com contagens e estados: outbox, envios incertos, jobs LLM, schema, WhatsApp real (substitui o stub de `src/platform/integration-status.ts`). **Aceite:** AC-85. |
| REQ-109 | MVP interno | Visão geral com clínicas por estado, alertas de `evaluateOpsSignals` e suporte pendente/ativo. **Revisto (DEC-247):** tudo o que pede ação numa só fila «Precisa de ação», por gravidade (saúde crítica, suporte aprovado, sessão ativa, pedido à espera da owner, clínica ativa sem owner, saúde em atenção; DEC-258: depois disso, clínica ativa com owner e WhatsApp por ligar há 3 dias ou mais), com uma ação por linha. **Aceite:** AC-85. |
| REQ-110 | MVP interno | Qualidade da IA com métricas agregadas e relatório sombra, pelas mesmas funções que o Review MCP usa, sem duplicar cálculo. **Aceite:** AC-86. |
| REQ-123 | MVP interno | Avaliações das clientes (DEC-252): tela PA-21 só para superadmin, lida da cópia no D1 central (`GET /api/platform/client-feedback` e `.../summary`), com filtro por clínica e período, contagens por resposta, por propósito e por versão da página, e comentários paginados com filtro por resposta e pesquisa; Exportar CSV; abrir e exportar ficam na auditoria. A mesma função serve `list_client_feedback` no Review MCP. Nunca mostra nome nem telefone; o texto some aos 90 dias. **Aceite:** AC-107. |

| REQ-124 | Interno, **Proposto** (DEC-269) | Custos por clínica: razão de uso no D1 central com uma linha por clínica, dia, métrica e modelo, só com quantidades; tabela de preços com vigência; custo calculado na leitura. Tela PA-22 e aba Custos na PA-04 (PA-23), só para superadmin, por mês, com custo por linha, mensalidade, sobra, custo por conversa e por marcação e a premissa do estudo ao lado. Lançamento manual de minutos de onboarding e de suporte; Exportar CSV; lançar, corrigir e exportar ficam na auditoria. Nunca mostra nem guarda texto, nome, telefone ou id de conversa. **Aceite:** AC-108. |

Toda rota nova fica sob `/api/platform/*` com `requireSuperadmin()` e é somente leitura, exceto as já existentes e, se a DEC-269 for confirmada, o lançamento de tempo e a tabela de preços de REQ-124.

## 6. Telas

Mocks **Confirmados** (Paulo, 16/11/2026) em [`docs/design/admin/`](../design/admin/) com previews 1440×900, índice em [screens.md](../design/screens.md#platform-admin-desktop-1440900-confirmado); IDs PA-xx, área TEL-13 na ux-ui. Navegação lateral fixa no desktop: Visão geral · Clínicas · Suporte · Saúde · Qualidade IA · Avaliações (DEC-252; PA-21 **Confirmado**); no celular as cinco áreas ficam numa barra em baixo (PA-20). O menu mostra o ambiente fora de produção e «Ir para clínica» (⌘K / Ctrl+K), que procura por nome ou id (DEC-247).

| ID | Tela | Endpoints existentes | Lacuna de backend |
| --- | --- | --- | --- |
| PA-01 | Visão geral | `GET /api/platform/tenants`, `GET /api/platform/health`, `GET /api/platform/support`, `GET /api/platform/audit`, `GET /api/platform/quality/metrics?sinceHours=168` (cartão Qualidade IA, DEC-247) | — (a fila junta-se no cliente, `buildActionQueue`) |
| Menu | Contadores em Visão geral, Suporte e Saúde (DEC-247) | os mesmos `health`, `support?people=0` (sem nomes do Clerk) e `tenants`, lidos pelo menu uma vez e relidos de minuto a minuto | — (só D1; os contadores saem de `buildActionQueue`, a mesma fila da PA-01) |
| PA-02 | Clínicas (lista) | `GET /api/platform/tenants` (com `lastInboundAt` e `lastAuditAt`), `GET /api/platform/tenant-owners` (nome da owner, Clerk em lote; DEC-247) | Busca/filtro no servidor se a lista crescer |
| PA-03 | Nova clínica | `POST /api/platform/tenants` (`ownerEmail`), `POST .../invitations`, `.../resend`, `.../cancel` | — (implementado em #842) |
| PA-04 | Detalhe da clínica (abas Resumo, Membros, Saúde, Suporte, Auditoria) | `GET/PATCH .../:id`, `suspend`, `reactivate`, `DELETE`, `members`, `owners*`, `.../health`, `.../support`, `GET .../:id/audit` | — (todas as abas implementadas: #829, #830, #833, #831, #832) |
| PA-05 | Suporte | `GET /api/platform/support`, `GET .../tenants/:id/support`, `POST /api/platform/support-requests` | **Pedir e listar: PR #854 (#831).** **Entrar, abrir, encerrar e cancelar pedido: #853 PR 5.** Em cada linha: «Entrar» (pedido aprovado; confirma, ativa, troca o código pelo cookie e abre a Clinic App em modo só de leitura), «Cancelar pedido» (pendente ou aprovado), «Abrir» e «Encerrar» (sessão ativa). As rotas dependem do interruptor `SUPPORT_SESSIONS_ENABLED` (desligado em produção até a lista de verificação do ADR-0017) |
| PA-06 | Saúde global | `GET /api/platform/health` (resumo gravado pelo cron, DEC-193); `GET .../tenants/:id/health`; `POST .../health/refresh` | — (implementado em #833/PR #851) |
| PA-07, PA-12 | Qualidade IA e amostra aberta | `GET /api/platform/quality/{metrics,shadow,samples,samples/:id}` — as mesmas funções do Review MCP (DEC-159) | — (implementado em #834) |
| PA-21 | Avaliações das clientes (DEC-252, mock **Confirmado**) | — | Tabela central no D1 com cópia de cada resposta e limpeza do texto aos 90 dias por cron; `GET /api/platform/client-feedback` (+ `summary`, `export.csv`); tool `list_client_feedback` no Review MCP; evento de auditoria ao abrir e ao exportar |
| PA-08 a PA-11 | Abas Membros, Saúde, Suporte e Auditoria do detalhe | ver 6.1 | ver 6.1 |
| PA-22 a PA-28 | Custos, aba Custos do detalhe, Preços e câmbio, diálogos «Lançar tempo», «Lançar fatura», «Novo preço» e «Mudar um valor», e o mês aberto (DEC-269, mocks **Propostos**) | — | ver 6.2 |

Estados obrigatórios em todas: carregando, vazio, erro com repetir, sessão expirada; PA-04 e PA-06 também «clínica sem resposta». **Desenhados em PA-13 a PA-19 (#835, Confirmados, Paulo 17/11/2026)**: estados transversais, página não encontrada, diálogos de suspender/reativar, excluir, pedir suporte e substituir owner, e a clínica em configuração.

**Dados que faltavam na DEC-247 (09/12/2026).** Os quatro estão implementados, sem leituras ao DO (DEC-018, Q-PA-02); só o nome da owner sai do Clerk:

- **«Última atividade» na PA-02:** `GET /api/platform/tenants` devolve `lastInboundAt` (último recibo `kind = 'message'` em `whatsapp_webhook_receipts`, índice `(tenant_id, created_at)`) e `lastAuditAt` (`MAX(occurred_at)` em `central_audit_events`, índice `(tenant_id, occurred_at)`). A lista mostra o mais recente com a origem («mensagem recebida» ou «evento na auditoria»). Só instantes: nem corpo, nem telefone. Limite: a clínica demo e o laboratório (sem número ligado) só têm a auditoria; uma clínica que só envia (sem receber) aparece pela auditoria.
- **Contadores no menu:** Visão geral (toda a fila), Suporte e Saúde contam os itens da mesma `buildActionQueue` da PA-01, para nunca divergirem. O menu lê o resumo de saúde, o suporte com `?people=0` (sem chamadas ao Clerk) e a lista de clínicas uma vez e relê de minuto a minuto: três leituras do D1 por minuto enquanto a Platform Admin está aberta, não a cada troca de tela. Se uma falhar, o menu fica sem números.
- **Cartão Qualidade IA na PA-01:** `GET /api/platform/quality/metrics?sinceHours=168` já lê só o D1 (`conversation_quality_episodes` e falsas confirmações), sem fan-out aos DOs; o cartão mostra conversas de marcação, horário confirmado, pediram a equipe e falsas confirmações, com «Abrir Qualidade IA». Custo: uma leitura a mais ao abrir a visão geral; a consulta percorre os episódios da janela, o que serve enquanto o volume for de piloto.

- **Nome da owner na PA-02** (Paulo, 09/12/2026: «implementa o nome da owner com getUserList em lote», opção (a)): rota própria `GET /api/platform/tenant-owners`, lida só pela lista, devolve as owners ativas por clínica com nome e e-mail do Clerk. O leitor de perfis passou de um `users.getUser` por pessoa para `users.getUserList` em lotes de até 100 ids: uma chamada ao Clerk por 100 owners, e as outras telas que já pediam nomes (Membros, Suporte, Auditoria, equipe da clínica) também ficam com uma chamada por lote. A visão geral, o ⌘K, a Qualidade IA e o menu não leem esta rota. Se o Clerk falhar, a lista segue sem nomes; uma conta que o Clerk já não devolve fica só com o id. A lista mostra o nome (senão o e-mail, senão o id) sob o nome da clínica, com «+N» quando há mais de uma owner. Descartadas: guardar o nome no D1 ao aceitar o convite (desatualiza) e mostrar o e-mail do convite.

### 6.1 Abas do detalhe da clínica (PA-04, PA-08 a PA-11)

**Estado:** **Confirmado** (Paulo, 16/11/2026, «Aprovado») com os mocks PA-08 a PA-11 em `docs/design/admin/`. Q-PA-04 decidida (volume só números, [#881](https://github.com/intentzero/tredane/issues/881)); continuam as lacunas de backend abaixo. O cabeçalho (nome, estado, ações Pedir suporte / Suspender / Excluir) e o alerta de saúde são comuns a todas as abas; a aba ativa fica na URL (`/admin/clinicas/:id/membros`) para poder ser partilhada.

**Membros (PA-08).** Fonte: `GET /api/platform/tenants/:id/members` (inclui revogados).
- Colunas: pessoa (nome e e-mail), papel (Owner, Attendant), estado (Ativo, Revogado), entrou em, revogado em.
- Filtro: Ativos (padrão) · Revogados · Todos. Contador na aba = ativos.
- Ações só sobre owners (DEC-018, DEC-103): Adicionar owner, Substituir, Remover; Remover fica desativado com a razão quando é a última owner ativa (`last_owner_protected`). Sobre attendants não há ação, com a frase «Attendants são geridos pela owner na Equipe da clínica».
- Convites pendentes: **fora** deste corte (não há rota de plataforma); a linha da owner convidada na criação mostra «Convite enviado» enquanto não aceita.
- **Lacuna de backend:** a rota devolve só `clerkUserId`. Nome e e-mail vêm do Clerk Backend API em lote, com o mesmo cuidado de custo já em aberto no ADR-0006; se o Clerk falhar, a linha mostra o id e «Nome indisponível», sem bloquear a tela.

**Saúde (PA-09).** Fonte: `GET /api/f6/ops/tenants/:id/snapshot` (`getOpsSnapshot`) e `evaluateOpsSignals`.
- Faixa de alertas da clínica com sinal, valor, limiar e desde quando.
- Cartões: Envios (outbox pendente, falhado, incertos), WhatsApp (estado e último erro, sem número de telefone), IA (jobs na fila e falhados na última hora — **lacuna**: ainda não estão no snapshot), Dados (versão do schema e se está pronta).
- Volume: contatos, mensagens, marcações e anexos, só como números (Q-PA-04, **implementado** em #881): o cron grava as quatro contagens em `tenant_health_summary` (migração 0026) e o cartão «Volume» vem depois de «Dados»; linhas antigas mostram «—» até à próxima leitura.
- Hora da leitura e «Atualizar»; DO sem resposta mostra a última leitura válida com a hora.

**Suporte (PA-10).** Fonte: as mesmas rotas do PA-05, filtradas pela clínica.
- Sessão ativa no topo (como no PA-05), depois o histórico desta clínica: quando, como quem, motivo, estado final, quem decidiu, duração.
- «Pedir suporte» abre o diálogo já com a clínica escolhida; o membro (subject) só pode ser alguém ativo na clínica.
- **Lacuna de backend:** listar pedidos por clínica do lado da plataforma (hoje há só `GET` por id).

**Auditoria (PA-11).** Fonte: `central_audit_events` filtrado por `tenant_id` (índice `central_audit_tenant_occurred_idx` já existe). **Lacuna:** `GET /api/platform/tenants/:id/audit`, paginado por `occurred_at`.
- Colunas: quando, ator, sobre quem (subject), ação em português, resultado (Feito, Negado, Falhou), sessão de suporte quando houver.
- Filtros: período e tipo — Clínica (`tenant.*`), Owners e membros (`owner.*`, `membership.*`, `invitation.*`), Suporte (`support.*`), E-mail (`email.*`).
- Linha expande para mostrar `metadata_json` como lista chave–valor, sem texto clínico (a auditoria não guarda conteúdo, ADR-0006).
- Só leitura; «Carregar mais» em blocos de 50; sem exportar neste corte.

### 6.2 Custos por clínica (PA-22 e PA-23, aba Custos da PA-04)

**Estado:** **Proposto** (DEC-269). Mocks PA-22 `Custos`, PA-23 `ClinicaCustos` PA-24 `DialogoLancarTempo`, PA-25 `PrecosCambio`, PA-26 `DialogoLancarFatura`, PA-27 `DialogoNovoPreco`, PA-28 `DialogoMudarValor`, PA-29 `CustosMesAberto` e PA-30 `ClinicaCustosMesAberto` em [`docs/design/admin/`](../design/admin/) (**Propostos**, 10/12/2026, com dados fictícios). Passos 1 a 6 implementados (ver abaixo e DEC-269; a Q-PA-07 foi resolvida a 12/12/2026: rateio por mensagens, sem o mínimo da conta); o resto não é requisito de implementação até o Paulo decidir a DEC e a pergunta Q-PA-06.

**O que se mede.** Cada linha de custo do estudo ganha uma quantidade medida por clínica:

| Linha do estudo | Quantidade na razão | Onde se captura | O que existe hoje |
| --- | --- | --- | --- |
| IA | tokens por modelo: entrada, saída, escrita de cache, leitura de cache | Worker, ao terminar o job da fila `tredane-llm-*` (DEC-188); DO da clínica para `suggestReply`, levado ao D1 pelo cron do resumo de saúde (DEC-193) | `input_tokens` e `output_tokens` lidos por chamada em `src/ai/gateway/anthropic.ts`, sem soma por clínica; tokens de cache não lidos |
| Suporte e onboarding | minutos, por tipo (onboarding, suporte por chat, sessão de suporte) | Duração da sessão de suporte (ADR-0017), automática; o resto lançado à mão na aba Custos | Sessões com início e fim; nenhum lançamento manual |
| WhatsApp | mensagens enviadas por categoria (serviço, utilidade, modelo) | Caminho de envio, na confirmação de aceite pela Meta | Não contado por categoria. Quem paga é a clínica (premissa **Proposta** do estudo); a contagem serve para testar essa premissa |
| Infra Cloudflare | mensagens da clínica no mês (recebidas e enviadas), divisor do rateio da fatura (Q-PA-07) | Cron do resumo de saúde | Implementado (passo 6): o DO conta as mensagens do mês corrente e do anterior e o cron grava-as em `tenant_usage_monthly` |
| Volume (divisor) | conversas, marcações, profissionais com coluna na agenda (DEC-230) | Cron do resumo de saúde | Parte no resumo de saúde |

**Dados.** Proposta de três tabelas no D1 central, todas com `tenant_id`:

- **Uso do modelo — implementado (passo 1, ver DEC-269):** `tenant_ai_usage (call_id, tenant_id, occurred_at, source, model, purpose, ok, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens)`, migração D1 `0038`. Uma linha por chamada cobrada ao provedor, e não uma soma por dia: uma mensagem da fila reentregue que chama o modelo outra vez gasta outra vez e conta outra vez; gravar a mesma chamada duas vezes não conta (`call_id` é a chave). `purpose` é o perfil do pedido (`extract`, `exception`…) ou o `kind`; `source` é `worker_queue` ou `clinic_do`. Uma falha que o provedor cobrou (`invalid_response`) conta, com `ok = 0`; um timeout sem resposta não conta. O medidor (`MeteredAiAdapter`, `src/ai/usage-meter.ts`) envolve o adaptador do gateway nos dois sítios onde ele é criado, a fila (`src/ai/llm-queue-consumer.ts`) e o DO (`toAiAssistDeps`), por isso qualquer chamada nova ao modelo fica medida sem mexer no sítio que a faz. O DO grava direto no D1, como já faz com a qualidade da conversa; o transporte pelo cron do resumo de saúde deixou de ser preciso para o modelo. A gravação nunca bloqueia nem parte o atendimento: um erro fica só no log `ai.usage.write_failed`. O simulado não é medido. Leitura: `GET /api/platform/ai-usage?month=AAAA-MM` (superadmin), só tokens por clínica e modelo no mês de `America/Sao_Paulo`, sem preço. Apagada na purga da clínica até a Q-PA-06 decidir outra retenção.
- `tenant_usage_daily (tenant_id, day, metric, model, quantity)`: **Proposto** para as outras métricas (WhatsApp, R2), quando forem medidas; chave nas quatro primeiras colunas, escrita por soma com idempotência por job. As mensagens do rateio da infra não usam esta tabela (ver abaixo).
- **Infra Cloudflare — implementada (passo 6, ver DEC-269; Q-PA-07 resolvida a 12/12/2026):** migração D1 `0042` (`admin_schema` 32). `tenant_usage_monthly (tenant_id, month, metric, quantity, read_at)`, com `metric = 'messages'`: o `getOpsSnapshot` do DO conta as mensagens recebidas e enviadas (as de sistema não contam) do mês corrente e do anterior em `America/Sao_Paulo`, e o cron do resumo de saúde regrava as duas a cada leitura, por isso a contagem de um mês fecha sozinha nas primeiras leituras do mês seguinte e recua a meses já passados sem migração do DO. Uma falha ao gravar só deixa o log `ops.usage.write_failed`; o resumo de saúde não muda. `cloudflare_invoices (id, month, amount_usd_micros, reference, created_at, actor_clerk_user_id)`, sem `tenant_id`: a fatura só se lança para um mês fechado (`month_open`), entre US$ 0,01 e US$ 100 000, com referência opcional numa linha; não se edita, e lançar de novo para o mesmo mês acrescenta uma linha e vale a última (auditoria `cost_invoice.set` com o antes e o depois). O mínimo da conta é um valor da plataforma em `cost_rates` (`cf_minimum_usd`), que a migração traz a US$ 5 (plano Workers Paid) desde 01/10/2026 e se muda em «Mudar um valor». Cálculo na leitura (`src/costs/infra-cost.ts`): parte repartida = fatura − mínimo (nunca abaixo de zero); cada clínica recebe a parte proporcional às mensagens dela no mês; câmbio, tributo da remessa e mínimo são os do último dia do mês; o mínimo (ou a fatura, se for menor) fica como custo fixo da plataforma, fora das clínicas. **Proposto nesta implementação, a rever:** sem mensagens no mês, a parte repartida fica «sem clínica» e aparece à parte; sem o mínimo na tabela nada se reparte e o mês fica incompleto. As clínicas de teste contam no rateio, mas a parte delas vai para a plataforma (ver «Clínica de teste»). Rotas de superadmin: `GET /api/platform/infra-cost?month=` e `POST /api/platform/cloudflare-invoices`; as faturas vêm também em `GET /api/platform/cost-rates`. `tenant_usage_monthly` é apagada na purga da clínica até a Q-PA-06 decidir outra retenção.
- **Tempo de gente — implementado (passo 4, ver DEC-269):** `tenant_time_entries (id, tenant_id, day, kind, minutes, note, created_at, actor_clerk_user_id, updated_at, updated_by_clerk_user_id, deleted_at, deleted_by_clerk_user_id)`, migração D1 `0040`. `kind` é `onboarding` ou `support_chat`; 1 a 600 minutos; dia entre a criação da clínica e hoje (São Paulo); `note` até 120 caracteres numa linha, texto do superadmin sem dados de clientes da clínica (a nota não vai para a auditoria, só se havia nota). Corrigir grava `updated_*`; apagar grava `deleted_*` e a linha deixa de contar; cada mudança grava `cost_time.create`, `cost_time.update` ou `cost_time.delete` na auditoria central com a clínica. A sessão de suporte não se lança: conta pela duração (`support_sessions`), do início ao fim; o fim é terminar ou revogar e, se expirou, o último uso, nunca além do prazo (regra **proposta**). O custo calcula-se na leitura (`src/costs/people-cost.ts`): minutos × hora interna em vigor no dia; o onboarding reparte-se em N meses a partir do mês do dia (N = diluição em vigor nesse dia). Sem hora ou diluição na tabela, o lançamento fica fora e o mês incompleto. Rotas de superadmin: `GET /api/platform/people-cost?month=` e `GET|POST /api/platform/tenants/:tenantId/time`, `PATCH|DELETE …/time/:id`. Apagada na purga da clínica até a Q-PA-06 decidir outra retenção.

- **Plano e mensalidade — implementado (passo 5, ver DEC-269; Q-PA-08 resolvida pela opção (a)):** `tenant_plans (id, tenant_id, plan, cycle, valid_from, created_at, actor_clerk_user_id)`, migração D1 `0041` (`admin_schema` 31). `plan` é `estudio`, `clinica`, `casa` ou `none` (sem mensalidade: demo, cortesia, clínica que deixou de pagar); `cycle` é `mensal` ou `anual`, vazio com `none`. Só se acrescentam linhas: vale a de maior `valid_from` até ao dia e, no mesmo dia, a última gravada. A primeira definição pode recuar até à criação da clínica; depois, cada mudança começa hoje ou depois, para um mês fechado não mudar. Cada mudança grava `tenant.plan_set` na auditoria central com o antes e o depois. O preço de cada plano vive em `cost_rates` (`plan_fee_brl`, `model` = `plano:ciclo`; no anual, o mensal equivalente) com a mesma regra de vigência; a migração traz as mensalidades de referência **Confirmadas** a 19/11/2026 (R$ 149/124, 247/206, 397/331, [unit-economics-assinatura.md](unit-economics-assinatura.md)). Mensalidade do mês = plano e preço em vigor no último dia do mês (no mês aberto, hoje), sem rateio de mês parcial; imposto da nota = mensalidade × alíquota do mesmo dia; sobra = mensalidade − imposto da nota − custo medido, **antes da infra**, e sem valor quando falta o preço, a alíquota ou o custo está incompleto. Estas três regras do cálculo são **Propostas** nesta implementação. Rotas de superadmin: `GET /api/platform/revenue?month=`, `GET|POST /api/platform/tenants/:tenantId/plan` e `POST /api/platform/cost-rates/plans`. Apagada na purga da clínica até a Q-PA-06 decidir outra retenção.
- **Tabela de preços — implementada (passo 2, ver DEC-269):** `cost_rates (id, metric, model, value_micros, valid_from, source, created_at, actor_clerk_user_id)`, migração D1 `0039`, sem `tenant_id`: é da plataforma. `metric` é fechada: `ai_input`, `ai_output`, `ai_cache_write`, `ai_cache_read` (US$ por milhão de tokens, por modelo) e `fx_usd_brl`, `remittance_tax`, `invoice_tax`, `internal_hour_brl`, `onboarding_dilution_months` (valores da plataforma, `model = ''`). O valor guarda-se × 1 000 000 em inteiro; `valid_from` é o dia em `America/Sao_Paulo`. Regras, em `src/costs/rates.ts`: só se acrescentam linhas; cada mudança grava `cost_rate.set` na auditoria central; um valor novo começa hoje ou depois (até um ano à frente); um preço nunca em vigor antes de hoje pode recuar («Definir preço»), porque não reescreve nada. **Proposto nesta implementação, a rever:** duas linhas com a mesma data valem pela gravada por último, para corrigir um erro do próprio dia sem apagar nada. Rotas de superadmin: `GET /api/platform/cost-rates` (em vigor hoje, modelos com uso e sem preço, histórico), `POST /api/platform/cost-rates/models` (os quatro preços de um modelo, PA-27) e `POST /api/platform/cost-rates/values` (um valor da plataforma, PA-28).
- **Custo do modelo na leitura — implementado (passo 2):** `GET /api/platform/ai-cost?month=AAAA-MM` soma o uso de cada dia de São Paulo ao preço do modelo, ao câmbio e ao tributo da remessa em vigor nesse dia (`src/costs/ai-cost.ts`): US$, reais e remessa por clínica e modelo. Um dia com uso e sem preço não entra no custo e aparece em `missing` com o primeiro dia em falta; a clínica e o mês ficam incompletos. A fatura da Cloudflare (PA-26), a hora interna e o imposto da nota guardam-se já, mas só entram no custo com o tempo de gente e a infra.

O custo não se grava: calcula-se na leitura com o preço vigente no dia de cada linha.

**Tela — implementada com o que já se mede (passos 3 a 5, ver DEC-269).** Código em `src/client/admin/custos/`; rotas `/admin/custos`, `/admin/custos/precos` e a aba `/admin/clinicas/:id/custos`. O que entrou e como difere dos mocks:

- **Área Custos (PA-22, PA-29):** abre no último mês fechado; se esse mês não tiver uso medido nem tempo (só ter plano não conta), passa ao mês aberto. Cartões: mensalidades e quantas clínicas pagam, custo (IA, infra quando há fatura, remessa e gente), sobra (depois da infra com a fatura do mês; antes da infra sem ela; diz quando só parte das clínicas tem sobra), tempo de gente e a parte dele no custo, IA em dólar com as chamadas. Tabela: clínica (com os modelos usados), mensalidade com o plano, IA, infra (a parte da fatura, ou «não medido» sem fatura, sempre com as mensagens do mês), remessa («IA e infra» ou «só IA»), gente (reais e tempo do mês), custo, sobra e chamadas, pela menor sobra; sem plano ou sem valor, no fim, pelo maior custo. Mês fechado sem fatura: faixa âmbar «Falta a fatura da Cloudflare» com «Lançar fatura». Com fatura, uma linha por baixo da tabela diz o mínimo da conta que ficou como custo fixo da plataforma. Exportar CSV gera o ficheiro no navegador, com plano, mensalidade, imposto da nota, mensagens, infra e sobra (e se a sobra inclui a infra). Conversas, custo por conversa, filtro por plano e a tabela «Medido e premissa do estudo» ficam de fora até haver o divisor de volume e a infra.
- **Aba Custos (PA-23, PA-30):** abre pela mesma regra do mês, olhando só para o uso desta clínica. O cartão «Plano» mostra o plano de hoje, o preço e desde quando, uma mudança já marcada e «Mudar plano» (ou «Definir plano»), em vez do plano no cabeçalho do mock; o diálogo escolhe Estúdio, Clínica, Casa ou Sem mensalidade, o ciclo e a data de início, e mostra o preço em vigor. Cartões: mensalidade do mês com o plano e o imposto da nota, custo, sobra antes da infra, tempo de gente e IA em dólar; linha a linha (IA com os tokens e os modelos, infra, remessa, suporte com sessões e lançamentos, onboarding com os meses que ainda se diluem, custo). «Tempo lançado em {mês}» lista lançamentos e sessões de suporte («automático», sem ações), com «Lançar tempo», «Corrigir» e «Apagar». «Últimos seis meses» (implementado a 12/12/2026, Paulo: «Vista de seis meses»): o mês corrente e os cinco anteriores, sem os meses antes da criação da clínica (o da criação diz «parcial, desde dd/mm», no fuso de São Paulo); custo (com «até agora», «sem infra» ou «incompleto»), barra do custo sobre a mensalidade (tracejada no mês aberto, vermelha acima da mensalidade) e sobra em percentagem da mensalidade com o valor em reais, pela cor da sobra (vermelho abaixo de zero, âmbar abaixo de 20 %, verde acima); o mês aberto fica em «—» e uma clínica sem plano diz «sem plano». Cada mês sai do mesmo cálculo da vista do mês (as quatro leituras de custo por mês), por isso os números batem. Sem diferença da premissa e sem WhatsApp neste corte.
- **Faixas:** mês aberto (âmbar) com a hora da leitura; valor em falta na tabela (vermelho) com o primeiro dia, e «incompleto: falta preço» na clínica.
- **Preços e câmbio (PA-25):** «Em vigor hoje» com os seis valores da plataforma (o sexto é o mínimo da Cloudflare; ou «sem valor»), modelos de IA com «Novo preço» e, sem preço, a linha em vermelho com os tokens do mês fora do custo e «Definir preço»; histórico com antes, depois, fonte, quem e quando. «Quem» diz «Superadmin» ou, para linhas gravadas direto no D1 por um agente, «Agente (D1 direto)»; o nome da pessoa fica na auditoria. A secção «Fatura da Cloudflare» lista as faturas por mês (a substituída fica marcada) com «Lançar fatura».
- **Diálogos (PA-27, PA-28):** data, valores com o de hoje por baixo e o campo alterado marcado, fonte opcional; a percentagem escreve-se em pontos e guarda-se como fração. «Definir preço» abre com a data no primeiro dia sem preço; um valor da plataforma nunca definido também pode recuar. O servidor continua a decidir (`date_in_past`). **Sem simulação** neste corte: precisa do uso do último mês fechado com preço.
- **Preços e câmbio (PA-25):** ganha «Mensalidades dos planos», com o mensal e o anual (mensal equivalente) de cada plano e «Mudar», que abre o diálogo da mensalidade com a mesma regra de data dos outros valores.
- **Clínica de teste (Paulo, 12/12/2026: «Marca no cadastro», «Custo da plataforma»):** marca `tenants.is_test` (D1 `0043`, `admin_schema` 33; a migração marca a demo e a clínica do laboratório de staging). No cartão «Plano» da aba Custos, «Marcar como clínica de teste» e «Tirar a marca de teste» mudam na hora (`POST /api/platform/tenants/:tenantId/test-clinic`, só superadmin, auditoria `tenant.test_clinic.set` com o antes e o depois). Na área Custos a clínica de teste sai da tabela «Clínicas», dos cartões e da sobra e aparece na secção «Clínicas de teste» (IA, infra «da plataforma» com as mensagens, gente, custo e chamadas); a parte dela na fatura conta-se pelas mensagens como as outras e soma-se ao custo fixo da plataforma, por isso as clínicas reais pagam só a sua parte. Na aba da clínica a sobra diz «clínica de teste» e a linha Infra «da plataforma»; nos últimos seis meses a sobra diz «teste». O CSV ganha a coluna `teste`. **Proposto, a rever:** a marca é a de hoje e vale para todos os meses, sem histórico por mês.
- **Lançar fatura (PA-26):** mês (os 12 últimos fechados; abre no mais recente sem fatura, e um mês já lançado diz «já lançada» e que lançar de novo substitui), valor em US$ e referência opcional; mostra o câmbio e o mínimo do último dia do mês e quanto vai para as clínicas e quanto fica como custo fixo. Difere do mock: o rateio é pelas mensagens (Q-PA-07), não pelos pedidos ao DO.
- **Aba Custos e infra:** a linha Infra mostra as mensagens da clínica e a parte delas no mês e, com a fatura, «Fatura de US$ X menos o mínimo da conta, repartida pelas mensagens de cada clínica» e o valor em reais; os tributos da remessa passam a somar a parte da infra.
- **Lançar tempo (PA-24):** dia (hoje por padrão, entre a criação da clínica e hoje), minutos, tipo Onboarding ou Suporte por chat, nota opcional com contador; mostra o custo à hora interna do dia e, no onboarding, em quantos meses se dilui e quanto cabe por mês. Depois de lançar, a aba passa ao mês do dia escolhido. Apagar pede confirmação. O cabeçalho não mostra o plano (Q-PA-08) e «Quem» diz «Superadmin», não o nome.

**Isolamento.** As leituras filtram sempre por `tenant_id`; a área só existe sob `/api/platform/*` com `requireSuperadmin()`. A owner e a equipe da clínica não veem custos. O DO da clínica só envia contadores no resumo que já envia; a Platform Admin continua sem ler o DO a pedido (Q-PA-02).

**Tela.**

- **Custos (PA-22):** item «Custos» no menu, depois de Avaliações. Mês (padrão: o anterior fechado); cinco cartões com o total da plataforma (mensalidades, custo medido, sobra, tempo de gente e a parte dele no custo, custo por conversa); tabela com uma linha por clínica: plano e profissionais, mensalidade, IA, infra, remessa, gente (reais e tempo), custo, sobra em percentagem e em reais, conversas e custo por conversa. Abre pela menor sobra; filtro por plano. Segunda tabela «Medido e premissa do estudo, por plano». «Preços e câmbio» abre a PA-25. Exportar CSV. O custo por marcação fica só na PA-23.
- **Sobra:** mensalidade menos o imposto da nota (alíquota na tabela de preços) menos o custo medido, como na fórmula do estudo. Cor: vermelho abaixo de zero, âmbar abaixo de 20 %, verde acima; a percentagem aparece sempre escrita.
- **Aba Custos da PA-04 (PA-23):** entre Suporte e Auditoria. Os mesmos números da clínica, linha a linha, com quantidade medida, medido, premissa do estudo e diferença; o WhatsApp aparece por baixo do total, só com a contagem, por ser pago pela clínica. Últimos seis meses com custo, barra do custo sobre a mensalidade e sobra. Tempo lançado no mês, com a sessão de suporte marcada «automático», e «Lançar tempo».
- **Lançar tempo (PA-24):** diálogo sobre a PA-23 com dia (padrão hoje; não aceita dia futuro nem anterior à criação da clínica), minutos (1 a 600), tipo Onboarding ou Suporte por chat (a sessão de suporte não se lança: entra sozinha) e nota opcional até 120 caracteres, com o lembrete de não pôr nome nem dados de clientes da clínica. Mostra o custo do lançamento à hora vigente no dia. Com Onboarding, o aviso troca para «diluído em 12 meses a partir deste mês». O lançamento entra no mês do dia escolhido; corrigir ou apagar recalcula esse mês, mesmo fechado, e fica na auditoria com quem e quando. O cabeçalho mostra o plano, o que depende de Q-PA-08.
- **Preços e câmbio (PA-25):** aberta pela PA-22. Cartões «Em vigor hoje» com câmbio do dólar, tributos da remessa, hora interna, imposto da nota e diluição do onboarding, cada um com a data de início; tabela dos modelos de IA (US$ por milhão de tokens de entrada, saída, escrita e leitura de cache, com «Novo preço»); faturas mensais da Cloudflare em dólar e em reais, com «Lançar fatura»; histórico de todas as mudanças (vale desde, antes, depois, quem, quando). Um modelo com uso e sem preço aparece em vermelho com «Definir preço», e um aviso no topo diz que o custo do mês fica incompleto. **Regras propostas:** um preço novo só começa hoje ou depois, por isso meses fechados não mudam; nada se apaga; cada mudança vai para a auditoria. A fatura da Cloudflare é a exceção: chega depois de o mês fechar, e até ser lançada a linha Infra desse mês mostra «não medido»; o valor em reais usa o câmbio do último dia do mês. **Em aberto:** como corrigir um preço lançado com erro para um mês já fechado (hoje a regra não deixa).
- **Mudar um valor (PA-28):** diálogo sobre a PA-25, aberto em «Mudar um valor». Escolhe um dos valores da plataforma (câmbio do dólar, tributos da remessa, hora interna, imposto da nota, diluição do onboarding), o novo valor com o de hoje por baixo, a data de início (hoje ou depois; o atual vale até à véspera) e a fonte opcional. Mostra uma simulação com o uso do último mês fechado, que não muda esse mês. O câmbio converte a IA ao valor de cada dia e a fatura da Cloudflare ao do último dia do mês.
- **Novo preço (PA-27):** diálogo sobre a PA-25, aberto em «Novo preço» de um modelo. Data de início (hoje ou depois; o preço atual vale até à véspera), os quatro preços em US$ por milhão de tokens, cada um com o valor de hoje por baixo e o campo alterado destacado, e fonte opcional. Mostra uma simulação com o uso do último mês fechado (antes → depois e a diferença), que não muda esse mês. **Regra proposta para «Definir preço»** (modelo com uso e sem preço): abre o mesmo diálogo sem valores de hoje e a data pode recuar até ao primeiro dia de uso sem preço, porque não há preço anterior a reescrever; se esse dia estiver num mês fechado, esse mês deixa de ficar incompleto e a mudança fica na auditoria.
- **Lançar fatura (PA-26):** diálogo sobre a PA-25. Mês (só meses fechados sem fatura), valor em US$ e referência opcional; mostra o câmbio do último dia do mês tirado da tabela, o valor em reais, o mínimo da conta que fica de fora (custo fixo da plataforma) e que o resto se reparte pelas mensagens de cada clínica nesse mês (Q-PA-07). **Regra proposta:** a fatura não se edita; lançar de novo para o mesmo mês substitui o valor, e as duas ficam no histórico e na auditoria. É a única forma de mudar um mês fechado, e só na linha Infra.
- **Mês aberto e «não medido» (PA-29, PA-30):** o mês corrente aparece como «Dezembro de 2026 · aberto», com a hora da última leitura e uma faixa âmbar que explica o que ainda falta (fatura da Cloudflare; modelo sem preço, quando houver). Até a fatura ser lançada, a infra mostra «não medido» em cada clínica e na linha a linha, mas a quantidade (pedidos, anexos) já aparece; a remessa conta só a parte da IA («só IA»). O custo diz «até agora, sem infra». A sobra, a comparação com a premissa e a diferença por linha ficam em «—» até o mês fechar, porque dez dias contra um mês inteiro induzem em erro. Com o mês aberto, a PA-22 ordena pelo maior custo em vez da menor sobra. Nos últimos seis meses, o mês aberto tem a barra tracejada. A coluna Gente da PA-22 soma suporte e a parte diluída do onboarding; a PA-23 separa as duas linhas.
- **Estados:** carregando, vazio («Ainda não há uso medido neste mês»), erro com repetir, mês parcial, linha «não medido», linha «sem preço».
- Desktop primeiro, como o resto da Platform Admin (DEC-192).

**Limites.** O rateio da infra é uma estimativa: a linha diz que é a fatura repartida pelas mensagens. Clínicas de teste aparecem à parte e não entram nos totais nem na sobra (implementado, ver «Clínica de teste» abaixo). A mensalidade vem do plano no cadastro da clínica (Q-PA-08, opção a); sem plano, a clínica fica fora das mensalidades e da sobra. A sobra é antes da infra até a fatura da Cloudflare do mês entrar (PA-26).

## 7. Em aberto

| ID | Pergunta | Opções | Decide | Bloqueia |
| --- | --- | --- | --- | --- |
| Q-PA-01 | **Resolvida (Paulo, 16/11/2026: «sim»):** PA-07 mostra o texto das amostras de revisão, como o Review MCP já faz ao superadmin (DEC-159). | Opção (b). Descartada: só ids. | Paulo | **Implementado no PR #(qualidade IA, #834):** PA-07 revisto e PA-12 novo; o telefone sai mascarado e cada leitura de texto fica na auditoria (`review.sample.read`) |
| Q-PA-02 | **Resolvida (Paulo, 16/11/2026):** a saúde global lê um **resumo periódico gravado no D1** (cron), não o DO a cada pedido. | Opção (b). Descartada: fan-out aos DOs a pedido. | Paulo | PA-06 e PA-01 mostram a hora do resumo; PA-09 (clínica) pode atualizar o snapshot da própria clínica a pedido |
| Q-PA-03 | Aviso de aprovação de suporte em tempo real para o superadmin | polling 30 s (proposto) ou canal próprio | Paulo | Não bloqueia o primeiro corte. **Decidido (Paulo, 17/11/2026): canal em tempo real**, na issue [#880](https://github.com/intentzero/tredane/issues/880) (fora do #853) |
| Q-PA-04 | A aba Saúde pode mostrar volume (contatos, mensagens, marcações, anexos) da clínica? | **Decidido (Paulo, 17/11/2026): (a) sim, só números**, como o snapshot já faz. Descartada: (b) só sinais de falha. O PR #851 (#833) ainda não mostra volume. | Paulo | Mock PA-09. Issue [#881](https://github.com/intentzero/tredane/issues/881); o mock PA-09 passa a mostrar o volume |

| Q-PA-05 | **Resolvida (Paulo, 11/12/2026: «sim, começa o passo 4»):** opção (a), onboarding e suporte por chat lançados à mão e sessão de suporte contada sozinha pela duração. Descartada: (b) só o automático. | (a) sim (b) só o automático | Paulo | Passo 4 do DEC-269 (ver §6.2) |
| Q-PA-06 | (DEC-269) O que acontece à razão de uso quando a clínica é excluída e purgada? | (a) apagar com a clínica; (b) guardar os totais mensais sem `tenant_id`, só com o plano, para o histórico de preços (**proposto**); (c) guardar tudo | Paulo, com o parecer jurídico pendente | A purga (#43, VAL-09) e a política de retenção |
| Q-PA-07 | **Resolvida (Paulo, 12/12/2026: «Rateio por mensagens», «Tirar o mínimo»):** rateio da fatura da Cloudflare do mês fechado na proporção das mensagens de cada clínica no mês, depois de tirar o mínimo da conta (Workers Paid, US$ 5), que fica como custo fixo da plataforma. Descartadas: pedidos ao DO (pedia um contador novo no DO para uma linha de poucos reais), Analytics Engine (mais código e manutenção) e premissa fixa (não testa o estudo); repartir a fatura toda (com poucas clínicas cada uma carregaria parte grande do mínimo). | (a) pedidos ao DO (b) Analytics Engine (c) mensagens (d) premissa fixa | Paulo | Passo 6 do DEC-269 (ver §6.2) |
| Q-PA-08 | **Resolvida (Paulo, 11/12/2026: «sim, opção (a) na Q-PA-08, começa a mensalidade»):** opção (a), o plano fica no cadastro da clínica, escolhido pelo superadmin, e a mensalidade sai do preço do plano. Descartadas: (b) valor digitado por clínica; (c) sem mensalidade. | (a) plano no cadastro (b) valor por clínica (c) só custo | Paulo | Passo 5 do DEC-269 (ver §6.2) |

**Fora deste recorte:** purga física e retenção LGPD (#43, VAL-09); MFA (DEC-028); edição do catálogo ou da agenda de uma clínica pela Platform Admin; faturação de clínicas (medir o custo pela DEC-269 não cobra nem emite nada).

## 8. Ordem de entrega

1. Spec (este documento) e DEC-192.
2. Mocks PA-01 a PA-07, desktop 1440×900 — **Confirmados** (Paulo, 16/11/2026); faltam os estados listados em screens.md. O PA-07 aprovado mostra amostras só por id; isso não decide a Q-PA-01.
3. Épico [intentzero/tredane#827](https://github.com/intentzero/tredane/issues/827) com as issues #828 a #835 (criadas 16/11/2026): shell e gate → clínicas → suporte → saúde → qualidade IA. Código em `src/client/admin/`, reaproveitando `src/client/ui/` e o padrão de rotas de `src/client/panel/routes.ts`.
4. Custos por clínica (DEC-269, **Proposto**): só depois de o Paulo decidir a DEC e Q-PA-05 a Q-PA-08. Ordem sugerida: ler os tokens de cache e somar o uso de IA por clínica → lançamento de tempo → tela → rateio da infra. Mocks PA-22 a PA-30 revistos pelo Paulo antes do código.
