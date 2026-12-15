# Go-live Meta e produção do piloto

**Estado:** **Proposto** (09/12/2026; passos 3 a 5 atualizados em 12/12/2026). Lista ordenada do que falta para a clínica piloto conectar o WhatsApp em `app.tredane.com` depois da aprovação da Meta. Não autoriza dados reais: o GATE-04 (parecer LGPD) continua a bloquear ([pilot-gates.md](../../product/pilot-gates.md)).

**Onde estamos (15/12/2026):** os passos 1, 2, 3 e 4 estão feitos e o passo 5 está feito em parte. Faltam os passos 6 e 7. A clínica piloto já existe em produção, com a responsável ativa e sem WhatsApp ligado (D1 de produção, 15/12/2026). Deploy de produção de 13/12/2026: `main` em `9bbe7e4e`, com a migração `0048` aplicada.

## 1. O que a Meta já aprovou

Conferido no painel developers.facebook.com em 09/12/2026 (app «Tredane», `3651532788318487`):

| Item | Estado |
| --- | --- |
| Tech Provider | **Confirmado** — «You are now a Tech Provider» (2 de 2 passos) |
| Business verification | **Confirmado** — concluída no portfólio **Lucimark** (o portfólio dono da app) |
| App Review | **Confirmado** — submissão de 08/12/2026 aprovada: `whatsapp_business_messaging`, `whatsapp_business_management`, `public_profile` |
| Domínios do JS SDK (Embedded Signup) | `https://staging.app.tredane.com/` e `https://app.tredane.com/` |
| Campos de webhook subscritos | `messages`, `message_template_status_update`, `message_template_quality_update`, `phone_number_quality_update`, `phone_number_name_update`, `account_update`, `account_alerts`, `account_review_update`, `security`, `flows`, `calls` |
| Eventos da conta → efeito | Tabela fechada em `src/whatsapp/account-events.ts`: `ACCOUNT_DELETED`, `ACCOUNT_OFFBOARDED`, `PARTNER_REMOVED`, `PARTNER_APP_UNINSTALLED` (da nossa app, `META_APP_ID`) e `DISABLED_UPDATE` com `DISABLE` interrompem; alertas, restrições e avisos de violação só ficam no log. Evento fora da tabela gera o log de aviso `webhook.discarded` com `account_event_unknown:*`: rever a tabela contra a referência da Meta |
| Publicação da app | **Confirmado** — «Published» no painel da app (Paulo, 15/12/2026) |
| Callback de webhook da app | `https://staging.app.tredane.com/api/webhooks/whatsapp` |

**Em aberto (Paulo):** confirmar que «Lucimark» é a empresa que deve aparecer às clínicas no Embedded Signup.

**Lacuna de teste: queda por evento real da Meta (**Em aberto**, registada a 13/12/2026).** A tabela de eventos da conta (`src/whatsapp/account-events.ts`, #1272) está coberta por testes automáticos, incluindo `PARTNER_REMOVED` só com o WABA a levar a ligação a `interrupted` (`src/whatsapp/account-events.test.ts`, `src/whatsapp/webhook.test.ts`). Nunca foi exercitada com um evento real da Meta, e em staging isso não se consegue reproduzir com o que existe hoje:

- A única ligação `active` de staging usa a conta de teste da própria Meta («Test Messaging Account», portfólio Lucimark, o mesmo dono da app). O Tredane não é parceiro dela (a aba Partners mostra 0), por isso não há acesso a remover e a Meta não emite `PARTNER_REMOVED`.
- O botão «Test» do campo `account_update` no painel da app envia só um exemplo fixo (`VERIFIED_ACCOUNT`, número fictício) e não deixa escolher o evento. Serve para provar que o callback de staging recebe da Meta com assinatura válida (feito a 13/12/2026: «Successfully tested» às 9:05, sem ler o efeito no servidor); não prova a queda.
- O mesmo vale para `ACCOUNT_OFFBOARDED`, `PARTNER_APP_UNINSTALLED` e `ACCOUNT_DELETED`: dependem de uma conta de WhatsApp de uma empresa de fora.
- Não se envia um webhook assinado à mão: o `META_APP_SECRET` real fica só no Worker e o caminho sintético não existe em staging nem em produção.

**Como fechar:** com a primeira clínica real ligada (staging com uma conta de uma empresa de fora, ou o piloto), a pessoa dona da conta remove o acesso do Tredane em Configurações do negócio → Contas do WhatsApp → Parceiros. Conferir então no D1 que `whatsapp_phone_bindings` ficou `interrupted` com `interrupt_reason = meta_partner_removed` e que o painel mostra a frase de `src/client/panel/copy/errors.ts`; depois, reconectar pelo Embedded Signup. Até lá a cobertura é só a dos testes automáticos, e a primeira clínica do piloto é o teste real (como no passo 6).

## 2. Passos, por ordem

Os passos 1, 3, 4 e 7 são do Paulo (ação externa ou aprovação). Nenhum valor de segredo entra no git.

1. **Publicar a app. Feito (Paulo, 15/12/2026).** O painel da app mostra «Published». Enquanto a app não estava publicada, a Meta não entregava webhooks reais, nem de administradores; só os testes do painel.
2. **Decidir para onde vão os webhooks. Feito (Paulo, 13/12/2026).** O callback da app fica em staging e a clínica de produção chega a produção pelo override da sua WABA, posto pelo código no passo 6. Ver §3.
3. **Secrets do Worker `tredane-dev-production`. Feito (Paulo, 12/12/2026).** O `check:env -- production` passa. O Worker tem `ATTACHMENT_TOKEN_SECRET` (o nome com erro, `ATTACHEMENT_TOKEN_SECRET`, foi apagado), `CF_ACCOUNT_ID`, `AI_GATEWAY_ID`, `AI_GATEWAY_TOKEN`, os três `VAPID_*` e os secrets de Clerk e Meta. Não tem `ANTHROPIC_API_KEY`: ver §5. Para conferir de novo:

   ```bash
   npx wrangler secret list --env production
   npm run check:env -- production
   ```
4. **Deploy de produção com migrações. Feito (12/12/2026).** Workflow Deploy com `target=production` e `apply_d1_migrations=true`, a partir de `main` (commit `b8cbc263`, versão do Worker `0c159b16`). O D1 de produção tem as migrações até à `0045` e nenhuma pendente. Para um deploy seguinte, o caminho é o mesmo: GitHub → Actions → Deploy → `target=production`, a partir de `main`, com `apply_d1_migrations=true` se houver migrações novas; aprovar o environment.
5. **Teste de fumo.** Conferido em 12/12/2026: `GET https://app.tredane.com/api/health` devolve `status: ok` em `production` e o painel abre. **Por fazer:** entrar com uma conta de teste e abrir `GET /api/f6/ops/smoke` (a rota exige sessão), e fazer um pedido de IA numa clínica de teste, que é o primeiro uso do gateway de produção (§5).
6. **Onboarding da clínica.** Depois do Embedded Signup, o `POST .../whatsapp/complete` faz os dois passos que a Meta pede ao Tech Provider, com o business token da clínica, e só activa a conexão se ambos devolverem `{ "success": true }` (detalhe em [f3-whatsapp-connection.md](../f3-whatsapp-connection.md#onboarding-tech-provider-depois-do-embedded-signup)):
   - `POST /{WABA_ID}/subscribed_apps` com `override_callback_uri = APP_BASE_URL + /api/webhooks/whatsapp` e `verify_token = META_VERIFY_TOKEN` do Worker (opção A da §3);
   - `POST /{PHONE_NUMBER_ID}/register` com `messaging_product=whatsapp` e um PIN de duas etapas gerado pelo backend e guardado cifrado (`whatsapp_phone_pins`).

   Se um passo falhar, o responsável vê a frase no painel e a conexão não fica activa; repete abrindo o Embedded Signup de novo. Pré-requisitos no Worker: `APP_BASE_URL` em https e `META_VERIFY_TOKEN` (sem eles o complete devolve `whatsapp_onboarding_config_missing` e não chama a Meta). Para conferir depois de ligar: `GET /{WABA_ID}/subscribed_apps` deve trazer `override_callback_uri` do ambiente certo. Se o número já tiver verificação em duas etapas com outro PIN (`whatsapp_register_pin_mismatch`), o dono desativa-a no WhatsApp Manager e conecta de novo; o painel não pede o PIN existente (**Confirmado**, Paulo, 10/12/2026). **Proposto:** ainda não corrido contra a Meta real; o primeiro Embedded Signup da clínica piloto é o teste.
7. **Método de pagamento da clínica** na conta WhatsApp Business (cadastrar logo no onboarding): necessário para mensagens iniciadas pela empresa (modelos) e, desde 01/10/2026, também para as respostas dentro da janela de 24 h acima das 1.000 mensagens de serviço grátis por mês e por número; sem método de pagamento a Meta deixa de entregar essas respostas, em vez de as cobrar (a Meta cobra à clínica, não ao Tredane; a tela «Custos agora» não mede este valor). **Proposto:** conferido na documentação da Meta a 15/12/2026; ordem de grandeza no Brasil, de fontes de terceiros: utility e serviço ~R$ 0,035 e marketing ~R$ 0,32 por mensagem entregue. O valor que vale é o do WhatsApp Manager da clínica.

## 3. Webhooks: um App ID, dois ambientes

A Meta permite um callback por app e um *override* por WABA (`override_callback_uri` e `verify_token` no `POST /{WABA_ID}/subscribed_apps`).

| Opção | Como | Custo |
| --- | --- | --- |
| **A (Proposto)** | Callback da app → `https://app.tredane.com/api/webhooks/whatsapp`. Cada ambiente subscreve as suas WABAs com `override_callback_uri = APP_BASE_URL + /api/webhooks/whatsapp` (feito pelo código no passo 6). A WABA de teste do staging, ligada antes deste código, recebe o override uma vez: à mão ou voltando a ligá-la pelo Embedded Signup em staging | Uma alteração de código, que já é precisa para o passo 6 |
| B | App Meta separada para staging | Segunda App Review e segunda configuração de Embedded Signup |
| C | Manter o callback em staging e reencaminhar | Dados da clínica real passam por staging; contraria o isolamento de ambientes |

**Decisão para o piloto (Confirmado, Paulo, 13/12/2026):** por agora, a opção A **sem** mudar o callback da app. O callback continua em `https://staging.app.tredane.com/api/webhooks/whatsapp`, por isso o laboratório e a WABA de teste do staging não mudam. Cada WABA ligada em produção recebe, no passo 6, o override para `https://app.tredane.com/api/webhooks/whatsapp`. Uma WABA sem override (por exemplo, se o passo 6 falhar a meio) entrega em staging: a conexão não fica activa nesse caso e o responsável repete o Embedded Signup. **Proposto:** mudar o callback da app para produção mais tarde, depois de pôr o override na WABA de teste do staging. **Em aberto:** ainda não provado contra a Meta real; a primeira mensagem da clínica piloto deve aparecer em `whatsapp_webhook_receipts` do D1 de produção.

O `META_VERIFY_TOKEN` do override tem de ser o do Worker que recebe. Se o callback da app mudar para produção antes de existir o override do staging, o laboratório e a clínica demo deixam de receber mensagens reais.

## 4. O que continua a bloquear dados reais

GATE-04 (parecer LGPD), GATE-06 (não retenção Anthropic), GATE-05/07/09 (DPAs Clerk, e-mail, Cloudflare), GATE-12/13 (configuração e critérios do piloto), revisão de segurança da página web da cliente ([ADR-0018 §8](../../adr/0018-pagina-web-cliente.md)). Pix só se o piloto usar sinal (GATE-08/11). Modelos (GATE-10) só para envio fora das 24 h.

## 5. AI Gateway de produção

**Confirmado** (Paulo, 12/12/2026): produção usa um gateway próprio, `tredane-production`, na conta Tredane da Cloudflare, separado do de staging.

| Item | Como ficou |
| --- | --- |
| Chave da Anthropic | Guardada no gateway (Provider Keys, alias `default`). O Worker de produção não tem `ANTHROPIC_API_KEY`; sem ela o adaptador não envia `x-api-key` e o gateway aplica a chave guardada. Staging continua com a chave no Worker |
| Token do gateway | `AI_GATEWAY_TOKEN` no Worker, só com a permissão AI Gateway · Run |
| Registo de pedidos e respostas | Desligado no gateway. O código também envia `cf-aig-collect-log-payload: false` em cada pedido |
| Unified Billing para terceiros | Desligado: um pedido sem chave falha, em vez de ser pago com créditos da Cloudflare fora do contrato com a Anthropic |
| Multi-provider routing | Desligado: o pedido do Claude só vai para a Anthropic |
| Cache, limite de pedidos, novas tentativas, limite de gasto | Desligados |

Para trocar a chave da Anthropic, troca-se no painel do gateway; não é preciso deploy. Se um dia se usar um alias diferente de `default`, o Worker lê-o de `AI_GATEWAY_BYOK_ALIAS`.

**Em aberto:** nenhum pedido de IA passou ainda por este gateway. Um 401 da Anthropic no primeiro pedido aponta para a chave guardada ou para o token. O GATE-06 continua **Pendente**: a configuração acima é evidência da parte técnica, não do contrato de não retenção.
