# Alerta de erros do Worker de produção

**Estado:** **Proposto** (DEC-355, 16/12/2026). Implementado e desligado: só corre com o segredo abaixo.

## O que faz

A cada 10 minutos (o cron de saúde, `*/10 * * * *`), `runErrorWatchCron` (`src/ops/health-cron.ts`) pergunta ao Workers Observability da Cloudflare pelos eventos com `$metadata.error` do Worker `ERROR_WATCH_SERVICE` nos últimos 11 minutos. Se houver pelo menos `ERROR_WATCH_MIN` (padrão 1), avisa por e-mail os endereços da lista «Quem recebe os avisos por e-mail» (tela «Custos agora»; a lista serve custos e erros, DEC-355) e grava a auditoria «Alerta de erros do Worker» (`worker_errors.alert`).

- O texto do erro perde ids, e-mails e números longos antes de sair.
- O mesmo erro repete no máximo uma vez por hora; um erro novo passa logo.
- Erro de esquema ou migração (`schema`, `migração`, `FOREIGN KEY`, `no such column`) sai com assunto próprio: um Clinic DO que falha a migração recusa os pedidos da clínica.
- Só avisa. Nada é desligado.

## Ligar (produção)

O `ERROR_WATCH_SERVICE` já vem em `wrangler.jsonc` (produção). Falta o segredo, que se cria fora do chat:

1. Na Cloudflare, criar um token de API com **só** a leitura do Workers Observability (nenhum outro âmbito), na conta da Tredane.
2. `npx wrangler secret put CF_OBSERVABILITY_TOKEN --env production`
3. Conferir que a lista de destinatários não está vazia (sem lista só há log e auditoria).
4. Esperar uma volta do cron e ler, no Workers Logs, o evento `ops.error_watch`:
   - `outcome: skipped` e `missing: …` — falta uma variável ou o segredo;
   - `outcome: error` — a leitura falhou (token sem permissão, API mudou); o texto do erro está em `detail.error`;
   - `outcome: ok` — leu e não havia erros (ou estavam abaixo do mínimo);
   - `outcome: alerted` ou `alerted_migration` — enviou aviso.

## Aviso de teste

`POST /api/platform/error-alert-test` (superadmin, permissão de escrita) envia um aviso de **exemplo** («TESTE») a cada endereço da lista, para provar que o e-mail chega antes de haver um erro de verdade. Não mexe no vigia nem na repetição horária; audita `worker_errors.test` com a contagem de destinatários, não os endereços. Lista vazia devolve 409.

Não há botão: o painel autentica com um token da sessão Clerk, por isso, com a sessão de superadmin aberta em `/admin`, na consola do navegador:

```js
await fetch('/api/platform/error-alert-test', {
  method: 'POST',
  headers: { Authorization: `Bearer ${await window.Clerk.session.getToken()}` },
}).then((r) => r.json())
```

Resposta esperada: `{ emailed: 'sent', recipients: N }`. `failed` = o envio falhou (ver o log); `no_recipient` não ocorre aqui (a lista vazia dá 409). **Não testei esta chamada contra produção**: a função tem testes, mas `window.Clerk` na consola do painel é suposição minha.

## Limites conhecidos (Em aberto na DEC-355)

- O formato da API de telemetria **não foi confirmado contra a API real**. O primeiro uso com o token confirma-o; até lá um `error` em `ops.error_watch` pode ser só o formato.
- Se o vigia falhar (token inválido, API mudou, erro interno), cada falha fica na auditoria (`worker_errors.watch_failed`) e, com **3 corridas seguidas** (30 min), sai um e-mail «O vigia de erros … falhou» à mesma lista, no máximo de 6 em 6 horas (`worker_errors.watch_alert`). Uma falha isolada não avisa. Não cobre o vigia desligado por falta de segredo (`skipped`).
- **Cron de 10 min parado:** um 3.º gatilho só em produção (`5,35 * * * *`, `src/ops/cron-watch.ts`) lê a leitura de saúde mais recente (`tenant_health_summary.read_at`) e, se passaram mais de 25 min, envia «O cron de saúde … parou» à mesma lista, no máximo de 6 em 6 horas (`worker_errors.cron_stalled`). Sem nenhuma leitura gravada não avisa. A saúde das clínicas a falhar antes de gravar dá o mesmo aviso. Não cobre o Worker ou a Cloudflare inteiros em baixo (o 3.º gatilho também não corre): para isso há o vigia externo abaixo.
- **Worker inteiro em baixo (vigia principal):** o Worker à parte `tredane-uptime` (`uptime/wrangler.jsonc`, código em `src/uptime/`) chama `https://app.tredane.com/api/health` minuto a minuto; só conta como bom `200` com `"status":"ok"`. Três falhas seguidas enviam «Tredane — produção fora do ar» à lista «Quem recebe os avisos» (lida do D1 de produção), uma vez por queda, e «produção voltou» quando volta; se o e-mail falhar, tenta no minuto seguinte. A página pública `https://status.tredane.com` mostra o estado, a hora da última verificação e as últimas 24 h por hora (sem detalhe técnico); `/status.json` dá o mesmo em JSON. Deploy: Actions → **Deploy uptime** (só de `main`). Limites: se a própria Cloudflare cair, caem os dois Workers; se o `tredane-uptime` parar, a página diz «Sem verificação recente» mas ninguém é avisado.
- **Worker inteiro em baixo (apoio, melhor esforço):** o workflow `.github/workflows/uptime.yml` (GitHub Actions, de 10 em 10 min (minutos :03, :13, …), fora da Cloudflare) chama `https://app.tredane.com/api/health`; sem `200` com `"status":"ok"` em 3 tentativas abre a issue `producao-fora` atribuída ao dono do repositório (o GitHub envia o e-mail) e falha o job; as corridas seguintes não repetem o aviso e a issue fecha sozinha quando volta. Limites: o GitHub atrasa e salta corridas agendadas (não é SLA), o aviso vai pelo e-mail do GitHub e não pela lista «Quem recebe os avisos», e o agendamento só corre a partir da `main`. Teste: `gh workflow run uptime.yml` (com produção de pé, não abre nada).
- Staging não está vigiado.
