# F3 — Envio manual, modelos WhatsApp e reconciliação de status (#33)

**Estado:** implementação da issue [#33](https://github.com/intentzero/tredane/issues/33) (épico [#14](https://github.com/intentzero/tredane/issues/14)). Depende de [#32](https://github.com/intentzero/tredane/issues/32) (webhooks) e [#31](https://github.com/intentzero/tredane/issues/31) (conexão). Anexos R2 = [#34](f3-attachments.md). Dados sintéticos / `META_MODE=synthetic` até gates [#18](https://github.com/intentzero/tredane/issues/18) e GATE-10.

## Decisões aplicadas

| ID | Comportamento |
| --- | --- |
| DEC-040 / Q-UX-06 | Janela 24 h no backend + UI; fora dela só modelo aprovado |
| REQ-012 / AC-16 | Composer + `POST …/messages` com `clientRequestId`; roles owner/attendant |
| REQ-013 / AC-07 | Timeout → `unknown` (Desconhecido); sem retry automático; falha → nova intenção humana |
| REQ-033 | Falha de envio **não** toca appointments |
| states.md | Estados: pending → accepted → delivered → read; failed/unknown; monotónico |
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

**Estado:** **Em aberto** (levantado por Paulo a 13/12/2026, ao ver o ecrã «Application-Level Rate Limiting» da app Tredane, App ID `3651532788318487`, com 100% disponível). Nenhuma DEC ou ADR trata o tema; não bloqueia o piloto com uma clínica e bloqueia ligar a segunda clínica em produção.

**O que o código faz hoje (Confirmado pela leitura do código, 13/12/2026):**

- Só o limite de registo do número tem tratamento próprio: Graph 133008, 133009 e 133016 → `whatsapp_register_rate_limited` (429) no onboarding ([f3-whatsapp-connection.md](f3-whatsapp-connection.md#onboarding-tech-provider-depois-do-embedded-signup), `src/whatsapp/onboarding.ts`).
- No envio (`liveGraphSend` em `src/whatsapp/meta.ts`), qualquer resposta HTTP não 2xx vira `failed` com `errorCode` `meta_http_<status>_<code>[_<subcode>]` e a mensagem fica «Não enviada». Não há distinção entre erro definitivo e limite temporário, nem espera, nem nova tentativa (coerente com REQ-013 / AC-07: sem retry automático de efeito externo).
- Nenhum código lê os cabeçalhos de consumo da Graph (`X-App-Usage`, `X-Business-Use-Case-Usage`).

**Que limites se aplicam (Proposto; leitura do agente, a conferir na documentação da Meta antes de decidir):**

- O ecrã visto pelo Paulo mostra o limite geral da app na Graph API (200 chamadas por hora × utilizadores). O Tredane chama a Meta com o token de negócio de cada clínica obtido no Embedded Signup; nas APIs do WhatsApp, essas chamadas devem contar sobretudo para limites por WABA e por número, não para este ecrã.
- Limites que podem afetar o produto: débito de envio por número (erro 130429), mensagens seguidas ao mesmo destinatário (131056), limite diário de conversas iniciadas pela empresa conforme o escalão da conta (afeta modelos, p. ex. a confirmação de presença da DEC-234) e o limite por conta da API de gestão (`X-Business-Use-Case-Usage`).
- Com uma clínica piloto, o volume esperado fica muito abaixo de qualquer destes limites.

**Classe do defeito (DEC-244):** o adaptador de envio não separa falhas temporárias de falhas definitivas; um limite atingido é mostrado à equipe como falha final. Tratar só o 130429 seria remédio; a correção tem de cobrir a classe (todos os códigos temporários da Meta, numa tabela única, com teste em matriz como o do onboarding).

**O que falta decidir (responsável: Paulo; momento: antes de ligar a segunda clínica em produção ou de ligar a DEC-234 em produção):**

1. Que códigos da Meta contam como temporários (lista a conferir na documentação de erros da Cloud API).
2. O que acontece com eles. Opções: (a) a fila espera e tenta de novo uma vez, só quando a Meta recusou com certeza (nunca em `unknown`, para não duplicar um envio); (b) continua «Não enviada», mas com a frase «A Meta pediu para esperar; tente daqui a pouco»; (c) (a) para envios automáticos (presença, frases da IA) e (b) para envios da equipe.
3. Se o painel de custos/operação passa a registar o consumo lido nos cabeçalhos da Graph, para avisar antes de atingir o limite.

## Em aberto / fora deste PR

- Limites de chamadas da Meta: ver a secção acima
- GATE-10 aprovação Meta real; textos finais
- Anexos R2 — [f3-attachments.md](f3-attachments.md)
- Live Graph exige secrets + Tech Provider (#18)
- Reminder automático (**posterior**, Q-UX-06)
