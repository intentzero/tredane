# F3 — Envio manual, modelos WhatsApp e reconciliação de status (#33)

**Estado:** implementação da issue [#33](https://github.com/intentzero/tredane/issues/33) (épico [#14](https://github.com/intentzero/tredane/issues/14)). Depende de [#32](https://github.com/intentzero/tredane/issues/32) (webhooks) e [#31](https://github.com/intentzero/tredane/issues/31) (conexão). Anexos R2 = [#34](f3-attachments.md). Dados sintéticos / `META_MODE=synthetic` até gates [#18](https://github.com/intentzero/tredane/issues/18) e GATE-10.

**Desde a F1 do [ADR-0024](../adr/0024-porta-do-canal.md) (15/12/2026):** o outbox grava `channel.send` (antes `whatsapp.send`, ainda aceite) e o envio passa pelo despacho genérico `src/channel/dispatch.ts`; a chamada à Meta é do adaptador em `src/whatsapp/outbound-send.ts`. O resultado traz `providerErrorCode` (antes `metaErrorCode`). As referências a `whatsapp.send` abaixo descrevem o fluxo, que não mudou.

## Decisões aplicadas

| ID | Comportamento |
| --- | --- |
| DEC-040 / Q-UX-06 | Janela 24 h no backend + UI; fora dela só modelo aprovado |
| REQ-012 / AC-16 | Composer + `POST …/messages` com `clientRequestId`; roles owner/attendant |
| REQ-013 / AC-07 | Timeout → `unknown` (Desconhecido); sem retry automático; falha → nova intenção humana |
| REQ-033 | Falha de envio **não** toca appointments |
| states.md | Estados: pending → accepted → delivered → read; failed/unknown; monotónico, com uma exceção: aceite → falhada quando a Meta avisa pelo webhook que a mensagem falhou depois de a aceitar ([DEC-332](../product/decisions.md) (x), Paulo 15/12/2026); entregue e lida nunca voltam atrás |
| GATE-10 | Textos/aprovação Meta reais pendentes; catálogo sintético TMPL-01/02/03 |

## Fluxo

```text
UI/API (auth + clinic.inbox.reply)
  → DO sendOutboundMessageOp (TX: message pending + outbound_messages + outbox)
  → fan-out WS + drain INBOUND_EVENTS { source: clinic_outbox, type: whatsapp.send }
Consumer
  → credenciais D1 → MetaAdapter.send* (synthetic/live)
  → DO applyOutboundSendResult (accepted | failed | unknown)
Webhook status (#32)
  → DO recordInboundStatus → reconcileOutboundStatusOp (delivered/read; sem regressão)
```

## Schema (Clinic DO v7)

- `messages.delivery_state`: + `delivered` / `read`
- `outbound_messages`: intenção com `client_request_id` único e `provider_message_id`
- `whatsapp_templates`: catálogo local (categoria + `pricingNote` vigente — **sem preços inventados**)

## APIs

| Método | Path | Notas |
| --- | --- | --- |
| POST | `/api/tenants/:id/inbox/conversations/:cid/messages` | `{ clientRequestId, body? }` ou `{ template }` |
| GET | `/api/tenants/:id/whatsapp/templates` | Lista aprovados + nota de custo Meta |
| GET | conversa | inclui `messagingWindow` |

## Testes

- `src/whatsapp/send.test.ts` — idempotência, 24 h, templates, unknown/status, consumer, REQ-033
- Inbox/HTTP actualizados para canal conectado + estados reais

## Limites de chamadas da Meta (Em aberto)

**Estado:** **Em aberto** (levantado por Paulo a 13/12/2026, ao ver o ecrã «Application-Level Rate Limiting» da app Tredane, App ID `3651532788318487`, com 100% disponível). Nenhuma DEC ou ADR trata o tema. Os limites de volume só pesam com várias clínicas, mas o limite por par número → pessoa (131056) pode aparecer já no piloto; a decisão bloqueia ligar a segunda clínica ou a DEC-234 em produção.

**O que o código faz hoje (Confirmado pela leitura do código, 13/12/2026):**

- Só o limite de registo do número tem tratamento próprio: Graph 133008, 133009 e 133016 → `whatsapp_register_rate_limited` (429) no onboarding ([f3-whatsapp-connection.md](f3-whatsapp-connection.md#onboarding-tech-provider-depois-do-embedded-signup), `src/whatsapp/onboarding.ts`).
- No envio (`liveGraphSend` em `src/whatsapp/meta.ts`), qualquer resposta HTTP não 2xx vira `failed` com `errorCode` `meta_http_<status>_<code>[_<subcode>]` e `metaCode`. **Exceção desde a [DEC-302](../product/decisions.md) (Paulo, 13/12/2026):** os códigos da tabela de recusas temporárias (`src/whatsapp/send-refusals.ts`, hoje só o 131056) esperam 1, 4, 16 e 64 s e voltam a tentar; esgotadas as esperas, ficam «Não enviada». Todos os outros códigos continuam a acabar em «Não enviada», e um resultado incerto nunca se repete (REQ-013 / AC-07).
- Nenhum código lê os cabeçalhos de consumo da Graph (`X-App-Usage`, `X-Business-Use-Case-Usage`).

**Que limites se aplicam (conferido na documentação da Meta a 13/12/2026; fontes: [limites da Graph API](https://developers.facebook.com/docs/graph-api/overview/rate-limiting), [visão geral da Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/overview), [débito](https://developers.facebook.com/docs/whatsapp/throughput), [limites de mensagens](https://developers.facebook.com/docs/whatsapp/messaging-limits), [códigos de erro](https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes)):**

| Limite | Âmbito | Valor | Como a Meta avisa | Afeta o Tredane |
| --- | --- | --- | --- | --- |
| Limite da app na Graph (o ecrã visto pelo Paulo) | App | 200 chamadas por hora × utilizadores | `X-App-Usage`; erros 4, 17, 32, 613 | Quase nada: vale para tokens de app e de utilizador. Os tokens de utilizador de sistema, como o token de negócio de cada clínica obtido no Embedded Signup, contam para os limites por caso de uso (linha seguinte). |
| API de gestão do WhatsApp (caso de uso de negócio) | App × WABA | 200 por hora; 5 000 por hora numa WABA ativa com número registado | `X-Business-Use-Case-Usage` (traz o tempo até voltar); erro 80008 na página da Graph, 80007 na página de erros do WhatsApp | Onboarding, `subscribed_apps`, modelos, dados do número. Folga grande para o uso atual. |
| Débito de envio | Número | 80 mensagens por segundo; sobe sozinho até 1 000 com limite de mensagens ilimitado, 100 mil destinatários em 24 h e qualidade amarela ou melhor | Erro 130429 «Rate limit hit»; 131057 durante o minuto da subida | Só com volume muito acima de uma clínica. |
| Par número → mesma pessoa | Número × destinatário | 1 mensagem a cada 6 s; rajadas até 45 em 6 s, que gastam a quota seguinte | Erro 131056; a Meta pede esperar 4^X segundos (X = 0, 1, 2… por falha) | **Sim, já no piloto:** várias mensagens seguidas à mesma cliente (frase + botões, a equipe a escrever depressa, avisos da DEC-274) podem bater neste limite. |
| Limite de mensagens (escalão) | Portefólio de negócio, partilhado por todos os números | Pessoas distintas fora da janela de atendimento, em 24 h móveis: 250 → 2 000 → 10 000 → 100 000 → ilimitado | A página não indica código de erro | Só mensagens fora da janela de 24 h, ou seja modelos (confirmação de presença da DEC-234). O portefólio da clínica começa em 250. |

Notas da leitura:

- A página da Graph diz numa parte que as chamadas da API de gestão do WhatsApp contam «por app» e noutra põe-nas nos limites por caso de uso com o erro 80008; a página de erros do WhatsApp usa 80007. O código tem de aceitar os dois.
- A Meta manda construir o tratamento de erros sobre `code` e `details`, não sobre o HTTP; a página de erros da Cloud API não dá o status HTTP desses códigos.
- Códigos que a Meta descreve como **temporários** (tentar mais tarde): 4, 80007/80008, 130429, 131056, 131000 («Try again»), 131016, 133004, 2 e 2494100 (verificar a página de estado antes), 131057 (manutenção ou subida de débito).
- Códigos que **não** se repetem: 130403 (bloqueado pela pessoa), 131050 (recusou marketing), 131049 (não entregue para proteger o ecossistema; esperar 24 h, sem garantia), 131048 (restrição por qualidade do número), 368 (conta restrita), 100 (parâmetro inválido).
- 133016 (registo) já tem tratamento próprio no onboarding.

**Classe do defeito (DEC-244):** o adaptador de envio não separa falhas temporárias de falhas definitivas; um limite atingido é mostrado à equipe como falha final. Tratar só o 130429 seria remédio; a correção tem de cobrir a classe (todos os códigos temporários da Meta, numa tabela única, com teste em matriz como o do onboarding).

**O que falta decidir (responsável: Paulo; momento: antes de ligar a segunda clínica em produção ou de ligar a DEC-234 em produção):**

1. Que outros códigos da lista de temporários entram na tabela (`src/whatsapp/send-refusals.ts`). O 131056 já entrou pela DEC-302; os restantes ficam à espera de decisão.
2. O que acontece com eles, se não for a mesma espera do 131056. Opções: (a) a fila espera e tenta de novo uma vez, só quando a Meta recusou com certeza (nunca em `unknown`, para não duplicar um envio); (b) continua «Não enviada», mas com a frase «A Meta pediu para esperar; tente daqui a pouco»; (c) (a) para envios automáticos (presença, frases da IA) e (b) para envios da equipe.
3. Se o painel de custos/operação passa a registar o consumo lido nos cabeçalhos da Graph, para avisar antes de atingir o limite.

## Em aberto / fora deste PR

- Limites de chamadas da Meta: ver a secção acima
- GATE-10 aprovação Meta real; textos finais
- Anexos R2 — [f3-attachments.md](f3-attachments.md)
- Live Graph exige secrets + Tech Provider (#18)
- Reminder automático (**posterior**, Q-UX-06)
