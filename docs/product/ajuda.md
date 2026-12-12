# Central de ajuda (`help/`)

**Estado:** desenho **Proposto** (DEC-207, 19/11/2026, escolhas de Paulo nesta conversa de planeamento); implementação inicial **Proposta** em `help/`; **não publicar em produção** antes de Paulo rever o conteúdo e confirmar a DEC-207.

## Objetivo e público

Um manual estático, pesquisável e público, com passo a passo das jornadas principais, perguntas frequentes e soluções, para ajudar o onboarding e a operação. Públicos da primeira versão (**Proposto**): **responsável** pela clínica, **equipe** (atendente) e **cliente** da clínica (página web da cliente, quando estiver em produção).

## Decisões propostas (DEC-207)

| Item | Estado |
| --- | --- |
| Domínio próprio `ajuda.tredane.com` (staging: `staging.ajuda.tredane.com`), projeto `help/` separado da landing (`site/`) e do painel | **Proposto** |
| Astro + Starlight (sidebar, busca Pagefind sem serviço externo, navegação móvel), em pt-BR | **Proposto** |
| Visual do painel: tokens de `docs/design/tokens.json` (via `src/client/ui/tokens.css`), Roboto (DEC-073), logotipo de `docs/design/brand/` | **Proposto** |
| Imagens: capturas reais do tenant demo em 390×844, geradas por script e refeitas quando a tela muda | **Proposto**; implementado em 12/12/2026 (ver «Capturas de tela») |
| Ligação do painel ao manual («Ajuda» no menu da conta e links «?» por tela) | **Proposto**, fase posterior; URLs dos artigos ficam estáveis desde já |

## Regra de publicação

Só o que está **Confirmado** e já em produção vai para `ajuda.tredane.com`. Artigo de funcionalidade **Proposta** ou só em staging (por exemplo a página web da cliente, ADR-0018) leva `estado: proposto` e `draft: true`: só entra no build de staging (`HELP_DRAFTS=1`). `help/scripts/check-estado.mjs` falha o build se faltar `draft: true` nesse caso ou se faltar `description`. O validador de links falha o build de produção se uma página publicada apontar para um rascunho.

## Modelo de artigo

Frontmatter: `title`, `description`, `papel` (`responsavel` | `equipe` | `cliente`), `telas` (TEL-xx, M-xx), `jornadas` (JRN-xx), `estado`, `revisado`. Corpo: «Quando usar», passos numerados, «O que pode dar errado», relacionados. Cada texto vem de `docs/product/ux-ui.md` e das DEC citadas, e os rótulos de botões vêm do painel (`src/client/panel`).

## Estrutura do índice

Página inicial com busca grande, cartões «Eu sou…» e lista «Como faço para…». Seções: Primeiros passos · Atender conversas · Acompanhar oportunidades · Agenda · Clientes · Configurar a clínica · Para a cliente · Resolver problemas · Perguntas frequentes · Glossário. **Publicado até agora:** Primeiros passos, Atender conversas (parcial), Agenda (marcar, reagendar/cancelar, presença, confirmação de presença pelo WhatsApp, bloqueio da profissional), Acompanhar (etapas), Clientes (busca e ficha, bloquear) e Configurar a clínica (horário e folgas, salas, profissionais, serviços e combos, WhatsApp, equipe, Assistente). **Em rascunho** (só staging): o que ainda não está em produção — Início, busca única, ver a Agenda (DEC-260 a DEC-270), agenda do contato (DEC-274), Conferir (DEC-275), avaliações das clientes (DEC-252), pausar a agenda online (ADR-0018) e Recebimento de sinais (adaptador real e DPA pendentes). Também publicados: Resolver problemas (WhatsApp, mensagem não enviada, sem conexão, entrar, convite, avisos), Perguntas frequentes (responsável e equipe) e Glossário. **Para a cliente** (marcar, remarcar ou cancelar, link que não abre) e as perguntas frequentes da cliente ficam em rascunho com `estado: proposto` até a página web da cliente (ADR-0018) estar em produção; o grupo só entra no menu no build de staging.

## Manutenção

**Revisão de 05/12/2026:** artigos alinhados às DEC-204, DEC-208, DEC-209, DEC-217, DEC-224, DEC-225 e DEC-226 (fim dos modelos de mensagem no painel, IA que volta sozinha, mídia e fora do expediente sem chamar a equipe, convite antes da ficha de profissional). O logotipo passa a vir direto de `docs/design/brand/`; o favicon continua copiado em `help/public/` e deve ser recopiado quando a marca mudar.

Quem altera uma tela do painel atualiza os artigos cujo `telas:` a inclui (`grep -r "TEL-01" help/src/content/docs`).

## Capturas de tela

As imagens dos artigos vêm de `help/scripts/capturas.mjs` (Playwright, 390×844, escala 2) e ficam em `help/src/assets/capturas/`. O artigo mostra cada uma com o componente `Captura` (`help/src/components/Captura.astro`), a no máximo 300 px de largura; o Astro converte para WebP no build. Fonte: o painel a correr localmente com a clínica demo fictícia («Clínica Bella Pele (demo)», `src/clinic/demo/seed.ts`; contatos fictícios), entrando como a responsável sintética `user_synth_owner_a`. Nada vem de staging nem de produção.

Para refazer (na raiz do repositório):

1. `npm run db:migrate:local && npm run db:seed:local`.
2. Semear a clínica demo na base local: a rota `POST /api/ops/demo-clinic/seed` só responde com `ENVIRONMENT=staging`, por isso crie um `.dev.vars` **temporário** com `ENVIRONMENT=staging`, `DEMO_SEED_ENABLED=true` e um `DEMO_SEED_TOKEN` aleatório de 32+ caracteres, corra `npm run dev`, chame a rota com `{"ownerClerkUserId":"user_synth_owner_a"}` e **apague o `.dev.vars`** antes de seguir.
3. `npm run dev` outra vez (agora em `development`, com login sintético).
4. Em `help/`: `npm run capturas` (ou `npm run capturas -- agenda` para refazer só as que têm «agenda» no nome). Se o Playwright não encontrar o Chromium, `npx playwright install chromium` ou `CAPTURAS_CHROMIUM=<caminho>`.

Quem altera uma tela que aparece numa captura refaz essa captura no mesmo PR. Ficam de fora, de propósito: o WhatsApp (localmente a tela mostra o aviso «Só em testes» da conexão simulada) e a página web da cliente (ADR-0018 Proposto; artigos em rascunho). A tela de avisos aparece no estado «bloqueados», porque o navegador das capturas recusa avisos, e por isso só ilustra Resolver problemas. As capturas mostram o painel do `main`, que está à frente da produção enquanto o deploy de produção estiver parado.

## Critérios de aceite

| ID | Critério |
| --- | --- |
| AJ-AC-01 | `npm run check` e `npm run build:production` em `help/` passam, sem links quebrados e sem rascunhos em produção. |
| AJ-AC-02 | A busca encontra cada tarefa do índice por um nome comum («remarcar», «WhatsApp», «convidar»). |
| AJ-AC-03 | axe com 0 violações e Lighthouse acessibilidade e SEO ≥ 95 na página inicial e em um artigo, em 390 e 1440 px. **Medido em 19/11/2026:** axe com 0 violações em 4 páginas, a 390 e 1440 px, sem rolagem horizontal; tema escuro e Lighthouse **Em aberto**. |
| AJ-AC-04 | Nenhum dado real de clínica ou cliente em texto ou imagem. |
| AJ-AC-05 | Staging com `noindex`. |

## Em aberto

- Revisão do conteúdo por Paulo e confirmação da DEC-207.
- Capturas da página web da cliente, quando o ADR-0018 estiver em produção.
- Provisionar o DNS `ajuda.tredane.com` e os environments do GitHub antes do primeiro deploy.
- Link no rodapé da landing e entrada «Ajuda» no painel.
