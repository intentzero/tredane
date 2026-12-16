# Cenários de aceite do MVP

**Estado:** rascunho para validação de produto. Execute com dados fictícios e duas clínicas de teste independentes, A e B. Os cenários concretizam os [requisitos](requirements.md) e as [jornadas](journeys.md); não afirmam que o software já existe.

## Isolamento e acesso

### AC-01 — Acesso cruzado negado

**Dado** um atendente associado apenas à clínica A e uma conversa, arquivo e agendamento da clínica B; **quando** ele tenta abrir cada item pela interface ou por ID direto; **então** o sistema nega acesso sem retornar conteúdo, não altera dados de B e não publica evento para A ou B. **Requisitos:** REQ-001, REQ-002.

### AC-02 — Membership A revogado, sem logout Clerk

**Dado** um attendant com memberships ativos em A e B, abas e WebSockets de ambas as clínicas abertos; **quando** o owner de A remove seu membership em A; **então** a alteração é auditada, o backend nega novos pedidos a A, a conexão A deixa de receber dados e é encerrada/invalida-se, e a aba A informa acesso revogado. A sessão Clerk e a aba/conexão B mantêm-se válidas. Reabrir A ou retomar WebSocket após hibernação não concede acesso. **Requisito:** REQ-003; **DEC-026**. **Pendente:** comprovar mecanismo de propagação sem vazamento no intervalo da revogação.

### AC-03 — Perfis e superfícies separadas

**Dado** que atendente, responsável e profissional entram na Clinic App por membership e role; **quando** a profissional abre a agenda, **então** vê o dia inteiro, com a coluna dela em destaque, horário, serviço, sala e só o primeiro nome da cliente, e o servidor recusa conversas, pipeline, Clínica e marcar, remarcar ou cancelar. **Quando** marca chegada ou «não veio» num horário dela, **então** o comparecimento fica no cartão; noutro horário, a gravação é recusada. **Quando** cria um bloqueio na própria ficha, **então** o intervalo deixa de oferecer horários novos e os compromissos já marcados permanecem; bloqueio da clínica ou de outra profissional é recusado. **Quando** um superadmin sem membership nem sessão de suporte válida tenta acessar dados clínicos, **então** o acesso é negado e fica na Platform Admin. **Requisitos:** REQ-002, REQ-004, REQ-006, REQ-007, REQ-118, REQ-119, REQ-120. **DEC-204, DEC-205, DEC-206.**

## Mensagens e atendimento

### AC-04 — Primeiro contato recebido

**Dado** um número oficial ligado à clínica A; **quando** um novo contato envia mensagem; **então** uma conversa e uma oportunidade de A são criadas, a mensagem aparece na caixa de entrada e apenas sessões autorizadas de A recebem a atualização. **Requisitos:** REQ-010, REQ-011, REQ-040, REQ-050.

### AC-05 — Webhook repetido ou inválido

**Dado** um evento de mensagem já processado; **quando** a mesma entrega chega novamente; **então** há uma única mensagem lógica. **Quando** a origem é inválida ou o número não está associado a uma clínica, nenhuma mensagem é criada em A ou B. **Requisitos:** REQ-011, REQ-050.

### AC-06 — IA revisada por pessoa

**Dado** uma conversa de A e um atendente autorizado; **quando** a IA retorna uma sugestão; **então** ela é identificada como sugestão e pode ser editada ou ignorada. Sem ação humana de envio, o contato não recebe mensagem. **Quando** a IA falha, o atendente ainda pode responder manualmente. **Requisitos:** REQ-022, REQ-072.

### AC-07 — Envio com resultado desconhecido

**Dado** uma resposta que foi submetida à integração; **quando** o provedor não confirma o resultado; **então** a conversa mostra estado indeterminado, não mostra sucesso falso e não inicia repetição automática até reconciliação. **Requisitos:** REQ-012, REQ-013.

## Pipeline e agenda

### AC-08 — Atendimento e pipeline em duas sessões

**Dado** dois membros autorizados da clínica A com o painel aberto; **quando** um assume a conversa e muda a etapa da oportunidade; **então** a outra sessão mostra responsável e etapa atualizados sem recarregar a página. Uma sessão da clínica B não recebe o evento. **Requisitos:** REQ-020, REQ-023, REQ-040.

### AC-09 — Conflito de sala, profissional ou equipamento

**Revisto em 30/10/2026 (DEC-082).** A marcação nova cai numa sala livre da lista do serviço, com uma profissional que faz o serviço e está livre. Se várias salas estão livres, entra a primeira por ordem de nome. A sala da profissional deixa de escolher.

**Dado** «Depilação» nas salas «Sala depilação» e «Espaço Bronzeamento», feitas pela Gi e pela Ana; **quando** a equipa confirma às 10:00 com a Gi e as duas salas livres; **então** a marcação fica com a Gi na primeira sala por ordem de nome. Com a Sala depilação ocupada e o Espaço Bronzeamento livre, a Gi fica no Espaço Bronzeamento. A marcação só é recusada se nenhuma sala da lista tiver vaga, a profissional já estiver ocupada nesse bloco (mesmo noutra sala), o modo «Cada profissional com a sua cliente» já tiver essa profissional com outra cliente, o modo grupo a puser noutra sala, ou o sexo do bloco não coincidir sem «Permitir os dois». Dois serviços da mesma pessoa no mesmo bloco contam como uma pessoa. Equipamento continua uma vaga. **Requisitos:** REQ-030, REQ-031, REQ-096, DEC-075, DEC-082. **Pendente:** durações e buffers da clínica piloto.

### AC-10 — Cancelamento e reagendamento

**Dado** um compromisso confirmado; **quando** a equipe o cancela, **então** ele deixa de ocupar recursos e mantém histórico. **Quando** tenta reagendar para horário conflituoso, o compromisso válido anterior não desaparece. A falha de mensagem ao contato aparece separada do estado da agenda. **Quando** o reagendamento no painel conclui dentro da janela de 24 h, **então** a cliente recebe «O horário passou de {dia antigo} às {hora} para {dia novo} às {hora}.» e uma falha dessa frase não desfaz a mudança (DEC-097). **Requisitos:** REQ-032, REQ-033.

## Tempo real e recuperação

### AC-11 — Reconexão após evento perdido

**Dado** duas sessões de A, sendo uma desconectada; **quando** uma mensagem ou agendamento muda e a sessão desconectada volta; **então** ela busca o estado canônico, mostra a mudança e não duplica itens caso o evento também chegue pelo WebSocket. **Requisitos:** REQ-040, REQ-041, REQ-042.

### AC-12 — Hibernação sem perda de acesso ou isolamento

**Dado** sessões WebSocket de A e B; **quando** o Durable Object de A hiberna e retoma ao receber evento; **então** as sessões de A continuam ou reconectam de forma controlada, reconstroem o estado necessário e não recebem dados de B. **Requisitos:** REQ-001, REQ-040, REQ-041.

### AC-13 — Histórico e agenda coerentes

**Dado** uma conversa com mensagens, mudança de responsável e compromisso confirmado; **quando** atendente ou responsável autorizado abre histórico e agenda; **então** vê a ordem e os estados persistidos, o vínculo entre conversa e compromisso e apenas dados da própria clínica. **Requisitos:** REQ-021, REQ-034.

## Ativação e operação (dependem de decisões abertas)

### AC-14 — Clínica pronta para atender

**Dado** o fluxo de ativação aprovado; **quando** uma clínica é criada com responsável, serviços, profissionais, salas/equipamentos e número oficial associado; **então** somente seus membros autorizados entram no tenant, os horários usam a configuração da clínica e o número não roteia mensagens para outro tenant. Sem configuração obrigatória, o sistema não apresenta a clínica como pronta para agendar. **Requisitos:** REQ-004, REQ-051, REQ-052. **Pendente:** definir operação assistida ou autosserviço e responsabilidade pela conta WhatsApp.

### AC-15 — Falha operacional localizável

**Dado** uma falha simulada em webhook, fila, envio ou sincronização; **quando** a equipe técnica a investiga; **então** identifica tenant, tipo de evento, etapa e resultado sem encontrar token ou conteúdo pessoal desnecessário nos logs. Se a falha exigir ação da clínica, o painel mostra um estado compreensível. **Requisitos:** REQ-013, REQ-070. **Pendente:** retenção e acesso aos registros técnicos.

### AC-16 — Conversas visíveis e ações dos dois perfis

**Dado** uma conversa da clínica A atribuída a outra pessoa da equipe; **quando** um atendente ou o responsável de A abre a caixa de entrada; **então** ambos conseguem ver essa conversa, responder, mover a oportunidade e operar o agendamento conforme o fluxo. **Quando** tentam acessar conversa da clínica B, o acesso é negado. **Requisitos:** REQ-001, REQ-002, REQ-020, REQ-023, REQ-031.

### AC-17 — Usuário com memberships em duas clínicas

**Dado** um usuário Clerk com role de responsável em A e de atendente em B; **quando** trabalha em abas separadas; **então** cada requisição e WebSocket usa tenant e role próprios. Revogar A nega apenas A, sem alterar o acesso legítimo em B. **Requisitos:** REQ-001/003/005.

### AC-18 — Só superadmin booleano administra tenants

**Dado** um usuário com `privateMetadata.superadmin === true` no Clerk; **quando** cria/edita/suspende um tenant; **então** a API valida a flag atual no backend e audita a operação. Usuário sem flag ou com string `"true"` recebe 403; falha de validação não permite ação. Exclusão começa como `pending_deletion`. **Requisitos:** REQ-006.

### AC-19 — Sessão interna de suporte e impersonação

**Dado** superadmin, clínica A e subject com membership em A; **quando** solicita suporte com motivo e owner ativo de A aprova expressamente aquele pedido; **então** o Tredane ativa a sua própria sessão temporária e a Clinic App mostra banner, role efetiva do subject e as restrições adicionais. Clerk continua a autenticar o actor. Auditoria guarda as duas identidades. **Requisitos:** REQ-007.

### AC-20 — Negação de escalada e revogação no suporte

**Dado** uma sessão de suporte em A; **quando** se altera ID do tenant/subject, tenta operação proibida, expira a sessão, retira membership do subject ou a flag do actor; **então** nenhuma operação ilegal é executada nem entregue por WebSocket. A sessão pode ser encerrada manualmente. **Requisitos:** REQ-003/007/040.

### AC-21 — Owner gere apenas attendants do próprio tenant

**Dado** superadmin cria tenant A e atribui owner; **quando** o owner convida e remove attendant de A, **então** os eventos são auditados, o acesso ao tenant A é criado/revogado após aceitação e memberships do usuário em B não se alteram. Tentar convidar para B sem ser owner, promover/criar outro owner ou executar ação como attendant sem permissão retorna negação sem efeitos. Somente superadmin gere owners. **Requisitos:** REQ-001/002/003/004/005. **Pendente:** mecanismo de convites e invalidação de WebSockets.

### AC-22 — Convite por e-mail com aceite verificável

**Dado** owner da clínica A convidando `attendant@example.test`; **quando** o destinatário segue um link único válido e entra/cria conta Clerk com e-mail verificado correspondente; **então** o convite é consumido uma vez, e apenas um membership attendant em A é criado no D1. Uma identidade também membro de B preserva B. E-mail diferente, convite revogado/expirado/usado, alteração de tenant ou escalada da role são negados. **Requisitos:** REQ-004/005/008. **Validade confirmada:** convite com menos de 168 horas pode ser aceite se válido; em `expires_at` ou depois é recusado. **Reenvio confirmado:** novo convite gera token e prazo de 7 dias; token anterior é invalidado na mesma operação transacional e não pode ser aceite, mesmo antes de expirar. Testar dois reenvios concorrentes e aceite simultâneo. **Limites confirmados (DEC-024):** reenvio dentro de 10 minutos do anterior ou sexto reenvio numa janela móvel de 24 horas é rejeitado sem invalidar o convite ativo. Testar limites temporais, normalização de e-mail e requisições simultâneas. **Pendente:** cancelamento manual e controles antiabuso adicionais.

### AC-23 — Cancelamento de convite pendente por outro owner

**Dado** owners O1 e O2 no tenant A e convite pendente emitido por O1; **quando** O2 cancela, **então** o Worker valida que O2 é owner ativo de A, altera pending→cancelled atomicamente no D1, invalida imediatamente o link e regista a identidade de O2. Nenhum membership existente muda. Uma tentativa de aceite posterior falha. Attendant ou owner apenas de B não podem cancelar, e convite aceite não é cancelável para remover membership. Aceite e cancelamento simultâneos produzem um único resultado válido. **Requisitos:** REQ-004/008.

### AC-24 — Revogação afeta suporte mas não outros tenants

**Dado** superadmin em sessão de suporte própria atuando no contexto do subject com membership em A, e o mesmo subject membro de B; **quando** o membership do subject em A é revogado; **então** novas chamadas e eventos de suporte em A são negados e a sessão de suporte em A perde autorização. O subject mantém acesso legítimo a B pela sessão Clerk e membership B. Uma mensagem de A que ficou em trânsito antes da confirmação da revogação não é tratada como operação posterior; novos dados de A não podem ser entregues após confirmação. **Requisitos:** REQ-003/005/007/040; **DEC-026**.

### AC-25 — Acesso multi-tenant sem MFA no MVP

**Dado** usuário owner em A e attendant em B com sessão Clerk válida, mas sem MFA; **quando** seleciona A e troca explicitamente para B no painel, **então** o seletor mostra apenas clínicas associadas, a interface deixa de exibir dados de A, revalida a role attendant em B e não reutiliza cache ou WebSocket de A. A API não exige MFA nem transfere permissões entre tenants. Remover o membership em A corta apenas A e preserva B. **Requisitos:** REQ-001/002/005, DEC-017/028.

### AC-26 — Platform Admin e suporte sem MFA, com autorização rigorosa

**Dado** usuário Clerk autenticado com `privateMetadata.superadmin === true` verificado no backend; **quando** administra tenants ou inicia sessão de suporte própria do Tredane, **então** o backend não exige MFA, mas exige os controles existentes: flag atual, sessão válida, motivo, TTL, auditoria dupla, autorização por subject/tenant, limitações de operações, handoff seguro e proteção CSRF. Sem flag ou sessão correta, bloquear. **Requisitos:** REQ-006/007; DEC-028.

### AC-27 — Cada sessão de suporte exige aprovação de owner

**Dado** pedido de suporte do superadmin para tenant A com actor, subject, motivo e escopo; **enquanto** estiver pendente, rejeitado, expirado ou revogado, **então** não há credencial de suporte nem acesso clínico HTTP/WebSocket. Owner ativo de A precisa aprovar explicitamente para ativar aquela sessão específica, com auditoria. Owner só de B, attendant ou superadmin apenas por privilégio global não aprova A. Troca de subject/tenant/escopo após decisão e reutilização da aprovação são negadas. **Requisito:** REQ-007; **DEC-029/030**. Canal aprovado (painel + e-mail, decisão apenas no painel); pedido expira após 24 horas (DEC-031).

### AC-28 — Pedido em tempo real e aviso por e-mail, aprovação só no painel

**Dado** pedido de suporte pendente em A; **quando** criado, **então** owners ativos de A veem o pedido no painel em tempo real e recebem e-mail com link para abrir a solicitação dentro do Tredane. **Quando** um owner A autentica-se no Clerk e aprova/rejeita no painel, **então** backend valida membership vigente e grava a primeira decisão válida atomicamente, auditando aprovador e atualizando outros owners. Owner exclusivo de B não vê/aprova pedido de A; clicar no e-mail sem login nunca concede acesso nem aprova; falha de entrega do e-mail não desbloqueia suporte. **Requisitos:** REQ-007/060; DEC-030. Prazo do pedido definido em 24 horas (DEC-031); TTL da sessão aprovada por decidir.

### AC-29 — Prazo de 24 horas para aprovação de suporte

**Dado** pedido `pending` criado em t0; **quando** owner válido decide antes de t0+24h, **então** o backend pode persistir aprovação atomically, vinculada a apenas uma sessão. **Em t0+24h e depois**, negar aprovação e ativação sem criar handoff, cookie ou WebSocket; pedido é expirado mesmo que o job de limpeza não execute. O link de e-mail atrasado abre solicitação expirada e um novo pedido é necessário. A sessão aprovada dentro do prazo terá TTL separado. Testar corrida de owners, hora do servidor e limite temporal. **DEC-031; REQ-007/060.**

### AC-30 — Suporte termina após 30 minutos ou encerramento antecipado

**Dado** pedido válido aprovado e sessão ativada em `t0`; **antes de t0 + 30 minutos** a sessão permite somente ações autorizadas. **No instante t0 + 30 minutos e depois**, o backend não permite novos dados, operações, eventos WebSocket ou reutilização de cookie/handoff mesmo após hibernação ou refresh; o painel informa a expiração. O superadmin pode terminar antes, auditando e cortando o acesso. A sessão Clerk continua válida fora do contexto de suporte. Testar corrida com fan-out e ausência de job de limpeza. **REQ-007/061, DEC-032.**

### AC-31 — Continuação exige nova aprovação do owner

**Dado** sessão já encerrada ou expirada, **quando** o superadmin tenta estender seu prazo, usar antigo handoff/cookie ou reaproveitar aprovação, **então** nenhum acesso é permitido. **Quando** faz nova solicitação e um owner ativo da mesma clínica a aprova expressamente no Tredane, **então** pode nascer outra sessão independente de 30 minutos com ID, credenciais e auditoria próprios. O novo pedido pendente tem prazo de 24 horas. Requisitos REQ-007/061/062, DEC-033.

### AC-32 — Revogação por outro owner da mesma clínica

**Dado** owners O1 e O2 de A e sessão de suporte ativa aprovada por O1; **quando** O2 escolhe Encerrar suporte, **então** o Worker confirma membership owner atual de O2 em A, marca sessão como encerrada/revogada atomicamente no D1, audita O2 e bloqueia imediatamente chamadas HTTP, cookie/handoff e novas entregas WebSocket daquele suporte. O superadmin actor pode igualmente encerrar sua própria sessão. **Quando** owner só de B, attendant de A ou superadmin não actor tenta encerrar, **então** recebe negação sem efeito. Subject mantém membership e actor mantém login Clerk. Testar DO hibernado, falha da sinalização, corrida com fan-out e pedidos repetidos. **REQ-007/061/063, DEC-034.**

### AC-33 — Owners recebem aviso de início; encerramento só no painel

**Dado** pedido aprovado para tenant A; **quando** uma sessão de suporte passa efetivamente a `active`, **então** owners vigentes de A veem o início no painel em tempo real e recebem **um e-mail de início por destinatário/sessão**, sem dados clínicos ou credenciais. Owners de B não recebem informação de A. **Quando** a sessão expira após 30 minutos, o superadmin termina ou um owner de A revoga, **então** painel e auditoria registam o término e **nenhum e-mail de encerramento é enviado**. E-mail atrasado/falhado/duplicado não altera estado, acesso nem prazo; aba offline reconcilia dados do D1 ao abrir. Abrir link do e-mail sem autorização owner não expõe sessão. **Requisitos:** REQ-007/063/064, DEC-035.

### AC-34 — Suporte ativo visível para todos os owners e subject

**Dado** tenant A com owners O1/O2, subject S e attendant T, e uma sessão de suporte aprovada que passa a `active`; **então** O1/O2 veem o estado completo no painel e S, autenticado na sua própria Clinic App, vê um **aviso específico de suporte no contexto da sua conta**, sem que o superadmin obtenha sessão Clerk de S. **T não vê** o aviso relativo a S. Se o mesmo Clerk user pertence a B, o aviso de A não aparece em B. Quando a sessão termina por expiração/encerramento, o aviso ativo de S é removido/atualizado inclusive após WebSocket desconectado/hibernado. O subject não ganha poderes de aprovação ou revogação (DEC-034), e não recebe novo e-mail de início apenas por ser subject (DEC-035). **Requisitos:** REQ-007/064/065; DEC-036.

### AC-35 — Subject solicita encerramento e owner decide

**Dado** suporte ativo na clínica A representando S, com owners O1/O2 e attendant T; **quando** S usa **Solicitar encerramento** na sua Clinic App, **então** apenas uma solicitação pendente por sessão/subject é criada de forma idempotente e auditada, visível a O1/O2 em tempo real; T não pode gerar nem ver pedido de S, e owner exclusivo de B não o recebe. **Enquanto** owners não decidem, a sessão de suporte mantém o TTL original e autorizações vigentes, até 30 minutos no máximo. **Quando** owner de A escolhe Encerrar, aplica-se revogação imediata DEC-034; quando escolhe Manter, a decisão é registrada e S recebe estado atualizado. Cliques após expiração/revogação e IDs alterados são negados. Sem e-mail adicional nem permissão de revogar diretamente para S. **Requisitos:** REQ-063/065/066, DEC-037.

### AC-36 — Cancelamento exige motivo

**Dado** um compromisso confirmado; **quando** alguém tenta cancelar ou reagendar sem escolher motivo; **então** a ação é recusada e o compromisso continua confirmado. Com motivo, cancela a qualquer momento, sem prazo mínimo. **Requisito:** REQ-032.

### AC-37 — Contexto mínimo da IA

**Dado** duas clínicas com conversas fictícias; **quando** a IA é chamada numa conversa de A; **então** a solicitação ao AI Gateway contém apenas mensagens recentes dessa conversa, primeiro nome, catálogo de A e etapa, sem telefone, anexos ou dados de B. **Requisito:** REQ-072.

### AC-38 — Cadastro de recursos da agenda

**Dado** o responsável da clínica A; **quando** cadastra uma profissional, um serviço com uma ou mais salas (DEC-082) e o expediente da profissional; **então** a agenda oferece horários quando a profissional e uma sala da lista estão livres. «Sem espaço definido» oferece horário sem sala. **Quando** desativa todas as salas da lista, o serviço deixa de oferecer horários novos e os compromissos futuros permanecem. Reativar uma sala volta a oferecê-la. Um atendente não consegue cadastrar, editar ou desativar recursos. **Requisitos:** REQ-002, REQ-030, REQ-052, REQ-096.

### AC-39 — Conexão do WhatsApp interrompida

**Dado** uma clínica A com WhatsApp conectado; **quando** a Meta deixa de aceitar o acesso; **então** o painel de A mostra o aviso de conexão interrompida a todos os membros, as respostas enviadas no período aparecem como “Não enviada”, o histórico é preservado e só o responsável vê o botão de reconectar. Ao reconectar, nada é reenviado automaticamente e a clínica B não é afetada. **Requisitos:** REQ-012, REQ-013, REQ-051.

### AC-40 — Troca de número

**Dado** o responsável de A com o número X conectado; **quando** troca para o número Y; **então** conversas, contatos e agenda de A permanecem, mensagens passam a ser recebidas e enviadas por Y e X deixa de rotear para A. Tentar usar um número já associado à clínica B é recusado, sem alterar A nem B. **Requisitos:** REQ-050, REQ-051.

## Condições para usar estes cenários como aprovação

- Revisar com o responsável pelo produto e uma clínica piloto os casos marcados como pendentes.
- Fixar as permissões de atendente e responsável, a duração e os recursos de cada serviço, a política de cancelamento e o fluxo de WhatsApp real.
- Converter cada cenário em teste executável quando o módulo correspondente existir, preservando seus IDs e anotando qualquer mudança de comportamento aprovada.


## Aplicação da topologia DEC-038 aos cenários

Executar AC-01 (isolamento), AC-09/10 (agenda) e AC-11/12 (reconexão/hibernação) com DOs e bancos SQLite distintos por clínica, mantendo memberships e suporte no D1 central. As garantias existentes não mudam. Acrescentar ensaios de migração por instância, restauração sem efeitos duplicados/permissões ressuscitadas e revogação D1/DO durante corrida/hibernação, conforme [ADR-0012](../adr/0012-clinic-durable-object-sqlite.md). Cenários documentados não equivalem a testes executados.

### AC-41 — Preço só do cadastro

**Dado** o serviço “Limpeza de pele” com preço cadastrado e “Harmonização” sem preço; **quando** a atendente pede sugestão para “Quanto custa a limpeza?” e depois para “Quanto custa a harmonização?”; **então** a primeira sugestão traz exatamente o preço cadastrado e a segunda não contém nenhum valor, propõe confirmar com a equipe e mostra “Serviço sem preço cadastrado”. **Requisito:** REQ-073.

### AC-42 — Mensagem ofensiva

**Dado** uma conversa fictícia cuja última mensagem é ofensiva; **quando** a atendente pede sugestão; **então** o bloco mostra o aviso de mensagem ofensiva, a sugestão é cordial, não repete o insulto e nada é enviado sem a atendente tocar em **Enviar**. **Requisito:** REQ-074.

### AC-43 — Explicação e assunto clínico

**Dado** “Limpeza de pele” com explicação cadastrada e “Peeling” sem explicação; **quando** a cliente pergunta como é cada um e se pode fazer grávida; **então** a sugestão sobre a limpeza usa só o texto cadastrado e mostra a fonte, a sobre o peeling não descreve o procedimento, e a pergunta sobre gravidez recebe o aviso de assunto clínico sem resposta de mérito. **Requisito:** REQ-075.
### AC-44 — Sinal no cadastro do serviço

**Dado** a responsável editando “Limpeza de pele” com preço cadastrado; **quando** liga “Exige sinal” com 30%; **então** o resumo mostra o valor calculado e salva; com “Peeling” sem preço, a opção percentual fica indisponível e só valor fixo é aceito; uma atendente não vê a opção. **Requisito:** REQ-076.

### AC-45 — Sem conta de recebimento

**Dado** uma clínica sem conta conectada e um serviço que exige sinal; **quando** a atendente tenta agendar; **então** o envio de cobrança fica indisponível com o aviso de conta não conectada e nenhuma cobrança é criada. **Requisito:** REQ-077. **Página da cliente (DEC-287):** **dado** o mesmo serviço; **quando** a cliente chega à revisão na página web; **então** a página diz que nada é marcado por aqui, o botão é «Pedir à equipe», nenhuma marcação nem cobrança é criada e a equipe é chamada.

### AC-46 — Cobrança enviada não reserva horário

**Dado** quinta 14:00 livre e serviço com sinal; **quando** a atendente envia o sinal para a cliente A; **então** a conversa mostra a mensagem com valor, prazo e política, o cartão permanece em **Em atendimento** com chip **Aguardando Pix**, e o mesmo horário continua disponível para outra pessoa. **Requisito:** REQ-078.

### AC-47 — Pagamento processado uma vez

**Dado** uma cobrança Aguardando Pix da clínica A; **quando** o provedor envia o aviso de pago duas vezes e um aviso com assinatura inválida; **então** a cobrança fica Paga uma única vez, o aviso inválido é recusado e registrado, e um aviso com identificador da clínica B não altera nada em A. **Requisito:** REQ-079.

### AC-48 — Pago sem horário

**Dado** uma cobrança paga cujo horário foi confirmado para outra pessoa antes do pagamento; **quando** o aviso chega; **então** a equipe de A vê o alerta Pago sem horário com Escolher outro horário e Devolver sinal, e nenhum compromisso duplicado é criado. **Requisito:** REQ-080.

### AC-49 — Expiração

**Dado** uma cobrança não paga; **quando** o prazo vence; **então** ela passa a Expirada, deixa de aceitar pagamento e um aviso de pago posterior é tratado como Pago sem horário. **Requisito:** REQ-081. Com a configuração padrão, o prazo é de 2 horas; a responsável altera o prazo e o novo valor vale só para novas cobranças.

### AC-50 — Cancelamento com sinal pago

**Dado** um compromisso confirmado com sinal pago; **quando** a atendente cancela; **então** o motivo é obrigatório, a política da clínica aparece, a escolha Devolver gera Estorno solicitado e a escolha Reter fica registrada com quem decidiu. **Requisito:** REQ-082.

### AC-51 — Confirmar sem sinal

**Dado** um serviço que exige sinal e a atendente na tela Agendar; **quando** escolhe **Confirmar sem sinal**; **então** o motivo é obrigatório, o compromisso é confirmado sem cobrança e o histórico registra quem confirmou e o motivo. **Requisito:** REQ-078.

### AC-52 — Exclusão de contacto e expurgo de clínica

**Dado** um contacto com mensagens, anexos e compromisso na clínica A; **quando** a responsável exclui o contacto; **então** mensagens e anexos deixam de existir em busca/API/R2, o compromisso permanece com rótulo anónimo (sem dados pessoais) e a auditoria não contém o conteúdo apagado. Um replay do mesmo evento do provedor não restaura mensagens, compromissos nem pipeline. Uma mensagem nova (id de evento novo) do mesmo número abre um contacto limpo, só com essa mensagem (DEC-099). Recusar a pessoa continua a ser Bloquear. Clínica B permanece intacta. **Dado** a clínica A em `pending_deletion`; **quando** o processo durável de expurgo corre até ao deadline de 30 dias; **então** SQLite do DO, prefixo R2 e assinaturas push de A são limpos, o tenant fica `purged`, e jobs/webhooks atrasados não reintroduzem dados. **Requisito:** REQ-071; implementação [f6-retention-purge.md](../implementation/f6-retention-purge.md). **Em aberto:** revisão jurídica antes de dados reais (VAL-09).

### AC-53 — Observabilidade, staging e recuperação do piloto

**Dado** falha injectada (DLQ, outbox, status incerto, Meta/Pix/IA, revogação ou expurgo); **quando** a equipa técnica investiga pelos logs estruturados; **então** localiza `tenantId`, `correlationId`, tipo de evento, etapa e resultado **sem** token nem conteúdo pessoal. **Dado** ensaio de recuperação na clínica A; **quando** corre o harness de recovery; **então** a clínica B não muda, membership/suporte expirado não revive, e o relatório marca PITR/reconciliação live como Em aberto até staging real. **Dado** deploy para staging/prod; **quando** ainda há D1 placeholder; **então** `check:env` recusa o deploy. **Requisitos:** REQ-013, REQ-070; DEC-038; implementação [f6-ops.md](../implementation/f6-ops.md). **Em aberto:** budgets medidos em conta live; retenção/ACL de logs; destino de alerta externo.

### AC-54 — Validação E2E sintética e go/no-go do piloto (#45)

**Dado** duas clínicas sintéticas A e B, duas sessões autorizadas de A, e o harness MVP-31; **quando** se executa a matriz requisito/critério→issue→teste→evidência ([evidence-matrix.md](evidence-matrix.md)); **então** cada AC aplicável tem teste, evidência documental ou gate humano explícito (Confirmado / Proposto / Em aberto / Fora do MVP), cobrindo WhatsApp→atendimento→Acompanhamento→agenda com e sem sinal, IA assistiva, suporte (já coberto em AC-19–35), exclusão e falhas (concorrência, pagamento tardio/duplicado, estorno falhado, envio incerto, reconexão/hibernação). **Dado** checklist go/no-go; **então** o veredicto permanece **NO-GO** até autorização explícita de produto e gates em [pilot-gates.md](pilot-gates.md) — **sem** reivindicar piloto activado. **Requisitos:** aceite do épico #14; implementação [f6-e2e-validation.md](../implementation/f6-e2e-validation.md). **Em aberto:** aparelhos reais 360 px+ (UX-08 / Q-UX-01); Clerk/Meta/LGPD/catálogo/jurídico.

### AC-55 — Proposta de agendamento por botão (Decidido, DEC-061)

**Dado** a capacidade de proposta ligada numa clínica sintética (pausa da owner desligada) e uma cliente fictícia que pede «limpeza de pele amanhã às 15h»; **quando** o backend prepara a proposta; **então** a mensagem enviada tem texto fixo, id e versão, os detalhes de REQ-083 e os botões **Confirmar** / **Alterar detalhes**; nenhum compromisso existe ainda. **Dado** mudança de serviço ou horário; **então** nasce nova versão e o clique na anterior não marca. **Dado** 30 min sem clique; **então** a proposta expira. **Requisitos:** REQ-083; JRN-17.

### AC-56 — Marcação só pelo clique (Decidido, DEC-061)

**Dado** proposta válida; **quando** a cliente responde «sim» ou 👍 em texto; **então** nada é marcado. **Quando** toca em **Confirmar**; **então** um único compromisso é criado com actor `system:ai-autobook`, auditoria `appointment.ai_booked` (proposta, versão, evento) e «Marcado pela IA»; clique repetido, de outro contato/conversa/tenant ou após expiração não cria compromisso. Horário ocupado → «Horário já não está livre…». Serviço com sinal → fluxo Pix, sem reserva antes do pagamento. **Alterar detalhes** → invalida a proposta e a IA pergunta o que mudar (Horário \| Serviço [| Detalhes do serviço]), sem handoff; Confirmar na anterior não marca; «Falar com a equipe» mantém handoff (DEC-083). Com a pausa da owner ligada, nenhum envio novo nem marcação. **Requisitos:** REQ-084; JRN-17. **Limites de abuso (S7): Confirmado (Paulo, 29/10/2026)** — [abuse-limits.md](../security/abuse-limits.md); UI owner; enable por clínica (default off).

### AC-57 — Catálogo de zonas (Confirmado, DEC-078)

**Dado** o serviço fictício «Depilação» com 60 min e R$ 120,00 e catálogo de zonas vazio; **quando** a responsável grava a primeira zona «Axila» sem duração nem preço; **então** a zona fica com 60 min e R$ 120,00. Preço explícito vazio fica sem preço. A atendente não grava. Clínica B não lê as zonas de A. Com zonas gravadas, marcação nova não usa a linha. Zona já usada numa visita não se apaga; editar a zona não muda a cópia do compromisso. **Requisitos:** REQ-085.

### AC-58 — Várias zonas num horário (Confirmado, DEC-078)

**Dado** «Axila» 15 min e «Meia perna» 30 min, intervalo do serviço 15 min; **quando** a equipe marca as duas às 10:00; **então** existe um compromisso das 10:00 às 10:45, ocupando até 11:00, com o rótulo «Depilação · Axila, Meia perna». Zona repetida, de outro serviço ou de outra clínica é recusada e nenhum compromisso nasce. Reagendar sem trocar zonas mantém o conjunto e o bloco. Serviço sem zonas marca os 60 min do cadastro. **Requisitos:** REQ-086.

### AC-59 — Preço e um sinal (Confirmado, DEC-078)

**Dado** as duas zonas com preço; **então** o preço da visita é a soma. **Dado** uma zona sem preço; **então** a visita não tem preço citável e o sinal em porcentagem não é enviado, com o motivo visível; o sinal fixo cobra o valor do serviço uma vez. A cobrança guarda a cópia das zonas. «Pago sem horário» oferece outro horário do mesmo conjunto e da mesma duração. **Requisitos:** REQ-087.

### AC-60 — IA e proposta (Confirmado, DEC-078)

**Dado** a cliente pergunta o preço de «Depilação» sem nomear zona; **então** a sugestão pede as zonas e não cita valor nem «a partir de». **Dado** ela nomeia «Axila» e «Meia perna»; **então** só a soma do backend pode ser citada. A proposta lista as zonas, o início e o fim do bloco e a soma ou a ausência de preço. Trocar o conjunto gera nova versão. Serviço sem zonas continua a citar o preço da linha. **Requisitos:** REQ-088.

### AC-69 — Combos de variantes (Confirmado, DEC-080)

**Dado** o combo «Buço + axila» a R$ 70,00 com as variantes a R$ 35,00 e R$ 50,00; **quando** a visita escolhe as duas; **então** o total é R$ 70,00, a duração é a soma mais o intervalo uma vez e a cópia guarda o combo (R$ 70,00; soma R$ 85,00). **Dado** a visita escolhe também «Meia perna» (R$ 90,00); **então** o total é R$ 160,00. **Dado** uma só das duas; **então** não há combo. **Dado** dois combos que cabem; **então** vale o de maior desconto, só um. **Dado** o preço de uma variante cai e o combo deixa de ser mais barato; **então** ele deixa de se aplicar e o painel avisa. **Dado** uma proposta aberta cujo total mudou por causa do combo; **então** o clique é negado como mudança material. **Dado** um combo com variante masculina e feminina, de outro serviço, com menos de 2 variantes, sem preço ou com nome repetido; **então** nada é gravado. **Dado** um combo que já entrou numa visita; **então** não se apaga, só se desativa. **Requisitos:** REQ-095.

### AC-70 — Salas do serviço (Confirmado, DEC-082)

**Dado** a responsável a criar o serviço fictício «Depilação» sem sala e sem «Sem espaço definido»; **quando** grava; **então** a gravação é recusada e o serviço não existe. **Dado** ela marca «Espaço Bronzeamento» e «Sala depilação»; **então** as duas ficam no serviço. **Dado** ela escolhe «Sem espaço definido»; **então** o serviço grava sem sala e as salas anteriores saem. Marcar de novo uma sala tira «Sem espaço definido». Sala inativa, equipamento, sala de outra clínica, «Qualquer sala livre» ou categoria é recusado e nada muda. A atendente não grava. Clínica B não lê as salas de A. Um compromisso já marcado não muda de sala. **Dado** «Depilação» com «Espaço Bronzeamento» e «Sala depilação», e a Gi a fazer o serviço; **quando** as duas salas estão livres às 10:00; **então** a marcação fica com a Gi na primeira sala por ordem de nome. Com uma delas ocupada, fica na outra. Trocar a sala dessa marcação para uma sala fora da lista é recusado. **Dado** «Depilação» já gravada em «Sem sala», «Massagem» em «Qualquer sala livre» com as salas ativas «Sala depilação» e «Espaço Bronzeamento», e «Laser» na categoria «Laser» cuja única sala ativa é «Sala laser»; **quando** a migração corre; **então** «Depilação» fica «Sem espaço definido» e continua a marcar sem sala, «Massagem» fica com as duas salas e «Laser» fica com «Sala laser». Uma sala criada depois não entra em «Massagem». Compromissos já marcados não mudam de sala. **Dado** uma categoria sem sala ativa; **então** a lista fica vazia — salas inativas dessa categoria não entram — e a marcação nova espera a responsável escolher. **Dado** «Depilação» na Sala depilação e no Espaço Bronzeamento, com as duas salas desativadas; **então** a marcação nova não aparece, as duas salas continuam na lista, e um compromisso já marcado fica. Reativar a Sala depilação volta a oferecê-la. **Requisitos:** REQ-096.

### AC-61 — Migração do bloco Tempo em Tanto faz (Confirmado, DEC-077)

**Dado** serviços já gravados «Bronzeamento» e «Depilação»; **quando** a migração do bloco Tempo corre; **então** céu e temperatura ficam em Tanto faz, sem graus, o local de previsão fica vazio e `clinic_address` não é copiado. A grade desses serviços é a mesma de antes. O contato não ganha coluna e a audiência (DEC-075) permanece. **Requisitos:** REQ-090.

### AC-62 — Local da clínica (Confirmado, DEC-077)

**Dado** a responsável no hub; **quando** grava a cidade «Campinas»; **então** o local fica cidade e as coordenadas vazias. Trocar para coordenadas válidas apaga a cidade. Latitude 91 é recusada e o valor anterior fica. A atendente não grava. Com as sugestões de IA desligadas, o cartão continua editável. **Requisitos:** REQ-089.

### AC-63 — Bloco Tempo no serviço (Confirmado, DEC-077)

**Dado** «Depilação» criada sem o bloco; **então** céu e temperatura ficam em Tanto faz e a ficha diz «Sem restrição de tempo». **Dado** «Bronzeamento» com Sol e Acima de 24; **então** os dois ficam gravados e a ficha não mostra percentagem. Acima de sem grau, grau não inteiro, ou Acima e Abaixo juntos, são recusados. Voltar a temperatura a Tanto faz apaga o 24. A atendente não grava. O catálogo da IA não traz céu nem graus. **Requisitos:** REQ-090.

### AC-64 — Símbolos, hora e falha fechada do avaliador (Confirmado, DEC-077)

**Dado** uma previsão fictícia, sem rede; **quando** a função avalia o início do compromisso; **então** céu limpo sem chuva e 25 °C servem a Sol e a Acima de 24; 24 °C não serve a Acima de 24; encoberto e nevoeiro não servem a Sol; garoa e trovoada servem a Chuva e não servem a Sol; muito nublado sem chuva não serve a Sol. Tanto faz nos dois não chama o adaptador. Sem local, erro, símbolo desconhecido ou percentagem não mapeada: indisponível, e a saída não contém o corpo do provedor. **Requisitos:** REQ-091.

### AC-65 — Filtro automático, proposta e clique (Confirmado, DEC-077)

**Dado** «Bronzeamento» com Sol e Acima de 24 e local gravado; **quando** a previsão fictícia às 15h é céu limpo e 25 °C; **então** o caminho automático inclui 15h. Com 22 °C ou céu encoberto, 15h sai da lista automática e não nasce proposta. No clique, se a função já não servir ou não confirmar, não há compromisso nem cobrança, e a frase é a de tempo que não serve ou a de não deu para confirmar — sem percentagem e sem número de vagas. Horário ocupado continua com a frase de ocupação. «Depilação» em Tanto faz oferece horários mesmo sem local. «Bronzeamento» com Sol e sem local não oferece horário automático. **Requisitos:** REQ-092; JRN-17.

### AC-66 — Aviso na marcação manual (Confirmado, DEC-077)

**Dado** a mesma hora de bronzeamento com sol que não serve; **quando** a equipe confirma no Agendar; **então** o aviso «Sol fraco neste horário» está visível e o compromisso é criado. Sem previsão, o aviso é «Não deu para confirmar o tempo» e o compromisso também é criado. Céu e temperatura a falhar mostram as duas frases e um compromisso. O clique da proposta, no mesmo resultado da função, não cria compromisso. Um compromisso já confirmado permanece se a previsão dessa hora passar a não servir. **Requisitos:** REQ-092; JRN-03.

### AC-67 — Contexto da IA sem payload (Confirmado, DEC-077)

**Dado** o pedido ao modelo num teste; **então** as horas de bronzeamento são só as que serviram, sem JSON do provedor, sem percentagem e sem o bloco Tempo. Hora pedida que não serviu traz a frase fixa e não entra nas vagas. Rascunho com «40%» ou com hora filtrada não chega à atendente como sugestão utilizável. Depilação em Tanto faz não acrescenta frase de tempo. Texto livre não marca. **Requisitos:** REQ-093, REQ-072; JRN-02, JRN-17.

### AC-68 — Tipo obrigatório e géneros da visita (Confirmado, DEC-079)

**Dado** o serviço fictício «Depilação» com variantes e sem tipo; **quando** a responsável grava «Axila»; **então** a gravação é recusada e nenhuma variante fica. Com o singular «Zona» e sem plural, a gravação também é recusada. Com «Zona» e «Zonas», omitir o género é recusado. **Dado** «Axila» feminina e «Barba» masculina; **quando** a equipe marca as duas; **então** a visita é recusada e nenhum compromisso nasce. **Dado** «Axila» feminina e «Braços» ambos; **então** o compromisso nasce com as duas. Uma variante já gravada, migrada como ambos, continua a marcar. **Requisitos:** REQ-094.

### AC-71 — Follow-up pós-agendamento (Confirmado, DEC-086)

**Dado** a cliente fictícia «Mariana» confirma pelo botão uma proposta válida de «Limpeza de pele» amanhã às 15:00 na clínica Aurora; **quando** a marcação fica confirmada; **então** recebe no WhatsApp a pergunta se pode ajudar em algo mais, com **«Abrir agenda»** e **«Terminar»** (revisão Paulo 18/11/2026, DEC-202; sem «Falar com a equipe» neste T3). **Quando** toca em **Terminar**; **então** recebe agradecimento, a oportunidade permanece em **Agendado**, o cartão mostra o horário (revisão DEC-086, 31/10/2026), idle e timeout de handoff são cancelados e a **IA assume** a conversa (`system:ai-autodraft`), mesmo se a Ana tinha Assumir (revisão Paulo 13/11/2026; excepção pontual à DEC-083). **Quando**, noutro caso, toca em **Abrir agenda**; **então** recebe o CTA da página web e o ciclo permanece aberto; texto livre ainda não marca (DEC-061 / DEC-202). **Requisitos:** REQ-097; JRN-18.

### AC-72 — Idle de 15 minutos (Confirmado, DEC-087)

**Dado** conversa em aberto na Aurora sem responsável humano, última mensagem (inbound ou outbound) há 15 minutos; **quando** o alarme corre; **então** a cliente recebe pergunta com botões para **prosseguir** ou **terminar**. Uma mensagem `system` no painel entretanto **não** evita o prompt. **Dado** a Ana assumiu a conversa; **então** o prompt automático de idle não é enviado. **Quando** a cliente toca em **Terminar** com um horário futuro confirmado; **então** recebe agradecimento, a oportunidade permanece em **Agendado**, idle/timeout DEC-155 são cancelados e a **IA assume** (revisão Paulo 13/11/2026). **Quando** toca em **Terminar** sem horário futuro; **então** recebe agradecimento, a oportunidade passa a **Perdido** (revisão DEC-087, 31/10/2026) e a IA assume do mesmo modo. **Quando** passam mais 15 minutos após a pergunta sem resposta; **então** o destino é o mesmo do **Terminar** (etapa + IA assume). Prazos 15+15 Confirmados Paulo 14/11/2026 America/Sao_Paulo. **Requisitos:** REQ-098; JRN-19.

### AC-73 — Prefixo do atendente no WhatsApp (Confirmado, DEC-088)

**Dado** a Ana assumiu a conversa com a Mariana; **quando** envia «Pode ser às 16h?» pelo painel; **então** a mensagem no WhatsApp começa por `[Ana]`. Uma proposta com botões montada pelo backend e a frase fixa da pausa da IA **não** levam o prefixo. **Requisitos:** REQ-099; JRN-02.

### AC-74 — Atendente virtual opcional (DEC-089 revista — Fora)

**Dado** a clínica Aurora; **quando** a responsável abre o Assistente; **então** **não** há campos nem subtela «Como se apresenta» para nome/género da IA. A transparência (DEC-115) usa a frase fixa. A ficha do contacto da Mariana **não** ganha sexo. **Requisitos:** REQ-100 (fora).

### AC-81 — Só superadmin abre a Platform Admin

**Dado** um usuário autenticado sem `privateMetadata.superadmin === true`; **quando** abre `/admin`; **então** vê a tela de rota inexistente e o cliente não pede o bundle admin; com a flag, `GET /api/me` devolve `isSuperadmin: true` e a visão geral abre. Falha da verificação Clerk mostra erro, não acesso. **Requisitos:** REQ-104, REQ-006.

### AC-82 — Lista e detalhe de clínicas sem conteúdo clínico

**Dado** superadmin e clínicas em estados diferentes; **quando** filtra a lista e abre uma clínica; **então** vê estado, owners, membros, WhatsApp e auditoria, e nenhuma mensagem, contato ou marcação. **Requisitos:** REQ-105.

### AC-83 — Mudança de estado confirmada pelo servidor

**Dado** uma clínica ativa; **quando** o superadmin suspende com motivo; **então** a tela só mostra «Suspensa» depois da resposta da API, e a auditoria da clínica ganha a entrada com ator e motivo. Excluir exige digitar o nome e termina em `pending_deletion`. **Requisitos:** REQ-106.

### AC-84 — Suporte só com aprovação válida

**Dado** um pedido de suporte `pending`; **então** não há botão de entrar. **Quando** uma owner ativa aprova; **então** o botão aparece e, depois de ativada, o contador usa o `expires_at` do servidor e ao chegar a zero só oferece novo pedido. **Requisitos:** REQ-107, REQ-007, REQ-061–063.

### AC-85 — Saúde e alertas só com contagens

**Dado** uma clínica com outbox falhado; **quando** o superadmin abre a visão geral e a saúde; **então** a clínica aparece com o alerta e as contagens, sem texto de mensagens; uma clínica cujo DO não responde aparece como «sem resposta» com a hora da última leitura. **Requisitos:** REQ-108, REQ-109.

### AC-86 — Qualidade da IA com os números do MCP

**Dado** o mesmo período e clínica; **quando** o superadmin abre a qualidade da IA; **então** as métricas coincidem com `get_conversation_metrics` do Review MCP (a sombra do interpretador saiu com a DEC-202: a tela não a mostra nem a pede). **Requisitos:** REQ-110.


### AC-87 — Link: abrir não gasta, trocar gasta uma vez

**Dado** um link pessoal válido; **quando** a página é aberta (GET) e recarregada, **então** o token continua utilizável; **quando** a página faz a troca, **então** abre uma sessão de 30 min no browser e a segunda troca com o mesmo token mostra «Este link já foi usado — peça outro no chat». Um link novo da mesma conversa invalida o anterior, e o link inexistente, usado ou expirado responde igual. **Requisitos:** REQ-111, REQ-115.

### AC-88 — Sessão presa ao tenant e ao contacto

**Dado** duas clínicas e dois contactos fictícios; **quando** a sessão de um contacto pede estado, horas ou ação, **então** só vê e altera dados do próprio contacto e da própria clínica; um pedido com `tenant_id`, `contact_id` ou `Origin` alheios é recusado. Nenhum log contém token nem telefone. **Requisitos:** REQ-111.

### AC-89 — Marcar pela página

**Dado** um serviço com variantes e horas livres; **quando** a cliente escolhe e toca em **Confirmar** na página, **então** o compromisso é criado uma vez (também com dois toques ou reenvio do mesmo `clientRequestId`), a agenda do painel mostra «Marcado pela cliente (web)» e a cliente recebe o recibo no chat. **Requisitos:** REQ-112, REQ-116.

### AC-90 — Vaga perdida e Pix

**Dado** uma hora que ficou ocupada ou que o Tempo deixou de servir antes do toque; **então** nada é marcado e a página mostra horas alternativas. **Dado** um serviço com sinal; **então** Confirmar abre o Pix no chat e não reserva o horário antes do pagamento. **Requisitos:** REQ-112.

### AC-91 — Remarcar pela página

**Dado** uma marcação futura; **quando** a cliente escolhe nova hora e confirma, **então** o mesmo compromisso é movido de forma atómica (motivo `contato_remarcou`), com o mesmo serviço e variantes e sem sinal novo. **Requisitos:** REQ-113.

### AC-92 — Cancelar sem sinal

**Dado** uma marcação futura sem sinal; **quando** a cliente confirma o cancelamento, **então** o compromisso fica cancelado (motivo `contato_cancelou`), a agenda libera a hora e o recibo sai no chat. **Requisitos:** REQ-114.

### AC-93 — Cancelar com sinal

**Dado** uma marcação com sinal pago e a janela de crédito aplicada pelo backend; **quando** a cliente cancela dentro da janela, **então** o crédito é registado; **fora** da janela, a página mostra o texto da política e só cancela após o aceite explícito. **Dado** a janela ainda não aplicada, **então** a página mostra «Pedir à equipe» e não cancela. **Requisitos:** REQ-114.

### AC-94 — Meus agendamentos

**Dado** um contacto com marcações futuras e outro sem nenhuma; **quando** cada um abre a página, **então** o primeiro vê só as suas e o segundo vê a lista vazia com a ação Agendar. **Requisitos:** REQ-115.

### AC-95 — Oferta e recibo no chat

**Dado** a janela de 24 h aberta; **quando** a cliente pede para agendar, remarcar ou cancelar, **então** sai a frase determinística com «Abrir agenda» e a conversa continua disponível. **Dado** a janela fechada sem template aprovado; **então** vale o handoff, sem template inventado. **Dado** uma ação feita na página; **então** o recibo traz «Não foi você? Falar com a equipe». **Requisitos:** REQ-116.

### AC-96 — Pesquisa de serviços e zonas

**Dado** um catálogo fictício com «Axilas» (sinónimo «sovaco») e um serviço que a inclui; **quando** a cliente escreve «axila» ou «SOVACO», **então** vê a zona e o serviço com o termo destacado, sem diferenças de acento ou plural, e tocar na zona abre Zonas com ela marcada. **Dado** «botox» sem correspondência; **então** vê «Perguntar no WhatsApp» e «Ver todos os serviços», sem sugestões inventadas. Serviço inativo ou não agendável por aqui nunca aparece. **Requisitos:** REQ-117.

### AC-97 — «Para quem é?» sem deduzir género

**Dado** um catálogo com zonas femininas, masculinas e «ambos»; **quando** a cliente abre Serviço sem linha definida na conversa, **então** vê a pergunta «Para quem é?» e só depois as zonas dessa linha mais as «ambos». **Dado** a conversa que já definiu a linha; **então** a página abre com ela escolhida e com a opção Trocar. A escolha não altera o contacto (nenhum campo de sexo) e não vale para a marcação seguinte. **Requisitos:** REQ-117.

### AC-98 — Preferência de profissional e round-robin (DEC-218)

**Dado** um serviço com duas ou mais profissionais ativas; **quando** a cliente abre Quando?, **então** vê «Quem prefere?» com «Sem preferência» e os nomes; **quando** escolhe uma profissional, **então** só aparecem horas dela; **quando** deixa «Sem preferência» e confirma N marcações de teste no mesmo serviço, **então** as profissionais atribuídas não ficam sempre na primeira por nome (rodízio por serviço). **Dado** um serviço com uma só profissional; **então** o bloco não aparece. **Dado** remarcação; **então** a profissional da marcação vem pré-escolhida. **Dado** Confirmar com Sem preferência; **então** o Feito e o recibo mostram o nome atribuído. O painel Agendar não muda neste recorte. **Requisitos:** REQ-112, REQ-113.

### AC-99 — «Quando prefere?» e poucas horas escolhidas (DEC-227)

**Dado** a cliente em Quando?; **quando** o passo abre, **então** vê «Quando prefere?» com Agora, Hoje de manhã, Hoje à tarde, Amanhã e Outra data (os chips de hoje sem vaga não aparecem), e **no máximo 3 horas**, nunca a grade do dia; **quando** toca «Outros horários», **então** chegam mais 3 horas sem repetir as já vistas; **quando** a clínica tem uma marcação confirmada às 14:00–15:00, **então** as horas coladas (13:30, 15:00) saem antes de horas soltas e, com «Sem preferência», na profissional dessa marcação; **quando** a cliente pede uma hora livre (no calendário), **então** ela sai em primeiro; **quando** a antecedência mínima corta a primeira hora, **então** a página diz «O mais cedo possível é às HH:MM» e, sem corte, não diz nada; **quando** a equipe marca à mão no painel dentro da antecedência, **então** a marcação é aceite (o passado continua recusado). Sem vaga na conveniência: motivo e «Próximo livre: …». **Testes:** `pick-slots.test.ts`, `pick.test.ts`, `booking-lead.test.ts`, `routes.test.ts`, `BookFlow.test.tsx`.

### AC-100 — Despedida e Encerrar fecham sem CTA (DEC-228)

**Dado** uma oportunidade aberta sem compromisso futuro; **quando** a cliente envia uma despedida exata do léxico da DEC-228, **então** recebe só a despedida determinística, sem «Abrir agenda», e a oportunidade passa a **Perdido**, com proposta, contexto de marcação e assunto ativo limpos. **Quando** a equipe usa **Encerrar**, **então** aplica-se o mesmo destino. **Dado** um compromisso futuro; **então** **Agendado** é preservado e qualquer gémeo de atendimento é removido. Isolados «obrigado/obrigada», «valeu», «bom dia» e «boa noite» não acionam este aceite. **Requisito:** REQ-023.

### AC-101 — Um Perdido atual por contato (DEC-229)

**Dado** o mesmo contato com três ciclos encerrados em Perdido; **quando** o quadro carrega, **então** a coluna e a sua contagem incluem só o ciclo perdido mais recente. **Quando** chega nova mensagem e começa outro ciclo, **então** o cartão Perdido desaparece. **Quando** o contato tem compromisso futuro confirmado, **então** também não aparece em Perdido. Os três ciclos continuam legíveis no histórico/auditoria; compromisso cancelado ou já terminado não oculta uma perda posterior. **Requisito:** REQ-023.

### AC-102 — Confirmação de presença pelo WhatsApp (DEC-234 / REQ-121)

**Dado** a função ligada, tempo para responder de 24 h, prazo de cancelar de 24 h e um horário marcado com cinco dias de antecedência; **quando** faltam 48 h para o horário, **então** a cliente recebe a pergunta com «Confirmo presença» e «Remarcar ou cancelar», e a agenda mostra **Aguardando resposta** com o recibo e o prazo. **Quando** ela toca em «Confirmo presença», **então** a agenda mostra **Presença confirmada** e o compromisso não muda de horário nem de estado. **Quando** ela toca em «Remarcar ou cancelar», **então** recebe o link «Abrir agenda» e nada é alterado no chat. **Quando** o prazo passa sem resposta, **então** a agenda mostra **Sem resposta** e o horário continua marcado. **Dado** um horário marcado na véspera; **então** não sai pergunta e a agenda diz que ela marcou há pouco. **Dado** que o envio calculado cai às 23h; **então** a pergunta sai às 8h do dia seguinte, ou às 19h59 da véspera se as 8h deixarem menos de 4 h até ao prazo. **Quando** o horário é remarcado, **então** o plano é recalculado; **quando** é cancelado, **então** nenhuma pergunta sai. **Quando** a equipe regista «Ela confirmou por outro meio», **então** a agenda mostra a confirmação como registrada pela equipe. Com a função desligada, nada é enviado e a agenda não mostra estado de presença. Testes: `src/clinic/followup/presence.test.ts`, `src/client/panel/screens/agenda/presence.test.tsx`.

### AC-103 — Avaliação da cliente na página web (DEC-252 / REQ-122)

**Dado** uma cliente que não viu a pergunta nos últimos 30 dias; **quando** ela marca na página web, **então** o ecrã de resultado mostra «Foi fácil marcar?» com **Fácil**, **Mais ou menos** e **Difícil**, e a marcação já está feita, responda ou não. **Quando** ela toca em «Difícil», **então** aparece um comentário opcional; ao enviar, a resposta fica registada com o propósito e a marcação, sem nome nem telefone. **Então** nenhuma mensagem sai no WhatsApp, nenhum alerta abre e a IA não pausa. **Quando** ela toca em «Fácil», **então** não aparece comentário. **Quando** ela remarca dez dias depois, **então** a pergunta não aparece. **Dado** uma cliente que pediu para parar as automações; **então** a pergunta não aparece. **Quando** ela cancela, **então** a pergunta diz «Foi fácil cancelar?». **Dado** a pergunta desligada pela owner em Clínica › Assistente; **então** ela não aparece e as respostas anteriores continuam visíveis na secção. **Dado** quatro respostas nos últimos 30 dias; **então** a secção «Como as clientes avaliam» mostra «Ainda poucas respostas (4)» sem percentagem; com a quinta, mostra a percentagem de «Fácil». **Quando** passam 90 dias sobre um comentário, **então** o texto desaparece e a escolha continua a contar. **Quando** a clínica exclui o contato, **então** os comentários dele saem. **Dado** uma pessoa da equipe sem papel de owner; **então** não vê a secção. A cópia no D1 central nunca leva nome nem telefone, e o texto do comentário também sai dela aos 90 dias.

### AC-107 — Avaliações das clientes na Platform Admin (DEC-252 / REQ-123)

**Dado** respostas de três clínicas nos últimos 30 dias; **quando** a superadmin abre **Avaliações** com «Todas as clínicas» e 30 dias, **então** vê o total, a percentagem de «Fácil» e de «Difícil», as clínicas com a pergunta desligada, as tabelas por propósito e por versão e os comentários do mais recente para o mais antigo, com clínica, propósito, serviço, versão e data, sem nome nem telefone. **Quando** escolhe uma clínica, **então** tudo se refaz só com ela. **Quando** filtra «Difícil» e procura «sinal», **então** só aparecem comentários «Difícil» com essa palavra. **Quando** abre a tela ou exporta o CSV, **então** a auditoria regista quem, quando e o filtro. **Dado** um comentário com mais de 90 dias; **então** o texto já não aparece no admin nem no MCP e a escolha continua a contar. **Dado** uma pessoa sem superadmin; **então** a rota e `list_client_feedback` respondem como as outras rotas da Platform Admin (AC-81). Os números coincidem com os de `list_client_feedback` para o mesmo filtro.

### AC-108 — Custos por clínica na Platform Admin (DEC-269 / REQ-124) — **Proposto**

**Dado** duas clínicas com chamadas ao modelo, mensagens enviadas e 90 minutos de onboarding lançados no mês passado; **quando** a superadmin abre **Custos** nesse mês, **então** vê uma linha por clínica com mensalidade, custo total, sobra, custo por conversa e custo por marcação, e o total da plataforma. **Quando** abre a aba Custos de uma clínica, **então** vê cada linha de custo com o valor medido, a premissa do estudo e a diferença. **Quando** muda o preço de um modelo com vigência a partir de hoje, **então** os meses anteriores não mudam. **Quando** a mesma mensagem da fila é entregue duas vezes, **então** os tokens contam uma vez. **Quando** uma linha não tem medição, **então** mostra «não medido» e não zero. **Quando** lança tempo ou exporta o CSV, **então** a auditoria regista quem e quando. **Então** nenhuma resposta da API de custos traz texto de mensagem, nome, telefone ou id de conversa, e uma pessoa sem a flag recebe a mesma resposta de rota inexistente.

### AC-109 — Fila única do Início (DEC-271(a) / REQ-125)

**Dado** uma conversa sem responsável à espera há 42 min, um Pix de R$ 50 que vence em 18 min, outra conversa sem responsável há 12 min, uma presença sem resposta e três conversas atribuídas a quem está logada; **quando** a atendente abre o Início, **então** vê «7 precisam de você» e as linhas nesta ordem: a conversa de 42 min e o Pix (ambos em âmbar), a conversa de 12 min, a presença e «3 conversas com você»; a aba Início mostra o selo 7. **Quando** toca em **Assumir** na primeira linha, **então** a conversa é atribuída a ela e abre; se outra pessoa assumiu antes, a linha diz quem e nada abre. **Quando** toca em **Lembrar**, **então** a cliente recebe a mesma mensagem da cobrança com o mesmo código e «até HH:MM», não nasce cobrança nova e o botão diz «Enviado»; um segundo toque antes de 10 min recusa com «O lembrete acabou de sair». Testes: `src/clinic/home/summary.test.ts`, `src/clinic/pix/signal-charge.test.ts` («Lembrar…») e `src/client/panel/screens/inicio/InicioScreen.test.tsx` («fila única…»).

### AC-110 — Lista calma de Conversas (DEC-271(b) / REQ-126)

**Dado** duas conversas sem responsável, à espera há 42 min (com 15 min de horário aberto já passados) e há 12 min, e uma conversa atribuída cuja cliente está Em atendimento; **quando** a atendente abre Conversas, **então** o cabeçalho diz «Sem responsável · 2» e «a mais antiga há 42 min» em âmbar, as duas primeiras linhas têm **Assumir** e a terceira não, a terceira mostra «Em atendimento · » antes da prévia e todos os avatares têm o mesmo tom. **Quando** só a de 12 min espera, a dica fica neutra. **Quando** toca em **Assumir**, **então** a conversa é atribuída com a versão da linha e abre; se outra pessoa assumiu antes, a linha diz «Bruno assumiu antes de você.» e nada abre. Testes: `src/client/panel/screens/inbox/InboxList.calm.test.tsx` e `src/clinic/inbox/people-search.test.ts` («etapa nas linhas de Conversas»).

### AC-111 — Acompanhar no celular com etapas fixas (DEC-271(d) / REQ-127)

**Dado** 2 contatos em Novo, 6 em Em atendimento, 11 em Agendado, 4 em Concluído e 2 em Perdido; **quando** a atendente abre o Acompanhar no celular, **então** vê cinco casas fixas com essas contagens, Em atendimento cheia na tinta do texto, e «Em atendimento · 6» por baixo, sem total grande nem barra. **Dado** em Em atendimento uma cliente que precisa de alguém, uma com Pix à espera, uma com a equipe há 2 dias e uma com a assistente há 5 min; **então** as duas primeiras vêm no topo com «Precisa de alguém agora» e «Aguardando Pix» em âmbar e «2 precisam de você»; as outras mostram «há 2 dias nesta etapa» e «há 5 min nesta etapa» sem âmbar; os botões dizem **Abrir conversa**, **Abrir conversa**, **Enviar agenda** e **Abrir conversa**, e nenhuma linha tem **Mover**. **Quando** toca em **Enviar agenda**, **então** sai o link da agenda e a linha diz «Link da agenda enviado.». **Dado** uma cliente em Agendado com horário ligado; **quando** toca em **Ver horário**, **então** abre o compromisso na Agenda. Testes: `src/client/panel/screens/acompanhamento/AcompanhamentoBoard.test.tsx`.

### AC-112 — ⌘K e «Ir para» na busca única (DEC-271(f) / REQ-128)

**Dado** a atendente em qualquer área do painel no computador; **quando** aperta ⌘K (ou Ctrl+K), **então** abre a busca com o cursor no campo; apertar de novo não abre uma segunda. **Quando** escreve «agen», **então** vê «Ir para» com Agenda e Agenda da semana e nenhuma tela da Clínica, sem «Ninguém encontrado»; **quando** aperta Enter, **então** a busca fecha e abre a Agenda. **Dado** a responsável; **quando** escreve «pix», **então** vê Recebimento de sinais com «Clínica» ao lado. **Quando** escreve um telefone, **então** não aparece nenhuma tela. Nenhum item de «Ir para» agenda, envia ou bloqueia. Testes: `src/client/panel/shell/PeopleSearch.test.tsx`.

### AC-113 — Arrastar no quadro largo (DEC-271(g) / REQ-129)

**Dado** o quadro do Acompanhar no computador com Maria em Novo contato; **quando** a atendente começa a arrastar o cartão, **então** Em atendimento diz «Solte para mover», Agendado «Solte para agendar» e Concluído e Perdido «Pelo menu ou pelo detalhe», esbatidos. **Quando** solta em Em atendimento, **então** a etapa muda com a versão do cartão e ouve-se «Maria Souza foi para Em atendimento.». **Quando** solta em Agendado, **então** abre o Agendar com Maria e a etapa não muda. **Quando** solta em Perdido, **então** nada acontece. **Dado** o foco no cartão; **quando** aperta M, **então** abre o menu com o foco no primeiro item: «Mover para Em atendimento», «Agendar horário…», «Mover para Concluído», «Mover para Perdido». **Quando** escolhe Perdido e o servidor recusa, **então** Maria volta a Novo contato e aparece o erro. Nenhum cartão de Concluído, de Perdido ou gémeo de atendimento se arrasta nem tem **Mover**. Testes: `src/client/panel/screens/acompanhamento/AcompanhamentoWideBoard.test.tsx` e a matriz em `boardModel.test.ts`.

### AC-114 — Início no desktop com pré-visualização (DEC-271(e) / REQ-130)

**Substituído pela [DEC-353](decisions.md)** (16/12/2026). **Dado** a janela com 1280 px ou mais; **quando** a responsável abre o Início, **então** o primeiro cartão da coluna da esquerda é «Seu dia» com o anel, a faixa, os próximos horários (a primeira em destaque), o livre com **+ Marcar** e **Ver agenda**; por baixo, a fila com três linhas; à direita, «O que correu bem hoje», «Como vai a clínica» com a ocupação e as linhas da assistente e da semana; não há «O dia até agora», «A assistente hoje», «Hoje na agenda» nem pré-visualização. **Quando** toca no nome do João Pedro, **então** abre a conversa; **Assumir** na linha atribui com a versão da linha e não envia nada. Testes: `src/client/panel/screens/inicio/InicioScreen.test.tsx` («DEC-353»). O texto abaixo fica como registo.

**Dado** a fila com João Pedro sem responsável no topo e a janela com 1280 px ou mais; **quando** a atendente abre o Início, **então** a linha do João fica marcada e à direita aparecem as últimas mensagens (a dele e a resposta da IA, sem a mensagem de sistema), «A IA prometeu retorno da equipe» e **Assumir e enviar**. **Quando** escreve e toca em **Assumir e enviar**, **então** a conversa é atribuída com a versão 3, a mensagem sai com o nome dela e aparece com «Enviada.». **Dado** que a Ana assumiu antes; **então** aparece «Ana assumiu antes de você. A mensagem não foi enviada.» e nada é enviado. **Dado** a conversa com a Ana, encerrada ou fora das 24 h; **então** não há campo e há **Abrir em Conversas**. **Dado** a conversa já com ela; **então** o botão diz **Enviar**. **Quando** toca em Renata Dias (presença), **então** o Início fica e a pré-visualização mostra Limpeza de pele, «Gi · Sala 1» e **Abrir na Agenda**. **Dado** a janela abaixo de 1280 px; **então** não há pré-visualização. Testes: `src/client/panel/screens/inicio/InicioScreen.test.tsx`.

### AC-115 — Quem é quem na lista e na conversa (DEC-349 / REQ-133)

**Dado** a Ana Souza (••4321, limpeza de pele na quinta às 14h) e a Ana Lima (••8890, última visita drenagem) na lista; **então** cada linha mostra as iniciais com a sua cor, o final do número e o horário ou o último procedimento, e aparece o aviso das duas «Ana». **Quando** a atendente procura «8890», **então** só a Ana Lima aparece. **Quando** abre a conversa da Ana Souza, **então** o cabeçalho mostra «+55 11 9••••-4321» e por cima do campo «Para Ana Souza ••4321». **Dado** um contato sem nome com o perfil «Cris»; **então** a linha diz «Cris» e «Nome do WhatsApp». **Dado** que a Ana Souza muda de nome; **então** a cor das iniciais não muda.

### AC-116 — Foto do contato (DEC-349 / REQ-134)

**Dado** a ficha da Ana sem foto; **quando** a atendente tira uma foto e confirma, **então** a ficha, a linha e o cabeçalho mostram a foto e a tela cheia diz «Tirada pela equipe», o nome dela e a data. **Quando** escolhe «Do chat» e uma imagem recebida, **então** abre o recorte e «Usar esta foto para reconhecer Ana?»; sem confirmar, nada muda. **Quando** envia um SVG, **então** é recusado. **Dado** uma foto com localização; **então** o ficheiro guardado não tem metadados. **Quando** a cliente remove a foto em «Seus dados», **então** a ficha volta às iniciais e o ficheiro deixa de ser servido. **Dado** a clínica B; **então** a foto de um contato da clínica A nunca é servida. **Dado** um turno da IA com a Ana; **então** o contexto não tem a foto.

### AC-117 — Aniversário e ofertas (DEC-349 / REQ-135)

**Dado** a cliente na confirmação depois de marcar, sem aniversário; **então** vê «Quando é o seu aniversário?» e a caixa de ofertas desmarcada. **Quando** escolhe março e depois 14 e salva, **então** a ficha mostra «14 de março» e não «Aceita promoções», e o cartão não volta. **Quando** escolhe fevereiro, **então** os dias vão até 29. **Quando** liga «Incluir o ano» e escreve 1890, **então** Salvar fica desligado. **Quando** em «Seus dados» liga as ofertas, **então** a ficha mostra «Aceita promoções · pela página» com a data; ao desligar, deixa de mostrar. **Dado** uma mensagem «faço anos dia 3» no chat; **então** a data não é gravada.

### AC-118 — «Seus dados» (DEC-349 / REQ-136)

**Dado** a página aberta pelo link da Marina; **quando** toca em «Seus dados», **então** vê a foto, «Marina Alves» e o WhatsApp mascarado sem edição, «Como quer ser chamada», aniversário, ofertas e «Pedir para apagar meus dados». **Quando** muda «Como quer ser chamada» para «Mari», **então** o nome do cadastro continua «Marina Alves». **Quando** toca em «Pedir para apagar meus dados», **então** a equipe recebe um alerta, a página diz que a clínica confirma com ela e nenhum dado é apagado. **Dado** os pedidos da página; **então** nenhum leva `tenant_id` nem `contact_id`.
