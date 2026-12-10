# F5 — PWA instalável e push accionável

**Estado:** implementação da issue [#42](https://github.com/intentzero/tredane/issues/42) (épico [#14](https://github.com/intentzero/tredane/issues/14)). DEC-039/040/041; **DEC-173** (recorte de eventos); DEC-156 (handoff); Q-UX-01/05; JRN-01/07; M-14; UX-01–08. **Não** absorve preferências extras nem silêncio fino (Q-UX-05 Em aberto). Dados sintéticos / `PUSH_MODE=synthetic` até VAPID em staging/prod e aceite em aparelhos da clínica.

## Decisões aplicadas (Confirmado)

| DEC / REQ | Comportamento |
| --- | --- |
| DEC-039 | Painel mobile first; PWA sem app nativo no MVP |
| DEC-040 | Push via PWA; texto **sem** conteúdo da mensagem WhatsApp nem telefone. **Copy (Paulo, 13/11/2026):** título = tipo; corpo = `{contacto} · {clínica}` (fallback «Cliente»). **Agendamento confirmado (Paulo, 14/11/2026):** corpo sem eco do título — `{contacto} · {serviço}[ · variante] · {weekday} {DD/MM} às {HH:MM} com {profissional}` (quando = DEC-174); clínica só se couber |
| DEC-173 | **Só** eventos accionáveis: agendamento confirmado; chamada de atendente (DEC-156); inbound **só** em fio assumido ou em handoff. Sem push de «nova conversa» / inbound do funil IA. `new_message` = «{contacto} · {clínica}» (Paulo 14/11/2026: sem eco «Mensagem de»). Agendamento: copy 14/11 (dia/hora/pro) |
| DEC-248(3) | **Confirmado** (Paulo, 09/12/2026; #1108): `appointment_rescheduled` e `appointment_cancelled` só quando o ator é a cliente (`isClientOriginActor`, o mesmo critério das novidades da agenda); uma regra em `src/push/appointment-change.ts` decide os três avisos de agenda no fan-out do Clinic DO. Mudança da equipe não avisa |
| DEC-156 | Push **Precisa de alguém** / reforço aos 5 min (`needs_person`, `needs_person_escalate`); corpo `{contacto} · {clínica}` [· motivo curto] / escalate «· há 5 min»; dispara em `ai_pause` `source:handoff`; Assumir (`clearedAwaitingTeam`) fecha a notificação no cliente |
| DEC-041 | Ícone provisório (azul primary); marca definitiva Em aberto |
| DEC-026 / REQ-003 | Revogação remove assinaturas push do par user×tenant; deep link revalida Clerk + membership |
| Q-UX-05 | Pacote DEC-173 Confirmado no toggle M-14; «só as minhas» / falha de envio ficam **Propostos** / desactivados na UI |

## Schema D1 (migração 12)

`push_subscriptions` — endpoint único, tenant, `clerk_user_id`, keys Web Push, `notify_new_conversation` (preferência do pacote DEC-173), timestamps.

`ADMIN_SCHEMA_VERSION = 12`.

## Fluxo

1. Cliente regista `public/sw.js` (cache só de assets estáticos; **nunca** `/api/*`).
2. Ecrã M-14 `/c/:tenantId/avisos` — instalação iPhone/Android + **Ativar avisos**.
3. `PushManager.subscribe` + `POST /api/tenants/:id/push/subscriptions`.
4. Ingest WhatsApp: `maybeNotifyNewConversationPush` **só** se mensagem nova **e** `humanAttended` (Assumir humano ou IA pausada / handoff). Nova conversa genérica **não** notifica.
5. Handoff (DEC-156): `conversation.ai_pause` `source:handoff` → `maybeNotifyNeedsPersonPush`; aos 5 min `needs_person_escalate` (renotify).
6. Agendamento confirmado: outbox `appointment.confirmed` → `maybeNotifyAppointmentConfirmedPush` (contacto · serviço[ · variante] · weekday DD/MM às HH:MM com profissional; clínica se couber).
7. Envio revalida membership activa; 404/410 apagam a assinatura; app aberta/visível = suppress (sem push).
8. Logout / troca de clínica limpa caches do SW (UX-05).

## APIs

| Método | Path | Quem |
| --- | --- | --- |
| GET | `/api/push/vapid-public-key` | autenticado |
| GET/POST/DELETE | `/api/tenants/:id/push/subscriptions` | `clinic.inbox.read` |
| PATCH | `/api/tenants/:id/push/preferences` | `clinic.inbox.read` |
| POST | `/api/f5/push/notify-new-conversation` | harness (tenants `clinic-demo-*`) |

## Modos

| Modo | Uso |
| --- | --- |
| `PUSH_MODE=synthetic` (default) | Transporte em memória; CI sem FCM/APNs; VAPID estável de teste |
| `PUSH_MODE=live` | `@block65/webcrypto-web-push` + `VAPID_*` (secret) |

## Cache / offline

- Precache: manifest + ícones; assets com cache-first.
- Navegação: network-first; offline mostra aviso — **sem** fila de agenda/Pix como confirmada.
- Faixa «Sem ligação» no shell do painel.

## Em aberto / fora deste PR

- Aceite Safari iPhone / Chrome Android da clínica (Q-UX-01)
- **DEC-248 (Confirmado, Paulo, 09/12/2026; (4) Fora do MVP):** a owner não perde mudanças da agenda feitas sem a equipe — push `live` em produção (hoje o `production` do `wrangler.jsonc` não define `PUSH_MODE`), «Novo» na agenda com visto por membro, push também para remarcar e cancelar, resumo diário no WhatsApp da owner. Ver [decisions.md](../product/decisions.md).
- Preferência «só as minhas conversas» / falha de envio (Q-UX-05)
- Identidade visual definitiva do ícone PWA
- F6 retenção/expurgo (#43) — ver [f6-retention-purge.md](f6-retention-purge.md); observabilidade = #44
