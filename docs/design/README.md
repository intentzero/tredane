# Design do painel — mocks e guia de implementação

**Estado:** design system **Confirmado**, com a paleta **violeta e lima** (tokens v0.12.0) aprovada por Paulo em 23/11/2026; a v0.13.0 ([DEC-238](../product/decisions.md), 05/12/2026) acrescenta a tipografia por papel e os tokens de movimento, e a v0.14.0 ([DEC-272](../product/decisions.md), 11/12/2026) as camadas com nome, as regras de sombra e movimento e um fundo de área um tom mais escuro no claro; que substitui a Coral & Menta de 16/11/2026 ([revisão visual](../product/decisions.md#revisão-visual-do-painel--coral--menta-16112026)). A escala compacta da v0.4.0 ([DEC-081](../product/decisions.md)) e os tamanhos de toque da v0.8.0 ([DEC-168](../product/decisions.md)) continuam; ver [CHANGELOG.md](CHANGELOG.md). Origem: [DEC-041](../product/decisions.md), identidade [DEC-050](../product/decisions.md), Roboto [DEC-073](../product/decisions.md); biblioteca-base React Aria Components ([DEC-048](../product/decisions.md), [ADR-0013](../adr/0013-design-system-components.md)). Os estados funcionais dos mocks seguem a respectiva decisão, indicada em [screens.md](screens.md). Esta pasta registra os mocks de UI/UX do painel; eles ilustram a [especificação de UI/UX](../product/ux-ui.md), sem a substituir.

**Direção visual «Pele e luz»** ([DEC-284](../product/decisions.md), **Confirmada**, Paulo, 12/12/2026): os tokens deste diretório estão na v0.16.0 (quatro camadas, DEC-313) e o código segue-a. A 14/12/2026 os mocks de `mobile/`, `desktop/`, `presenca/` e `cliente/` passaram pela direção por regras (Roboto e Fraunces 500 em título e número grande, cartões de 20 px com `--elevation-e1`, botões em cápsula, sombras dos tokens, balões enviados em violeta cheio pela DEC-312) e, no celular, as superfícies de largura inteira vão de borda a borda (DEC-307); previews refeitos. Ainda a 14/12/2026, `admin/` passou pelas mesmas regras, os mocks do desktop trocaram o menu escuro pelo menu lateral claro de 232 px (`tools/menu_claro.py`) e as cores antigas do desktop e da presença passaram para os tokens (`check_mocks.py` lê agora também `desktop/` e `presenca/`). **Limites:** a composição do miolo das telas não mudou, `landing/` ficou como estava; os mocks `*Escuro` seguem o tema escuro atual (paleta da DEC-164) com as formas da direção, pela DEC-284 (vi) opção A, e os mocks que reproduzem o WhatsApp (`ConversaBolhas`, `ConversaCompositor`, `ConversaWhatsappWeb`) e `AgendaColunaContexto` ficam fora da conferência de cor. As regras estão em `tools/pele_e_luz.py`, `tools/borda_a_borda*.{py,mjs}` e `tools/menu_claro.py`. Em caso de dúvida vale o painel e o canvas citado na DEC. A referência visual da direção é o canvas citado na DEC. O boneco é gerado por `tools/boneco.py`.

**O que se toca não se confunde com o fundo ([DEC-339](../product/decisions.md), **Confirmado**, Paulo, 15/12/2026; nasce de um defeito relatado pelo Paulo no canvas «Melhorias de UI/UX do painel no celular»: a linha recolhida «Manhã · 4 atendidos» pintada no afundado sobre o chão).** Classe: elemento tocável pintado com uma superfície sobre outra quase igual, sem sombra nem contorno. Regra, consequência das camadas da DEC-313: em repouso, um botão, linha ou chip com preenchimento separa-se do que está por trás por sombra de elevação, por contorno ou por preenchimento com ΔE00 ≥ 7, o degrau entre o cartão e o chão (7,2); o afundado (5,8 sobre o chão) é trilho e nunca preenche o que se toca. Sem preenchimento, a tinta identifica o botão e a regra não se aplica. Prova: `node scripts/audit-tap-contrast.mjs` mede cada tela a 390 e 1440 px nos dois temas (`--self-test` confirma que o caso relatado é recusado). Limiar 7 confirmado pelo Paulo («Confirmo o 7»). A mesma auditoria mede também o **texto** de cada elemento tocável contra o seu próprio preenchimento, em qualquer estado (escolhido, premido, aberto): abaixo de 3:1 (WCAG 1.4.11) é violação; para chegar aos estados, carrega nos botões de alternar e abre a primeira conversa. Nasceu do «Agendar» da conversa aberto, que pintava o fundo escuro e deixava o texto escuro do lima (1:1, 16/12/2026).

## Ordem de autoridade

Quando duas fontes divergirem, vale a mais alta desta lista, e a divergência deve ser registrada (seção [Divergências conhecidas](#divergências-conhecidas-entre-mocks-e-especificação)):

1. [Decisões](../product/decisions.md) e [requisitos](../product/requirements.md) (comportamento, permissões, dados).
2. [Especificação de UI/UX](../product/ux-ui.md) (telas, estados, textos, acessibilidade).
3. [tokens.json](tokens.json) e [components.md](components.md) (aparência).
4. Os mocks em `mobile/` (referência visual de uma tela, em um estado).

Os mocks mostram **um** estado por tela e dados fictícios. Estados de carregamento, vazio, erro e permissão estão descritos em [screens.md](screens.md#estados-que-a-ui-real-precisa-ter-e-os-mocks-mostram-em-uma-tela-só) e na spec; um mock sem esses estados não significa que eles não existam.

## O que há aqui

| Caminho | Conteúdo |
| --- | --- |
| [screens.md](screens.md) | Índice das telas: ID (M-01 a M-39), arquivo, tela da spec, jornadas, requisitos, cenários de aceite, o que cada mock mostra e para onde navega; estados que faltam em cada tela |
| [components.md](components.md) | Componentes recorrentes (cabeçalho, barra inferior, chips, balão, estado de envio, bloco de IA, folha inferior, formulário etc.) e regras gerais de implementação |
| [tokens.json](tokens.json) · `tokens.css` | Tokens v0.13.0 (fonte única, em JSON) e variáveis CSS geradas a partir dele |
| [catalog/index.html](catalog/index.html) | Catálogo: tokens e componentes com todos os estados (abra no navegador) |
| [icons.md](icons.md) | Inventário de ícones e proposta de biblioteca |
| [CHANGELOG.md](CHANGELOG.md) | Histórico de tokens e mocks, com a regra de conversão da consolidação 0.1 → 0.2 |
| `mobile/*.dc.html` | **Fonte dos mocks mobile** (base do produto, DEC-039). Um arquivo por tela |
| `mobile/previews/M-xx-*.png` | Imagem de cada mock, 390×844, para ver sem rodar nada |
| `mobile/canvas.json` | Posição e título de cada tela no canvas do editor de design |
| `desktop/` | Telas largas: exploração antiga (Conversas/`Main`, Pipeline, Agenda, Estados) e propostas recentes (fila, busca ⌘K e quadro com arrastar: `InicioFilaPrevia`, `BuscaComandos`, `AcompanharArrastar`, **Proposto**, DEC-271; `Entrar`, `ConversasDesktopProposta` · empty/thread). Ver [aviso](#desktop) |
| `cliente/` | **Página web do cliente** (DEC-196 a DEC-199, **Proposto**), mobile first 390×844: `C-01` a `C-21` em `.html` estático (C-14 a C-21: melhorias de 05/12/2026, DEC-232; C-26 e C-27: avaliação do cliente, DEC-252; C-37 a C-47: Início, agendar, remarcar e cancelar, DEC-321, e C-48 a C-53: melhorias da DEC-322, que substituem os C-28 a C-36 da DEC-268), com `previews/` e [README](cliente/README.md). Fora do painel e sem Clerk. |
| `marketing/` | **Material de go to market** (não é especificação): mocks de história para anúncios, com dados fictícios. Hoje: [lia-agendamento](marketing/lia-agendamento/README.md), nove ecrãs em PNG com HTML e fonte editável |
| `admin/` | **Platform Admin** (DEC-192), mocks **Confirmados** 16/11/2026, desktop primeiro 1440×900: `PA-01` a `PA-11` (Confirmados; PA-08 a PA-11 são as abas do detalhe; PA-31 «Custos agora», Confirmado 12/12/2026, DEC-285) em `.dc.html`, `previews/` e `canvas.json`. Índice em [screens.md](screens.md#platform-admin-desktop-1440900-confirmado); spec em [platform-admin.md](../product/platform-admin.md) |
| [brand/](brand/README.md) | Identidade visual (DEC-050): símbolo, nome, versões, ícone do app, favicon e paleta da marca |
| `landing/` | Mocks históricos (`Main.dc.html`, `Celular.dc.html`) e [paleta Coral & Menta aprovada em 16/11/2026](landing/paleta-viva/README.md), com comparação e previews da implementação; spec em [landing.md](../product/landing.md) |
| [presenca/](presenca/README.md) | **Confirmado (05/12/2026, DEC-234):** canvas da confirmação de presença pelo WhatsApp (agenda, compromisso, mensagem, regra e estados) |
| [paleta-app/](paleta-app/README.md) | **Confirmado (16/11/2026):** comparação interativa que originou os tokens v0.10.0 do painel em claro/escuro |
| `tools/` | `build_tokens.py` (gera `tokens.css`), `check_contrast.py` (valida contraste), `check_mocks.py` (valida que os mocks só usam tokens), `build_catalog.py` (gera o catálogo), `render_previews.py` (gera os PNG; `expand_dc.mjs` expande os `<sc-for>`/`<sc-if>` dos mocks interativos), `build_brand.py` (gera os ficheiros da marca) |

## Como ver os mocks

- **Mais rápido:** abra os PNG em `mobile/previews/`. O nome indica a tela (`M-02-Conversa.png`).
- **Código de cada tela:** os `.dc.html` são HTML com CSS inline e quatro marcas do editor de design: `<x-dc>` envolvendo a tela, `<helmet>` com estilos da página, `{{ campo }}` e `<sc-if>` nas poucas telas interativas (M-09 e M-20). Leia o HTML e o CSS como especificação visual; **não copie as marcas do editor** para o produto. O arquivo não roda sozinho no navegador (falta o runtime do editor).
- **Canvas navegável (privado):** [mobile first](https://claude.ai/artifact/D3NALDhxo5n1jZj2fqpdka) e [desktop](https://claude.ai/artifact/6kzR7zL5q9hs2AcvTyYDNf). Só abre para quem o dono compartilhar; não dependa deles. Se o canvas e os arquivos desta pasta divergirem, **vale a pasta**.

## Como implementar uma tela (roteiro para agentes)

1. Leia a linha da tela em [screens.md](screens.md), depois a seção correspondente em [ux-ui.md](../product/ux-ui.md), os requisitos e os cenários de aceite citados.
2. Abra o PNG e o `.dc.html` da tela. Identifique os componentes de [components.md](components.md) e reutilize os que já existirem no código; crie os que faltarem **uma vez**.
3. Use apenas os valores de [tokens.json](tokens.json). Se um valor do mock não estiver lá, não invente: registre a divergência.
4. Implemente todos os estados da tabela de [screens.md](screens.md) e da spec: carregando, vazio, erro, sem permissão, desconectado, reconectando.
5. Aplique as regras que os mocks não mostram: autorização no servidor por clínica, eventos em tempo real que atualizam a tela, conciliação após reconexão e revogação de acesso ([ux-ui.md](../product/ux-ui.md) §6 e [tenant-boundaries.md](../product/tenant-boundaries.md)).
6. Verifique acessibilidade e comportamento: [critérios UX-01 a UX-08](../product/ux-ui.md#10-critérios-de-aceite-de-ux), `<button>`/`<a>`/`<label>` reais, contraste, alvos de toque ≥ 44px, foco visível, navegação por teclado.
7. Cite no PR a ID da tela (M-xx), os requisitos e os cenários cobertos, e liste qualquer divergência do mock.

## Textos e dados

- Os textos dos mocks são o ponto de partida do copy em português. Mensagens de erro, avisos e rótulos de estado já foram escritos de acordo com a spec; ajustes de texto passam pela revisão de produto.
- Nomes, telefones, e-mails, horários e valores são **fictícios**. Não os use em produção nem em dados de teste sem marcar como sintéticos. Nada aqui contém dados reais de pessoas ou clínicas.
- Os modelos de mensagem do WhatsApp (M-12, M-23) são exemplos; os reais dependem do cadastro e aprovação na Meta.

## Desktop

`desktop/` guarda telas anteriores às decisões DEC-039 (mobile first) e DEC-040 (`Main`, Pipeline, Agenda, Estados) e referências recentes (`Entrar` Confirmado; `ConversasDesktopProposta` / `ConversasDesktopPropostaThread` **Confirmado** Paulo 31/10/2026 Opção A — densidade estilo WhatsApp Web com tokens Tredane, implementada no painel). Onde `Main` (exploração antiga de três colunas) divergir dos mocks WA ou de `mobile/`, valem os mocks WA e o mobile.

## Divergências conhecidas entre mocks e especificação

Registradas para que ninguém as copie como se fossem intencionais. Corrija na implementação conforme a coluna da direita.

| Onde | Divergência | Implementar assim |
| --- | --- | --- |
| Chips e botões pequenos (altura visual de 28 a 36px, v0.4.0) | Abaixo dos 44px de área clicável (UX-08) | Mesma aparência, com área clicável ≥ 44px (padding ou pseudo-elemento, como no [catálogo](catalog/index.html)) |
| M-06 Agenda do dia | Não mostra o alternador **Dia / Semana** | Incluir como em M-13 (DEC-040) |
| M-96 Início, M-109 InicioFilaUnica | Composição anterior à direção «Pele e luz» e às DEC-331 e DEC-353 (cartão escuro «precisam de você», cabeçalho antigo) | Seguir as decisões: «Seu dia» com anel e linha do tempo, fila com «Ver todas (N)», boneco ao lado da saudação; referência visual: o canvas da DEC-331 |
| M-110 ConversasListaCalma, M-130 | Mostra o título «Conversas» e a faixa de filtros do cabeçalho antigo; no código o cabeçalho tem o seletor de clínica e o campo de busca | Seguir o código e as decisões; se o título deve voltar, é uma decisão **Em aberto** |
| M-06 Agenda, M-13 Semana (celular) | Lista da semana com setas e «Hoje»; anteriores às DEC-317, DEC-329 e DEC-331 | Dia com o título «Hoje», pontos de navegação e boneco no dia vazio (DEC-333); Semana em grade de três dias |
| M-15 Clínica | O item “WhatsApp” abre M-19 (não conectado) | Abrir M-19, M-23 ou M-24 conforme o estado real da conexão |
| M-09 Entrar | É um mock do comportamento; composição **Confirmada** (Paulo 31/10/2026; no celular o bloco fica no topo desde a DEC-282, 12/12/2026) | A tela real é o Clerk com a identidade do Tredane; layout alinhado ao mock em `.panel-auth` |
| M-01 a M-14 | Mostram a barra de 3 abas (visão do Atendente) | O Responsável vê 4 abas, com **Clínica** (M-15) |
| M-20 | Aba “Salas · 3” abrevia “Salas e equipamentos” | Manter o título completo no cabeçalho e na descrição da aba; o rótulo curto cabe em 360px |
| Fonte | Os mocks pedem Inter e os previews usam a fonte do sistema | Usar **Roboto** (400/500/600), hospedada pelo Tredane ([DEC-073](../product/decisions.md), [ADR-0013](../adr/0013-design-system-components.md)); conferir as quebras de linha com ela, porque a largura do texto muda com a fonte e linhas que cabem nos previews podem quebrar |
| M-01 / M-02 (PR-7) | Lista contínua no lugar de cartões; Assumir em faixa, Agendar em ícone e Encerrar no menu ⋮ com confirmação; um só cabeçalho na conversa | **Proposto**; vale até o responsável do produto revisar. Registrado em [components.md](components.md) |
| M-01 vs M-54 / painel | M-01 ainda mostra lista antiga no canvas | **Confirmado (M-54, Paulo 31/10/2026):** painel usa lista full-bleed + busca branca com contorno (DEC-319; era sunken); M-01 pode ser regenerado depois |
| M-40 vs M-55 / painel | M-40 ainda mostra Resumo/Bloquear no ⋮ | **Confirmado (M-55, Paulo 31/10/2026 Opção A; revisão 04/11/2026; TR-488 Paulo 10/11/2026):** sem Reservar bloco; Resumo só no Contato; Agendar só no cabeçalho; Bloquear e Excluir (owner) no ⋮ / folha após Encerrar, com o mesmo diálogo de confirmação; Contato mantém as entradas |
| M-65 / `desktop/ConversaFocada` | Substitui o cabeçalho de `ConversasControlesMenu` (botão Contato), a textura de `ConversaWhatsappWeb` e o «Ver contato» do ⋮ desktop | **Confirmado** (DEC-161, Paulo 11/11/2026, «Sim, confirma tudo»): implementar como no mock; M-55 continua a folha do ⋮ no celular |
| M-66 a M-70 / `desktop/ConversasUrgenciaFicha` vs painel | O painel ainda mostra a lista sem grupos, os três blocos na conversa nova com janela fechada, Agendar na aba Agenda e o Contato com dois cabeçalhos | **Confirmado** (DEC-162, Paulo 11/11/2026): implementar como nos mocks. A ordem dos chips do M-66 não vale; fica a da DEC-161. Previews PNG por gerar |
| M-71 a M-74 / `desktop/ClinicaServicosTabela` vs painel | O painel ainda mostra «O caminho» com a clínica em uso, telas internas sem título, serviços em 3 linhas, Horário «Sem horário» e o Assistente com a previsão no topo | **Confirmado** (DEC-163, Paulo 11/11/2026): implementar como nos mocks, depois de fechar os quatro pontos Em aberto da decisão. M-60 a M-62 seguem Proposto no que a DEC-163 não cobre. Previews PNG por gerar |
| M-85 a M-88 / painel | Triagem em cartões, faixa de contexto, «Precisa de alguém» em faixa, linha «agora» e progresso da Clínica divergem de M-65, M-66, M-71, M-75 e M-76 | **Confirmado** só o que a [DEC-231](../product/decisions.md) diz (espera em âmbar após 15 min, «Remarcar por ela», livres com uma profissional, grupo «Em dia»); o resto é **Proposto** e não substitui os mocks Confirmados até revisão |
| M-92 e `desktop/AgendaDiaLivres` / Agenda | Faixas recolhíveis por profissional no lugar dos chips do M-76; livres na grade do desktop; «Precisa de você» na coluna lateral | **Confirmado** pela [DEC-235](../product/decisions.md) (05/12/2026): os chips do M-76 ficam como estado recolhido das faixas; sem seleção múltipla. Implementado, menos «aguarda Pix» |
| Hora e data | Fixas (sexta, 30 de outubro) | Sempre no fuso da clínica (DEC-008), nunca em UTC |

## Manutenção

- **Alterou um mock?** Atualize juntos: o `.dc.html`, o PNG (`python3 docs/design/tools/render_previews.py`; requer Node, `npm i -D playwright` e Chromium), a linha em [screens.md](screens.md) e a seção da spec. Antes de commitar rode `check_mocks.py` (só valores de token) e, se mexeu em cor, `check_contrast.py`.
- **Alterou um token?** Edite só `tokens.json`; rode `build_tokens.py`, `check_contrast.py` e `build_catalog.py`; registre em [CHANGELOG.md](CHANGELOG.md). Mudança de valor de token aprovado exige decisão registrada (DEC-041). Não commite PNG que só mudou por serrilhado de fonte; regenere apenas se o desenho mudou.
- **Criou uma tela?** Dê a próxima ID (M-27…), acrescente em `mobile/canvas.json`, em [screens.md](screens.md) e na rastreabilidade de [ux-ui.md](../product/ux-ui.md) §9. Não renumere IDs existentes.
- **Mudou uma decisão ou requisito?** Atualize primeiro o documento de produto, depois o mock afetado; nunca deixe mock e spec com versões concorrentes.
- **Aprovação:** o design system v0.2 foi aprovado (DEC-041) e a v0.3 trocou a cor de ação pela da marca (DEC-050). Os **mocks das telas** continuam **Proposto** até o responsável pelo produto revisá-los. Mudar um token já aprovado exige nova decisão registrada em [decisions.md](../product/decisions.md).

## Marca

**Confirmado (24/10/2026):** no piloto a marca é provisória: azul `primary.base` atual e ícone simples de PWA. Logo e identidade definitivos ficam **Em aberto** e entram trocando valores em `tokens.json`, sem mudar a especificação funcional.
