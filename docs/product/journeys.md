# Jornadas do MVP

**Estado:** proposta para validação. **Fonte:** [MVP](../MVP.md), [atores](actors-permissions.md) e [épico #1](https://github.com/intentzero/tredane/issues/1). As jornadas descrevem comportamentos desejados, não telas finais nem integração já construída. Os critérios verificáveis estão em [requisitos](requirements.md).

## JRN-01 — Primeiro contato pelo WhatsApp

- **Ator e objetivo:** ACT-01 inicia uma conversa; ACT-02 precisa recebê-la com contexto suficiente para atender.
- **Gatilho e pré-condições:** o contato envia mensagem a um número conectado à clínica; a integração está ativa e a origem do webhook é validada.
- **Fluxo principal:** (1) o Tredane associa o número à clínica; (2) identifica ou cria o contato; (3) registra a mensagem na conversa; (4) cria ou associa a oportunidade; (5) coloca a conversa na caixa de entrada; (6) publica um evento apenas para sessões autorizadas daquela clínica.
- **Alternativas:** mensagem repetida não gera duplicata; mídia não suportada ou indisponível aparece com estado/erro observável; falha transitória no processamento não perde a mensagem sem sinalização e possibilidade de reprocessamento.
- **Resultado, superfícies e dados:** conversa e oportunidade visíveis no painel; contato, mensagem, estado de recebimento e identificador externo registrados. Nenhuma clínica diferente recebe o evento.
- **Requisitos:** REQ-010, REQ-011, REQ-012, REQ-040, REQ-050.

## JRN-02 — Atendimento humano com apoio de IA

- **Ator e objetivo:** ACT-02 ou ACT-03 assume a conversa, entende o pedido e responde. Ambos veem todas as conversas da própria clínica.
- **Gatilho e pré-condições:** há conversa recebida e membro autorizado na clínica.
- **Fluxo principal:** (1) atendente ou responsável abre e assume a conversa; (2) lê mensagens e histórico disponível; (3) pede sugestão ou resumo à IA; (4) revisa e, se quiser, edita o texto; (5) envia a resposta; (6) o painel mostra tentativa e estado de envio; (7) a outra sessão autorizada vê a mudança. **Confirmado (DEC-088):** o texto livre outbound no WhatsApp é precedido por `[Nome do Atendente]`.
- **Alternativas:** atendente ignora a sugestão; provedor de IA falha e a resposta manual continua possível; envio falha ou fica com resultado desconhecido e o painel não apresenta sucesso falso; conversa é transferida para outro membro; duas pessoas tentam assumir ao mesmo tempo e o estado final fica claro.
- **Resultado, superfícies e dados:** caixa de entrada atualizada com responsável, histórico, origem da sugestão e estado da mensagem. Texto não revisado não é enviado automaticamente.
- **Requisitos:** REQ-020, REQ-021, REQ-022, REQ-041, REQ-072, REQ-099.

## JRN-03 — Oportunidade até horário confirmado

- **Ator e objetivo:** ACT-02 ou ACT-03 transforma uma conversa em agendamento; ACT-01 recebe confirmação pelo WhatsApp quando o envio estiver disponível.
- **Gatilho e pré-condições:** contato quer marcar horário; serviço, duração, disponibilidade, profissional e sala/equipamento necessários estão definidos para a clínica.
- **Fluxo principal:** (1) membro autorizado atualiza a etapa da oportunidade; (2) consulta horários disponíveis; (3) seleciona serviço, recurso e horário; (4) confirma o agendamento; (5) conversa, pipeline e agenda exibem o mesmo compromisso; (6) sessões da clínica recebem evento de atualização.
- **Alternativas:** intervalo ficou ocupado antes da confirmação; recurso está indisponível; contato não aceita o horário proposto; envio da confirmação falha sem desfazer um agendamento já confirmado. A equipe vê o estado correto em cada caso. **Tempo (DEC-077):** na marcação manual, hora que não cumpre o bloco ou que não deu para confirmar continua selecionável, com aviso, e a confirmação grava. O caminho automático não oferece essa hora.
- **Resultado, superfícies e dados:** agendamento confirmado com vínculo ao contato e à oportunidade, sem conflito de recursos; registro de quem confirmou e quando. Aviso de tempo não fica gravado no compromisso.
- **Requisitos:** REQ-030, REQ-031, REQ-032, REQ-033, REQ-040, REQ-092.

## JRN-04 — Acompanhamento pela clínica

- **Ator e objetivo:** ACT-03 acompanha todas as conversas, oportunidades e agenda da própria clínica e pode realizar todas as ações de atendimento de ACT-02. Gestão de attendants pelo owner foi confirmada; gestão de owners pertence ao superadmin e integrações dependem de decisão.
- **Gatilho e pré-condições:** responsável autenticado e associado à clínica.
- **Fluxo principal:** (1) abre a visão de atendimento/pipeline/agenda; (2) filtra ou localiza um contato; (3) consulta estado atual, responsável e próximo compromisso; (4) vê mudanças feitas em outra sessão sem recarregar a página.
- **Alternativas:** não há dados; membro foi removido; conexão em tempo real caiu e a interface precisa reconciliar com a API antes de mostrar estado atual.
- **Resultado, superfícies e dados:** visão consistente apenas da própria clínica. Relatórios avançados não são exigência deste MVP.
- **Requisitos:** REQ-001, REQ-023, REQ-034, REQ-040, REQ-042.

## JRN-05 — Cancelamento ou reagendamento

- **Ator e objetivo:** ACT-01 solicita mudança pelo WhatsApp; ACT-02 ou ACT-03 resolve o compromisso.
- **Gatilho e pré-condições:** existe agendamento; a clínica define quem pode alterá-lo e quais recursos ficam livres após cancelamento.
- **Fluxo principal:** (1) equipe encontra o compromisso na conversa ou agenda; (2) escolhe o motivo, obrigatório, numa lista (DEC-008); (3) cancela, ou Reagendar abre o mesmo compromisso já preenchido (contacto, zona, preço, profissional e sala) e só liberta o bloco antigo quando o novo cabe (DEC-096); (4) confirma a mudança; (5) agenda, pipeline e conversa passam a refletir o novo estado — se o cancelado era o último horário futuro, o cartão volta a Em atendimento e o próximo compromisso fica «Sem horário marcado», salvo **Não compareceu**, que leva o cartão a Concluído com «Não compareceu» e a data; se resta outro horário futuro, o cartão permanece em Agendado e aponta para esse (DEC-092); dentro da janela de 24 h sai a frase fixa de cancelamento (DEC-095) ou, no reagendamento, «O horário passou de {dia antigo} às {hora} para {dia novo} às {hora}.» (DEC-097); a falha dessa frase não desfaz o horário; (6) sessões autorizadas recebem a atualização.
- **Alternativas:** novo horário entrou em conflito; compromisso já foi alterado por outra pessoa; comunicação da mudança ao contato falhou. O sistema preserva o estado confirmado e informa a falha de mensagem separadamente.
- **Resultado, superfícies e dados:** histórico do compromisso, com motivo, e disponibilidade coerentes. Não há prazo mínimo de cancelamento (Confirmado, DEC-008).
- **Requisitos:** REQ-031, REQ-032, REQ-033, REQ-040.

## JRN-06 — Falhas de integração e processamento

- **Ator e objetivo:** ACT-02/ACT-03 entende o que falhou e consegue retomar o atendimento sem duplicar ações.
- **Gatilho e pré-condições:** webhook repetido, falha no provedor, fila reprocessada ou resposta de envio pendente.
- **Fluxo principal:** (1) o evento entra com identificador e tenant verificados; (2) o processamento tenta persistir ou enviar; (3) estado e falha ficam observáveis; (4) reprocessamento de entrada mantém uma única mensagem lógica; (5) uma tentativa de envio com resultado desconhecido aguarda reconciliação antes de nova tentativa; (6) a equipe vê o estado conhecido na conversa.
- **Alternativas:** origem não verificada é rejeitada; associação do número à clínica não existe; falha permanente exige intervenção; estado de entrega chega depois da tentativa de envio.
- **Resultado, superfícies e dados:** histórico sem duplicatas e sem sucesso falso. Alertas operacionais e política de retentativa ainda precisam de detalhe técnico.
- **Requisitos:** REQ-011, REQ-012, REQ-013, REQ-050, REQ-070.

## JRN-07 — Tempo real, reconexão e revogação

- **Ator e objetivo:** ACT-02/ACT-03 vê alterações recentes sem atualizar a página e perde acesso ao sair da clínica.
- **Gatilho e pré-condições:** duas sessões autorizadas da mesma clínica e uma sessão de outra clínica estão abertas.
- **Fluxo principal:** (1) uma sessão altera conversa, oportunidade ou agenda; (2) o servidor persiste a mudança; (3) apenas sessões da clínica autorizada recebem o evento; (4) as interfaces atualizam a visão; (5) após reconexão, consultam o estado canônico e corrigem lacunas.
- **Alternativas:** Durable Object hiberna e retoma; evento é perdido ou chega duplicado; membership A é revogado e sua conexão antiga deixa de receber dados, inclusive após reconexão/hibernação. A sessão Clerk e memberships noutros tenants, como B, continuam válidos (DEC-026). Uma sessão de suporte própria que dependa do subject em A também deixa de ser autorizada.
- **Resultado, superfícies e dados:** as sessões da mesma clínica convergem para o estado persistido, sem vazamento para outra clínica. O mecanismo exato de invalidação de conexão ainda é decisão técnica.
- **Requisitos:** REQ-001, REQ-002, REQ-003, REQ-040, REQ-041, REQ-042.

## JRN-08 — Ativação de uma clínica

- **Estado:** Confirmado: superadmin cria tenant e associa o primeiro owner; owner convida/remove attendants, nunca cria/promove owners (DEC-020 a DEC-025); só o owner configura serviços, profissionais, salas/equipamentos, disponibilidade e bloqueios (DEC-042, DEC-008), o bloco Tempo do serviço e o local da previsão (DEC-077) e conecta o WhatsApp pelo Embedded Signup, com apoio do Tredane no piloto (DEC-009). **Em aberto:** registro do Tredane como Tech Provider na Meta, valores reais de serviços e jornadas da clínica piloto e localização do índice número → tenant.
- **Fluxo proposto:** (1) superadmin cria a clínica e o primeiro owner na Platform Admin; (2) owner aceita o convite e entra pela Clerk; (3) cadastra serviços (duração, intervalo e onde acontece: uma ou mais salas, ou «Sem espaço definido», DEC-082), profissionais, salas/equipamentos e expediente; o bloco Tempo fica em Tanto faz até a responsável o ligar, e o local da previsão é opcional nesse passo (DEC-077); (4) conecta o número pelo Embedded Signup; (5) convida attendants; (6) a clínica passa a “pronta para atender” quando há serviço, profissional, recurso, expediente e WhatsApp conectado (REQ-052, AC-14). Sem local, um serviço que saia de Tanto faz não oferece horário automático. Sem salas e sem «Sem espaço definido», o serviço não fica gravado (DEC-082).
- **Alternativas:** configuração incompleta impede agendar; Embedded Signup abandonado ou número já ligado a outra clínica não deixa canal ativo; convite expirado ou cancelado não cria membership.
- **Requisitos relacionados:** REQ-004, REQ-051, REQ-052, REQ-089, REQ-090.

## JRN-12 — Owner convida/remove attendant

- **Ator:** owner ativo em tenant A, com autenticação Clerk e membership D1.
- **Fluxo confirmado:** owner em A convida pessoa como attendant apenas em A; após aceite, membership é ativado em A. Ao remover, acesso a A é revogado **imediatamente** (API e WebSocket), com auditoria e aviso na aba A; a sessão Clerk permanece válida e quaisquer memberships em B mantêm acesso (DEC-026).
- **Erros:** owner tenta alterar owners ou membro de B sem permissão => negar; attendant tenta gerir membros => negar; convite inválido não concede membership.
- **Em aberto:** emissão, posse do email, aceite e expiração de convite, revogação imediata dos WebSockets.
- **Requisitos:** REQ-001/002/003/004/005.

## JRN-14 — Cancelar convite pendente da clínica

- **Confirmado (DEC-025):** qualquer owner ativo de A pode cancelar convite pendente de A, independente do emissor. Backend invalida o link imediatamente por transição atómica no D1 e audita actor/tenant/convite. Nenhum membership é alterado.
- **Alternativas:** convite aceite não é cancelável para revogar acesso; owner só de B e attendant não podem cancelar A. Aceite simultâneo ao cancelamento tem somente um resultado final válido.
- **Requisitos:** REQ-004/008; [AC-23](acceptance.md).

## JRN-13 — Aceitar convite de e-mail para tenant

- **Estado:** convite por e-mail (DEC-021), validade de 7 dias (DEC-022), reenvio com novo link (DEC-023) e limite de 10 minutos / 5 reenvios por 24 horas por tenant/e-mail (DEC-024) confirmados.
- **Ator/objetivo:** futuro attendant recebe e-mail de convite de owner para a clínica A.
- **Fluxo:** owner de A informa e-mail → Tredane regista convite de uso único no D1 e entrega link por e-mail → destinatário abre o link e cai no Entrar (DEC-280): o e-mail decide; com conta recebe o código, sem conta segue ao Criar conta com o e-mail já escrito → autentica-se no Clerk → backend confirma que o e-mail convidado está verificado na identidade Clerk → consume o convite atomicamente e cria membership attendant somente em A.
- **Alternativas:** já pertencer a B não modifica B; endereço não verificado, token usado/expirado/revogado ou substituído por reenvio e tentativa de mudar role/tenant falham sem criar vínculo. Reenvio autorizado emite novo link por 7 dias e invalida imediatamente o anterior, desde que respeite 10 minutos entre reenvios e máximo 5 numa janela móvel de 24 horas por tenant/e-mail. Pedido bloqueado não altera o link vigente.
- **Requisitos:** REQ-004/005/008.

## JRN-09 — Alternar entre tenants

- **Estado:** Confirmado o suporte a memberships em várias clínicas; experiência proposta.
- **Ator e objetivo:** atendente/responsável com conta Clerk membro das clínicas A e B opera cada uma conforme role própria.
- **Pré-condições:** login Clerk e memberships ativos em D1.
- **Fluxo:** listar tenants associados → selecionar A na aba 1 → abrir B na aba 2 → a API valida membership e role por pedido → cada WebSocket recebe eventos apenas do seu tenant.
- **Alternativas:** revogação de A nega A mas preserva B; URL adulterada não concede acesso.
- **Requisitos:** REQ-001/002/003/005/040.

## JRN-10 — Criar e gerir tenant na Platform Admin

- **Estado:** Confirmada a capacidade; detalhes de interface propostos.
- **Ator e objetivo:** superadmin gere ciclo de vida da clínica.
- **Pré-condições:** sessão Clerk válida e flag `privateMetadata.superadmin === true` confirmada no backend.
- **Fluxo:** entrar em Admin → listar tenants → criar/editar ou suspender/reactivar tenant → persistir D1 + evento de auditoria → confirmar resultado.
- **Alternativas:** sem flag estritamente booleana => negar; tentativa de deletar inicia exclusão lógica com confirmação reforçada; operação falha sem criação parcial.
- **Requisitos:** REQ-004/006.

## JRN-11 — Entrar no contexto de usuário de tenant para suporte

- **Estado:** Confirmada a impersonação implementada **pelo Tredane**, com controles finais em revisão.
- **Ator e objetivo:** superadmin reproduz problema ou executa manutenção como membro selecionado da clínica.
- **Pré-condições:** Clerk mantém sessão do actor; superadmin válido; tenant e membership do subject ativos.
- **Fluxo (DEC-029/030):** selecionar tenant/subject e motivo → backend cria pedido `pending` sem acesso clínico → painel dos owners ativos daquele tenant recebe evento em tempo real e e-mail informativo é enviado com link para abrir pedido → owner autenticado pelo Clerk aprova/rejeita **no painel** → somente após aprovação ativa sessão própria do Tredane com handoff à Clinic App e banner permanente → validar actor, subject, aprovação, role e TTL → auditar também owner aprovador → encerrar/revogar.
- **Alternativas (DEC-031):** pedido pendente expira automaticamente após 24 horas da criação; owner não pode aprovar em/apos `expires_at`, mesmo se e-mail chegou atrasado, e novo pedido será necessário. A sessão ativada dura 30 minutos (DEC-032), continuação por novo pedido e aprovação (DEC-033). E-mail perdido/duplicado/atrasado não aprova e não impede a decisão pelo painel; link não autoriza acesso por si; dois owners decidindo têm somente uma transição vencedora. Pendência, rejeição, ausência/expiração/revogação de aprovação negam acesso; owner de outra clínica não pode aprovar. Limite/expiração, alteração do subject/tenant, revogação da flag ou falha Clerk/D1 negam acesso; ações proibidas continuam negadas.
- **Resultado:** manutenção rastreável, sem substituir a identidade real do actor nem usar impersonação do Clerk.
- **Requisitos:** REQ-003/005/006/007/040.

**Interface da Platform Admin (DEC-192, 16/11/2026):** JRN-20 a JRN-25 (abrir a Platform Admin, criar clínica, mudar estado, suporte, saúde, qualidade da IA) estão em [platform-admin.md](platform-admin.md#4-jornadas), **Propostas**.

## DEC-032 — Sessão de suporte de 30 minutos

A solicitação pendente dura até 24 horas (DEC-031) para o owner aprovar; quando aprovada, a sessão própria de suporte é ativada por **30 minutos** a partir da ativação no servidor. O painel mostra a validade e permite encerramento antecipado pelo superadmin. Após expirar, a Clinic App perde autorização de suporte, API e WebSockets param, e a sessão Clerk continua ativa. Atividade, login, refresh e reconexão não renovam o prazo. DEC-033 exige novo pedido e nova aprovação, sem extensão.

## DEC-033 — Solicitar novo suporte após encerramento

- Após os 30 minutos ou encerramento antecipado, o superadmin **não pode estender** a sessão; precisa abrir **novo pedido**, receber **nova aprovação de owner** e só então ativar outra sessão de 30 minutos.
- O pedido novo vale até 24 horas; a autorização e os cookies da sessão encerrada permanecem inválidos. Cada pedido e sessão têm auditoria própria.

## DEC-034 — Encerramento por qualquer owner do tenant

- Owner ativo vê sessões de suporte em curso no seu tenant e pode escolher **Encerrar suporte** mesmo que outro owner tenha aprovado. O superadmin actor também pode encerrar sua própria sessão.
- O backend invalida a sessão de suporte de maneira atómica e auditada no D1; nenhuma API ou WebSocket desse contexto volta a entregar dados. O painel apresenta a sessão como encerrada.
- Atendente/owner de outro tenant não conseguem encerrar A. A ação não remove memberships nem encerra a sessão Clerk. Para voltar a prestar suporte, seguir novo pedido e aprovação (DEC-033).

## DEC-035 — Owners acompanham o ciclo do suporte

- Ao ativar a sessão após aprovação (não apenas criar pedido), o Tredane publica o início no painel dos owners vigentes da clínica e envia **um e-mail informativo de início** por owner; o e-mail não concede acesso.
- Enquanto a sessão estiver ativa, o painel mostra superadmin actor, duração restante, estado e Encerrar suporte. Se terminar por expiração, pelo actor ou pelo owner, owners veem atualização **em tempo real no painel** e podem consultar auditoria, **sem e-mail de encerramento**.
- Falhas de entrega não bloqueiam suporte nem conferem permissões; ao voltar online, o painel reconcilia estado persistido. Isolamento por tenant e ausência de dados clínicos no e-mail são obrigatórios.

## DEC-036 — Utilizador representado vê aviso de suporte em sua conta

- Quando sessão aprovada entra em `active`, todos os owners ativos acompanham o suporte no painel e o **subject recebe aviso contextual na sua sessão normal da Clinic App**, indicando suporte no seu contexto de tenant. Não simular login Clerk na identidade do subject e não mostrar a outros attendants.
- Após os 30 minutos, revogação por owner ou término voluntário do superadmin, o aviso de suporte ativo deixa de aparecer ao subject. Se offline, ao regressar a Clinic App consulta estado vigente; eventos WebSocket são filtrados por subject + tenant.
- O aviso do subject não permite aprovar nem encerrar sessão (DEC-034). A política de e-mail da DEC-035 continua destinada a owners, sem e-mail adicional ao subject.

## DEC-037 — Subject solicita encerramento do suporte

- Enquanto o aviso contextual de suporte está ativo na própria clínica, o subject pode escolher **Solicitar encerramento**. O pedido é ligado à sessão e auditado, e todos os owners ativos daquele tenant veem-no em tempo real no painel.
- Owner decide **Encerrar suporte** (revogação imediata conforme DEC-034) ou **Manter suporte**, com auditoria. Subject recebe atualização; outros attendants não veem nem podem emitir o pedido.
- Na ausência de decisão, a sessão de 30 minutos **continua** até revogação manual ou expiração natural; pedido não estende nem pausa o TTL. O prazo máximo de resposta dos owners será decidido separadamente. Estado persiste para reconexões e pedido aberto fecha ao terminar a sessão.

## JRN-15 — Sessão Clerk sem MFA no MVP

- **Confirmado (DEC-028):** sem MFA para superadmin, owner e attendant. A decisão antiga DEC-027 está substituída.
- **Fluxo:** login Clerk → selecionar clínica A (owner) ou B (attendant) → backend confere role/membership D1 e tenant em cada pedido → utilizar funções autorizadas sem desafio MFA.
- **Alternativas:** sessão ausente, role insuficiente ou flag privada superadmin inválida negam acesso. Suporte próprio ainda exige motivo, TTL, auditoria dupla, sessão segura e autorização do subject.
- **Requisitos:** REQ-001/002/005/006/007; REQ-009 adiado.

## JRN-16 — Agendamento com sinal por Pix

- **Estado:** Confirmado (DEC-047), com confirmação automática ao pagar **Proposta**. Detalhes em [sinal.md](sinal.md).
- **Ator:** atendente (ACT-02); cliente final paga fora do Tredane, no app do banco.
- **Gatilho:** serviço que exige sinal é escolhido na tela Agendar.
- **Pré-condições:** conta de recebimento da clínica conectada (REQ-077); serviço com sinal configurado (REQ-076).
- **Fluxo:** atendente envia o sinal → cliente recebe valor, prazo, política e Pix → pagamento avisado pelo provedor → compromisso confirmado se o horário estiver livre → atendente envia a confirmação.
- **Alternativas/erros:** expirada, cancelada, pago sem horário, provedor indisponível, aviso duplicado, estorno falhou.
- **Telas:** M-04, M-31, M-32, M-33, M-16.
- **Dados:** cobrança (valor, estado, identificador no provedor, prazo), compromisso, histórico de ações.
- **Requisitos:** REQ-076 a REQ-082.

## JRN-17 — Agendamento confirmado pela cliente por botão

- **Estado:** Decidido (DEC-061, revisão da DEC-060, 28/10/2026, registo D-20261028-200500-CUR; parâmetros 30 min / 5 min / 20 marcações decididos; limites de abuso S7 **Confirmado (Paulo, 29/10/2026)** — [abuse-limits.md](../security/abuse-limits.md); UI owner; enable por clínica default off). Capacidade sempre ligada (Paulo, 29/10/2026); a owner pausa na clínica.
- **Ator:** cliente final (no WhatsApp); sistema (`system:ai-autobook`); atendente (ACT-02) no fallback.
- **Gatilho:** a cliente pede um horário em texto livre (ex. fictício: «quero limpeza de pele amanhã às 15h») ou responde a uma sugestão.
- **Pré-condições:** flag ativa para a clínica; serviço, profissional e sala configurados; janela de 24 h do WhatsApp aberta.
- **Fluxo:** (1) a IA interpreta o pedido; (2) o backend monta a proposta versionada só com horas que o bloco Tempo já deixou passar, com clínica/local, serviço, data com fuso, início e fim, profissional, preço e sinal; (3) o sistema envia a proposta com **Confirmar**, **Alterar detalhes** e **Falar com a equipe** (DEC-083); (4) a cliente toca em **Confirmar** em até 30 min; (5) o backend valida tenant/contato/conversa/versão, corre outra vez o avaliador do tempo (DEC-077) e revalida a vaga na transação, e marca uma única vez; (6) envia «Agendado: …» na forma curta (DEC-174) e a agenda mostra «Marcado pela IA». Pedido de pessoa, ataque, saúde, ofensa, cancelar, terceiro ou profissional fora do serviço pausam a IA com uma frase fixa, sem modelo (DEC-083). Remarcar com compromisso futuro segue DEC-091 (mesmas variantes, proposta com botão, reagendamento atómico) — sem reiniciar o funil de zonas.
- **Alternativas/erros:** texto livre («sim», 👍) não marca; proposta expirada ou substituída → nova proposta ou atendente; horário ocupado → «Horário já não está livre…»; tempo que deixou de servir → «Nesse horário o tempo não serve para este serviço. A equipe envia outra opção em breve.»; previsão que não se confirmou → «Não deu para confirmar o tempo nesse horário. A equipe envia outra opção em breve.» (estado `recusada_tempo`, sem percentagem e sem número de vagas); a responsável alterou céu ou temperatura da proposta ainda enviada → mudança material, atendente, não a frase de horário ocupado; serviço com sinal → «Para garantir, sinal Pix…» e JRN-16, sem reserva antes do pagamento; **Alterar detalhes** invalida a proposta e a IA pergunta Horário|Serviço|Variantes (sem handoff; Paulo 09/11/2026) e não desmarca um horário já gravado; **Falar com a equipe** pausa a IA sem marcar; a frase da equipe sai uma vez enquanto o alerta seguir aberto, e a lista marca Precisa de alguém; a pausa só acaba com **Devolver à IA** — **Assumir** não religa, e uma mensagem de agendamento durante a pausa também não; proposta já enviada continua a aceitar **Confirmar**; clique duplicado → sem segundo compromisso; cancelar/remarcar → JRN-05 (humano) e a mesma pausa.
- **Telas:** conversa e agenda (indicador «Marcado pela IA»); mensagens do WhatsApp com botões.
- **Dados:** proposta (id, versão, validade, detalhes), evento do clique, compromisso, auditoria `appointment.ai_booked`. O clique não é consentimento LGPD nem prova de identidade.
- **Requisitos:** REQ-083, REQ-084, REQ-092; aceite AC-55, AC-56, AC-65.
- **Seguinte:** após marcação bem-sucedida, JRN-18 (follow-up pós-agendamento, DEC-086).

## JRN-18 — Follow-up após agendamento confirmado

- **Estado:** Confirmado (DEC-086, Paulo, 31/10/2026).
- **Ator:** cliente final (WhatsApp); sistema; ACT-02 no fallback.
- **Gatilho:** marcação confirmada pelo botão da proposta (DEC-061) — ou o caminho que confirma o horário após Pix pago, sem duplicar a pergunta.
- **Pré-condições:** compromisso criado; janela de WhatsApp aberta.
- **Fluxo:** (1) o sistema envia pergunta se pode ajudar em algo mais, com **«Abrir agenda»** e **«Terminar»** (revisão Paulo 18/11/2026, DEC-202); (2a) **Terminar** → agradecimento, etapa permanece **Agendado**, o cartão mostra a data (revisão DEC-086, 31/10/2026), idle/timeout DEC-155 cancelados e a **IA assume** (Paulo 13/11/2026); (2b) **Abrir agenda** → CTA da página web, ciclo aberto na mesma conversa (não marca no chat). O evento que leva o cartão a **Concluído** depois da visita é o fim do horário confirmado, sem outro horário futuro (DEC-094).
- **Alternativas:** texto livre não marca nem conclui o ciclo; falha de envio fica observável sem desfazer o compromisso; conversa com humano activo não dispara este follow-up automático em paralelo se a equipa já assumiu.
- **Requisitos:** REQ-097; aceite AC-71.

## JRN-19 — Idle de conversa em aberto

- **Estado:** Confirmado (DEC-087), incluindo o segundo prazo de mais 15 min (Paulo, 14/11/2026).
- **Ator:** cliente final; sistema.
- **Gatilho:** 15 minutos desde a última mensagem inbound ou outbound da conversa (a mais recente), com ciclo aberto e sem responsável humano activo.
- **Fluxo:** (1) pergunta com botões **prosseguir** ou **terminar**; (2a) prosseguir → reinicia o atendimento / cancela o fecho automático; (2b) terminar com horário futuro confirmado → agradece, etapa permanece **Agendado**, cancela idle/timeout e a **IA assume**; terminar sem horário futuro → agradece, **Perdido** e a IA assume (revisão DEC-087, 31/10/2026; Terminar→IA Paulo 13/11/2026); (2c) sem resposta em mais 15 min → o mesmo destino do terminar.
- **Alternativas:** mensagem nova reinicia a contagem; `system` no painel não conta; humano Assumir cancela o idle automático.
- **Requisitos:** REQ-098; aceite AC-72.

## JRN-20 — Abrir a página pelo link do chat

- **Estado:** Direção Confirmada (DEC-196, DEC-199, Paulo, 17/11/2026); frases e valores **Propostos**.
- **Ator:** cliente final (WhatsApp e browser do telemóvel); sistema.
- **Gatilho:** a cliente pede para agendar, remarcar ou cancelar, ou o hub oferece «Abrir agenda».
- **Pré-condições:** página sempre ligada (DEC-202); janela de 24 h aberta; contacto e conversa conhecidos; sem pausa da owner.
- **Fluxo:** (1) o backend envia a frase determinística com o botão «Abrir agenda»; (2) a cliente toca e abre a casca da página (GET, o token não é gasto); (3) a página troca o token por uma sessão de 30 min (POST); (4) vê «Meus agendamentos» e a ação Agendar.
- **Alternativas/erros:** link já usado ou expirado → «Este link já foi usado — peça outro no chat» e um toque devolve ao chat; janela fechada sem template aprovado → handoff (DEC-040(d)); pausa da owner → o chat passa à equipe e a página só mostra as marcações (DEC-202).
- **Telas:** WhatsApp; página (Início, Link usado ou expirado).
- **Dados:** link (hash), sessão (hash), contacto, conversa; sem telefone na página.
- **Requisitos:** REQ-111, REQ-115, REQ-116; aceite AC-87, AC-88, AC-94, AC-95.

## JRN-21 — Agendar pela página

- **Estado:** Direção Confirmada (DEC-196, DEC-197).
- **Ator:** cliente final; sistema.
- **Gatilho:** a cliente toca em Agendar na página (JRN-20).
- **Pré-condições:** sessão válida; serviços ativos e horas livres.
- **Fluxo:** (1) procura ou escolhe o serviço (DEC-200); (2) diz «Para quem é?» se o catálogo depender de género, o que a conversa já definiu vem escolhido (sem isso, vem o sexo da ficha ou das marcações anteriores, DEC-281), e escolhe as zonas, também com pesquisa (DEC-079, DEC-200); (3) em Quando?, escolhe **Quem prefere?** (profissional ou «Sem preferência»; escondido se só há uma) e uma hora livre sob essa escolha (DEC-218); (4) vê a revisão com serviço, variantes, **Com**, data, hora, duração, preço e sinal; (5) toca em **Confirmar**; (6) o backend revalida e marca uma vez (rodízio se Sem preferência), ou abre o Pix no chat quando há sinal; (7) a página mostra «Marcado» com o nome atribuído e o chat recebe o recibo.
- **Alternativas/erros:** vaga perdida → horas alternativas; reenvio ou dois toques não duplicam; sessão expirada → JRN-20 de novo.
- **Telas:** Serviço, Variantes, Horário, Revisão e Confirmar, Feito.
- **Dados:** proposta (id, versão, validade), compromisso, cursor de rodízio por serviço, auditoria `appointment.client_web_booked`. O toque não é consentimento LGPD nem prova de identidade.
- **Requisitos:** REQ-112, REQ-116, REQ-117; aceite AC-89, AC-90, AC-95, AC-96, AC-97, AC-98.

## JRN-22 — Remarcar ou cancelar pela página

- **Estado:** Direção Confirmada (DEC-198); regras do sinal **Propostas**.
- **Ator:** cliente final; sistema.
- **Gatilho:** a cliente abre uma marcação em «Meus agendamentos».
- **Pré-condições:** marcação futura do contacto da sessão.
- **Fluxo:** (1a) **Remarcar:** reabre Quem prefere? com a profissional da marcação pré-escolhida (DEC-218 RR-4), escolhe nova hora para o mesmo serviço e variantes, confirma, o compromisso é movido; (1b) **Cancelar:** vê a política (com sinal pago) e confirma; (2) a página mostra o resultado e o chat recebe o recibo.
- **Alternativas/erros:** com sinal pago fora da janela, aceite explícito da política antes de cancelar; janela de crédito ainda não aplicada → «Pedir à equipe»; hora ocupada → alternativas.
- **Telas:** Meus agendamentos, Remarcar, Cancelar.
- **Dados:** compromisso, motivo `contato_remarcou` ou `contato_cancelou`, auditoria.
- **Requisitos:** REQ-113, REQ-114, REQ-116; aceite AC-91, AC-92, AC-93.

## JRN-23 — Link usado, expirado ou reencaminhado

- **Estado:** Direção Confirmada (DEC-199); mitigações **Propostas**.
- **Ator:** cliente final; sistema; atendente no fallback.
- **Gatilho:** abrir um link já trocado ou expirado, ou receber o recibo de uma ação que a cliente não fez.
- **Fluxo:** (1) a página mostra «Este link já foi usado — peça outro no chat»; (2) a cliente pede outro no chat e recebe um link novo, que invalida o anterior; (3) quem recebe um recibo de ação alheia toca em «Falar com a equipe», e a equipe revê a marcação.
- **Requisitos:** REQ-111, REQ-116; aceite AC-87, AC-95.

## Validação necessária

Revisar as jornadas com o responsável pelo produto e uma clínica piloto, em especial: permissões administrativas, durações e regras de disponibilidade dos recursos, cancelamento, confirmação ao contato e ativação do WhatsApp. Registrar as respostas em [decisões](decisions.md) e ajustar os requisitos ligados às jornadas afetadas.
