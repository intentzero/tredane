# ADR-0023 — Migração do D1 sem janela em que o Worker antigo recusa pedidos

- **Estado:** **Proposto.** Nada está decidido nem implementado. As decisões que faltam estão na secção 6.
- **Origem:** pedido de 12/12/2026, depois do deploy de staging das 18:42 (migração 0044). O [#1234](https://github.com/intentzero/tredane/pull/1234) fez a falha sair como 503 `authority_unavailable` em vez de 403, mas a janela continua.
- **Base lida:** `main` @ `bbf6be5b` (12/12/2026). Medidas de staging de 12/12/2026 (secção 2).
- **Relacionados:** DEC-038 e [ADR-0012](0012-clinic-durable-object-sqlite.md) (D1 central administrativo); a ordem de staging «migrate → smoke → deploy» (**Confirmado**, Paulo, 03/11/2026, em [`docs/DEPLOY.md`](../DEPLOY.md)); DEC-244 (corrigir a classe).
- **Escopo:** a versão do esquema do D1 central (`admin_schema_state.version`) e o pipeline de deploy do Worker principal (`tredane-dev-<env>`). **Fora** deste ADR: as migrações do SQLite de cada Durable Object (correm no próprio DO, por instância) e os Workers da landing e da ajuda, que não usam D1.

## 1. Problema

### 1.1 Como funciona hoje

**Confirmado (leitura do código):**

- Cada migração que muda o esquema administrativo grava `UPDATE admin_schema_state SET version = N` (`db/migrations/`, hoje `0044_premises_volume.sql` → 34).
- O Worker traz a constante `ADMIN_SCHEMA_VERSION` (`src/db/admin/constants.ts`) e, antes de ler ou escrever no D1, exige **igualdade estrita** entre as duas. A mesma guarda existe em cinco cópias:
  - `assertAdminSchemaReady` (`src/db/admin/gate.ts`, síncrona: memberships, retenção, push, recibos Pix);
  - `assertAdminSchemaReadyAsync` (`src/db/admin/async-queries.ts`: tenants e memberships do pedido autenticado);
  - `assertReady` (`src/preferences/member-preferences.ts`);
  - a de `src/push/subscriptions-async.ts`;
  - `assertSchema` (`src/pix/webhook-d1.ts`).
- O deploy de staging (`.github/workflows/deploy.yml`) faz: `db:migrate:remote` → `db:smoke:admin-schema` (exige `version == ADMIN_SCHEMA_VERSION` do commit) → `npm run deploy -- staging`, que corre `tsc` + `vite build`, `check-env-placeholders` e só depois `wrangler deploy`.
- Em produção, a migração só corre no pipeline com `apply_d1_migrations=true`. Sem isso, aplica-se à mão «após revisão» ([`docs/DEPLOY.md`](../DEPLOY.md)), antes ou depois do deploy, sem ordem imposta.

### 1.2 A classe do defeito

A guarda serve para que um Worker **novo** nunca corra contra um D1 **atrasado** (tabelas que ainda não existem → 500; foi o incidente que levou à ordem de 03/11/2026). Mas a igualdade estrita também recusa o caso contrário, que é inofensivo na maior parte das migrações: o Worker **antigo** contra um D1 **adiantado**. Como a migração corre antes da publicação, **todo** deploy que sobe a versão abre uma janela em que o Worker no ar recusa todos os pedidos que passam por uma das cinco guardas: o painel autenticado, as preferências, o push e o webhook do Pix.

A camada que produz o defeito é a regra de compatibilidade (igualdade em vez de intervalo), não o tempo de build. Encurtar a janela trata o sintoma; a classe só fecha quando o código antigo pode declarar-se compatível com o esquema novo.

## 2. Medida em staging (12/12/2026)

**Fontes:** `d1_migrations.applied_at` do D1 `tredane-staging`; os tempos dos passos do job «Deploy staging» de 130 deploys com sucesso desde 01/12/2026 (API do GitHub Actions, resolução de 1 s); `wrangler deployments list` e `versions list` (só guardam os 10 mais recentes); contagens por estado HTTP na Workers Observability (só 7 dias).

**Janela = fim do passo de migração → fim do `wrangler deploy`.** Nos 130 deploys: mínimo 29 s, mediana 41 s, p90 51 s, máximo 56 s. Nos deploys que subiram a versão:

| Migração | `applied_at` (UTC) | Worker novo | Janela | Pedidos recusados na janela |
| --- | --- | --- | --- | --- |
| 0035 | 10/12 02:14:56 | Actions | 38 s | fora da retenção |
| 0036 | 10/12 12:09:26 | Actions | 42 s | fora da retenção |
| 0037 | 11/12 00:35:24 | Actions | 43 s | fora da retenção |
| 0038 | 11/12 11:16:09 | Actions | 33 s | fora da retenção |
| 0039 | 11/12 12:36:30 | Actions | 52 s | 0 (sem tráfego) |
| 0040 + 0041 | 12/12 11:23:07 | Actions | 35 s | 0 (14 pedidos, nenhum 4xx/5xx) |
| 0042 | 12/12 15:23:40 | Actions | 38 s | 0 (sem tráfego) |
| 0043 | 12/12 17:21:28 | 17:22:17 (Cloudflare) | 49 s | **36 × 403** |
| 0044 | 12/12 18:42:04 | 18:42:40 (Cloudflare) | 37 s | **9 × 403**, 1 × 500 |

Nas duas linhas com hora da Cloudflare, a diferença para o Actions é de 1 a 2 s: o fim do passo é uma boa medida da publicação.

**Para onde vai o tempo** (log do deploy da 0044):

| Passo | De | Até | Duração |
| --- | --- | --- | --- |
| Migração aplicada | — | 18:42:04 | — |
| `tsc --noEmit` + `vite build` (cliente e Worker) | 18:42:05,7 | 18:42:33,3 | ~28 s |
| `check-env-placeholders` | 18:42:33,3 | 18:42:34,3 | ~1 s |
| Upload dos assets e do Worker | 18:42:34,3 | 18:42:41,1 | ~7 s |
| Gatilhos e deployment | 18:42:41,1 | 18:42:42,7 | ~1,5 s |

Cerca de 29 dos 37 s são build e verificação, que não dependem do D1.

**Observado, causa não investigada (Em aberto):** depois da publicação das 18:42:40, a Observability ainda mostra eventos com a versão antiga (`afd2a141…`) até pelo menos 18:44:05, incluindo 503. A hipótese é que pedidos longos, WebSockets e instâncias de Durable Object abertos antes continuam no código antigo durante algum tempo. Se for assim, **nenhuma** ordem de passos fecha a janela: o código antigo corre contra o esquema novo durante minutos, seja qual for a ordem.

**Produção:** a janela não é de segundos. Com `apply_d1_migrations=false`, quem aplica a migração à mão antes do deploy deixa o Worker de produção a recusar pedidos até ao deploy seguinte, em minutos ou horas. Hoje o deploy de produção está parado e o D1 de produção não está na versão que o código de `main` pede; o risco ainda não se materializou com clínicas reais.

## 3. Migrações que já existem: são compatíveis para trás?

**Proposto (leitura dos ficheiros, sem teste):** das migrações que sobem a versão desde a 0020, quase todas **só acrescentam**: tabela nova, coluna nova com valor por defeito, índice, linhas de semente. O Worker anterior não as conhece e não as usa, por isso correria bem contra elas.

Duas refazem uma tabela para **alargar** um `CHECK`: a 0033 (`role` ganha `professional`) e a 0044 (`metric` ganha `conversations` e `bookings`). O código anterior continua a ler e a escrever valores que o `CHECK` novo aceita.

Já houve uma migração que **retira** algo: a 0031 (`DROP TABLE interpreter_shadow_events`). Não subiu a versão, mas é o tipo de mudança que o código anterior não aguenta se ainda usar a tabela.

**Em aberto:** se o D1 aplica cada ficheiro de migração de forma atómica. Numa reconstrução (`CREATE … _new`, `INSERT`, `DROP`, `RENAME`), uma leitura concorrente poderia ver a tabela ausente durante um instante. Confirmar na documentação do D1 antes de assumir.

## 4. Opções

### (A) Intervalo de compatibilidade com migrações expand/contract

**O que muda:**

1. `admin_schema_state` ganha `min_reader_version`: a versão de código mais antiga que ainda pode correr contra este esquema.
2. A guarda passa a ser uma só função (as cinco cópias chamam-na) e aceita o esquema quando `min_reader_version ≤ ADMIN_SCHEMA_VERSION ≤ version`:
   - Worker mais novo que o D1 → recusa, como hoje (protege o caso de 03/11/2026);
   - Worker mais antigo, mas dentro do intervalo → corre.
3. Cada migração que sobe a versão declara `min_reader_version`:
   - **expand** (acrescenta ou alarga): `min_reader_version` fica igual;
   - **contract** (retira, renomeia, aperta um `CHECK`, muda o significado de uma coluna): só depois de um deploy cujo código já não usa o que sai. Nesse caso pode manter `min_reader_version = N−1`, porque o código N−1 já não depende do que saiu.
4. Uma verificação no CI recusa uma migração que suba a versão sem declarar `min_reader_version`. Recusa também uma migração com `DROP`, `RENAME` ou reconstrução que aperte um `CHECK` e mantenha o intervalo sem uma marca explícita no ficheiro (por exemplo, um comentário `-- contract: código N−1 já não usa X`). Assim, a revisão olha para o caso que importa.
5. O smoke `db:smoke:admin-schema` passa a verificar que o código que vai sair está dentro do intervalo.

**Fecha a classe?** Sim, para as migrações expand, que são quase todas (secção 3). Também cobre o código antigo que continua a correr depois da publicação (secção 2), uma futura publicação gradual (versões N−1 e N ao mesmo tempo) e a migração à mão em produção. Uma contract feita em duas fases também não abre janela.

**Custos e riscos:**

- A disciplina expand/contract passa a ser obrigatória: retirar algo pede dois deploys.
- A migração que introduz `min_reader_version` ainda abre a janela uma última vez (o Worker no ar tem a guarda estrita).
- O intervalo é uma promessa do autor da migração. A verificação do CI apanha a forma (`DROP`, `RENAME`), não a semântica (uma coluna que muda de significado). Isso fica à revisão.
- **Em aberto:** provar a compatibilidade correndo os testes SQL do commit anterior contra o esquema novo. É mais caro e mais forte que a verificação por forma.

### (B) Publicar o Worker antes de migrar

**O que muda:** inverte-se a ordem: deploy → migrate.

**Fecha a classe?** Não, só a desloca. O Worker novo corre contra o D1 atrasado: com a guarda estrita, recusa durante a migração. Sem ela, cada funcionalidade nova teria de funcionar sem as próprias tabelas. Este é exatamente o incidente de 03/11/2026 que levou à ordem atual (**Confirmado**). Exigiria rever essa decisão e escrever código «sabe-se lá se a tabela existe» em cada migração.

**Não recomendado.**

### (C) Manter a guarda estrita e encurtar a janela

- **C1:** correr `build` e `check:env` **antes** da migração. Depois da migração resta só o `wrangler deploy` do artefacto já construído. Pela medida, a janela desce de ~37 s para ~8 s. Mudança só no workflow e em `scripts/deploy.mjs`.
- **C2:** `wrangler versions upload` antes da migração, depois a migração, depois `wrangler versions deploy <id>@100%`. A janela passa a ser a chamada de deploy e a propagação (segundos).

**Fecha a classe?** Não. É um remédio na definição da DEC-244: a janela continua a existir. Também não cobre o código antigo que continua a correr depois da publicação (secção 2) nem a migração à mão em produção. Vale como complemento barato de (A), ou como medida provisória com prazo se o Paulo a pedir.

### (D) Modo de manutenção explícito

Durante a migração, o Worker responde com um 503 próprio e um `Retry-After`, e o painel mostra «a atualizar». **Não fecha a classe:** torna a recusa honesta, coisa que o #1234 já começou a fazer. Só faz sentido para uma migração contract que não se consiga partir em duas fases.

## 5. Recomendação do agente (Proposto)

- **(A) como correção da classe**, com (C1) junto porque custa pouco e encurta a última janela (a da migração que introduz `min_reader_version`) e as contract inevitáveis.
- **(B) descartada**, porque reabre o incidente de 03/11/2026.
- **(D) só** como caminho documentado para a contract que não caiba em duas fases.

Passos, se o Paulo aprovar (cada um num PR):

1. Uma só função de guarda, com o intervalo e testes (versão abaixo, dentro e acima). As cinco cópias passam a chamá-la. Sem migração: `min_reader_version` lido como ausente = `version`, ou seja, o comportamento de hoje.
2. Migração que acrescenta `min_reader_version` (expand), e smoke atualizado.
3. Verificação no CI das migrações que sobem a versão (secção 4(A).4) e uma secção em `docs/DEPLOY.md` sobre expand/contract.
4. (C1) no workflow: build e `check:env` antes da migração, deploy do artefacto já construído.
5. Medir de novo em staging, com o mesmo método da secção 2: 0 recusas por versão na janela de uma migração expand.

## 6. O que o Paulo tem de decidir

1. **Opção:** (A) + (C1), como recomendado; só (C1) ou (C2) como remédio com prazo; ou manter como está.
2. **Contract:** retirar algo do D1 exige sempre duas fases (dois deploys), ou aceita-se (D) com uma janela de manutenção anunciada?
3. **Produção:** a migração de produção passa a correr sempre no pipeline, pela mesma ordem do staging (com a aprovação do environment), em vez de à mão? Com (A), a ordem deixa de importar nas expand; sem (A), a migração à mão é o maior risco.
4. **Prova:** basta a verificação por forma no CI, ou quer também que os testes SQL do commit anterior corram contra o esquema novo?

## 7. Em aberto

- A causa dos eventos com a versão antiga minutos depois da publicação (secção 2). Isto decide se (C) chega a fechar alguma coisa.
- A atomicidade de um ficheiro de migração no D1 (secção 3).
- O impacto em produção só se mede quando houver tráfego real. Em staging, só as duas últimas janelas tiveram pedidos.
