# Contratos de ambientes e bindings — F0 / F6

**Estado:** contrato de engenharia **Proposto** para execução (issues [#15](https://github.com/intentzero/tredane/issues/15), [#44](https://github.com/intentzero/tredane/issues/44); épico [#14](https://github.com/intentzero/tredane/issues/14)). Não declara provisionamento remoto concluído nem autoriza dados reais.

## Ambientes

| Ambiente | Uso | Worker name (Wrangler) | IDs de recurso |
| --- | --- | --- | --- |
| **development** (raiz do `wrangler.jsonc`) | `npm run dev`, migrate/seed local, CI local | `tredane-dev` | Placeholder local explícito; **nunca** deploy remoto |
| **staging** (`env.staging`) | Validação pré-piloto | `tredane-dev-staging` | Substituir placeholders após provisionar — **Em aberto** até conta CF |
| **production** (`env.production`) | Clínica piloto / produção | `tredane-dev-production` | Substituir placeholders após provisionar — **Em aberto** |

Bindings **não são herdados** entre ambientes Wrangler: cada `env.*` declara o conjunto completo. `npm run check:env -- staging` (e `production`) falha se ainda houver IDs fictícios. **Nunca** usar D1 placeholder no caminho documentado do piloto.

## Contrato de bindings (nomes estáveis)

| Binding | Tipo | Papel (DEC-038 / ADRs) | Estado |
| --- | --- | --- | --- |
| `DB` | D1 | Tenants, memberships, convites, suporte, auditoria admin | Local + contrato staging/prod |
| `CLINIC` | Durable Object (`ClinicDurableObject`, SQLite) | Um DO por clínica; operação + WebSockets | Domínio #20–#43 |
| `ATTACHMENTS` | R2 (privado) | Anexos; sem URL pública permanente | #34; política fina Em aberto |
| `INBOUND_EVENTS` | Queue (producer + consumer + DLQ) | Webhooks WhatsApp + drain outbox DO; DLQ `tredane-inbound-dlq-*` | #32/#33 |
| `LLM_JOBS` | Queue (producer + consumer + DLQ) | Claude autodraft (extrator/redator) fora do Clinic DO; DLQ `tredane-llm-dlq-*` | DEC-188 / #784 |
| `LLM_OUT_OF_DO` | var | `off` \| `demo` \| `on` — rollout Claude fora do DO | DEC-188 |
| `TENANT_PURGE` | Workflow (`TenantPurgeWorkflow`) | Expurgo de clínica ≤30 dias (#43) | **Confirmado** em development/runtime-test; staging/prod: contrato declarado, provisionamento na conta CF **Em aberto** |
| `AUTH_MODE` / `CLERK_*` | vars/secrets | Sessão Clerk + authorized parties (#21) | Synthetic em development; Clerk em staging/prod |
| `APP_BASE_URL` / `EMAIL_TRANSPORT` / `EMAIL_FROM` | vars | Links de convite + transporte (#25) | `simulated` em development; staging/prod: `cloudflare` + `noreply@tredane.com` (var, não secret) |
| `EMAIL` | `send_email` binding | Cloudflare Email Sending (Workers) | Só staging/prod; gate Onboard Domain + Workers Paid |
| `PUSH_MODE` / `VAPID_*` | vars/secrets | Web Push PWA (#42) | `synthetic` em development/CI; staging/prod `live`, e o `check:env` exige `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` |
| Observability | wrangler | Workers Observability (#44) | `observability.enabled: true` |

Variável `ENVIRONMENT`: `development` \| `staging` \| `production`.

## Inventário de secrets (nomes)

Código: `src/ops/secrets.ts` · `npm run ops:secrets` · API superadmin `/api/f6/ops/secrets-inventory`.

| Nome | Tipo | Staging/prod piloto | Gate |
| --- | --- | --- | --- |
| `CLERK_SECRET_KEY` | secret | obrigatório | GATE-05 |
| `CLERK_PUBLISHABLE_KEY` | var | obrigatório | GATE-05 |
| `CLERK_AUTHORIZED_PARTIES` | var | obrigatório | — |
| `CLERK_JWT_KEY` | secret | opcional | — |
| `META_APP_SECRET` / `META_VERIFY_TOKEN` / `META_TOKEN_SECRET` | secret | obrigatório para live | GATE-01/02 |
| `META_APP_ID` / `META_CONFIG_ID` | var | obrigatório para live | GATE-02 |
| `PIX_TOKEN_SECRET` | secret | obrigatório para sandbox/live | GATE-08 |
| `AI_GATEWAY_TOKEN` / `ANTHROPIC_API_KEY` | secret | se `AI_MODE=gateway` | GATE-06 |
| `AI_INTERPRETER_SHADOW` | var | opcional; `on` liga a sombra do interpretador LLM (uma chamada extra por turno de texto livre, só mede; omisso = desligada) | [hipótese](../architecture/hipotese-compreensao-llm-primeiro.md) |
| `INTENT_LLM_ENABLED` | var | opcional; `1`/`true`/`on` liga o classificador de intenção com desvio para handlers fechados (staging = `1`; produção omisso até D5) | [intent-llm-producao.md](./intent-llm-producao.md) |
| `INTENT_LLM_SHADOW` | var | opcional; `1`/`true`/`on` classifica e loga sem desviar o redator (pré-D5 em produção); com `INTENT_LLM_ENABLED` o live prevalece | [intent-llm-producao.md](./intent-llm-producao.md) |
| `FAQ_FRAMING_ENABLED` | var | opcional; `1`/`true`/`on` faz a resposta da FAQ da clínica passar pelo modelo, que escolhe as unidades da entrada e uma abertura (o código copia as unidades; falha = entrada inteira). Só com `LLM_OUT_OF_DO`. Staging = `1`; produção omisso até decisão | [DEC-291](../product/decisions.md), [ADR-0020 §5.20](../adr/0020-plano-de-resposta.md) |
| `AI_INTERPRETER_FALLBACK_SERVICE` | var | opcional; `on` liga o extrator como fallback só de `serviceId` quando o léxico deixou vazio (default on); line/período ficam no léxico | DL D-20261117-091300-CUR |
| `VAPID_PRIVATE_KEY` | secret | se push live | — |
| `ATTACHMENT_TOKEN_SECRET` | secret | obrigatório | — |

- `.dev.vars.example` documenta auth e modos synthetic.
- Segredos reais entram só via `wrangler secret` / dashboard — **nunca** no git.
- Fixtures: `user_synth_*`, `clinic-demo-*`.

## Deploy controlado, migrations, smoke, rollback

### Pré-deploy

1. CI verde na branch.
2. `npm run check:env -- <staging|production>` — **bloqueia** placeholders.
3. Revisar migrações D1 novas (`db/migrations/`) e clinic (`src/clinic/migrations/`) em PR.
4. Confirmar inventário de secrets no ambiente alvo (`npm run ops:secrets`).

### Deploy staging (pipeline GitHub Actions — Confirmado 03/11/2026)

Já **não** é «só manual» no staging: o workflow [Deploy](../../DEPLOY.md) corre, **antes** do `wrangler deploy`:

1. `npm run db:migrate:remote -- staging` → `wrangler d1 migrations apply tredane-staging --env staging --remote`
2. `npm run db:smoke:admin-schema -- staging` → exige `admin_schema_state.version == ADMIN_SCHEMA_VERSION`; falha bloqueia o deploy
3. `npm run deploy -- staging` (build → `check:env` → `wrangler deploy`)

Token: `CLOUDFLARE_API_TOKEN_D1` (opcional) ou `CLOUDFLARE_API_TOKEN` com Account · **D1: Edit**. Sem essa permissão o step de migrate/smoke falha com mensagem explícita.

Equivalente local (com credenciais da conta):

```bash
npm run check:env -- staging
npm run db:migrate:remote -- staging
npm run db:smoke:admin-schema -- staging
npm run deploy -- staging
# smoke autenticado opcional: GET /api/health + /api/f6/ops/smoke
```

### Deploy production

- Migrações D1 **não** auto-aplicam por defeito.
- Path com approval: workflow_dispatch `apply_d1_migrations=true` no job `environment: production` (required reviewers) → mesma ordem migrate → smoke → deploy.
- Sem o flag: deploy do Worker apenas; apply D1 continua manual após revisão (`npx wrangler d1 migrations apply tredane-production --env production --remote`).
- 18/11/2026: D1 `tredane-production` criado na conta que já tem o KV `tredane-oauth-prod`; migrações aplicadas e smoke da versão 23 passou. O deploy do Worker continua à espera das chaves Clerk (`docs/DEPLOY.md` §5).

**Fora deste recorte:** fan-out de migrações do SQLite por Durable Object (clinic).

### Smoke

| Check | Como |
| --- | --- |
| Admin schema (CI staging) | `npm run db:smoke:admin-schema -- staging` — bloqueia promoção |
| Health | `GET /api/health` → `observability: true` |
| Checklist local | `npm run ops:smoke` |
| Schema A/B | `GET /api/f6/ops/smoke` (auth) |
| Carga sintética | `POST /api/f6/ops/load` |
| Isolamento recovery | `POST /api/f6/ops/recovery/rehearse` |

### Rollback

1. Redeploy / `wrangler rollback` da versão Worker anterior.
2. Migração D1 já aplicada: preferir forward-fix; rollback SQL só com revisão explícita ([runbooks/recovery.md](runbooks/recovery.md)).
3. Não reprocessar DLQ às cegas ([runbooks/reprocess.md](runbooks/reprocess.md)).

## Observabilidade (#44)

Detalhe: [f6-ops.md](f6-ops.md) e [runbooks/](runbooks/README.md).

- Logs JSON com correlação; scrub de PII em `src/ops/log.ts`.
- Alertas Propostos: DLQ, outbox, status incerto, Meta/Pix/IA, revogação, purge, schema.
- Retenção/acesso a logs: **Em aberto** (REQ-070).
- Budgets de latência/custo: **Propostos** até medição live.

## O que ainda não está provisionado

Criação remota de D1/R2/Queues/DO namespaces, contas Meta/Clerk e revisão jurídica permanecem gates (#18/#44). Este documento fixa **nomes, guards e runbooks** para a implementação não divergir entre ambientes.

## Limites de abuso (`ABUSE_LIMITS`) — S7 (#178)

**Valores Confirmados (Paulo, 29/10/2026):** ver [abuse-limits.md](../security/abuse-limits.md). A owner liga, pausa e ajusta no cartão **Limites das automações**. Env `ABUSE_LIMIT_*` aperta tetos; `ABUSE_LIMITS=on` é legado e não liga a clínica sozinho. Ações manuais da equipe não são limitadas.

| Ambiente | Estado esperado |
| --- | --- |
| development / staging / production | Enable por clínica (owner UI, default off). Env `ABUSE_LIMIT_*` = teto opcional; `ABUSE_LIMITS=on` legado não liga a clínica sozinho. |

## Proposta de horário pela IA — S2 (#173)

**Confirmado (Paulo, 29/10/2026):** a capacidade está sempre ligada em development, staging e production. As vars `AI_AUTOBOOK` e `AI_AUTOBOOK_TENANTS` foram retiradas; não há allowlist nem flag de ambiente.

Texto livre («sim», emoji, pedido completo, JSON) **nunca** cria compromisso. O backend monta a proposta versionada (S3 #174), envia os botões no WhatsApp (S4 #175) e o clique **Confirmar** marca ou inicia Pix (S5 #176, DEC-061). Serviço com sinal não reserva o horário antes do pagamento (DEC-047).

| Ambiente | Estado esperado |
| --- | --- |
| development / staging / production | Propostas e cliques ligados, salvo pausa da owner na clínica. |

- O opt-in de sugestões da clínica (assistência de IA) é independente: ligá-lo não liga nem desliga a proposta.
- A pausa da owner (`auto_book_paused`) é relida na execução de cada job e de cada clique.
- Contato bloqueado (e, quando existir, conversa/contato em pausa — TODO #182) nega qualquer ação automática nova (`src/clinic/ai/protection.ts`).
- **Interrupção:** a owner pausa em Clínica → Limites das automações. Não cancela horários já marcados. Ver [ai-autobook-kill-switch.md](runbooks/ai-autobook-kill-switch.md). Gates humanos de qualidade do piloto (H10/S9) continuam **Em aberto** e não são o interruptor.

## AI Gateway — logs e cache (S8 / #179)

**Expectativa efectiva no código** (DEC-011; inventário [ai-context-minimization.md](../security/ai-context-minimization.md)):

| Header / controlo | Valor | Motivo |
| --- | --- | --- |
| `cf-aig-collect-log-payload` | `false` | Não gravar corpos de prompt/resposta nos logs do Gateway (default Cloudflare é `true`) |
| `cf-aig-skip-cache` | `true` | Respostas personalizadas por conversa não devem ser servidas de cache |

**Dashboard do gateway (por ambiente):** cache de respostas **desligado** (default Cloudflare); logging de payload alinhado ao header. **Em aberto (GATE-06):** evidência de captura de ecrã / API de que o gateway em staging/produção não retém payloads; confirmação contratual Anthropic / ZDR. Logs internos do Worker (`ai.generated`) usam só IDs e métricas, sem texto de conversa.
