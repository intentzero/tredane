# Requisitos do MVP

**Estado:** catálogo proposto para revisão, derivado de [jornadas](journeys.md), [atores](actors-permissions.md) e [estados](states.md), com [cenários de aceite](acceptance.md). **Prioridade:** “MVP” indica candidato à primeira entrega, não aprovação definitiva. Os IDs são estáveis. Cada requisito deve ser demonstrado com duas clínicas de teste quando envolver dados ou eventos de tenant.

## Identidade e isolamento

### REQ-001 — Acesso por clínica

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02, ACT-03; JRN-04, JRN-07. **Comportamento:** toda leitura, mutação e subscrição em tempo real usa uma associação vigente entre usuário e clínica. IDs recebidos do navegador não concedem acesso. **Aceite:** usuário da clínica A não consegue obter nem alterar conversa, contato, oportunidade, agendamento ou arquivo da clínica B por interface, URL, ID direto ou evento WebSocket. **Dados/eventos:** D1, R2, Durable Objects, Queues e Workflows preservam o contexto de tenant.

### REQ-002 — Permissão por papel e ação

**Prioridade/estado:** MVP / Confirmado para atendimento; configuração de serviços/recursos/WhatsApp apenas pelo owner (DEC-042); detalhes de implementação em aberto. **Origem:** ACT-02, ACT-03; JRN-02, JRN-07. **Comportamento:** atendente e responsável podem ver todas as conversas da própria clínica, responder, atribuir, mover oportunidades e operar agendamentos; o responsável pode fazer tudo que o atendente faz. Gestão de attendants e configuração pelo owner estão confirmadas; administração de owners pertence ao superadmin. **Aceite:** ambos executam essas ações na própria clínica, mas são negados para outra clínica; ação administrativa não autorizada não altera dados. **Dados/eventos:** a resposta não revela conteúdo de outro tenant nem publica evento de ação negada.

### REQ-003 — Revogação de acesso por tenant

**Prioridade/estado:** MVP / Comportamento confirmado (DEC-026); protocolo técnico e testes em aberto. **Origem:** ACT-02, ACT-03; JRN-07, JRN-12, [ADR-0009](../adr/0009-tenant-membership-revocation.md). **Comportamento:** remover membership de A impede imediatamente novas leituras e mutações, eventos e conexões WebSocket no tenant A, com aviso à interface; a sessão Clerk continua válida e o usuário permanece autorizado em B quando tiver membership ativo. A revogação de acesso operacional de um subject em A torna inválidas as autorizações das sessões próprias de suporte que o representem em A. **Aceite:** após confirmação da revogação, nenhum pedido ou entrega posterior de conteúdo em A é autorizada; conexões antigas devem parar de receber eventos e ser encerradas/invalidadas, inclusive após hibernação/reconexão. Sessões do mesmo usuário em B não perdem acesso. **Dados/eventos:** transição do membership no D1 e auditoria de quem removeu, alvo, tenant e instante; projetar e testar sinalização ao Durable Object e verificação efetiva antes de entregar dados. Operações concorrentes e possíveis entregas anteriores à confirmação devem ser testadas, sem prometer recolher dados já recebidos.

### REQ-004 — Ativação e associação de membros

**Prioridade/estado:** MVP / Confirmado quanto à delegação (DEC-020 revista por **DEC-103**, 01/11/2026); convite confirmado (DEC-021–025) e protocolo técnico de revogação em aberto. **Origem:** ACT-03/05, JRN-08/09/10/12. **Comportamento:** superadmin cria tenant e atribui primeiro owner **(meio revisto pela DEC-194, 16/11/2026: por convite de owner emitido pelo superadmin; a clínica pode existir sem owner ativa até ao aceite)**. Owner do tenant, na Equipe: convida attendants e owners; promove attendant→owner; despromove owner→attendant; remove attendants e outros owners — sempre no próprio tenant e com `last_owner_protected`. Superadmin/Platform Admin continua a atribuir, promover, substituir e remover owners. Attendant não gere membros. Memberships N:N no D1 sem Clerk Organizations. **Aceite:** owner gere owners só no próprio tenant; não deixa o tenant sem owner ativo; remoção em A preserva B; todas as alterações auditadas. **Confirmado em DEC-026:** revogação imediata por tenant, sem logout Clerk e sem afetar memberships de outras clínicas. **Pendente:** revisão do protocolo técnico de WebSocket e testes da F1.

### REQ-008 — Convite de attendant por e-mail

**Prioridade/estado:** MVP / Confirmados convite por e-mail (DEC-021), validade de 7 dias (DEC-022), reenvio com substituição (DEC-023) e limites (DEC-024): cooldown 10 minutos e quota 5 reenvios por janela móvel de 24 horas por tenant/e-mail; papel do convite alargado por **DEC-103** (owner ou attendant). **Origem:** owner e Platform Admin, JRN-12. **Comportamento:** owner em A convida por e-mail como `attendant` ou `owner` em A; o link contém token aleatório de uso único, cujo verificador é guardado no D1 com a role escolhida. Destinatário entra/cria conta Clerk; apenas e-mail verificado correspondente permite consumir o convite. Aceitação válida cria membership com a role persistida somente em A e mantém outros tenants; role no body do cliente é ignorada. **Aceite:** token reutilizado, inválido/revogado/expirado, conta com e-mail verificado diferente, role alterada no cliente ou owner sem autorização não criam membership. A concessão do membership e o consumo do convite devem ser atómicos. **Prazo confirmado:** `expires_at = issued_at + 7 dias (168 horas)`. Aceitar exige `now < expires_at` verificado na transação no backend. **Reenvio (DEC-023):** owner autorizado emite token novo para o mesmo e-mail/tenant; nova expiração de 7 dias; o token anterior é invalidado **atomicamente** na substituição no D1. Se forem solicitados dois reenvios concorrentes, só o último token ativo pode ser aceite. **Limites confirmados (DEC-024):** verificar no backend, por tenant e e-mail normalizado, no mínimo 10 minutos desde o último reenvio e no máximo 5 reenvios autorizados durante as últimas 24 horas. Aplicar de modo atómico face a solicitações concorrentes; rejeição não invalida convite existente e não reinicia contador com token novo. **DEC-025:** qualquer owner ativo do tenant pode cancelar convite pendente do próprio tenant, ainda que emitido por outro owner, com mudança atómica pending→cancelled no D1, link invalidado de imediato e auditoria. Convite aceite não pode ser cancelado para remover membership; cancelamento versus aceite concorrentes resolve-se atomicamente. Um owner apenas de B não cancela convite de A. **Pendente:** provedor de entrega, revogação de membership e controles antiabuso adicionais.

### REQ-009 — MFA (postergado por DEC-028)

**Prioridade/estado:** **Posterior, fora do MVP**. Nenhuma role exige MFA no MVP, incluindo superadmin/owner/attendant. Não implementar inscrição, desafios, gates ou step-up MFA. Autenticação pelo Clerk continua obrigatória e toda autorização tenant-scoped, flag privada superadmin, auditoria e controles da impersonação própria permanecem vigentes. **Aceite:** usuários corretamente autenticados/autorizados podem operar Admin/Clinic App sem desafio MFA; identidades sem roles/flag são negadas. Reavaliar MFA em versão futura. [ADR-0010](../adr/0010-role-scoped-mfa.md).

### REQ-005 — Identidade Clerk e membership multi-tenant

**Prioridade/estado:** MVP / Confirmado na arquitetura. **Origem:** DEC-007/017, ACT-02/03, JRN-09. **Comportamento:** Clerk autentica identidade e sessão, sem Organizations; o D1 guarda `tenant_memberships` N:N, papel e estado para cada tenant. Um usuário pode ser responsável em A e atendente em B; a escolha e a troca da clínica ativa são explícitas no painel, com contexto por aba/rota. **Aceite:** o seletor mostra só clínicas associadas; ao trocar A→B, a interface deixa de exibir dados de A, usa nova autorização para B e não reutiliza cache nem WebSocket de A. Cada acesso revalida role e associação; revogação em A não altera membership de B. **Dados/eventos:** identidade Clerk e memberships no D1; WS/Queues mantêm tenant.

### REQ-006 — Administração de tenants

**Prioridade/estado:** MVP interno / Confirmado como capacidade. **Origem:** DEC-018, ACT-05, JRN-10. **Comportamento:** a Platform Admin permite criar, editar, suspender, reativar e iniciar exclusão lógica de tenants. A API verifica no Clerk o valor **booleano exato** `privateMetadata.superadmin === true` no backend. **Aceite:** usuário não autenticado recebe 401, usuário sem flag válida recebe 403; ausência da flag, texto `"true"` ou indisponibilidade da verificação não concede acesso. Toda mutação é auditada e não expõe mensagens/agenda de clientes. **Dados:** cadastro de tenants no D1 e histórico administrativo.

### REQ-061 — TTL da sessão de suporte

**Prioridade/estado:** MVP interno / DEC-032 aprovada. Após a aprovação de owner ativar `support_sessions` com `activated_at` UTC e `expires_at = activated_at + 30 minutos` em D1. Autorizar HTTP e WebSocket apenas enquanto sessão está `active` e `now < expires_at` e demais verificações de identidade/tenant/role estejam válidas. Expiração ou encerramento manual antecipado invalidam sessão e conexões de suporte, com auditoria e sem logout global do Clerk. Não renovar por atividade, handoff, refresh ou reconexão. Expiração deve funcionar sem job; testes de limite e DO em hibernação. **Continuação por novo pedido e nova aprovação definida em DEC-033.** Prazo do pedido pendente é 24h pela DEC-031.

### REQ-062 — Continuar suporte requer novo pedido e aprovação

**Prioridade/estado:** MVP interno / DEC-033 confirmada. Sessões de suporte de 30 minutos não podem ser prolongadas. Para continuar, o superadmin cria outro pedido sujeito a validade de 24 horas e a aprovação explícita de owner ativo do tenant (DEC-029/030/031); só então ativa nova sessão de 30 minutos (DEC-032), com novas credenciais e auditoria. **Aceite:** bloquear `extend/renew`, atualização de prazo, reutilização de aprovação, handoff/cookie antigo e WebSocket da sessão encerrada. Nenhuma nova autorização surge sem nova decisão favorável.

### REQ-063 — Revogação de sessão ativa pelo owner da clínica

**Prioridade/estado:** MVP interno / Confirmado (DEC-034). Qualquer owner com membership ativo no tenant pode encerrar qualquer sessão de suporte `active` do próprio tenant, mesmo se aprovada por outro owner. O superadmin actor também pode encerrar a sua própria sessão. A API valida Clerk, membership owner vigente no tenant ou actor vinculado à sessão, e revoga atomicamente no D1, auditando revogador, tenant, sessão, instante e resultado. A revogação bloqueia imediatamente novas chamadas HTTP e entrega de eventos WebSocket, inclusive sockets hibernados/reconectados, e invalida cookie/handoff. Não alterar memberships, outras clínicas ou sessão Clerk. **Aceite:** O2 encerra sessão aprovada por O1 em A; attendant de A, owner exclusivo de B e superadmin não actor não ganham poder de revogação; concorrência/solicitações repetidas não reativam a sessão. Protocolo DO e testes em F1. [ADR-0011](../adr/0011-owner-approval-for-support.md).

### REQ-064 — Aviso de início e acompanhamento do suporte

**Prioridade/estado:** MVP interno / Comportamento confirmado (DEC-035), mecanismo de e-mail a implementar. **Comportamento:** ao ativar efetivamente uma sessão de suporte previamente aprovada, publicar mudança de estado no painel de owners ativos do mesmo tenant e enviar-lhes e-mail **informativo de início**, uma vez por sessão/destinatário. Painel indica sessão ativa, actor, escopo, `activated_at`, `expires_at`, estado e botão Encerrar suporte. Ao terminar, por expiração ou manualmente, atualizar painel em tempo real, manter auditoria do motivo/ator e **não enviar e-mail de término**. **Aceite:** pedido ainda pendente ou aprovado sem sessão ativa não dispara e-mail de início; owner de outro tenant não vê dados de A; e-mail sem PHI/tokens e sem autoridade para suporte; falha ou duplicação de envio não cria sessões nem muda seus estados; status após reconexão reflete D1. **Pendente:** provedor, retries/outbox, UX e segurança do fan-out DO. [ADR-0011](../adr/0011-owner-approval-for-support.md).

### REQ-065 — Aviso contextual ao utilizador representado

**Prioridade/estado:** MVP interno / Confirmado por DEC-036. Quando uma sessão própria de suporte está `active`, a Clinic App exibe a **todos os owners ativos do tenant** a visão de acompanhamento e, adicionalmente, ao **subject autenticado no Clerk** um aviso específico na **própria conta/tenant** de que há suporte atuando no seu contexto. O aviso ao subject não requer e-mail separado e **não é mostrado a outros attendants**. Deve ser encaminhado por eventos WebSocket identificados por tenant e subject e reconciliado por consulta autoritativa depois de login/reconexão; expiração/revogação remove ou altera o aviso. O e-mail inicial aprovado em DEC-035 continua apenas para owners. A exibição não cria permissão para aprovar/terminar suporte, nem simula login Clerk como subject. **Aceite:** owner O1/O2 veem painel de suporte; subject S vê aviso na sessão própria; attendant T não vê aviso relativo a S; vínculo B não mostra estado de A; após fim S deixa de ver sessão ativa. [ADR-0011](../adr/0011-owner-approval-for-support.md).

### REQ-066 — Subject pode pedir fim de sessão de suporte

**Prioridade/estado:** MVP interno / Comportamento confirmado em DEC-037; prazo de resposta de owner em aberto. **Comportamento:** durante sessão `active`, o subject autenticado no Clerk, com membership vigente no tenant correto, pode clicar em **Solicitar encerramento** no aviso da sua conta. Registrar pedido no D1 e auditoria, notificar todos os owners ativos do tenant **em tempo real no painel**, e deixar que owner decida encerrar via DEC-034 ou manter, documentando quem decidiu e quando. **Enquanto a decisão não ocorre, a sessão continua** até término manual ou os 30 minutos fixos. O subject não recebe poder de revogação; outros attendants e tenants não podem enviar pedidos em seu nome. Repetições do mesmo pedido pendente são idempotentes; expiração/revogação encerra o pedido ainda aberto. **Aceite:** API revalida subject/tenant/sessão ativa, nega forja; decisão de owner é atómica e auditada; indicação do subject e painel reconstituem estado após reconexão. **Em aberto:** SLA/timeout de pedido sem resposta, UX e antiabuso para novos pedidos após rejeição. [ADR-0011](../adr/0011-owner-approval-for-support.md).

### REQ-060 — Aviso e decisão de solicitações de suporte

**Prioridade/estado:** MVP interno / Canal DEC-030 e validade de **24 horas** do pedido DEC-031 confirmados; serviço de e-mail ainda em aberto; duração de sessão fixada em 30 minutos (DEC-032) e política de avisos em DEC-035. **Comportamento:** a Clinic App apresenta solicitações pendentes em tempo real aos owners ativos do tenant; também envia notificação por e-mail com link para abrir a página da solicitação, sem segredo/token de aprovação nem dados clínicos. A decisão de aprovar/rejeitar **só acontece na Clinic App**, com identidade Clerk e membership owner revalidados no Worker. **Aceite:** owners de A veem pedidos A, nunca de B; abrir link sem login não revela conteúdo ou aprova; uma única decisão transacional é aceita para vários owners; falha/reenvio do e-mail não concede suporte, nem impede decisão no painel. **Prazo DEC-031:** `expires_at = created_at + 24h`, server-side UTC; só aprovar `pending` com `now < expires_at` de modo atómico. Pedidos vencidos não concedem sessões/handoff, mesmo sem job de limpeza; requer novo pedido. **Pendente:** fornecedor de e-mail, retentativas, antispam e detalhes de UX; sessão ativa dura 30 minutos (DEC-032).

### REQ-007 — Impersonação própria para suporte

**Prioridade/estado:** MVP interno / Confirmado como capacidade e solução própria; detalhes de segurança e operação Em aberto. **Origem:** DEC-019, ACT-05, JRN-11, ADR-0007. **Comportamento:** superadmin pode solicitar sessão própria para agir no contexto de membro do tenant, mas **só poderá ativá-la depois de aprovação explícita de owner ativo daquele tenant para o pedido específico (DEC-029)**. Solicitação pendente, negada, expirada ou revogada não autoriza conteúdo clínico. Clerk continua autenticando o **actor real**; não usamos impersonação do Clerk. O subject determina a role efetiva, limitada adicionalmente pela política de suporte. Todas as ações registam actor, subject, tenant, motivo e sessão. **Aceite:** sem aprovação, nenhum handoff, cookie ou acesso de suporte HTTP/WebSocket; aprovação por owner atual do tenant vinculada a actor, subject, motivo e escopo, não reutilizável para nova sessão. Session expirada/revogada nega acesso; IDs alterados falham; auditoria distingue actor, subject e owner aprovador. **Dados/eventos:** `support_access_requests`, `support_sessions`, `support_audit_events` no D1, com aprovação e identidade do owner. Canal aprovado em DEC-030 e validade do pedido pendente em 24 horas definida na DEC-031; TTL da sessão confirmado em 30 minutos (DEC-032); handoff seguro em aberto; continuação somente por novo pedido e aprovação (DEC-033); [ADR-0011](../adr/0011-owner-approval-for-support.md).

## WhatsApp e conversa

### REQ-010 — Contato e conversa

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-01, ACT-02; JRN-01. **Comportamento:** mensagem recebida de número conectado identifica ou cria contato e conversa dentro da clínica correta. **Aceite:** primeiro contato cria um registro; mensagem posterior do mesmo identificador nessa clínica reaproveita o contato e a conversa conforme regra de reabertura a definir. O mesmo número em outra clínica não compartilha dados. **Dados/eventos:** contato, conversa, tenant e evento de caixa de entrada.

### REQ-011 — Histórico e idempotência de entrada

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02; JRN-01, JRN-06. **Comportamento:** guardar mensagem recebida com origem, identificador externo, horário e estado; reentrega do mesmo evento não cria duplicata. **Aceite:** repetir o webhook válido com o mesmo identificador mantém uma única mensagem lógica; evento inválido ou não associado a clínica não entra em conversa alguma. **Dados/eventos:** mensagem e trilha de processamento por tenant.

### REQ-012 — Resposta e estado de envio

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02, ACT-03; JRN-02, JRN-06. **Comportamento:** usuário autorizado envia resposta pela integração oficial e acompanha tentativa, sucesso, falha, resultado desconhecido e estados de entrega disponíveis. **Aceite:** a interface não marca como enviada uma mensagem que falhou ou cujo resultado é desconhecido; uma nova tentativa não é iniciada automaticamente enquanto o resultado anterior estiver incerto. **Dados/eventos:** mensagem e estado publicados apenas ao tenant correto.

### REQ-013 — Falha recuperável

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02, ACT-03; JRN-06. **Comportamento:** falha temporária de webhook, fila ou envio fica observável; eventos de entrada são reprocessáveis sem duplicar registros, e envios incertos exigem reconciliação antes de repetir. **Aceite:** em falha simulada, equipe vê o estado e o processamento posterior mantém histórico lógico único; falha permanente exige ação operacional identificável. **Dados/eventos:** registrar causa técnica sem expor credenciais ou dados pessoais em logs.

## Atendimento e pipeline

### REQ-020 — Caixa de entrada e responsável

**Prioridade/estado:** MVP / Confirmado quanto à visibilidade; atribuição proposta. **Origem:** ACT-02, ACT-03; JRN-02. **Comportamento:** ambos localizam todas as conversas da própria clínica, veem a última interação e podem assumir ou transferir o responsável. **Aceite:** conversas atribuídas a outro membro continuam visíveis aos dois perfis; a atribuição aparece em duas sessões autorizadas e disputa simultânea produz um responsável final claro. **Dados/eventos:** conversa, membro e evento de atribuição, sempre restritos ao tenant.

### REQ-021 — Histórico de atendimento

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02, ACT-03; JRN-02. **Comportamento:** conversa mostra mensagens em ordem, estados, responsável e ações relevantes. **Aceite:** após atualização ou reconexão, a sequência e os estados correspondem ao registro persistido; usuário de outro tenant não consegue acessar o histórico. **Dados/eventos:** mensagens e auditoria mínima.

### REQ-022 — Resposta assistida por IA

**Prioridade/estado:** MVP / Proposto (envio e revisão); **tom de continuidade Confirmado** (Paulo, 29/10/2026). **Origem:** ACT-02, ACT-03; JRN-02. **Comportamento:** IA (Claude via AI Gateway, DEC-011) pode sugerir resposta e resumo; pessoa autorizada revisa e aciona o envio. **Revisto pela DEC-104 (Paulo, 01/11/2026):** esta revisão humana vale para sugestões pedidas pela equipe no painel. No atendimento automático, a mensagem à cliente é uma frase determinística do backend; o LLM só interpreta mensagens não cobertas e redige respostas a perguntas abertas, com validador; se falhar, frase da DEC-107 e alerta à equipe, sem pausar a IA (revisão #489). O rascunho soa como continuação da mesma conversa: se já houve mensagem outbound da clínica nesta conversa, a sugestão **não** recomeça com «Oi», «Olá», «Oi, {nome}!» nem cumprimento equivalente — vai direto ao assunto; cumprimento com o primeiro nome só no primeiro contacto da clínica (critério simples: já houve outbound). Tom profissional e caloroso, sem familiaridade excessiva; revisão humana e minimização DEC-011 intactas. **Aceite:** a sugestão é identificada, editável e nunca vira mensagem enviada sem ação humana; falha da IA não bloqueia resposta manual; com outbound prévio o texto sugerido não abre com cumprimento de abertura. **Dados/eventos:** origem da sugestão, modelo e decisão de envio; contexto conforme REQ-072.

### REQ-023 — Oportunidade no pipeline

**Prioridade/estado:** MVP / Confirmado em DEC-228 para fecho e etapas visíveis; projeção de Perdido confirmada na DEC-229. **Origem:** ACT-02, ACT-03; JRN-03, JRN-04. **Comportamento:** uma oportunidade vinculada ao contato/conversa mostra etapa, responsável, última interação e próximo compromisso; mudanças têm histórico. Etapas visíveis: Novo contato, Em atendimento, Agendado, Concluído e Perdido. `horario_proposto` legado é projetado em Em atendimento. Pix pendente mostra o chip «Aguardando Pix». **Aceite:** despedida determinística ou Encerrar da equipe sem compromisso futuro fecha em Perdido; com compromisso futuro preserva Agendado e remove o gémeo de atendimento. A coluna Perdido mostra no máximo o ciclo perdido mais recente por contato enquanto ele for o estado atual; novo atendimento aberto ou compromisso futuro confirmado oculta o cartão e ajusta a contagem, sem apagar ciclos históricos. Mover/fechar atualiza duas sessões da clínica; clínica diferente não vê a oportunidade. **Dados/eventos:** histórico legado é preservado; leitura, contagens e eventos continuam isolados por tenant.

## Agenda própria

### REQ-030 — Disponibilidade

**Prioridade/estado:** MVP / Confirmado quanto a recursos, duração e intervalo (DEC-008, DEC-014); expediente semanal, bloqueios pontuais, fuso por clínica e grade de 15 min confirmados (DEC-008). **Origem:** ACT-02, ACT-03; JRN-03. **Comportamento:** equipe consulta horários disponíveis conforme serviço (duração fixa + intervalo após o atendimento), expediente semanal, bloqueios pontuais, a profissional que faz o serviço e está livre, e uma sala livre da lista do serviço (DEC-082). A sala na ficha da profissional deixa de escolher o horário. O equipamento exigido pelo serviço continua a contar, em horários de 15 em 15 min no fuso da clínica. «Sem espaço definido» não ocupa sala. **Aceite:** um intervalo ocupado ou bloqueado não aparece como disponível quando nenhuma sala da lista do serviço, a profissional ou o equipamento o permitem (DEC-075, DEC-082); o intervalo após o atendimento mantém ocupados a sala **e o profissional**; horários fora do expediente semanal ou dentro de um bloqueio não aparecem; cobrança Pix pendente não reserva nem remove o horário da lista (DEC-228). **Dados/eventos:** serviço, recurso e disponibilidade sempre por tenant.

### REQ-031 — Confirmação sem conflito

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02, ACT-03; JRN-03, JRN-05. **Comportamento:** confirmar horário cria agendamento ligado ao contato e à oportunidade somente se os recursos ainda estiverem livres. **Aceite:** duas tentativas simultâneas para o mesmo recurso e intervalo produzem no máximo uma confirmação; a outra recebe conflito compreensível. **Dados/eventos:** agendamento persistido antes do evento em tempo real.

### REQ-032 — Cancelamento e reagendamento

**Prioridade/estado:** MVP / Proposto; a etapa depois do cancelamento está **Confirmada** (DEC-092) e Reagendar move o mesmo compromisso (**Confirmado**, DEC-096). **Origem:** ACT-01, ACT-02, ACT-03; JRN-05. **Comportamento:** equipe registra cancelamento ou confirma novo horário a qualquer momento (sem prazo mínimo, DEC-008), escolhendo um motivo obrigatório de uma lista, preservando histórico e liberando ou ocupando recursos de modo coerente. Ao cancelar, se a conversa ainda tem outro horário futuro confirmado, a oportunidade permanece em Agendado e o próximo compromisso aponta para esse; se era o último, a etapa volta a Em atendimento e o próximo compromisso fica «Sem horário marcado», salvo o motivo Não compareceu, que leva o cartão a Concluído com «Não compareceu» e a data (DEC-092, revisão 31/10/2026). Reagendar abre o mesmo compromisso já preenchido e só liberta o bloco antigo quando o novo cabe (DEC-096). **Aceite:** cancelar ou reagendar sem motivo é recusado; agenda, conversa e oportunidade mostram o mesmo estado; conflito no novo horário não apaga o compromisso anterior; cancelar o último horário futuro tira o cartão de Agendado; Não compareceu nesse caso mostra a falta em Concluído. **Dados/eventos:** motivo e autor registrados. **Proposto:** lista inicial de motivos — contato desistiu, contato remarcou, clínica cancelou, não compareceu, outro.

### REQ-033 — Comunicação do compromisso

**Prioridade/estado:** MVP / o aviso de cancelamento está **Confirmado** (DEC-095) e o de reagendamento no painel está **Confirmado** (DEC-097). **Origem:** ACT-01, ACT-02, ACT-03; JRN-03, JRN-05. **Comportamento:** ao cancelar no painel, dentro da janela de 24 h, sai sozinha uma frase fixa com o dia e que o horário foi cancelado, sem o motivo interno e sem falar de estorno. Ao reagendar no painel, dentro da mesma janela, sai sozinha «O horário passou de {dia antigo} às {hora} para {dia novo} às {hora}.» A falha de qualquer dessas mensagens não desfaz o compromisso; o painel mostra a falha. Fora da janela o texto livre não sai e o painel diz que o aviso não foi enviado. O modelo da Meta para esses avisos fora da janela está **Em aberto** (Paulo, 31/10/2026, «ok»): não bloqueia o piloto e não se inventa o envio antes de um modelo aprovado. A confirmação de horário novo não ganha uma terceira mensagem. **Aceite:** falha de mensagem não reverte silenciosamente o cancelamento nem o reagendamento; dentro da janela a cliente recebe a frase fixa correspondente; fora da janela o painel mostra que o aviso não saiu. **Dados/eventos:** conversa e agendamento vinculados.

### REQ-034 — Visão da agenda

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02, ACT-03; JRN-04. **Comportamento:** membros autorizados veem compromissos da clínica com horário, recurso, contato e estado necessários à operação. **Aceite:** alteração feita em uma sessão aparece na outra e não expõe agenda de outra clínica. **Dados/eventos:** atendente e responsável acessam a agenda da própria clínica; configuração reservada ao owner conforme DEC-042.

## Tempo real

### REQ-040 — Eventos da clínica

**Prioridade/estado:** MVP / Confirmado como capacidade; eventos específicos propostos. **Origem:** ACT-02, ACT-03; JRN-01, JRN-03, JRN-04, JRN-07. **Comportamento:** após persistência, mudanças de mensagem, responsável, etapa e agendamento são enviadas por WebSocket com hibernação às sessões autorizadas da clínica. **Aceite:** duas sessões do tenant A veem a mudança sem recarregar; sessão do tenant B não recebe o evento nem dados associados. **Dados/eventos:** payload mínimo, com autorização no servidor.

### REQ-041 — Reconexão e convergência

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02, ACT-03; JRN-02, JRN-07. **Comportamento:** após queda, hibernação ou evento perdido, o painel volta ao estado persistido por nova leitura da API. **Aceite:** mudar dados durante a desconexão e reconectar deixa as duas sessões com o mesmo estado canônico; eventos repetidos não duplicam itens na interface. **Dados/eventos:** memória do Durable Object não é fonte única de verdade.

### REQ-042 — Estado da conexão

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02, ACT-03; JRN-04, JRN-07. **Comportamento:** painel informa quando pode estar desatualizado e retoma sincronização sem depender de recarga manual. **Aceite:** durante desconexão simulada há indicação de estado; ao reconectar, dados são reconciliados e a indicação some. **Dados/eventos:** não apresentar alterações locais não confirmadas como persistidas.

## Integrações e dados

### REQ-050 — Associação verificada do webhook

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-06; JRN-01, JRN-06. **Comportamento:** webhook da API oficial é validado e roteado para a clínica associada à conta/número conectado. **Aceite:** payload inválido ou número desconhecido não cria contato, mensagem ou evento em qualquer tenant. **Dados/eventos:** credenciais e identificadores de integração não entram em logs públicos.

### REQ-051 — Conexão da conta WhatsApp

**Prioridade/estado:** MVP / Confirmado quanto ao fluxo (DEC-009). **Origem:** ACT-03, ACT-05; JRN-08. **Comportamento:** o responsável conecta a conta e o número da clínica pelo Embedded Signup da Meta, com o Tredane como Tech Provider; o superadmin acompanha o estado da ativação. **Aceite:** ao concluir, o `phone_number_id` fica associado a exatamente uma clínica no índice global de roteamento número → tenant (localização a definir, [ADR-0012](../adr/0012-clinic-durable-object-sqlite.md)); tentar associá-lo a uma segunda clínica é recusado; cancelar o fluxo no meio não deixa canal ativo. **Dados/eventos:** token da integração guardado como segredo, nunca no repositório ou em logs. **Pendente:** verificação do Tredane como Tech Provider.

### REQ-052 — Configuração mínima da clínica

**Prioridade/estado:** MVP / Confirmado quanto ao papel (só o responsável, DEC-007); telas propostas. **Origem:** ACT-03; JRN-08. **Comportamento:** antes de agendar, o responsável configura serviços (duração e intervalo), profissionais, salas/equipamentos e disponibilidade mínimos. **Aceite:** o fluxo de ativação não libera agendamentos sem essa configuração; atendente não altera nenhum desses itens. **Dados/eventos:** configuração no armazenamento da clínica (SQLite do Durable Object, DEC-038).

### REQ-072 — Dados usados pela IA

**Renumeração (24/10/2026, decisão do responsável):** antes duplicava o ID REQ-060, que permanece com o aviso e a decisão de suporte.

**Prioridade/estado:** MVP / Confirmado (DEC-011); revisão jurídica pendente. **Origem:** ACT-02, ACT-03; JRN-02. **Comportamento:** o contexto enviado à IA contém só mensagens recentes da conversa (proposta: até 20), primeiro nome do contato, catálogo de serviços da clínica (nome, duração, preço e audiência do serviço — feminino, masculino ou qualquer, DEC-075; descreve o serviço, não a pessoa) e etapa da oportunidade. A IA não anuncia vagas nem abre a mistura de sexos no bloco. Desde a DEC-077, não recebe céu, temperatura, percentagem nem o payload da previsão: só horários já filtrados e, se preciso, a frase fixa do motivo (REQ-093). A IA não escolhe o tempo. **Aceite:** inspecionando a solicitação enviada ao AI Gateway em teste, não aparecem telefone, anexos, outras conversas nem dados de outra clínica; o AI Gateway não registra o conteúdo. **Dados/eventos:** não usar dados reais antes da revisão jurídica. **Em aberto (S8/#179):** divergência com H2 (#159) e com o bloco `clinic` já presente no código de rascunho — inventário e estados em [ai-context-minimization.md](../security/ai-context-minimization.md); Paulo aprova o conjunto mínimo antes de uso real.

### REQ-070 — Observabilidade do fluxo

**Prioridade/estado:** MVP / Proposto. **Origem:** ACT-02, ACT-03; JRN-06. **Comportamento:** falhas de entrada, fila, envio e atualização em tempo real podem ser identificadas sem expor conteúdo sensível em logs. **Aceite:** para falhas simuladas, é possível localizar tenant, tipo de evento, etapa e resultado técnico; a equipe vê falhas que exigem ação no painel. **Dados/eventos:** retenção e acesso a logs ainda precisam de política.

### REQ-071 — Retenção e exclusão

**Prioridade/estado:** MVP / Confirmado (DEC-011); a volta do mesmo número está **Confirmada** em DEC-099; revisão jurídica pendente. **Origem:** ACT-03, ACT-05. **Comportamento:** dados ficam enquanto a clínica for cliente; o responsável pode excluir um contato; ao encerrar a clínica, todos os dados dela são excluídos em até 30 dias. Excluir não é banimento (DEC-099): o replay do evento já gravado não restaura mensagens, compromissos nem pipeline; uma mensagem nova do mesmo número abre um contacto limpo, só com essa mensagem. Recusar a pessoa continua a ser Bloquear. **Aceite:** após excluir um contato, suas mensagens e anexos não são mais encontrados por busca, API ou R2, e seus agendamentos permanecem sem dados pessoais; um replay do evento já recebido não devolve esse histórico; um evento novo do mesmo número cria contacto só com essa mensagem; após o prazo de encerramento, os dados da clínica (SQLite do Durable Object e prefixo R2) não existem mais. **Dados/eventos:** exclusão registrada na auditoria sem o conteúdo excluído.

### REQ-073 — Preço na sugestão da IA

**Prioridade/estado:** MVP / Confirmado (DEC-046). **Origem:** ACT-02; JRN-02. **Comportamento:** quando a conversa pergunta preço, a sugestão usa apenas o preço cadastrado do serviço correspondente. Sem preço cadastrado, a sugestão não informa valor, propõe que a equipe confirme e mostra à atendente “Serviço sem preço cadastrado”. **Aceite:** AC-41. **Dados/eventos:** preço vem do catálogo da clínica (DEC-011); nenhum valor fora do catálogo.

### REQ-074 — Mensagem ofensiva ou fora do assunto

**Prioridade/estado:** MVP / Confirmado quanto ao comportamento (DEC-046); detecção **Em aberto**. **Origem:** ACT-02; JRN-02. **Comportamento:** quando a atendente pede sugestão numa conversa cuja última mensagem é ofensiva ou fora do assunto da clínica, o bloco de IA mostra aviso (“Mensagem ofensiva. Você não precisa responder.” ou “Fora do assunto da clínica.”) e sugere resposta curta e cordial que recoloca o limite ou volta aos serviços. A sugestão nunca repete o conteúdo ofensivo, não ironiza nem ameaça. **Aceite:** AC-42. **Dados/eventos:** nenhuma ação automática sobre o contato (bloqueio fica fora do MVP).

### REQ-075 — Explicação do procedimento com texto da clínica

**Prioridade/estado:** MVP / Confirmado (DEC-046). **Origem:** ACT-02, ACT-03; JRN-02, JRN-08. **Comportamento:** o serviço tem o campo opcional “Explicação para clientes”, editado só pela responsável (DEC-042). Ao explicar um procedimento, a sugestão usa só esse texto e indica a fonte para a atendente. Sem explicação cadastrada, a sugestão não descreve o procedimento e propõe que a equipe explique. Pergunta de saúde (contraindicação, gravidez, medicamento, diagnóstico) recebe o aviso “Assunto clínico: encaminhe a uma profissional” e a sugestão não responde o mérito. A sugestão nunca promete resultado. **Aceite:** AC-43. **Dados/eventos:** a explicação entra no contexto da IA (texto da clínica, sem dado pessoal).
### REQ-076 — Sinal configurado por serviço

**Prioridade/estado:** MVP / Confirmado (DEC-047). **Origem:** ACT-03; JRN-08. **Comportamento:** no cadastro do serviço (M-16), só a responsável liga “Exige sinal” e escolhe valor fixo (R$) ou percentual do preço; percentual exige preço cadastrado. A clínica escreve uma política de cancelamento do sinal, exibida à cliente antes de pagar. **Aceite:** AC-44.

### REQ-077 — Conta de recebimento da clínica

**Prioridade/estado:** MVP / Confirmado (DEC-047, DEC-049, DEC-233); provedor **Woovi (OpenPix)** ou **Mercado Pago**, escolhido pela responsável, uma conta ativa por vez ([ADR-0014](../adr/0014-pix-provider.md)); a conexão do Mercado Pago ainda não está implementada. **Origem:** ACT-03; JRN-08. **Comportamento:** a responsável conecta a conta da clínica no provedor de Pix (M-33); o Tredane nunca recebe o dinheiro. Sem conta conectada, serviços que exigem sinal não permitem enviar cobrança e a responsável vê o aviso. Desconectar não apaga cobranças já criadas. **Aceite:** AC-45. **Dados/tenant:** credenciais cifradas, usadas só pelo backend da clínica. Adaptador Woovi + conta/sinal: [#37](https://github.com/intentzero/tredane/issues/37) / [f4-pix-account.md](../implementation/f4-pix-account.md). DPA/chaves live: GATE-08.

### REQ-078 — Enviar cobrança de sinal na conversa

**Prioridade/estado:** MVP / Confirmado (DEC-047; UI revista pela DEC-228). **Origem:** ACT-02; JRN-16. **Comportamento:** ao agendar serviço que exige sinal, a atendente toca **Enviar sinal de R$ X**; o Tredane cria a cobrança Pix na conta da clínica e envia mensagem com valor, horário pretendido, prazo, política de cancelamento e Pix copia-e-cola ou link. Fora da janela de 24 h, só por modelo aprovado. O horário **não** é reservado. A conversa e o cartão em **Em atendimento** mostram **Aguardando Pix**; não há etapa/coluna própria. A atendente também pode escolher **Confirmar sem sinal**, com motivo obrigatório registrado com quem confirmou (AC-51). **Aceite:** AC-46, AC-51. **Eventos:** `cobranca.criada`.

### REQ-079 — Pagamento recebido

**Prioridade/estado:** MVP / Confirmado (DEC-047), inclusive a confirmação automática do compromisso quando o horário está livre. **Origem:** JRN-16. **Comportamento:** o aviso do provedor é validado pela assinatura, processado uma única vez por cobrança e roteado à clínica dona da cobrança. A cobrança passa a **Paga**; se o horário estiver livre, o compromisso é confirmado; se não, a cobrança passa a **Pago sem horário**. **Aceite:** AC-47. **Eventos:** `cobranca.paga`, `cobranca.sem_horario`. **Tenant:** aviso de cobrança desconhecida ou de outra clínica é recusado e registrado.

### REQ-080 — Pago sem horário

**Prioridade/estado:** MVP / Confirmado (DEC-047). **Origem:** ACT-02; JRN-16. **Comportamento:** a equipe recebe alerta em tempo real (M-32) com **Escolher outro horário** (confirma sem nova cobrança, usando o sinal pago) e **Devolver sinal**. O alerta fica visível até uma das duas ações. **Aceite:** AC-48.

### REQ-081 — Expiração e cancelamento da cobrança

**Prioridade/estado:** MVP / Confirmado (DEC-047). **Origem:** JRN-16. **Comportamento:** cobrança não paga no prazo (padrão 2 horas; a responsável pode alterá-lo em M-33) passa a **Expirada** e deixa de aceitar pagamento; a atendente pode cancelar antes do pagamento (**Cancelada**). Nova tentativa cria nova cobrança. **Aceite:** AC-49. **Eventos:** `cobranca.expirada`, `cobranca.cancelada`.

### REQ-082 — Cancelamento com sinal pago e estorno

**Prioridade/estado:** MVP / Confirmado (DEC-047). **Origem:** ACT-02; JRN-05, JRN-16. **Comportamento:** ao cancelar compromisso com sinal pago, o diálogo exige motivo (DEC-008), mostra a política da clínica e pede **Devolver sinal** ou **Reter sinal**. Devolver pede estorno ao provedor: **Estorno solicitado** → **Devolvido** ou **Estorno falhou** (com **Tentar de novo**). A IA não cria, cancela nem devolve cobranças. **Aceite:** AC-50. **Eventos:** `estorno.atualizado`.

### REQ-083 — Proposta de agendamento versionada

**Prioridade/estado:** MVP (capacidade sempre ligada; a owner pausa na clínica) / Decidido (DEC-061, Paulo 29/10/2026; botão humano DEC-083; dica na 1.ª oferta DEC-153, Paulo 09/11/2026; fora do expediente DEC-155, 10/11/2026). **Origem:** JRN-17. **Comportamento:** o backend monta a proposta (id + versão) a partir da interpretação da IA e envia-a como mensagem determinística de texto fixo com os botões **Confirmar**, **Alterar detalhes** e **Falar com a equipe** (DEC-083) — este último **só dentro do expediente** (DEC-155); fora do horário ficam Confirmar e Alterar detalhes. Mostra clínica/local, serviço, data completa com fuso, início e fim (ou duração), profissional quando aplicável, preço e sinal/condições. Validade de 30 min. Mudança material cria nova versão e invalida a anterior. O LLM não redige a proposta nem o resultado. Na **primeira** oferta de Horários da sessão de booking, o corpo inclui uma dica one-shot para escrever *falar com a equipe* ou usar o botão quando aparecer (DEC-153) **só em expediente**; ofertas seguintes na mesma sessão não repetem a dica; mostrar a dica não pausa a IA. **Aceite:** AC-55. **Dados/eventos:** proposta no SQLite da clínica; contexto da IA continua o de REQ-072/DEC-011.

### REQ-084 — Marcação só por clique de confirmação

**Prioridade/estado:** MVP (piloto) / Decidido (DEC-061; revisão Alterar detalhes Paulo «Quero»/«Sim» 09/11/2026). **Origem:** JRN-17. **Comportamento:** só o evento de botão do WhatsApp sobre proposta válida do mesmo tenant, contato e conversa cria o compromisso; texto livre nunca marca. Revalidação na transação pelo caminho manual; idempotente por proposta/versão; serviço com sinal segue REQ-078 sem reserva antes do pagamento. **«Alterar detalhes»** invalida a proposta aberta (sem marcar e sem cancelar compromisso já gravado) e a IA pergunta o que mudar com botões **Horário** | **Serviço** [| **Detalhes do serviço**] — sem pausar a IA e sem handoff à equipe; Horário mantém serviço/variantes e reoferece slots; Serviço limpa e mostra catálogo (DEC-142); Variantes (omitido se o serviço não tiver zonas/audiência) limpa variantes/audiência/horário e re-pergunta; qualquer ramo fecha em nova proposta versionada; Confirmar na versão invalidada não marca. Cancelamento e remarcação de compromisso existente continuam humanos; **«Falar com a equipe»** mantém handoff (DEC-083). Auditoria `appointment.ai_booked` com proposta, versão e evento do clique; indicador «Marcado pela IA». O clique não é consentimento LGPD. Piloto: contenção até 20 marcações revistas sem nenhuma indevida. **Limites de abuso (S7): Confirmado (Paulo, 29/10/2026)** — ver [abuse-limits.md](../security/abuse-limits.md); UI owner (enable por clínica, default off); env `ABUSE_LIMIT_*` = teto opcional. **Aceite:** AC-56. No clique, a mesma função do bloco Tempo corre outra vez em todos os serviços (DEC-077, REQ-092): se a hora deixou de servir ou a previsão falhou, a proposta fica `recusada_tempo`, sem compromisso e sem cobrança, e a frase não é a de horário ocupado.

### REQ-085 — Catálogo de zonas no serviço

**Prioridade/estado:** MVP / Confirmado (DEC-078). **Origem:** ACT-03; [#293](https://github.com/intentzero/tredane/issues/293). **Comportamento:** só a responsável grava zonas no serviço (DEC-042). Nome único no serviço, duração em minutos inteiros de 1 a 24 h (Paulo, 30/10/2026), preço opcional, ativo e ordem. A primeira zona pode copiar duração e preço da linha quando o catálogo está vazio e esses campos vêm omitidos. Com zonas gravadas, marcação nova não usa a duração nem o preço da linha. Zona já usada não se apaga. Editar não reescreve visitas. A atendente lê. Outra clínica não lê nem grava. **Aceite:** AC-57. **Dados/tenant:** `service_zones` no SQLite da clínica.

### REQ-086 — Várias zonas num horário

**Prioridade/estado:** MVP / Confirmado (DEC-078). **Origem:** ACT-02. **Comportamento:** a visita é um compromisso e um bloco contínuo: soma das durações escolhidas mais o intervalo do serviço uma vez. Cada zona no máximo uma vez. Zona de outro serviço ou clínica é recusada e nada é gravado. O compromisso guarda a cópia (nome, duração, preço). A agenda mostra «Depilação · Axila, Meia perna». Reagendar mantém o conjunto. Trocar zonas revalida o bloco na mesma transação. Serviço sem zonas continua na duração do cadastro (DEC-076). **Aceite:** AC-58.

### REQ-087 — Preço e um sinal por visita

**Prioridade/estado:** MVP / Confirmado (DEC-078, DEC-047). **Origem:** ACT-02. **Comportamento:** o preço da visita é a soma só se todas as zonas escolhidas têm preço. Sinal fixo cobra o valor do serviço uma vez. Sinal em porcentagem usa a soma; sem soma, o envio fica indisponível. Uma cobrança por visita, com a cópia das zonas e do preço. O horário não reserva antes do Pix. «Pago sem horário» oferece outro horário do mesmo conjunto e do mesmo bloco. **Aceite:** AC-59.

### REQ-088 — IA e proposta só com as zonas escolhidas

**Prioridade/estado:** MVP / Confirmado (DEC-078, DEC-061). **Origem:** JRN-17. **Comportamento:** o contexto lista cada zona ativa. Se a cliente cita só o serviço, a sugestão pergunta as zonas e não diz valor nem «a partir de». A proposta mostra as zonas, o bloco e a soma ou a ausência de preço. Mudar o conjunto é mudança material: nova versão. Uma visita conta como um compromisso e uma proposta nos limites de abuso já existentes. **Aceite:** AC-60.

### REQ-089 — Local da clínica para a previsão

**Prioridade/estado:** MVP / Confirmado (DEC-077). **Origem:** ACT-03; JRN-08. **Comportamento:** só a responsável grava, uma vez, cidade ou coordenadas no hub da Clínica, sem página nova e sem depender do interruptor de IA. O texto livre «Endereço da clínica (para a IA)» não é esse local. Sem local, um serviço que saia de «Tanto faz» não tem caminho automático. **Aceite:** AC-62. **Dados/tenant:** `clinic_settings` no SQLite da clínica (DEC-038).

### REQ-090 — Bloco Tempo no serviço

**Prioridade/estado:** MVP / Confirmado (DEC-077). **Origem:** ACT-03; JRN-08. **Comportamento:** céu (Tanto faz, Sol ou Chuva) e temperatura (Tanto faz, Acima de X °C ou Abaixo de X °C). X é inteiro e só existe num dos lados. Os dois em Tanto faz são ausência de restrição. A migração grava esse padrão em todos os serviços e não copia o endereço livre para o local. A atendente não edita. **Aceite:** AC-61, AC-63. **Dados/tenant:** colunas no serviço, no SQLite da clínica.

### REQ-091 — Avaliação da previsão

**Prioridade/estado:** MVP / Confirmado (DEC-077). **Origem:** ACT-02, ACT-03; JRN-03. **Comportamento:** uma função, na hora de início e no fuso da clínica, devolve serve, não serve ou indisponível. Sol e Chuva seguem os símbolos da DEC-077. Acima de X e Abaixo de X são estritos. Sem local, sem leitura ou símbolo desconhecido: indisponível, sem adivinhar. O corpo da resposta do provedor não sai da função. O corte numérico, quando o provedor só dá percentagem, fica na spec do adaptador. **Aceite:** AC-64. **Dados/tenant:** só leitura do serviço e do local desta clínica.

### REQ-092 — Horário automático, proposta e marcação manual

**Prioridade/estado:** MVP / Confirmado (DEC-077). **Origem:** ACT-02, ACT-03; JRN-03, JRN-17. **Comportamento:** o caminho automático omite a hora que não serve ou está indisponível e não monta proposta para ela. No clique (DEC-061) a função da avaliação corre outra vez em `executeProposalConfirmOp`, antes da sala e também quando o serviço não pede sala; se falhar, a proposta fica `recusada_tempo` (resultado `tempo_refused`), com a frase fixa, sem compromisso e sem Pix. Não reutiliza `recusada_vaga`. Mudança de céu, temperatura ou graus depois do envio é mudança material. A grade da equipe (`GET /api/tenants/:tenantId/availability`) recebe a hora com aviso; a IA e a montagem da proposta pedem o modo automático. A frase de horário ocupado continua a ser outra. Na marcação manual a hora permanece, o painel mostra o aviso e a confirmação grava. Compromisso já marcado não se cancela se o tempo mudar. Serviço em Tanto faz não muda a grade. **Aceite:** AC-65, AC-66. **Dados/eventos:** sem coluna de previsão no compromisso; eventos de agenda já existentes.
### REQ-093 — Contexto da IA sem a previsão bruta

**Prioridade/estado:** MVP / Confirmado (DEC-077, DEC-011). **Origem:** ACT-02; JRN-02, JRN-17. **Comportamento:** a IA recebe só horários já filtrados e, se a hora pedida foi recusada, a frase fixa do motivo. Não recebe payload, percentagem, códigos nem o bloco para escolher. A sugestão não cita percentagem nem hora filtrada. **Aceite:** AC-67. **Dados/tenant:** nada de pessoa; a frase calcula-se na clínica da sessão.

### REQ-094 — Tipo e género das variantes

**Prioridade/estado:** MVP / Confirmado (DEC-079). **Origem:** ACT-03; DEC-078. **Comportamento:** com variantes, o serviço tem o tipo em texto livre no singular e no plural, os dois obrigatórios, no máximo 40 caracteres cada; uma variante usa o singular e várias usam o plural; sem variantes, os dois ficam vazios. Cada variante tem género masculino, feminino ou ambos; omitir o género na gravação é recusado. A migração deixa as variantes já gravadas como ambos. Na mesma visita, ambos combina com qualquer um; masculino e feminino juntos são recusados (`variant_audience_conflict`) e nenhum compromisso, proposta ou cobrança nasce. A cópia guarda o género. A audiência do serviço não filtra as variantes. A atendente lê; só a responsável grava (DEC-042). **Aceite:** AC-68. **Dados/tenant:** `services.variant_kind`, `services.variant_kind_plural`, `service_zones.audience` e `visit_zone_snapshots.audience` no SQLite da clínica.

### REQ-096 — Salas do serviço

**Prioridade/estado:** MVP / Confirmado (DEC-082). **Origem:** ACT-03; JRN-08, JRN-03. **Comportamento:** criar ou alterar um serviço sem pelo menos uma sala e sem «Sem espaço definido» é recusado; nada é gravado. Com uma ou mais salas ativas desta clínica, elas ficam no serviço. A marcação nova ocupa uma sala livre dessa lista e uma profissional que faz o serviço e está livre. Se várias salas estão livres, entra a primeira por ordem de nome. A equipe troca a sala só naquela marcação, para outra sala do mesmo serviço. A sala na ficha da profissional deixa de escolher o horário. A profissional não atende duas pessoas no mesmo bloco, nem em salas diferentes. «Sem espaço definido» grava o serviço sem ocupar sala e não se combina com salas. «Sem sala» já gravado passa a «Sem espaço definido» e continua a marcar. «Qualquer sala livre» passa à lista das salas ativas nesse momento; a categoria, à lista das salas ativas dessa categoria. Uma sala já escolhida mantém-se. Uma sala criada depois não entra. Se a lista resultante ficar vazia, a marcação nova espera a responsável escolher. Com todas as salas da lista desativadas, e o serviço fora de «Sem espaço definido», a marcação nova não aparece; as salas continuam na lista. Reativar uma sala volta a oferecê-la. O que já está marcado fica. A atendente não grava o serviço (DEC-042). Compromisso já marcado não muda de sala. Sala exclusiva na profissional fica fora deste recorte. **Aceite:** AC-70. **Dados/tenant:** salas do serviço no SQLite da clínica (DEC-038).

### REQ-097 — Follow-up pós-agendamento com botões

**Prioridade/estado:** MVP / Confirmado (DEC-086; revisão Terminar→IA, Paulo 13/11/2026; revisão Abrir agenda, Paulo 18/11/2026). **Origem:** ACT-01, ACT-02; JRN-17, JRN-18. **Comportamento:** depois de a marcação ficar confirmada pelo botão da proposta (DEC-061 / DEC-202), o sistema envia no WhatsApp uma pergunta se pode ajudar em algo mais, com botões **«Abrir agenda»** e **«Terminar»** (sem «Marcar outro» nem «Falar com a equipe» neste T3). «Não, obrigado» / **Terminar** agradece e **não muda a etapa**: com horário futuro confirmado, o cartão permanece em **Agendado** e mostra a data (revisão DEC-086, 31/10/2026). **Terminar** cancela idle e o timeout de handoff (DEC-155) e a **IA assume** a conversa (`system:ai-autodraft`), mesmo após Assumir (excepção pontual à DEC-083; Paulo 13/11/2026). O evento que leva a **Concluído** é o fim do horário confirmado, sem outro horário futuro (DEC-094). **Abrir agenda** envia o CTA da página web (não marca no chat; DEC-202) e mantém o ciclo aberto na mesma conversa. Texto livre não marca nem fecha o ciclo por si. **Aceite:** AC-71. **Dados/tenant:** botões e estado no SQLite da clínica; isolamento DEC-038. **Eventos:** actualização de etapa, responsável e mensagem outbound visíveis no painel em tempo real.

### REQ-098 — Idle de 15 minutos e fecho sem resposta

**Prioridade/estado:** MVP / Confirmado (DEC-087 revista pela DEC-208, Paulo 19/11/2026 America/Sao_Paulo; meta-Terminar DEC-154; revisão Terminar→IA, Paulo 13/11/2026). **Origem:** ACT-01, ACT-02; JRN-19. **Comportamento:** se uma conversa com ciclo aberto ficar **30 minutos** sem progresso útil — tempo desde a última mensagem **inbound ou outbound** (a mais recente) —, o sistema **encerra graciosamente** com a frase fixa de inactividade. Mensagens `system` não reiniciam o relógio. Corre **também** com responsável humano activo (Assumir). O destino é o do **Terminar**: com horário futuro confirmado a etapa não muda; sem horário, **Perdido** (DEC-087 / DEC-208). **Terminar** com horário futuro agradece e permanece em **Agendado**; sem horário futuro agradece e vai para **Perdido**. Em ambos os casos (e no fecho automático do segundo prazo) cancela idle/timeout DEC-155 e a **IA assume** (`system:ai-autodraft`), inclusive após Assumir (excepção pontual à DEC-083; Paulo 13/11/2026). A meio do funil, *terminar* exacto = Class A (DEC-147/152); meta-pergunta («como termino?», «como faço para terminar?») responde com `HOW_TO_END_REPLY` sem soft-close nem handoff (DEC-154 / #660). Mecanismo: alarme do Durable Object. **Aceite:** AC-72; L1 A-43. **Dados/tenant:** estado de idle por conversa no SQLite da clínica.

### REQ-099 — Prefixo do atendente humano no WhatsApp

**Prioridade/estado:** MVP / Confirmado (DEC-088). **Origem:** ACT-02, ACT-03; JRN-02. **Comportamento:** com a conversa assumida por pessoa, cada outbound de texto livre da equipa no WhatsApp começa por `[Nome do Atendente]` (nome de apresentação). Propostas backend, frases fixas da IA e mensagens `system` não levam o prefixo. **Aceite:** AC-73. **Dados/tenant:** só o body enviado; sem campo novo obrigatório.

### REQ-100 — Nome e género do atendente virtual

**Prioridade/estado:** **Fora do MVP** / DEC-089 **revista** (Paulo, 20/11/2026). **Origem:** ACT-03; DEC-042, DEC-011. **Comportamento (histórico):** a responsável podia gravar nome e género do atendente virtual. **Atual:** a clínica **não** configura persona; campos, UI e prompts de persona saíram. A copy da IA é fixa/neutra. Continua a não gravar nem inferir sexo da cliente. **Aceite:** AC-74 (revisto).

### REQ-101 — Reagendamento conversacional sem reiniciar o funil

**Prioridade/estado:** MVP / Confirmado (DEC-091, Paulo 31/10/2026). **Origem:** ACT-01; JRN-05, JRN-17; DEC-008, DEC-061, DEC-078. **Comportamento:** com compromisso confirmado futuro no contacto, pedido de reagendar (reagendar, remarcar, mudar/trocar horário, «posso … para [dia]») **não** reabre o funil de serviço/zonas/linha. O sistema oferece slots no dia/período pedido para o mesmo serviço e variantes do compromisso; confirmação só pelo botão da proposta (DEC-061) que, no clique, chama o reagendamento atómico existente (`rescheduleAppointmentOp`, motivo `contato_remarcou`, zonas mantidas). Sem slots: avisar e pedir outro dia, sem perguntar zonas. Cancelar/desmarcar e remarcar sem compromisso futuro → handoff humano (DEC-083). **Aceite:** AC-75. **Dados/tenant:** proposta com `replaces_appointment_id`; SQLite da clínica; isolamento DEC-038.

### REQ-102 — Timeout de handoff sem Assumir

**Prioridade/estado:** MVP / Confirmado (DEC-155, Paulo 10/11/2026). **Origem:** DEC-083; alertas ao atendente (escalada). **Comportamento:** ao pausar a IA por handoff, o backend agenda `ai_handoff_timeout_at = now + 30 min` (fixo). Se ninguém **Assumir** nem **Devolver à IA** até lá, envia a frase curta ao cliente e religa a IA (`source: timeout_resume`). Assumir resolve o alerta `alter_awaiting_team`, limpa o timeout e **não** religa a IA. Devolver à IA limpa o timeout (`source: manual_resume`). **Aceite:** handoff sem Assumir → após 30 min IA retoma + aviso; Assumir cancela o auto-retorno. **Eventos:** `conversation.ai_pause` com `source` / `handoffTimeoutAt`; `conversation.assigned` com `clearedAwaitingTeam` quando Assumir limpa o alerta.

### REQ-103 — Pedido de equipe fora do expediente

**Prioridade/estado:** MVP / Confirmado (DEC-155, Paulo 10/11/2026; revê DEC-113 no caminho pedir equipe). **Origem:** DEC-008 (expediente), DEC-083, DEC-153. **Comportamento:** fora do horário comercial da clínica (janelas efectivas já configuradas), não oferecer botão nem dica «Falar com a equipe». Pedido explícito (texto ou toque residual) → mensagem com a próxima abertura (ou lista do expediente) e a IA continua activa, sem pausa. Em expediente, DEC-083/153 + REQ-102. **Aceite:** L1 G-10; proposta/dica sem oferta humana fora do horário.

### REQ-111 — Link pessoal e troca única por sessão curta

**Prioridade/estado:** MVP / direção Confirmada (DEC-196, DEC-199, Paulo 17/11/2026); valores **Propostos**. **Origem:** ACT cliente final; JRN-20, JRN-23; [ADR-0018](../adr/0018-pagina-web-cliente.md). **Comportamento:** o chat envia um link pessoal ligado a uma conversa e a um contacto. Abrir o link (GET) não o consome; o POST de troca consome-o de forma atómica e abre uma sessão curta no browser. Um link novo da mesma conversa invalida o anterior. Link usado, expirado ou inexistente mostra a mesma tela, «Este link já foi usado — peça outro no chat». **Regras e exceções:** a clínica sai só da sessão; o pedido nunca traz `tenant_id` nem `contact_id`; sem token nem telefone nos logs (REQ-070). **Tempo real:** nenhum evento novo; a marcação chega ao painel pelos eventos da agenda. **Aceite:** AC-87, AC-88.

### REQ-112 — Agendar na página

**Prioridade/estado:** MVP / Confirmado (DEC-196, DEC-197, **DEC-218**). **Origem:** JRN-21; DEC-061, DEC-075, DEC-078, DEC-079, DEC-082, DEC-218. **Comportamento:** a cliente escolhe serviço, variantes, **profissional preferida ou «Sem preferência»** (DEC-218) e uma hora livre vinda do mesmo motor da agenda (sala, profissional, audiência, antecedência mínima), filtrada pela preferência. **DEC-227:** a página pergunta «Quando prefere?» (Agora, Hoje de manhã, Hoje à tarde, Amanhã ou Outra data com hora opcional) e mostra **no máximo 3 horas por pedido**, escolhidas pelo servidor: marcações confirmadas do dia atraem as seguintes e a hora pedida e livre sai primeiro; «Outros horários» traz mais 3 sem repetir. A antecedência só é explicada quando corta a primeira hora («O mais cedo possível é às HH:MM») e **não vale para a marcação manual da equipe no painel**. O backend monta a proposta versionada e o toque em **Confirmar** na página marca, com revalidação na transação e idempotência por `clientRequestId`. Com «Sem preferência», a profissional é a que já tem marcação confirmada colada à hora (DEC-227); sem marcação perto, atribui-se por round-robin entre quem está livre na hora (RR-1–RR-3). Serviço com sinal segue o Pix no chat e não reserva antes do pagamento (DEC-047). **Regras e exceções:** vaga perdida mostra horas alternativas; a pausa da owner e o enable por clínica bloqueiam a página; o LLM não escolhe nada; com ≤1 profissional no serviço o bloco «Quem prefere?» esconde-se (RR-5); o nome atribuído aparece no Feito e no recibo (RR-6). **Aceite:** AC-89, AC-90, AC-98, AC-99.

### REQ-113 — Remarcar na página

**Prioridade/estado:** MVP / direção Confirmada (DEC-198, DEC-218 RR-4). **Origem:** JRN-22; DEC-091, REQ-101. **Comportamento:** a cliente escolhe uma marcação futura e uma nova hora para o mesmo serviço e variantes; o compromisso é movido de forma atómica (motivo `contato_remarcou`) e não gera sinal novo. **Reabrir** «Quem prefere?» com a profissional da marcação pré-escolhida (DEC-218 RR-4); a cliente pode mudar para outra ou «Sem preferência». **Regras e exceções:** com sinal pago aplica-se a janela de crédito (REQ-114). **Aceite:** AC-91, AC-98.

### REQ-114 — Cancelar na página, com ou sem sinal

**Prioridade/estado:** MVP / direção Confirmada (DEC-198); regras **Propostas**. **Origem:** JRN-22; DEC-061(6), DEC-180, DEC-182. **Comportamento:** a cliente cancela uma marcação futura (motivo `contato_cancelou`). Sem sinal, cancela de imediato após confirmar. Com sinal pago, o backend aplica a janela de crédito e a política da clínica; fora da janela ou com «Não devolve», a página mostra o texto gerado da política e exige aceite explícito antes de cancelar. **Regras e exceções:** até a janela de crédito ser aplicada pelo backend, marcação com sinal pago mostra «Pedir à equipe» em vez de cancelar. **Em aberto:** validade do crédito (Paulo). **Aceite:** AC-92, AC-93.

### REQ-115 — Meus agendamentos

**Prioridade/estado:** MVP / direção Confirmada (DEC-196). **Origem:** JRN-20. **Comportamento:** a página lista as marcações futuras do contacto da sessão e nenhuma de outro contacto ou clínica; não mostra o telefone nem dados de saúde. **Aceite:** AC-87, AC-94.

### REQ-116 — Oferta do link e recibo no chat

**Prioridade/estado:** MVP / direção Confirmada (DEC-196, DEC-197; **DEC-216**, Paulo 19/11/2026; revisão localização 20/11/2026); frases **Propostas**. **Origem:** JRN-20, JRN-23; DEC-104. **Comportamento:** o backend oferece o link com uma frase determinística e o botão «Abrir agenda», dentro da janela de 24 h; fora dela, só com template aprovado (TMPL-05, **Em aberto**). Depois de cada marcação, remarcação ou cancelamento pela página, sai um recibo com «Não foi você? Falar com a equipe»; falha do recibo não desfaz a ação. A conversa continua como alternativa. **DEC-216:** qualquer bolha que oferece «Falar com a equipe» oferece também «Abrir agenda» (reply; o toque envia o CTA URL); serviço único do léxico pré-escolhe no link. **Localização (DEC-211 opção B, revisão um toque):** «onde fica?» sem URL no corpo; só `cta_url` «Abrir mapa» na 1.ª bolha (um toque; Agenda/Equipe não misturam com `cta_url`). **Aceite:** AC-95; L1 INT-08.

### REQ-117 — Pesquisa e «Para quem é?» na página web

**Prioridade/estado:** MVP / pedido Confirmado (DEC-200, Paulo 17/11/2026); desenho **Proposto**. **Origem:** JRN-21; DEC-075, DEC-079, DEC-110, DEC-142. **Comportamento:** na escolha de serviço e de zonas, um campo de pesquisa filtra o catálogo ativo pelo nome e pelos sinónimos, sem acentos e com plural leve, e destaca o termo; tocar numa zona abre a escolha de zonas com ela marcada; sem resultado, mostra «Perguntar no WhatsApp» e «Ver todos os serviços». O género não é determinado pelo sistema: a página pergunta «Para quem é?» só quando o catálogo depende dele, respeita a linha já definida na conversa e não grava o género no contacto. **Regras e exceções:** serviço «qualquer» e zona «ambos» aparecem sempre; a pesquisa nunca mostra serviço inativo nem não agendável por aqui. **Aceite:** AC-96, AC-97.

### REQ-118 — Login da profissional e agenda do dia inteiro

**Prioridade/estado:** MVP / **Confirmado** (DEC-204, Paulo, 19/11/2026; **revista** no mesmo dia: Equipe convida primeiro). **Origem:** ACT-04; revê DEC-013. **Comportamento:** a profissional entra no painel com a própria conta e abre na Agenda. Vê o dia inteiro da clínica, com a coluna dela em destaque, horário, serviço, sala e o primeiro nome da cliente. O servidor omite telefone, identificadores de contacto, conversa e oportunidade. Marcar, remarcar, cancelar, Conversas, Acompanhamento, Clientes e Clínica respondem com recusa. A pessoa é **convidada primeiro na Equipe**; a ficha só liga um **membro activo** (não envia convite nem aceita e-mail solto). «Também atende no WhatsApp» alinha a mesma conta como atendente, sem segundo login. Sem ficha, o membro da Equipe não ocupa horário. Desactivar a ficha impede horários novos e revoga o membership só quando o papel é `professional`. **Regras e exceções:** responsável que também executa serviços mantém o papel de responsável. Folga e expediente continuam só dela. **Aceite:** AC-03.

### REQ-119 — Marcar chegada

**Prioridade/estado:** MVP / **Confirmado** (DEC-205, Paulo, 19/11/2026). **Origem:** ACT-04; DEC-204. **Comportamento:** num compromisso confirmado, a equipe ou a profissional regista comparecimento `chegou` ou `não veio`, ou limpa o valor. A profissional só nos horários dela. O cartão do dia mostra o estado. Não cancela o compromisso e não altera a conversa. **Aceite:** AC-03.

### REQ-120 — Bloquear o próprio horário

**Prioridade/estado:** MVP / **Confirmado** (DEC-206, Paulo, 19/11/2026). **Origem:** ACT-04; DEC-204. **Comportamento:** a profissional, a partir da Agenda, cria ou remove um bloqueio só na própria ficha, com os mesmos motivos da clínica. A pré-visualização mostra compromissos no intervalo sem os cancelar. Recusa bloqueio da clínica inteira ou de outra profissional. Expediente semanal continua só da responsável. **Aceite:** AC-03.

### REQ-122 — Avaliação da cliente na página web

**Prioridade/estado:** MVP / **Confirmado** (DEC-252, Paulo, 09/12/2026); textos e mocks C-26, C-27, M-107, M-108 e PA-21 **Confirmados** (Paulo, 09/12/2026). **Origem:** JRN-21; DEC-011, DEC-042, DEC-202, DEC-239, DEC-244. **Comportamento:** no resultado de marcar, remarcar ou cancelar na página web, a cliente vê «Foi fácil marcar?» (ou remarcar, cancelar) com **Fácil / Mais ou menos / Difícil**; fora de «Fácil», aparece um comentário opcional. Responder é opcional. A resposta só é registada: não envia mensagem no WhatsApp, não abre alerta, não pausa a IA e não muda a conversa nem a marcação. **Regras e exceções:** no máximo uma vez a cada 30 dias por contato, contados desde a última vez que foi mostrada; não aparece se a cliente pediu para parar as automações nem se a owner desligou a pergunta (ligada por defeito, interruptor em Clínica › Assistente). **Leitura:** secção «Como as clientes avaliam» em Clínica › Assistente, só para a owner: percentagem de «Fácil» nos últimos 30 dias (só com 5 respostas ou mais; antes, «Ainda poucas respostas (N)»), número de respostas e comentários guardados, do mais recente para o mais antigo. **Dados/tenant:** SQLite da clínica — escolha, comentário, propósito e ligação à marcação, sem nome nem telefone; o pedido da página não leva `tenant_id` nem `contact_id` (ADR-0018). O texto do comentário é apagado ao fim de 90 dias e com a exclusão do contato; a escolha segue a DEC-011. Cada resposta é copiada para o D1 central (sem nome nem telefone), com a mesma retenção do comentário; a leitura central está no REQ-123 ([platform-admin.md](platform-admin.md)). **Aceite:** AC-103.

### REQ-124 — Fila única do Início

**Prioridade/estado:** MVP / **Confirmado** (DEC-269(a), Paulo, 11/12/2026, «implementa a fila única»). **Origem:** JRN-01, JRN-03; DEC-231, DEC-234, DEC-236, DEC-240, DEC-244. **Comportamento:** o cartão «Precisa de você» do Início (TEL-14) é uma fila com uma linha por pessoa: conversa sem responsável com mensagem por ler (**Assumir**), sinal Pix à espera dentro do prazo (**Lembrar**), presença sem resposta (**Abrir**, leva ao compromisso) e as conversas atribuídas a quem está logada com mensagem por ler, numa linha só (**Abrir**; com uma só conversa, a linha leva a ela). O nome leva ao sítio onde a coisa se resolve. **Ordem:** primeiro o que está em âmbar (espera que passou de 15 min de horário aberto pela DEC-231(1), conversa que precisa de alguém, Pix que vence em menos de 1 h), depois pelo prazo mais próximo; no máximo 12 linhas, e «E mais N» leva a Conversas. O total conta tudo e vira o selo da aba Início. **Assumir** usa a versão da atribuição da linha: se outra pessoa assumiu antes, a linha diz quem e não abre nada; se não, atribui e abre a conversa. **Lembrar** reenvia à cliente a mesma mensagem da cobrança, com o mesmo código Pix e o prazo que já corre em hora (DEC-256); não cria cobrança, não muda o prazo e não reserva horário (DEC-047); com a janela de 24 h fechada sai o modelo da cobrança; um lembrete por cobrança a cada 10 min; cobrança paga, cancelada ou vencida recusa. **Regras e exceções:** a profissional não tem Início (DEC-204); enquanto a responsável tem configuração por acabar, o Início mostra o passo no lugar da fila (M-100). **Dados/tenant:** tudo do SQLite da clínica pedida (`GET /api/tenants/:tenantId/home`, `POST /api/tenants/:tenantId/pix/charges/:chargeId/remind` com `clinic.agenda.operate`); o lembrete fica na auditoria (`pix.charge_reminded`). **Tempo real:** qualquer evento de conversa, agenda ou Pix refaz o resumo. **Aceite:** AC-108.

### REQ-125 — Lista calma de Conversas

**Prioridade/estado:** MVP / **Confirmado** (DEC-269(b), Paulo, 11/12/2026, «implementa a lista calma»). **Origem:** JRN-01, JRN-02; DEC-162, DEC-231, DEC-254, DEC-259, DEC-244. **Comportamento:** na lista de Conversas (TEL-01), em todas as larguras: (1) o cabeçalho do grupo «Sem responsável · N» diz a espera mais antiga entre as linhas em que a cliente falou por último («a mais antiga há 42 min»), em âmbar só quando alguma passou dos 15 min de horário aberto (DEC-231(1)); (2) cada linha sem responsável, fora das encerradas, tem **Assumir**: atribui com a versão de atribuição da linha e abre a conversa; se outra pessoa assumiu antes, a linha diz quem e nada abre; (3) os avatares têm um só tom neutro (como a DEC-259 no Acompanhamento); (4) antes da prévia, a etapa do ciclo aberto da cliente em texto neutro (Novo, Em atendimento, Agendado; «Horário proposto» lê-se Em atendimento pela DEC-228); ciclo fechado ou sem ciclo não mostra etapa. Os grupos, filtros, selo único (DEC-254), círculo de não lidas (DEC-160) e a hora em âmbar da linha ficam como estão. **Regras e exceções:** o campo de busca da lista continua (tirá-lo é o ponto Em aberto da DEC-269(c)). **Dados/tenant:** `GET /api/tenants/:tenantId/inbox/conversations` passa a trazer `stage` por linha, lido do SQLite da clínica numa consulta por página; Assumir usa a rota de atribuição já existente. **Tempo real:** sem eventos novos; a lista refaz-se como hoje. **Aceite:** AC-109.

### REQ-126 — Acompanhar no celular com etapas fixas

**Prioridade/estado:** MVP / **Confirmado** (DEC-269(d), Paulo, 11/12/2026, «implementa o Acompanhar no celular»). **Origem:** JRN-03, JRN-04; DEC-202, DEC-228, DEC-251, DEC-259, DEC-244. **Comportamento:** no quadro do Acompanhar abaixo de 1280 px (TEL-03): (1) as cinco etapas da DEC-228 numa grade fixa de cinco casas, cada uma com a contagem e o nome curto (Novo, Em atend., Agendado, Concluído, Perdido); a escolhida cheia na tinta do texto (DEC-259(a)); sem total grande nem barra e sem abas a rolar; (2) por baixo, o título «Etapa · N» e, nas etapas em andamento, «N precisa(m) de você» em âmbar; nas finais, a janela («últimos 7 dias», «últimos 30 dias», DEC-251); (3) nas etapas em andamento, uma linha por pessoa, sem grupos: quem precisa de alguém ou tem Pix à espera primeiro, depois quem está há mais tempo na etapa; cada linha tem o nome (abre o detalhe), o serviço e quem atende ou o horário, e o tempo na etapa («há 2 dias nesta etapa»), substituído em âmbar por «Precisa de alguém agora» ou «Aguardando Pix» (DEC-259(c)); (4) um botão com o próximo passo: **Abrir conversa** (precisa de alguém, Pix à espera, com a assistente, atendimento em curso, ou Agendado sem horário ligado), **Ver horário** (Agendado com horário: abre o compromisso na Agenda) e **Enviar agenda** (com a equipe, sem horário: envia o link da DEC-202, `purpose: agendar`, sem marcar nada). **Regras e exceções:** mudar de etapa sai da linha e fica no detalhe (**Mover**); as etapas finais mantêm a lista por dia, «Volta dd/mm» e **Enviar agenda** da DEC-251. **Dados/tenant:** sem mudança na API (`GET /api/tenants/:tenantId/pipeline/opportunities`); o tempo na etapa usa `stageEnteredAt`. **Tempo real:** como hoje, qualquer evento aceite refaz a lista sem piscar; o tempo na etapa avança a cada minuto. **Aceite:** AC-110.

### REQ-127 — ⌘K e «Ir para» na busca única

**Prioridade/estado:** MVP / **Confirmado** (DEC-269(f), Paulo, 11/12/2026, «Clientes e telas» e «implementa o ⌘K»). **Origem:** JRN-01, JRN-03; DEC-042, DEC-204, DEC-269(c). **Comportamento:** (1) em qualquer área do painel, ⌘K (Mac) ou Ctrl+K abre a busca única; com ela já aberta, o atalho põe o cursor no campo; Shift ou Alt com K não a abrem; (2) a mesma caixa, pela lupa ou pelo atalho, acha clientes (como na REQ da busca única) e telas: a partir de uma letra, um grupo «Ir para» com até quatro telas cujo nome, ou outro nome conhecido («pix» → Recebimento de sinais, «semana» → Agenda da semana), tem uma palavra que começa pelo que foi escrito, sem contar acentos nem maiúsculas; o nome conta antes do outro nome; (3) Enter vai à primeira tela do grupo; as clientes abrem-se pelos seus botões; (4) telefone (só dígitos e sinais) não procura telas; com telas à vista e nenhuma cliente, não aparece «Ninguém encontrado». **Regras e exceções:** só telas, nunca ações (agendar, enviar o link, bloquear um horário); a Clínica e as suas telas (Horário, Serviços, Profissionais, Salas e equipamentos, WhatsApp, Recebimento de sinais, Assistente, Equipe) só para a responsável (DEC-042); a profissional não tem lupa nem atalho (DEC-204). **Dados/tenant:** as telas são uma lista fixa no cliente (`src/client/panel/shell/searchScreens.ts`); as clientes continuam em `GET /api/tenants/:tenantId/inbox/search`. **Tempo real:** não se aplica. **Aceite:** AC-111.

### REQ-128 — Arrastar no quadro largo, com «Mover» e a tecla M

**Prioridade/estado:** MVP / **Confirmado** (DEC-269(g), Paulo, 11/12/2026, «Sem soltar nas finais» e «implementa o arrastar no quadro»). **Origem:** JRN-03, JRN-04; DEC-040, DEC-062, DEC-072, DEC-228, §3.1. **Comportamento:** no quadro do Acompanhar a partir de 1280 px (TEL-03): (1) o cartão de um ciclo em Novo contato, Em atendimento ou Agendado arrasta-se com o rato; o gémeo de atendimento e os cartões de Concluído e Perdido não; (2) durante o arrastar, Novo contato e Em atendimento dizem «Solte para mover», Agendado diz «Solte para agendar» e Concluído e Perdido ficam esbatidos com «Pelo menu ou pelo detalhe» e não aceitam o cartão; (3) soltar em Novo contato ou Em atendimento muda a etapa (`POST …/pipeline/opportunities/:id/move` com `expectedUpdatedAt` do cartão), com o cartão já na coluna nova e «Nome foi para Etapa.» anunciado; se o servidor recusar, o quadro relê e diz «Não foi possível mover Nome. Continua em Etapa.»; (4) soltar em Agendado abre o Agendar com a cliente, a conversa e a oportunidade, sem mudar a etapa: ela só muda quando o horário é confirmado (DEC-062); (5) o botão **Mover** do cartão (visível ao passar o rato ou com foco) e a tecla **M** no cartão abrem o mesmo menu, com o foco no primeiro item: «Mover para» cada outra etapa e «Agendar horário…» no lugar de Agendado; Concluído e Perdido só por este menu ou pelo detalhe. **Regras e exceções:** arrastar nunca é o único caminho (§3.1); o detalhe mantém o seu **Mover** como está; enquanto se arrasta, o evento remoto não mexe no quadro e a releitura corre ao soltar ou largar (TEL-03 «Tempo real»). **Dados/tenant:** sem mudança na API. **Aceite:** AC-112.

## Racional de prioridade — proposta para aprovação

Os requisitos abaixo estão categorizados como **MVP candidato** (ou **MVP interno** para gestão da plataforma) porque contribuem para a primeira jornada demonstrável, para a segurança multi-tenant ou para operar a plataforma sem depender de intervenção no banco. Estas justificativas **não significam aprovação final**, nem liberam uso de dados reais. Quando parte do comportamento estiver em aberto, a aprovação da prioridade não fecha a regra de produto.

| ID | Prioridade proposta | Porquê nesta fase |
| --- | --- | --- |
| REQ-001 | MVP | Isolamento de dados é pré-condição de qualquer operação multi-tenant. |
| REQ-002 | MVP | Atendente e responsável precisam de autorizações distintas da administração global. |
| REQ-003 | MVP | Revogação tem de cortar acesso real, inclusive conexões em tempo real. |
| REQ-004 | MVP | Clínica precisa de responsável e membros associados para ativação controlada. |
| REQ-005 | MVP | A mesma identidade pode pertencer a várias clínicas; role depende do tenant. |
| REQ-006 | MVP interno | Platform Admin é o mecanismo definido para criar e gerir tenants. |
| REQ-007 | MVP interno | Acesso de manutenção exigido pelo produto; limitar primeiro a leitura/diagnóstico até política de segurança aprovada. |
| REQ-010 | MVP | Criação de contacto/conversa inicia toda a jornada de atendimento. |
| REQ-011 | MVP | Idempotência é necessária para não duplicar histórico e oportunidades. |
| REQ-012 | MVP | Resposta manual é núcleo do atendimento; estado real evita sucesso falso. |
| REQ-013 | MVP | Falhas de integração precisam ser recuperáveis sem mensagens duplicadas. |
| REQ-020 | MVP | Inbox partilhada e atribuição permitem que a equipe assuma conversas. |
| REQ-021 | MVP | Histórico é indispensável para continuidade do atendimento. |
| REQ-022 | MVP | Testar utilidade de IA assistiva sem autorizar ação autónoma. |
| REQ-023 | MVP | Pipeline liga interesse e acompanhamento ao compromisso. |
| REQ-030 | MVP | Sem disponibilidade por recursos não há reserva válida. |
| REQ-031 | MVP | Concorrência de reserva não pode criar conflitos reais. |
| REQ-032 | MVP | Remarcação e cancelamento são exceções essenciais do agendamento. |
| REQ-033 | MVP | Cancelar e reagendar no painel, dentro da janela de 24 h, enviam frase fixa; a falha não desfaz o horário (DEC-095, DEC-097). |
| REQ-034 | MVP | Equipa deve localizar e gerir compromissos da própria clínica. |
| REQ-040 | MVP | Tempo real entre sessões foi assumido como requisito arquitetural do produto. |
| REQ-041 | MVP | Reconciliação após queda evita visões permanentemente incorretas. |
| REQ-042 | MVP | Equipa precisa de sinalização de desconexão para não confiar em estado obsoleto. |
| REQ-050 | MVP | Webhook autenticado e número associado ao tenant são fronteira de segurança. |
| REQ-051 | MVP | Sem vinculação verificável de número, não existe atendimento WhatsApp real. |
| REQ-052 | MVP | Agenda exige serviços, recursos e disponibilidade configurados. |
| REQ-072 | MVP | É preciso definir e limitar o contexto antes de usar IA com clientes. |
| REQ-089 | MVP | Sem local da clínica o bloco Tempo não tem o que avaliar (DEC-077). |
| REQ-090 | MVP | O serviço declara sol, chuva ou temperatura; o padrão é não restringir. |
| REQ-091 | MVP | A mesma função decide serve, não serve ou indisponível, sem mostrar percentagem. |
| REQ-092 | MVP | O automático e o clique falham fechados; a marcação manual avisa e confirma. |
| REQ-093 | MVP | A IA vê horários filtrados e a frase, não o payload do provedor. |
| REQ-095 | MVP | Combos de variantes entram sozinhos, um por visita, só se forem mais baratos que a soma (DEC-080). |
| REQ-096 | MVP | Serviço só se grava com uma ou mais salas, ou com «Sem espaço definido» (DEC-082). |
| REQ-097 | MVP | Pós-agendamento pergunta se ajuda em mais algo; Terminar mantém Agendado (quando aplicável), cancela idle/handoff e a IA assume (DEC-086). |
| REQ-098 | MVP | Idle 30 min sem actividade encerra (IA ou humano); Agendado ou Perdido; frase fixa (DEC-087 / DEC-208). |
| REQ-099 | MVP | Outbound humano no WhatsApp leva prefixo `[Nome]` (DEC-088). |
| REQ-100 | Fora | Persona configurável removida (DEC-089 revista). |
| REQ-101 | MVP | Reagendar com compromisso existente mantém serviço/zonas e confirma por botão (DEC-091). |
| REQ-102 | MVP | Handoff sem Assumir devolve à IA após 30 min com aviso (DEC-155). |
| REQ-103 | MVP | Fora do expediente: sem oferta de equipe; pedido → horário, IA activa (DEC-155). |
| REQ-111–117 | MVP | Página web da cliente aberta pelo WhatsApp (DEC-196 a DEC-199): link pessoal e troca única, agendar, remarcar, cancelar, Meus agendamentos, oferta e recibo no chat. Detalhe acima (REQ-117: pesquisa e género) e em [ADR-0018](../adr/0018-pagina-web-cliente.md). |
| REQ-118 | MVP | Login da profissional: vê o dia inteiro da agenda, com o primeiro nome da cliente (DEC-204). |
| REQ-119 | MVP | Marcar chegada / não veio no compromisso (DEC-205). |
| REQ-120 | MVP | Profissional bloqueia o próprio horário (DEC-206). |
| REQ-121 | MVP (desligado por defeito) | Confirmação de presença pelo WhatsApp (DEC-234): com a função ligada pela responsável, cada compromisso futuro confirmado com conversa recebe uma pergunta com «Confirmo presença» e «Remarcar ou cancelar», enviada em max(prazo de cancelar − tempo para responder, marcação + 24 h), entre 8h e 20h; não se pergunta se sobrarem menos de 4 h até ao prazo. A resposta só é registada; sem resposta, o horário mantém-se e a agenda mostra «Sem resposta». Estado visível em TEL-04 e TEL-06; a equipe regista confirmação por outro meio ou pergunta de novo. Dados no SQLite da clínica; evento em tempo real `appointment.presence_updated` só para membros da clínica. Aceite: AC-102. |
| REQ-122 | MVP | Avaliação da cliente na página web (DEC-252): «Foi fácil marcar?» com Fácil / Mais ou menos / Difícil e comentário opcional, no resultado de marcar, remarcar ou cancelar; no máximo uma vez a cada 30 dias por contato; só registo, sem efeito na conversa. Ligada por defeito; a owner desliga e lê a taxa em Clínica › Assistente; comentário apagado aos 90 dias. Aceite: AC-103. |
| REQ-104–110 | MVP interno | Interface da Platform Admin (DEC-192): acesso, clínicas, estado, suporte, saúde, visão geral e qualidade da IA. Detalhe e aceite em [platform-admin.md](platform-admin.md#5-requisitos). |
| REQ-070 | MVP | Suporte e piloto dependem de diagnóstico de falhas sem expor dados pessoais. |
| REQ-071 | MVP | Retenção e exclusão de dados pessoais são condição para usar dados reais (DEC-011). Mensagem nova após exclusão abre contacto limpo (DEC-099). |

**Fora do MVP (já definido):** prontuário, pagamentos além do sinal por Pix (DEC-047), estoque, integração com agendas externas, campanhas em massa, bot com envios ou reservas autónomas e relatórios avançados. O login só de agenda da profissional entrou no MVP (DEC-204, REQ-118); um painel da profissional além do dia da agenda continua fora. **Posterior:** autosserviço avançado de onboarding, configurações sofisticadas de pipeline e automações de IA, exceto se outra decisão formal substituir este recorte.

**Gate para aprovar a prioridade:** responsável pelo produto confirmar o recorte e aceitar que os itens administrativos internos podem avançar na F1 sem atrasar a demonstração Inbox → pipeline → agenda da clínica. Os detalhes ainda em aberto estão em [decisões](decisions.md) e [registro de validação](validation-register.md).

## Fora do MVP

**Fora do MVP:** prontuário/registro clínico, pagamentos além do sinal por Pix (DEC-047), estoque, agendas externas, campanhas em massa, bot que responde ou agenda sozinho e relatórios avançados. Nenhum requisito acima deve ser interpretado como compromisso de implementar essas funções.

## Lacunas para revisão

Antes de converter este catálogo em issues de implementação, fechar ou manter com hipótese explícita: valores reais de serviços, durações e jornadas da clínica piloto; registro do Tredane como Tech Provider na Meta; revisão jurídica da retenção (REQ-071); AI Gateway sem registro de conteúdo; protocolo e validação técnica da topologia DEC-038 (D1 central + SQLite por DO/clínica). Ver [decisões](decisions.md).


## Persistência confirmada — DEC-038

REQ-001/010/011/020–023/030–034/040–042 usam dados operacionais no SQLite do DO da clínica; REQ-003/004/005/006/007/008 e autorizações de suporte mantêm fonte central D1. Não renumerar requisitos nem alterar prioridades por esta decisão. Critérios de isolamento, concorrência, reconexão, migração, restauração e revogação estão no [ADR-0012](../adr/0012-clinic-durable-object-sqlite.md). Campos, regras de agenda e políticas ainda não aprovadas continuam propostas/em aberto.

### REQ-095 — Combos de variantes

**Prioridade/estado:** MVP / Confirmado (DEC-080, DEC-078; revisão Paulo 14/11/2026). **Origem:** ACT-02, JRN-17. **Comportamento:** a responsável cria combos de 2 ou mais variantes do mesmo serviço, sem misturar masculino e feminino, com preço próprio e nome opcional na UI (vazio → sugestão pelas zonas). O configurador filtra por «Para quem». O combo entra sozinho na visita quando todas as suas variantes foram escolhidas, vale um por visita (o de maior desconto) e as variantes que sobram saem pelo preço normal. Só vale se todas as variantes estão em uso, têm preço e a soma é maior que o preço do combo. O total, o sinal em porcentagem, a proposta e a cobrança usam o preço final; a cópia guarda o combo. A IA recebe os combos que valem hoje e nunca calcula o valor. **Aceite:** AC-69.
