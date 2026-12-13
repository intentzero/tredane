# Runbook — Pico de custo e interruptor de emergência do modelo

**Estado:** **Proposto** (DEC-285, fases 1 a 3; implementação autorizada por Paulo a 12/12/2026; tela «Custos agora», PA-31, em `/admin/custos/agora`). Ainda não está em produção.
**Âmbito:** parar depressa o gasto com o provedor de IA e com a Cloudflare, perceber de onde vem e religar.
**Não** apaga dados, não cancela horários e não pausa conversas.

## Quando usar

- Aviso de gasto do AI Gateway, da Cloudflare ou do provedor.
- Uso de IA de uma clínica muito acima do normal na área Custos da Platform Admin.
- Suspeita de ciclo: a mesma conversa a gerar chamadas sem parar, fila `tredane-llm-*` a crescer, reentregas em massa.

## 0. O aviso automático

A cada 10 minutos o Worker mede, por clínica, o gasto de IA do dia (America/Sao_Paulo, com a tabela de preços da área Custos) e as chamadas dos últimos 10 minutos.

| Âmbito | Aviso | Teto |
| --- | --- | --- |
| Clínica | US$ 1 no dia ou 60 chamadas em 10 min | US$ 5 no dia ou 300 chamadas em 10 min: **desliga o modelo só nessa clínica** |
| Plataforma | US$ 10 no dia | — |

- O e-mail vai para os endereços da lista «Quem recebe os avisos por e-mail», no fim da tela «Custos agora» (até 10, um por linha; DEC-285, Paulo 13/12/2026; tabela `cost_alert_recipients`, D1 0048). **Não há mais o segredo `OPS_ALERT_EMAIL`**: se ainda existir num Worker, é ignorado e pode ser apagado (`npx wrangler secret delete OPS_ALERT_EMAIL --env <staging|production>`). Lista vazia = sem e-mail: o aviso fica só no log (`alert.ai.spend`) e na auditoria («Alerta de gasto de IA»). Mudar a lista audita `cost_alert_recipients.set` com as contagens, não os endereços. Depois de publicar, **a lista começa vazia**: preencher em staging e em produção.
- O mesmo aviso repete no máximo uma vez por hora. Passar de aviso a teto avisa logo.
- Os valores mudam sem código nas variáveis `AI_SPEND_*` (ver DEC-285). Valor inválido volta ao padrão e aparece em `ops.spend_watch` como `invalidVars`.
- Modelo sem preço na tabela não entra no gasto em US$; o aviso diz quais. O limite por chamadas continua a valer.
- Se religares uma clínica desligada pelo teto, ele não a volta a desligar até ao fim do dia: só avisa.

### Aviso da Cloudflare (fase 3)

A cada 10 minutos o Worker lê a API de Analytics da conta (pedidos e CPU dos Workers, pedidos e duração dos Durable Objects, linhas lidas e escritas no D1 e no SQLite dos objetos), grava o mês em `platform_usage_daily` e estima em US$ com os preços públicos de Preços e câmbio.

- **O que avisa:** o uso de hoje (UTC) acima da quota do plano repartida pelos dias do mês. Aviso provisório a **US$ 5 por dia** (`CF_SPEND_PLATFORM_WARN_USD`) até haver uma semana de dados; depois o Paulo decide o valor.
- **Só avisa.** Nada é desligado: o bloqueio da Cloudflare fica no limite de gasto do painel (secção 2).
- É uma estimativa, não a fatura: a API conta todo o tráfego, staging e produção juntos.
- Precisa de dois secrets no Worker. `CF_ACCOUNT_ID` já existe. O token novo, só com **Account → Account Analytics → Read**, cria-se em dash.cloudflare.com → Account API tokens e grava-se com `npx wrangler secret put CF_ANALYTICS_TOKEN --env staging` (e `--env production`). Sem ele, o log diz `ops.cf_watch` `skipped`.
- **Primeira leitura com o token:** os nomes dos campos da consulta (`src/costs/cf-usage.ts`, `CF_USAGE_QUERY`) vêm da documentação e ainda não foram conferidos contra a API. Se `ops.cf_watch` vier com `outcome: error` e uma mensagem de campo desconhecido, corrige-se a consulta; nenhum aviso sai enquanto isso.
- Ver: eventos `ops.cf_watch` (cada volta, com o valor de hoje e do mês) e `alert.cf.spend`; auditoria «Alerta de gasto da Cloudflare» (`cf_spend.alert`, ator `system:cf-watch`).

## 1. Parar o gasto com o modelo

O interruptor tem dois níveis, `on` e `off`, para a plataforma inteira ou para uma clínica. Vale o mais restritivo. A mudança vale em até 30 segundos, sem publicar o Worker.

**Pela tela (primeiro caminho):** Platform Admin → Custos → «Custos agora» (`/admin/custos/agora`). «Desligar em todas…» no cartão do modelo, ou «Desligar…» na linha da clínica; o diálogo pede o motivo. A mesma tela mostra o gasto de hoje, as chamadas em 10 min e os avisos do dia.

**Pela rota (sessão de superadmin; reserva se a tela não abrir):**

- Plataforma: `PUT /api/platform/ai-switch` com `{ "level": "off", "reason": "motivo curto" }`.
- Uma clínica: `PUT /api/platform/tenants/<tenantId>/ai-switch` com o mesmo corpo.
- Estado atual: `GET /api/platform/ai-switch`.

Desligar pede o motivo. A mudança fica na auditoria central como «Ligou ou desligou o modelo de IA».

**Pela linha de comando**, se a Platform Admin não abrir (substituir o banco e o ambiente pelos de produção quando for o caso):

```bash
npx wrangler d1 execute tredane-staging --env staging --remote --command "INSERT INTO ai_switches (scope, level, reason, actor_clerk_user_id, updated_at) VALUES ('platform', 'off', 'emergencia', 'cli', unixepoch() * 1000) ON CONFLICT(scope) DO UPDATE SET level = 'off', reason = excluded.reason, actor_clerk_user_id = excluded.actor_clerk_user_id, updated_at = excluded.updated_at"
```

Este caminho não grava auditoria: registe no ticket do incidente quem correu e quando.

**Se o nosso código for o defeito** (o interruptor não é respeitado): no painel da Cloudflare, AI Gateway → o gateway do ambiente → Settings → Spend limits, baixar o orçamento; ou revogar o `AI_GATEWAY_TOKEN`. As chamadas passam a falhar no gateway.

### O que acontece com o modelo desligado

- Nenhuma chamada sai para o provedor. No log aparece `ai.switch.blocked` com o âmbito (`platform` ou `tenant`).
- A cliente continua a receber o que o código responde sozinho: catálogo, preço, horário, política e o botão «Abrir agenda». Marcar, remarcar e cancelar na página web não dependem do modelo.
- Uma pergunta que só o modelo responderia recebe a frase de reserva (DEC-107) e abre o alerta à equipe, sem pausar a conversa. **Em aberto** (DEC-285, ponto iv): hoje abre um alerta por conversa.
- A equipe atende pelo painel como sempre.

## 2. Parar o gasto com a Cloudflare

O interruptor só cobre o modelo. Para Workers e Durable Objects: Billing → Spend limits no painel da Cloudflare. Com «Block usage» ligado, ao chegar ao limite a Cloudflare bloqueia o produto até ao fim do ciclo ou até o limite mudar: **isso derruba o atendimento**, por isso é a última medida. O alerta de orçamento da conta é calculado uma vez por dia e chega no dia seguinte.

## 3. Diagnosticar

1. **Quem gasta:** Platform Admin → Custos (mês aberto) → clínica e modelo. A razão de uso tem uma linha por chamada (`tenant_ai_usage`: clínica, origem `worker_queue` ou `clinic_do`, modelo, finalidade, tokens, hora).
2. **Desde quando:** logs do Worker, eventos `llm.job_applied`, `ai.usage.write_failed`, `ai.unguarded_refused`. Comparar com a hora do último deploy.
3. **Porquê:** uma clínica só (conversa em ciclo, abuso de um contato: ver [abuse-limits](../../security/abuse-limits.md)) ou todas (deploy, fila a reentregar: ver [reprocess.md](reprocess.md)).
4. **Cloudflare:** o aviso diz os três contadores que mais pesam; `platform_usage_daily` tem o mês por dia e contador. Depois, Billing → Billable Usage por produto e as métricas do Worker e do namespace de Durable Objects.

Para ver o que o vigia decidiu: eventos `ops.spend_watch` (resumo de cada volta) e `alert.ai.spend` (cada aviso), e a auditoria `ai_spend.alert` com os motivos e o estado do e-mail (`sent`, `failed`, `no_recipient`). Uma clínica desligada pelo teto tem `system:spend-watch` como ator no interruptor.

`ai.unguarded_refused` no log quer dizer que o adaptador foi montado sem medidor ou sem interruptor e recusou a chamada: é defeito de montagem, não gasto.

## 4. Religar

1. Corrigir a causa ou isolar a clínica (`off` só nela).
2. Em «Custos agora», «Religar…» na clínica ou «Religar em todas…» no cartão do modelo, com o motivo; ou `PUT /api/platform/ai-switch` com `{ "level": "on" }`.
3. Conferir que novas linhas entram em `tenant_ai_usage` ao ritmo normal e que `ai.switch.blocked` deixou de aparecer.
4. Registar o incidente conforme [incidents.md](incidents.md).

## Tetos a configurar antes de produção (Paulo, nos painéis)

- AI Gateway: uma regra de gasto diário para o gateway de produção.
- Cloudflare: alerta de e-mail para Workers e Durable Objects em Billing → Spend limits, sem «Block usage» até haver valores de referência.
- Conta do provedor de IA: limite de gasto mensal.

Valores de referência: os do quadro da secção 0, multiplicados pelo número de clínicas. Os tetos externos devem ficar acima do teto do vigia, para só atuarem quando o nosso código falhar.
