# ADR-0024 — Porta do canal: o domínio fala intenção, o WhatsApp é um adaptador

- **Estado:** **Direção Confirmada** (Paulo, 15/12/2026, em «me guia nas decisões em aberto, uma por uma», com o AskUserQuestion; respostas na secção 7, DEC-335). O detalhe do desenho (nomes das operações, lista de propósitos, forma das capacidades) continua **Proposto** até à implementação de cada fase. **Nada está implementado.** Escrito a pedido do Paulo a 15/12/2026 («Escrever o ADR»), depois da pergunta «qual seria uma maneira inteligente de desacoplarmos a funcionalidade do tredane o mais possivel do whatsapp?».
- **Origem:** leitura do código do ramo de trabalho a 15/12/2026 (base `edf5de6b`): `src/whatsapp/`, `src/clinic/inbox/`, `src/clinic/whatsapp/`, `src/clinic/outbox.ts`, `src/clinic/inbound.ts`, `src/lab/turn.ts` e as migrações 0001, 0004, 0006 e 0015. As contagens vêm de buscas por termo, não da leitura de cada ficheiro. **Não** houve laboratório de staging nem protótipo.
- **Relacionados:** DEC-003, DEC-009, DEC-040, DEC-099, DEC-186, DEC-202, DEC-208, DEC-234, DEC-239, DEC-244, DEC-267, DEC-274, DEC-304, DEC-310, DEC-311, DEC-332; [ADR-0012](0012-clinic-durable-object-sqlite.md); [ADR-0018](0018-pagina-web-cliente.md); [ADR-0020](0020-plano-de-resposta.md).
- **Escopo:** a fronteira entre o domínio da clínica (conversa, IA, propostas, agenda, Pix, follow-up) e o canal de mensagens. **Não** propõe um segundo canal, não muda a DEC-003 (o WhatsApp oficial continua a ser o único canal em produção), nem a DEC-202 (o chat não marca), nem quem decide o turno (DEC-239, ADR-0019).

## 1. Problema

### 1.1 O que existe

**Confirmado (leitura do código, 15/12/2026):**

- Há um módulo do canal, `src/whatsapp/` (webhook, envio, modelos, Embedded Signup, mídia). Fora dele, 204 ficheiros que não são testes mencionam `whatsapp`, `wamid`, `waba` ou `wa_id`.
- O domínio não importa o cliente da Meta para enviar: grava um evento `whatsapp.send` no outbox e o consumidor da fila faz a chamada. A costura de transporte já existe.
- O laboratório (DEC-186, `src/lab/turn.ts`) conversa com a clínica demo sem a Meta. Importa só `ClinicDb`, lê os eventos `whatsapp.send` e liquida-os por conta própria. É, na prática, um segundo canal sem contrato.
- Marcar, remarcar e cancelar já não dependem do canal: são da página web (DEC-202, ADR-0018), cujo link identifica o contato pelo servidor.

O que prende o domínio ao WhatsApp são quatro vazamentos:

| Vazamento | Onde está | Efeito |
| --- | --- | --- |
| **Identidade** | `contacts.wa_id` com `UNIQUE (tenant_id, wa_id)` (migração 0001); tombstones por `wa_id` (0015, DEC-099); `conversations` sem coluna de canal (0004) | O contato é um número de WhatsApp; uma conversa não sabe por onde veio |
| **Formato da mensagem** | `SendOutboundInput` em `src/clinic/inbox/types.ts`: `template`, `interactive` com `buttons`, `list`, `flow`, `ctaUrl`, limites «≤3 botões», «≤20 caracteres» nos comentários; 11 ficheiros de `src/clinic/` montam `interactive:` e 5 montam `template:` | Handlers da IA, propostas e follow-up escrevem a mensagem no formato da Cloud API |
| **Regra de entrega** | `src/clinic/inbox/window.ts` (janela de 24 h, `WHATSAPP_MESSAGING_WINDOW_MS`), lida por 9 ficheiros de domínio: presença, pós-agendamento, aviso de horário, lembrete e cobrança do sinal, rascunho da IA, envio e resultado de propostas, operações da inbox | Uma regra da Meta é consultada como regra de negócio |
| **Estados do provedor** | `mapMetaStatusToDelivery`, `recordOutboundMetaError`, `recordOutboundPricing` em `src/clinic/inbox/outbound.ts`; `outbound_messages` com colunas da Meta (0097); tipos `whatsapp.send` e `whatsapp.mark_read` no outbox | O domínio conhece os códigos e os nomes da Meta |

### 1.2 Classe e camada (DEC-244)

**Classe:** *o domínio descreve o que quer dizer no formato de um provedor.* Cada funcionalidade nova que fala com a cliente (DEC-234, DEC-274, DEC-304) repete os quatro vazamentos, porque o único vocabulário disponível para «enviar» é o da Cloud API.

**Camada:** o contrato de envio e de entrada entre `src/clinic/` e o canal. Não é o transporte (a fila e o outbox já separam) nem a tela.

**O que isto custa hoje, sem segundo canal:**

- Uma mudança da Meta (limite de botão, regra de janela, categoria de modelo) toca ficheiros de agenda, Pix e IA.
- O laboratório imita o canal lendo um evento com nome de WhatsApp; o que ele prova depende de continuar a imitar bem.
- Os testes de domínio montam e conferem estruturas da Cloud API para verificar uma regra que não é da Meta.

## 2. Opções

| Opção | Resumo | Estado |
| --- | --- | --- |
| (a) Ficar como está | O WhatsApp é o único canal; o vocabulário da Meta continua no domínio. | **Alternativa real.** Custo zero agora; a classe continua aberta e cada funcionalidade a alarga |
| (b) Só renomear | Trocar `whatsapp.*` por nomes neutros, sem mudar o contrato. | **Descartada pelo agente:** é cosmética; `interactive.buttons` com outro nome continua a ser o formato da Meta |
| **(c) Porta do canal** | O domínio emite intenção e pergunta ao canal se pode falar; o adaptador declara capacidades, renderiza e traduz estados. | **Direção Confirmada** (Paulo, 15/12/2026) |
| (d) Plataforma de canais | Vários canais por clínica, roteamento, preferências do contato. | **Fora deste ADR.** Não há segundo canal decidido; desenhar para N canais agora seria inferir escopo |

## 3. Desenho (direção Confirmada; detalhe Proposto)

### 3.1 A porta

Um adaptador por canal, com uma interface única. O domínio só conhece a interface.

| Operação | Entrada | Saída |
| --- | --- | --- |
| `capacidades()` | — | o que o canal sabe fazer (3.3) |
| `podeFalar(contato, propósito, agora)` | endereço, propósito fechado | `livre`, `so_pre_aprovada` ou `nao`, com o motivo (3.4) |
| `renderizar(intenção)` | intenção de saída (3.2) | a mensagem no formato do provedor, ou recusa com motivo |
| `enviar(mensagem)` | o que `renderizar` devolveu | referência do provedor ou erro normalizado |
| `lerEntrada(evento)` | evento bruto do provedor | mensagem de entrada normalizada: texto, mídia ou toque numa ação, com endereço e chave de idempotência |
| `lerEstado(evento)` | evento bruto do provedor | `aceite`, `entregue`, `lida` ou `falhou`, com código normalizado |

O outbox passa a gravar `canal.enviar` com o nome do canal no payload. A fila e a idempotência (ADR-0012) ficam como estão.

**Implementado na F1** (15/12/2026; os nomes no código seguem o inglês dos outros eventos do outbox):

- **Contrato:** `src/clinic/channel/port.ts` define `ChannelAdapter` (`canAttempt`, `send`, `markRead`), o resultado `ChannelSendOutcome` (`succeeded` com `providerRef`; `failed` com `errorCode`, `providerErrorCode` e `retryable`; `uncertain`) e os estados `accepted`, `delivered`, `read` e `failed`. `capacidades`, `renderizar` e `podeFalar` ficam para a F2 e a F3.
- **Outbox:** o domínio grava `channel.send`, `channel.mark_read` e `channel.typing_indicator`. O despacho da fila aceita os nomes de antes (`whatsapp.send` e os outros dois) e o DO ainda reivindica e resolve no sweep um envio gravado com o nome de antes (`CHANNEL_SEND_TYPES` em `src/clinic/inbox/dispatch.ts`). Retirar os nomes de antes depois de uma semana em produção sem os ver.
- **Despacho genérico:** `src/channel/dispatch.ts` reivindica, espera depois de uma recusa temporária (DEC-302), grava o resultado e reaplica pela fila. O adaptador WhatsApp (`src/whatsapp/outbound-send.ts`) só lê as credenciais, chama a Graph e traduz o resultado; a tabela das recusas temporárias continua no adaptador (`send-refusals.ts`).
- **Estados e erros:** o adaptador traduz `sent` em `accepted` antes do DO, e o DO recebe `providerErrorCode`. O domínio lê ainda `sent` e `metaErrorCode` nos eventos guardados antes da F1, e o DO aceita `metaErrorCode` de um Worker antigo durante a publicação.
- **Laboratório:** `src/lab/channel.ts` cumpre a mesma porta (`lab.<evento>` como referência); o turno do laboratório executa cada envio por ele antes de o gravar no DO. O despacho da fila continua a nunca enviar pela clínica demo.
- **Prova:** `src/channel/dispatch.test.ts` corre o despacho com um adaptador falso, os nomes de antes e os dois adaptadores. A cerca da F0 desceu de 1315 para 1269 ocorrências (`meta` 134 → 99, `whatsapp` 223 → 212).

**O que a F1 deixou de fora, de propósito:** o nome do canal no payload (a conversa ainda não tem canal; entra na F4), a forma do payload (F2), o identificador do provedor no recibo de leitura (F4), o motivo `meta_status_<código>` e a coluna `meta_error_code` (o painel lê o motivo; mudar exige migração), e os nomes dos eventos de log `whatsapp_send.*` (as consultas de observabilidade usam-nos).

### 3.2 Intenção de saída

O domínio deixa de escolher botão, lista ou modelo. Emite:

- **propósito**, de uma lista fechada (por exemplo `resposta`, `encaminhar_agenda`, `confirmar_presenca`, `aviso_horario`, `cobrar_sinal`, `troca_de_maos`);
- **texto**, já escrito pelo código (DEC-104) ou pelo caminho que valer para a redação;
- **ações**, cada uma com identificador estável e rótulo (por exemplo «Sim, vou» e «Não vou»), ou um **link** com rótulo («Abrir agenda»);
- **factos** nomeados que um modelo pré-aprovado precise preencher (nome, data, hora).

O adaptador decide a forma. No WhatsApp: ações viram botões de resposta, link vira `cta_url`, e fora da janela o propósito escolhe o modelo aprovado e os factos preenchem os parâmetros. O catálogo de modelos (`src/clinic/inbox/templates.ts`, DEC-310, DEC-311) passa a ser do adaptador.

**Relação com o ADR-0020.** O plano tipado daquele ADR (ato, factos, efeito, frase de reserva) e esta intenção descrevem a mesma coisa de dois lados: lá para o modelo redigir, aqui para o canal renderizar. Este ADR **não depende** de o ADR-0020 ser aceite; se for, o «efeito» do plano é a lista de ações daqui e convém um só tipo.

### 3.3 Capacidades

O adaptador declara, em dados: número máximo de ações por mensagem, tamanho máximo do rótulo, se tem botão de link, lista, mídia de saída, indicador de digitação e recibo de leitura. O renderizador comum degrada a partir daí: ações a mais viram lista ou texto, rótulo longo é recusado em teste e não cortado em produção.

Os limites que hoje estão em comentários («≤3», «≤20») passam a ser valores conferidos por teste sobre todas as intenções do catálogo.

**Implementado na F2** (15/12/2026):

- **Intenção:** `src/clinic/channel/intent.ts` define `OutboundIntent` (propósito, texto, `actions`, `link` e `preApproved` com os factos e as respostas da mensagem pré-aprovada) e a lista fechada de propósitos: `resposta`, `encaminhar_agenda`, `proposta`, `seguimento`, `troca_de_maos`, `confirmar_presenca`, `aviso_remarcar`, `aviso_falar`, `aviso_cancelado`, `aviso_alterado` e `cobrar_sinal`. Os avisos têm um propósito por tipo porque cada um tem a sua mensagem pré-aprovada.
- **Capacidades:** `ChannelCapabilities` em `src/clinic/channel/port.ts`; os valores do WhatsApp (3 botões de 20, lista de 10 linhas de 24, link de 20, texto de 1024 com escolhas e 4000 sem) vivem em `src/clinic/whatsapp/render.ts`. Acima de três respostas o adaptador usa a lista; acima da lista recusa. Sem botão de link, o link sai como texto com o URL (7(4)). `src/clinic/whatsapp/render.test.ts` confere todas as respostas e links fixos do catálogo contra estes valores.
- **Renderizar:** `renderWhatsappIntent` devolve a mesma forma que o envio gravava antes (texto, `interactive` ou modelo), por isso nada muda no que a cliente recebe nem no que fica gravado. Corre dentro de `sendOutboundMessageOp`, que aceita `intent` em vez de `body`, `template` e `interactive` (as duas formas no mesmo pedido são recusadas).
- **Mensagens pré-aprovadas:** o propósito escolhe o modelo (`WHATSAPP_PRE_APPROVED`) quando a janela está fechada. O catálogo de modelos passou de `src/clinic/inbox/templates.ts` para `src/clinic/whatsapp/templates.ts`, e a política do sinal que cabe no corpo do modelo (DEC-311(3)) passou para o adaptador.
- **«Falar com a equipe»** (DEC-216) junta-se à intenção (`augmentIntentWithHumanTeam`), não à forma, com o lugar livre tirado das capacidades.
- **Quem deixou de montar a forma:** handlers da IA, rascunho automático, reserva do modelo, ofertas de equipe, proposta e o seu resultado, seguimento depois de marcar, presença, avisos sobre um horário, cobrança e lembrete do sinal, avisos de troca de mãos e os envios do «Abrir agenda» e do mapa no Clinic DO. O «Abrir agenda» e o «Abrir mapa» são agora `OutboundLink` (`clientWebOfferLink`, `locationMapLink`).
- **Junção única:** o domínio só chega ao adaptador por `src/clinic/inbox/operations.ts`, que já o importava e continua com uma só importação (`renderIntentForSend`, `outboundPreApprovedReady`, `outboundPreApprovedActionLabels`). A cerca desceu de 1269 para 810 ocorrências (`template` 314 → 123, `interactive` 376 → 319, `whatsapp` 212 → 88), em 58 ficheiros.

**O que a F2 deixou de fora:** a janela ainda é lida pelo domínio para escolher a mensagem pré-aprovada e para recusar (F3, `podeFalar`); os tipos da forma (`SendOutboundInteractiveInput` e companhia) continuam em `src/clinic/inbox/types.ts` porque a forma fica gravada e o painel a lê; o envio pelo painel continua a mandar `template` por nome; os ajudantes de botões fixos ainda devolvem `{ id, title }`, convertidos por `toActions`; e as avaliações L1 continuam a ler a forma gravada.

### 3.4 Política de entrega

O domínio deixa de ler a janela. Pergunta `podeFalar(contato, propósito, agora)`:

- `livre`: pode enviar texto e ações;
- `so_pre_aprovada`: só uma mensagem que o provedor aprovou para aquele propósito; se não houver, é `nao`;
- `nao`: não envia, com motivo (`sem_modelo`, `contato_bloqueou`, `canal_interrompido`).

A janela de 24 h (DEC-040) e a regra dos modelos (DEC-208, DEC-234) passam a ser a resposta do adaptador WhatsApp. As regras de negócio que hoje se apoiam na janela (o aviso de troca de mãos só sai com a janela aberta, DEC-274; a presença não pergunta sem tempo, DEC-234) continuam iguais no comportamento: mudam de «a janela está aberta?» para «posso falar com este propósito?».

O painel continua a mostrar à equipe quanto tempo falta, lido de um campo que o adaptador devolve junto da resposta.

**Implementado na F3** (15/12/2026; nomes em inglês como o resto do outbox):

- **Resposta do canal:** `DeliveryVerdict` em `src/clinic/channel/port.ts`, com `mode` `free` (livre), `pre_approved_only` (só pré-aprovada) ou `none` (não), o motivo e `freeUntil`, o fim do texto livre.
- **Regra no adaptador:** a janela de 24 h passou de `src/clinic/inbox/window.ts` para `src/clinic/whatsapp/window.ts`, com `WHATSAPP_MESSAGING_WINDOW_MS`. `whatsappCanSpeak` responde: janela aberta → `free`; fechada e mensagem pré-aprovada do propósito pronta (DEC-310) → `pre_approved_only`; senão → `none`, motivo `no_pre_approved`.
- **O domínio pergunta pelo propósito:** `canSpeak(db, tenantId, conversa, propósito, agora)` em `src/clinic/inbox/operations.ts`, a mesma junção da F2. Perguntam assim:
  - o rascunho da IA (`resposta`);
  - o seguimento depois de marcar (`seguimento`);
  - a presença (`confirmar_presenca`);
  - o lembrete do sinal (`cobrar_sinal`);
  - o envio e o resultado da proposta (`proposta`);
  - os avisos sobre um horário (o propósito do tipo);
  - o aviso de troca de mãos (`troca_de_maos`) e o aviso de conversa encerrada;
  - o «Abrir agenda» enviado pela equipe no Clinic DO (`encaminhar_agenda`).
- **O renderizador** escolhe a mensagem pré-aprovada pela mesma resposta.
- **Comportamento igual:** a regra de cada sítio não mudou. Só sai em texto livre o que antes exigia a janela aberta, e só cai em `no_template` o que antes não tinha janela nem modelo aprovado.
- **Prova da classe** (DEC-244): `src/clinic/whatsapp/window.test.ts` corre a matriz propósito × janela × mensagem aprovada. A cerca impede que um ficheiro de domínio volte a importar a janela. A base desceu para 804 ocorrências em 57 ficheiros.

**Ficam de fora:**
- Os motivos «contato bloqueou» e «canal interrompido» continuam a ser verificados no envio e não aparecem em `canSpeak` (**Propostos**).
- A validação da forma dentro de `sendOutboundMessageOp` continua a ler a janela do adaptador, porque valida uma forma do WhatsApp.
- O painel continua a receber `messagingWindow` (aberta, fim e tempo restante) na conversa, agora lido do adaptador.

### 3.5 Identidade

O contato deixa de ter `wa_id`. Uma tabela de endereços guarda `(canal, endereço)` por contato, única por clínica; a conversa ganha o canal por onde corre. Os tombstones da DEC-099 passam a `(canal, endereço)`.

É a única parte com migração de dados em cada Clinic DO e a que mais ficheiros toca (`contacts.ts`, `conversations.ts`, retenção, busca, rótulo do contato). **Confirmado** (Paulo, 15/12/2026, 7(3)): faz-se já, depois da F3, sem esperar por um segundo canal. A recomendação do agente era esperar; o Paulo escolheu «Fazer já, depois da F3».

**Implementado na F4** (15/12/2026, migração 0098, `CLINIC_SCHEMA_VERSION` 98):

- **Endereços.** Tabela `contact_addresses` com chave `(tenant_id, channel, address)` e chave estrangeira para o contato; o contato acha-se por `findContactByAddress` e cria-se por `upsertContact` com `{ channel, address }` (`src/clinic/contacts.ts`). O mesmo texto de endereço noutro canal é outro contato. O primeiro endereço do contato (o mais antigo) é o que o painel mostra, por `primaryAddressJoin()`.
- **A coluna `contacts.wa_id` fica como espelho físico.** **Confirmado** (Paulo, 15/12/2026, «Manter como espelho», pelo AskUserQuestion): é `UNIQUE`, a tabela é referida por chaves estrangeiras e o Clinic DO não as desliga, por isso reconstruir a tabela nesta migração era risco sem ganho. Escreve-se num só lugar (`upsertContact`, como `canal:endereço`) e não se lê. **Removida na migração 0099** (Paulo, 16/12/2026, «vamos fazer essa migração» e «Reconstruir tudo»): `contacts` e os 12 descendentes por chave estrangeira são reconstruídos pelo método da 0016 (stash sem restrições, tabelas recriadas com o DDL de `sqlite_master` e os 26 índices); `0099_contact_wa_id_drop.test.ts` prova que nenhuma linha se perde e que o esquema só perde a coluna. Ensaio em staging antes de produção: **Em aberto**.
- **Conversa.** `conversations.channel`, por defeito o canal do primeiro endereço do contato; `conversationChannel` lê-o. As conversas que existiam ficaram com `whatsapp`.
- **Lápides da DEC-099.** `contact_address_tombstones` com chave `(tenant_id, channel, address)`; a migração copiou as de `contact_deletion_tombstones` e apagou essa tabela. A exclusão de contato apaga os endereços antes do contato e grava a lápide do primeiro endereço; uma mensagem nova do mesmo par limpa-a, e um par noutro canal não é bloqueado.
- **Entrada.** O ingest recebe `{ channel, address }`; o canal `whatsapp` vem do adaptador (`WHATSAPP_CHANNEL_ID` em `src/clinic/whatsapp/channel-id.ts`) e os contatos que a própria clínica cria (demonstração, sementes) usam `DEFAULT_CHANNEL`, exportado pela junção `src/clinic/inbox/operations.ts`. O pedido de envio no outbox leva `address`; o adaptador ainda aceita `waId` dos envios que já estavam na fila antes do deploy.
- **Prova.** `src/clinic/migrations/0098_contact_addresses.test.ts` sobe um banco na versão 97 com dados e aplica a 0098; `src/clinic/contact-addresses.test.ts` prova o contato por par, a conversa no seu canal, a lápide só do par apagado e a busca pelo endereço. A cerca desceu de 804 para 678 ocorrências e `wa_id` de 127 para 1 (o espelho).

**O que a F4 deixou de fora, de propósito:** o campo `waId` da API do painel e do laboratório (os serializadores fora de `src/clinic/` mapeiam o endereço para esse nome; a cópia do painel é da F5), a remoção da coluna espelho, o identificador do provedor no recibo de leitura e a coluna `contact_wa_id` das amostras de revisão no D1.

### 3.6 O que continua a ser do WhatsApp

Ficam dentro do adaptador e numa tela de configuração, sem tentativa de generalizar:

- Embedded Signup e o estado da ligação (DEC-009);
- sincronização e submissão de modelos (DEC-310, DEC-311);
- contagem e `pricing` das mensagens do mês (DEC-332);
- códigos de erro da Meta e o estado «sem cartão».

O espelho `whatsapp_channel` no Clinic DO e o índice no D1 são dados do adaptador. O domínio lê só «o canal está ligado?».

**Implementado na F5** (15/12/2026; nome do canal no painel, 7(5)):

- O adaptador declara o nome que a equipe lê (`WHATSAPP_CHANNEL_NAME` em `src/clinic/whatsapp/channel-id.ts`); `src/channel/names.ts` dá o canal da clínica (`clinicChannelInfo`) e o nome de cada canal (`channelDisplayName`). O contexto da clínica (`GET /api/tenants/:tenantId/context`) passa a levar `channel: { id, name }`.
- O painel lê o nome por `useChannelName()` (`src/client/panel/tenant/TenantContext.tsx`), com um valor de reserva só para quando não há clínica aberta ou o servidor é antigo (`src/client/panel/channel/channelName.ts`). As frases sobre a mensagem que chega ou sai passaram a usar o nome: avisos e link do Agendar, do horário e da agenda do contato, presença e atendimento automático em Clínica, «Também atende no …» na ficha e na Equipe, FAQ, Clientes vazio, Conversas vazio, Pix, troca de mãos e Avisos. Três frases ficaram sem o nome, porque não precisam dele: «Sem conversa com o contato · não perguntamos», «Este horário não tem conversa com o contato» (também no servidor) e «Fora da janela do …» no Acompanhar, no lugar de «Fora das 24 h do WhatsApp».
- Continuam a dizer «WhatsApp» por escrito, como pede esta secção: a tela de configuração (`screens/clinic/whatsapp/`), o passo «5 · WhatsApp» e «Conectar», o estado da ligação no Início e em Conversas, os erros da Meta ao ligar e a lista do que os cartões de staging mantêm.
- **Prova:** `src/client/panel/channel/channel-copy-fence.test.ts` lê os textos do painel com o analisador do TypeScript (aspas, modelos e texto de JSX, sem comentários) e só deixa «WhatsApp» nos ficheiros da ligação, com o número exato de cada um. `src/auth/http.test.ts` confere o canal no contexto e `channelName.test.ts` o valor de reserva.
- **Fica de fora:** a página web da cliente (`src/client/clientweb/`) e a Platform Admin (`src/client/admin/`), porque a decisão 7(5) fala do painel; estendê-la a elas fica **Em aberto**. A concordância («no», «pelo») supõe um nome masculino (**Proposto**, a rever com um segundo canal). O nome é o mesmo para todas as clínicas enquanto houver um só canal; com um segundo, `clinicChannelInfo` passa a ler o canal ligado em cada clínica.

### 3.7 O laboratório como segundo adaptador

O laboratório passa a implementar a porta: recebe a intenção renderizada com as capacidades que declarar, devolve a referência e os estados. Deixa de ler o outbox por nome de evento. Não muda a DEC-186: continua só em staging, só na clínica demo, e nada sai para a Meta.

## 4. Prova de que cobre a classe

Duas provas, as duas em CI:

1. **Cerca** (F0, **implementada**: `src/clinic/channel-fence.test.ts`). O teste lê o código de `src/clinic/` com o analisador do TypeScript (identificadores e textos, sem comentários) e conta, por ficheiro, a importação de `src/whatsapp/` ou `src/clinic/whatsapp/` e as palavras do provedor: `whatsapp`, `meta`, `wamid`, `waba`, `wa_id`, `template`, `interactive`, `cta_url`. Ficam fora os testes, `src/clinic/migrations/` (histórico) e `src/clinic/whatsapp/` (dados do adaptador, 3.6).
   - A linha de base (`src/clinic/channel-fence.baseline.json`) guarda o número de cada palavra em cada ficheiro. Ficheiro novo com uma palavra, ou número acima da base, falha. Número abaixo da base também falha até a base descer, com `CHANNEL_FENCE_SHRINK=1 npx vitest run src/clinic/channel-fence.test.ts`, que nunca sobe um número.
   - Contagem por ficheiro, e não só a lista de ficheiros: um ficheiro já na base também não pode ganhar uma palavra.
   - Exceções, por serem do Tredane e não da Meta: a variável `meta` e os metadados `clinic_meta`, `requestMeta`, `resourceMeta`; o prefixo «meta-» do português num texto; o identificador solto `template`/`templates` e os nomes das frases fixas (DEC-104) em `dialogue-acts.ts`. Um nome novo para algo nosso entra nessas listas, na revisão.
   - Base a 15/12/2026: 63 ficheiros e 1315 ocorrências; 6 ficheiros importam o adaptador. A classe só está fechada com a base vazia; até lá a cerca impede que cresça.
   - **Limite conhecido:** a propriedade solta `template:` num envio não conta, porque o mesmo identificador nomeia as frases fixas. Um envio novo com modelo da Meta quase sempre traz outra palavra contada (o nome do modelo, `WhatsappTemplate…`), mas não é garantido. Fecha-se na F2, quando `SendOutboundInput` deixar de ter `template`.
2. **Contrato.** A mesma bateria corre contra o adaptador WhatsApp (com o cliente da Meta simulado) e contra o do laboratório: toda intenção do catálogo renderiza dentro das capacidades declaradas, todo toque numa ação volta com o identificador que saiu, todo estado do provedor cai num dos quatro estados normalizados.

Um caso por frase não serve de prova aqui (DEC-244): a matriz é intenções × capacidades × resposta de `podeFalar`.

## 5. Fases

Cada fase entrega sozinha e não muda o que a cliente recebe no WhatsApp.

| Fase | O que faz | Migração de dados |
| --- | --- | --- |
| F0 | Cerca com a contagem do que existe hoje. **Implementada** (15/12/2026) | Não |
| F1 | Interface da porta; outbox `canal.enviar` (o consumidor aceita o tipo antigo enquanto houver eventos em curso); estados e erros normalizados; laboratório como adaptador. **Implementada** (15/12/2026; detalhe em 3.1) | Não |
| F2 | Intenção de saída e capacidades; handlers, propostas e follow-up deixam de montar `interactive` e `template`. **Implementada** (15/12/2026; detalhe em 3.3) | Não |
| F3 | `podeFalar` no lugar da leitura da janela. **Implementada** (15/12/2026; detalhe em 3.4) | Não |
| F4 | Endereços do contato e canal na conversa. **Implementada** (15/12/2026; detalhe em 3.5) | Sim, por Clinic DO (migração 0098) |
| F5 | O painel lê o nome do canal do adaptador em vez de escrever «WhatsApp» (7(5)). **Implementada** (15/12/2026; detalhe em 3.6) | Não |

**Confirmado** (Paulo, 15/12/2026): implementam-se F0 a F3, depois a F4 e a F5, por esta ordem. Com a F4 feita, a lista de exceções da cerca (secção 4) pode chegar a vazia.

A F5 muda telas do painel: quem a implementa atualiza os artigos da central de ajuda cujo `telas:` inclui cada tela alterada, os mocks e `docs/product/ux-ui.md`, como manda o `AGENTS.md`. A tela de configuração do canal (3.6) continua a chamar-se pelo nome do provedor.

## 6. Riscos e o que não muda

- **Regressão no envio.** F2 troca o caminho de todas as mensagens automáticas. Mitigação: `npm run eval:scorecard` e a bateria de contrato antes e depois; a comparação é a mensagem renderizada byte a byte nos casos L1 existentes.
- **Abstração para um canal só.** Uma interface com um único adaptador real pode modelar mal o segundo. O laboratório reduz o risco mas não o elimina: ele imita o WhatsApp. Por isso as capacidades são dados e não métodos, e F4 espera.
- **Cópia do painel.** A palavra «WhatsApp» aparece em dezenas de telas, na central de ajuda e nos mocks. A F5 troca-a pelo nome vindo do adaptador (7(5)); com um só canal o texto que a equipe lê fica igual, e o risco é uma frase que deixe de concordar com o nome.
- **F4 sem segundo canal.** A migração de identidade corre sem um segundo canal real que a exercite. A prova fica só no laboratório e na bateria de contrato.
- **Não muda:** DEC-003, DEC-202, DEC-239, o isolamento entre clínicas (o adaptador recebe a clínica do job, nunca do evento do provedor sem resolver o vínculo no D1), a idempotência por chave do provedor e a retenção.

## 7. Decisões (DEC-335)

Respostas do Paulo a 15/12/2026, uma por uma, pelo AskUserQuestion.

| # | Pergunta | Resposta | Estado |
| --- | --- | --- | --- |
| 1 | Direção | «Aceitar a porta»: opção (c) | **Confirmado** |
| 2 | Até onde ir agora | «F0 a F3» | **Confirmado** |
| 3 | Identidade (F4) | «Fazer já, depois da F3». A recomendação do agente era esperar por um segundo canal | **Confirmado** |
| 4 | Canal sem botões tocáveis | «Recusar a intenção»: esse canal não envia mensagens com ações de resposta; o link sai como texto com URL. A DEC-202 e a DEC-234 ficam intactas. Rever quando existir um canal assim | **Confirmado** |
| 5 | Cópia do painel | «Nome vindo do adaptador» (fase F5). A recomendação do agente era manter «WhatsApp» | **Confirmado** |
| 6 | Segundo canal | «Continua em aberto». Nenhum canal fica registado; a escolha vem numa DEC própria. A comparação está na [DEC-350](../product/decisions.md#dec-350--segundo-canal-da-porta-do-canal-proposto) (16/12/2026): recomendação **Proposta** de Instagram Direct, alcance **Confirmado** de um adaptador só em staging | **Em aberto** |
| 7 | Coluna `contacts.wa_id` na F4 | «Manter como espelho»: escrita num só lugar, nunca lida; removida pela migração 0099 em 16/12/2026 (3.5) | **Confirmado** |

**O que continua Proposto:** os nomes das operações da porta (3.1), a lista fechada de propósitos (3.2) e a forma dos dados de capacidades (3.3). Fecham-se no PR de cada fase.
