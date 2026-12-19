# Histórico do design

## 19/12/2026 — Filtros de Clientes num botão «Filtrar» com folha (DEC-386)

- Na lista de Clientes saem as sete etiquetas por baixo da busca; entram o botão «Filtrar clientes» ao lado da busca, a folha com três grupos e a etiqueta do filtro escolhido com ×.
- `mobile/ClientesEtiquetas.dc.html` (M-121, preview refeito) e `desktop/ClientesLista.dc.html`: a busca com o botão «Filtrar clientes» ao lado e «Cliente frequente» escolhido como etiqueta com ×; a busca do M-121 passa a campo branco com contorno (DEC-319). A folha aberta fica só no canvas privado [Filtro de Clientes](https://claude.ai/artifact/KxY5a1qw2ajeBRs5erKThU).
- Captura da ajuda `clientes.png` refeita com a clínica demo; `help/scripts/capturas.mjs` espera pelo botão «Filtrar clientes» em vez de «Com horário», que já não está à vista.

## 18/12/2026 — Ícone do PWA com o T maior e cor por ambiente (DEC-374)

- Símbolo à escala 0,90 no ícone do app, no ícone de toque do iOS e no favicon (antes 0,62 e 0,72); continua dentro do círculo seguro do «maskable».
- Staging com fundo âmbar escuro `#7A4B00` e nome curto «Staging»; produção igual, nome «Tredane».
- `tools/build_app_icons.py` gera os dois conjuntos com a versão no nome (`.v2`); `build_brand.py` deixa de gerar o ícone. Canvas de referência: [Ícone do PWA Tredane](https://claude.ai/artifact/2w96eUEQHcrBTNLGP86rx6).

## 17/12/2026 — Mocks do celular redesenhados a partir do staging (DEC-361)

- `mobile/InicioFilaUnica.dc.html` (M-109): saudação em Fraunces com o boneco, cartão «Seu dia» com anel e linha do tempo («agora»), «Só você resolve» com fila de três linhas e «Ver todas (N)», cartão dos sete dias e a barra Início · Conversas · Agendar (lima) · Agenda · Clientes.
- `mobile/ConversasListaCalma.dc.html` (M-110): cabeçalho com seletor de clínica, busca e avatar; título «Conversas» (DEC-361), campo «Buscar nome ou telefone», filtros de 44 px com contagem e as faixas «Sem responsável» e «Esperam sua resposta».
- `mobile/Agenda.dc.html` (M-06): Dia com o título «Hoje», «ao vivo», seletor Dia | Semana, pontos de navegação e a linha de «agora»; `mobile/Semana.dc.html` (M-13): três dias à vista com a régua dos sete dias e a linha de «agora».
- Folha de trabalho `#FBF9FE` sobre o chão lilás, cartões com e1 e a barra flutuante do celular. Só tokens; `check_mocks.py` e `check_contrast.py` passam; previews M-109, M-110, M-06 e M-13 refeitos. Não redesenhados: M-96 e M-130 (divergências no README).

## 17/12/2026 — Horário da clínica redesenhado (DEC-360)

- `mobile/Horarios.dc.html` (M-17): «Toda semana» em sete linhas sem datas, resumo numa linha, «Feriados e folgas» e «Quem segue este horário» em cartões, aviso «Horário de sábado salvo · Desfazer» (prop `toast`) e a barra Início · Conversas · Agendar · Agenda · Clientes (DEC-334).
- `desktop/Horarios.dc.html`: sai a semana navegável com faixas por pessoa; a semana edita-se na linha, com «Copiar para…» e a barra de salvar que diz que dias mudaram (props `copy` e `dirty`); menu claro com «Agendar» lima primeiro e área ativa violeta cheia (DEC-353).
- `mobile/HorarioEditarDia.dc.html` (M-49): a folha do dia com «Aberta», abre, fecha, uma pausa, «Mesmo horário em» e «Salvar qua e mais 2 dias»; saem as «Faixas de atendimento» e o «Aplicar».
- A primeira vez tem como referência o canvas da DEC-360. Só tokens; `check_mocks.py` passa; previews M-17, M-49 e `desktop/previews/Horarios.png` refeitos.

## 17/12/2026 — Clientes no celular: seletor grande, um só nível (DEC-357)

- Título «Clientes» e seletor de dois segmentos com 48 px no lugar das abas sublinhadas.
- «Em andamento» agrupada por etapa, sem a faixa de etapas; Concluído e Perdido em duas linhas no fim (Proposto).
- «Todas» sem chip «Todas»; filtros com 44 px no celular.
- Sem token novo. Mocks M-112 e M-121 redesenhados no mesmo dia (seletor de dois segmentos com 48 px; M-112 com a lista agrupada e as duas linhas «Encerrados»; M-121 sem chip «Todas»). `check_mocks.py` passa.

## 18/12/2026 — Letra do desktop, tokens v0.21.0 (DEC-380)

- `tokens.json` ganha o bloco `desktop` (a partir de 1024 px com ponteiro fino): legenda 14, pequeno 15, corpo 16, mensagem 17, botão 16, título 18; controles 32/40/48, padrão 44. `build_tokens.py` gera-o em `:root:not([data-density='compact'])`; o Platform Admin fica compacto.
- Os mocks `.dc.html` não mudam: são do celular. `check_contrast.py` (290 pares) e `check_mocks.py` passam.

## 17/12/2026 — Movimento de folha, tokens v0.20.0 (DEC-356)

- `tokens.json` ganha `motion.durationSheetMs` (380) e `motion.easingSheet` (`cubic-bezier(0.32, 0.72, 0, 1)`); `build_tokens.py` gera `--motion-duration-sheet` e `--motion-easing-sheet`. O uso de `slow` passa a ser a saída de uma folha e o passo de um fluxo.
- Só movimento: nenhuma cor, tamanho ou mock muda. `check_contrast.py` (290 pares) e `check_mocks.py` passam.

## 16/12/2026 — Folha de trabalho, tokens v0.19.0 (DEC-351)

- `tokens.json` ganha `color.surface.sheet`: `#FBF9FE` no claro (1,09:1 contra o chão, 1,05:1 contra o cartão) e `#170F27` no escuro, entre o chão e o cartão.
- No painel, o menu e o cabeçalho ficam no chão e o trabalho assenta na folha (desktop: a coluna toda com cantos de 32 px do lado do menu; tablet e celular: a área de conteúdo). Anel `line.border` e `--elevation-e1` na borda.
- Os mocks `.dc.html` não mudam; a referência visual é o canvas citado na DEC. `check_contrast.py` passa (290 pares).

## 15/12/2026 — Acentos da clínica, tokens v0.18.0 (DEC-340)

- `tokens.json` ganha `accents` (Violeta, Índigo, Petróleo, Ameixa) e `accentPairs`. Cada acento muda só `primary.*` e `field.focusBorder`/`focusHalo`, em claro e escuro; `build_tokens.py` gera-os sob `[data-accent="…"]` e o resto dos tokens não muda. Só a página da cliente põe `data-accent`; o painel continua violeta.
- `check_contrast.py` e `src/client/ui/accents.test.ts` recusam um acento a quem falte uma chave ou que fique abaixo de um par que toca `primary` ou o foco do campo (mais ação e texto do acento sobre o chão e o afundado), nos dois temas.
- **Confirmado (DEC-340, revisão aceite pelo Paulo a 15/12/2026, «Aceito os tons»):** no escuro, o `fill` de Índigo, Petróleo e Ameixa passa a `#425DCC`, `#107274` e `#AA3893` (os do canvas, `#3653C9`, `#0F6E70` e `#93307F`, ficavam abaixo de 3:1 contra o cartão `#1B1430`, par «Limite do botão primário» da DEC-164).

## 15/12/2026 — «Para quem é?» com as cápsulas dos dias (DEC-337)

- `cliente/C-49-ServicoParaQuem.html`: o segmentado sobre a calha afundada dá lugar a duas cápsulas brancas com contorno `line.border`, iguais às dos dias no passo da hora; a escolhida fica violeta cheia (`primary.fill`) com `--elevation-e2`.
- No código, os botões usam a classe dos dias (`cw-wchip`); o CSS `cw-seg` sai. O segmentado do painel (ficha do contato, combos) não muda.
- Só tokens; preview C-49 refeito.

## 15/12/2026 — Barra do celular e Clientes com «Em andamento» (DEC-334)

- `mobile/Inicio.dc.html` (M-96), `AcompanharEtapas.dc.html` (M-112) e `ClientesEtiquetas.dc.html` (M-121): a barra passa a Início · Conversas · **Agendar** · Agenda · Clientes, com o «Agendar» em cápsula lima (`accent.fill`, contorno `accent.border`) que nunca fica marcado.
- M-112 é agora a vista «Em andamento» de Clientes: título «Clientes», abas sublinhadas «Em andamento · Todas», uma só lista com quem precisa de você primeiro e a linha âmbar «3 precisam de você · Ver no Início» no lugar do bloco; Clientes marcado na barra. M-121 é a vista «Todas», com as mesmas abas.
- M-96: o atalho de «Esta semana» passa de «Acompanhar» a «Em andamento». A composição do Início continua a do mock (o canvas da DEC-331 é a referência).
- Só tokens; `check_mocks.py` e `check_contrast.py` passam; previews M-96, M-112 e M-121 refeitos.

## 15/12/2026 — Mensagens do WhatsApp no mês (DEC-332)

- Quatro mocks novos na tela do WhatsApp conectado, vindos do canvas «DEC-332 · Mensagens do WhatsApp no mês»: `mobile/WhatsappMensagensMes.dc.html` (M-126), `WhatsappMensagensPerto` (M-127), `WhatsappMensagensAcima` (M-128) e `WhatsappMensagensSemCartao` (M-129, estado **Confirmado** a 15/12/2026, por implementar). Base: M-23, sem a lista de modelos (DEC-208).
- Só tokens: número grande em Fraunces 500 a 34 px (`font.size.jumbo`), barra no afundado `#E6DEF6`, faixas em `warning` (âmbar) e `care` (rosé), botões em cápsula com 44 px de área. `check_mocks.py` passa; previews M-126 a M-129 gerados.
- Por implementar; a especificação está em [ux-ui.md](../product/ux-ui.md) (TEL-09, WhatsApp).

## 14/12/2026 — Acompanhar no celular (DEC-325)

- Abaixo de 1280 px: faixa de etapas em cápsula que rola (`acomp-stage-track`), blocos «N precisam de você» e «Em andamento» em caixas de borda a borda no celular (`acomp-m-list`, DEC-307), linha inteira tocável (`acomp-m-open`) e próximo passo em botão redondo de 44 px (`acomp-m-next`).
- Contato em folha por cima da lista (`acomp-detail--v2`, `acomp-d-*`) e «Mudar etapa» com as cinco opções (`acomp-move-*`). Só tokens; estado premido em tudo o que se toca.
- Mocks: `mobile/AcompanharEtapas.dc.html` (M-112, refeito), `AcompanharContato.dc.html` e `AcompanharMover.dc.html` (novos), vindos do canvas «Acompanhamento no celular»; `check_mocks.py` passa. Captura da ajuda refeita.

## 14/12/2026 — Página do cliente implementada pelos C-37 a C-53 (DEC-321 a DEC-323)

- A página segue os mocks nos passos, títulos e estados: «Para quem é?» em seletor no topo da lista, «Marcar de novo», «Sem custo», rodapé das opções que diz o que falta, pedido com sinal pela equipe do aviso ao «Pedido enviado», próximo horário em destaque e Início vazio com «Repetir», os mais marcados e a morada.
- Novas peças em `clientweb.css` (só tokens): `cw-seg` (trilho afundado com a escolhida em cartão), `cw-deadline` (hora-limite do Pix em âmbar), `cw-card--wait` e `cw-chip-wait` (pedido e sinal à espera), `cw-address`, `cw-again-btn`; todas com estado premido e sem animação em movimento reduzido.
- Painel: a agenda do contato mostra o pedido feito na página (`contact-agenda-item--request`) com «Fechar pedido».
- Não seguido ainda: «Falar com a equipe» no cabeçalho e «Abrir o WhatsApp» (a página não recebe o número da clínica). Os mocks continuam a referência visual.

## 14/12/2026 — C-48 a C-53: melhorias da página do cliente (DEC-322)

- Depois de percorrer a página real em staging, Paulo aceitou quatro melhorias: Início sem horários com «Repetir» e os mais marcados, «Para quem é?» na lista de serviços, rodapé das zonas que diz o que falta e o pedido com sinal pela equipe explicado do início ao fim.
- O pedido à espera no Início (M7 do canvas) ficou em aberto: precisa de guardar o pedido.

## 14/12/2026 — C-37 a C-47: página do cliente na linguagem do painel (DEC-321)

- Paulo trocou os C-28 a C-36 (DEC-268) pelas 11 telas do canvas «Fluxo de agendamento no celular»: Início, quatro passos do agendar (com combos e «Para quem é?» nas zonas), «Falta só o sinal», remarcar num passo, cancelar com e sem sinal e telas de fim.
- Os C-28 a C-36 e os seus previews saíram do repositório; `check_mocks.py` passa.

## 14/12/2026 — Afundado escuro e trilhos com contorno (tokens v0.17.1, DEC-320 (7))

- `colorDark.surface.sunken` #160F26 → #070410; no tema escuro o trilho (`.panel-segmented`) leva contorno interno `line.border`, porque perto do preto a cor sozinha não chega a 1,1:1.
- Direção do novo agendar (DEC-320 (1) a (6)) registada; o canvas é a referência e os mocks do repositório ainda mostram a tela antiga.

## 14/12/2026 — Campos de escrever brancos com contorno (tokens v0.17.0, DEC-319)

- Paulo escolheu o caminho B no quadro «Tema · Campos de texto»: o lilás afundado com texto cinza-violeta cansava a leitura.
- Tokens `color.field` (bg, border, placeholder, focusBorder, focusHalo), claro e escuro, com seis pares novos em `contrastPairs` (162 passam).
- Painel: buscas, caixa de mensagem fora do dock, parâmetros de modelo e pré-visualização do Início passam aos tokens de campo; o afundado fica só nos trilhos. Guarda em `src/client/ui/layers.test.ts`.

## 14/12/2026 — Afundado um degrau abaixo do chão (tokens v0.16.1, DEC-313)

- Defeito reportado pelo Paulo: o campo de busca pousado no fundo da app confundia-se com o fundo. Classe: o afundado (`surface.sunken`, #EEE8FB) media 1,05:1 contra o chão (#F3EEFA), por isso **todo** o afundado que fica direto no chão sumia (no painel, o trilho Dia · Semana da Agenda; no canvas do agendar, a busca de serviço e o seletor Feminino · Masculino).
- `surface.sunken` claro passa a #E6DEF6: 1,14:1 contra o chão (o mesmo degrau do cartão acima do chão) e 1,30:1 contra o cartão. Os 150 pares de contraste passam. O escuro não muda (DEC-284 (vi)) e o afundado escuro continua a 1,03:1 contra o chão escuro: **Em aberto**.
- Guarda: `src/client/ui/layers.test.ts` exige, no claro, afundado < chão < cartão com degrau de pelo menos 1,1:1.
- Os mocks `.dc.html` antigos não foram tocados: neles #EEE8FB serve também de `primary.tint` e de avatar, por isso a troca não pode ser cega.
## 14/12/2026 — «Cliente» em género neutro nos mocks: previews refeitos

- Os textos dos mocks passaram a «o cliente» (#1343); `render_previews.py` refez os 32 PNG afetados (`mobile/`, `desktop/`, `admin/`). Os restantes saíram idênticos.

## 14/12/2026 — Tema escuro: manter a paleta atual com as formas da direção (DEC-284 (vi), opção A)

- Decisão do Paulo: o tema escuro continua com a paleta da DEC-164; não há escuro próprio da «Pele e luz».
- Os 6 mocks `*Escuro` passaram pelas regras de forma (`pele_e_luz.py`), pelo menu lateral de 232 px com as cores escuras (`menu_claro.py` escolhe a paleta pelo nome do ficheiro) e, no celular, pela borda a borda da DEC-307. Previews refeitos.
- `pele_e_luz.py` corrigido em duas classes: uma ligação ou um botão com duas ou mais linhas em blocos é cartão de 20 px, não cápsula (corrigidos também `InicioFilaPrevia` e `ConversaFocada`); células iguais numa linha (as casas do código) são campos, não botões. `borda_a_borda_medir.mjs` aceita caminho relativo e mede também os `*Escuro`.

## 14/12/2026 — Desktop e admin em «Pele e luz», menu claro nos mocks do desktop

- `tools/pele_e_luz.py` passa a cobrir também `admin/` (31 ficheiros do admin e do desktop alterados: títulos em Fraunces, cartões de 20 px com e1, botões em cápsula).
- `tools/menu_claro.py` troca o menu escuro de ícones (72, 76 ou 84 px) pelo menu lateral claro de 232 px da DEC-284: clínica e «Ao vivo» no topo, itens com ícone e nome, o atual em branco com e1, «N precisa de você» no fundo. 22 mocks do desktop; nos que usavam uma grelha de 84 ou 76 px a primeira coluna passou a 232 px. Idempotente.
- Cores antigas (verde-azulado e cinzas quentes) do desktop e da presença trocadas pelos tokens; tamanhos de letra e raios fora da escala corrigidos. `check_mocks.py` passa a ler `desktop/` e `presenca/`; ficam fora só da cor os mocks que reproduzem o WhatsApp e `AgendaColunaContexto`.
- Os scripts da passagem anterior (`pele_e_luz.py`, `borda_a_borda_medir.mjs`, `borda_a_borda.py`, `shot_cliente.mjs`) entram no repositório; `render_previews.py` refaz também os previews da página do cliente. Previews refeitos.
- Fica por fazer: composição do miolo das telas, `landing/` e `*Escuro` (tema escuro **Em aberto**).

## 14/12/2026 — Mocks passados para «Pele e luz» (DEC-284) e previews refeitos

- Os `.dc.html` de `mobile/`, `desktop/` e `presenca/` (sem os `*Escuro`) e os `cliente/C-*.html` passaram por regras aplicadas a cada bloco de estilo: Inter → Roboto, com Roboto e Fraunces no `<link>`; título e número grande (20 px ou mais, ou o `h1` de 18 px, a 600/700) em Fraunces 500; botão com canto de 6 a 12 px em cápsula, e o botão de várias linhas (ex.: quadros da triagem) com 20 px; cartão branco com canto de 10 a 16 px a 20 px com `--elevation-e1` (campos ficam); painel tingido a 20 px; sombras antigas trocadas por e1, e2 ou e3; balão enviado em violeta cheio com texto branco (DEC-312) e balão recebido com e1.
- No celular, a superfície de largura inteira fora de folhas e diálogos vai de borda a borda, sem canto, sombra nem bordas laterais, com o texto no gutter de 16 px (DEC-307). A largura foi medida no navegador; ladrilhos lado a lado continuam cartões.
- `tools/render_previews.py` passa a levar o `<link>` das fontes do helmet e `tools/shot.mjs` espera pelas fontes: os previews mostram Roboto e Fraunces em vez da fonte do sistema. Todos os previews refeitos.
- Fica por fazer: a composição das telas (o desktop ainda tem o menu escuro de 84 px), `admin/`, `landing/` e os mocks `*Escuro` (tema escuro da direção **Em aberto**). `check_mocks.py` limpo.

## 14/12/2026 — Abertura animada e Agenda do dia focada no celular (DEC-316, Confirmado)

- Referência visual: canvas privado [Abertura animada e Agenda do dia focada](https://claude.ai/artifact/CsqLDDNsdY8gBS2nHvY93x). Os mocks `.dc.html` de `mobile/` não foram redesenhados.
- Nenhum token novo. A abertura pintada antes do JavaScript (`src/client/ui/bootSplashHtml.ts`) repete localmente os valores de `surface.app`, `text.primary`, `text.secondary` e `primary.*` dos dois temas, porque corre antes do CSS do painel; mudar esses tokens pede mudar também esse ficheiro.
- O gesto do boneco reusa `src/client/ui/boneco.css` (acenar, pular, confluir, festejar); nenhuma animação nova no boneco.

## 14/12/2026 — Início compacto, Agenda do dia mais limpa e toque sem espera (DEC-315, Confirmado)

- Referência visual: canvas privado [Início e Agenda — nova proposta](https://claude.ai/artifact/8naL3cJ9fxP5vT33BjkTcX) (três pranchas de 390×844). Os mocks `.dc.html` de `mobile/` não foram redesenhados: continuam a seguir a direção na cor e na forma, não na composição.
- Nenhum token novo. Movimento: a troca de aba usa `--motion-duration-fast` em CSS, sem View Transition; sai a cascata `pl-rise` dos cartões do Início.

## 14/12/2026 — Previews PNG refeitos com o chão #F3EEFA

- `tools/render_previews.py` regerou os previews de `mobile/`, `desktop/` e `admin/` (153 PNG); os 32 de `cliente/previews/` foram tirados dos `cliente/C-*.html` no mesmo formato (390×844, só a janela). Muda só o fundo; os mocks continuam por redesenhar na direção «Pele e luz» (DEC-284) e os balões enviados dos mocks ainda não são os violeta da DEC-312.

## 14/12/2026 — Tokens v0.16.0: quatro camadas, balões violeta e Dia que desliza (DEC-312 a DEC-314, Confirmados)

- `surface.app` passa de #FAF8FD a #F3EEFA e a `elevation.e1` fica mais visível (DEC-313). Os `.dc.html` e os `cliente/C-*.html` que pintavam o fundo com #FAF8FD passam a #F3EEFA para o `check_mocks.py` continuar limpo; os previews PNG não foram refeitos. Catálogo regerado.
- Uso da e2 alargado ao escolhido ou próximo num cartão (conversa aberta na lista, «Próxima» da agenda); item ativo do menu e segmento escolhido brancos com e1; busca e trilhos dos seletores afundados (`surface.sunken` + marca interna).
- O balão enviado na conversa usa `primary.fill` com texto `primary.onFill` (DEC-312). Nenhum token novo.
- Referência visual: canvases privados [Superfícies com profundidade…](https://claude.ai/artifact/4bd32Q2aF4PWaoq8XrNq8U) e [Cor dos nossos balões](https://claude.ai/artifact/1WbVPLdzcUeJwKyvPC2QMm).

## 13/12/2026 — DEC-304 Confirmada e implementada (M-123 a M-125)

- Paulo confirmou a direção (B). O painel segue os três mocks: compositor numa conversa encerrada dentro das 24 h, «Avisar sobre um horário» fora delas e a folha «Avisar sobre este horário» na agenda do contato (`ContactAgendaSheet.tsx`, `InboxThread.tsx`). Os mocks não mudam: o botão «Abrir agenda» da prévia é agora uma resposta rápida (o link sai depois do toque), com o mesmo aspeto.
- A entrada pelo compromisso (TEL-06) fica por fazer.

## 13/12/2026 — M-123 a M-125: avisar o cliente sobre um horário (**Proposto**, DEC-304)

- Mocks novos: `mobile/AvisarHorarioFolha` (M-123, interativo: troca o motivo), `mobile/ConversaEncerradaFora` (M-124) e `mobile/ConversaEncerradaDentro` (M-125). Entradas em `mobile/canvas.json` e previews PNG; linhas em [screens.md](screens.md) e nota Proposta em [ux-ui.md](../product/ux-ui.md) TEL-01.
- O botão do WhatsApp na pré-visualização da mensagem usa `#2563A8` da paleta das pessoas, já aceite pelo `check_mocks.py`; nenhum token novo.
- Nada implementado: o painel continua como a DEC-208 descreve até o Paulo decidir.

## 12/12/2026 — Página do cliente: o boneco de «Cancelar marcação?» deixa de ficar cinzento no escuro (DEC-290)

- O invólucro `.cw-figure-soft` punha `opacity: 0.8` no boneco. No tema escuro o fundo passava pelo selo e o disco rosé ficava cinza-malva, contra a DEC-290 (selo claro igual nos dois temas). A classe sai; no tema claro o boneco fica a 100% em vez de 80%. O mock C-08 já não tinha a transparência e não muda.
- `src/client/ui/boneco-selo.test.ts` lê cada `<Boneco` do cliente e recusa opacidade, filtro ou mistura no invólucro mais próximo e no próprio boneco. Limite: um antepassado mais acima não é visto.

## 12/12/2026 — Boneco com disco claro no tema escuro (**Confirmado**, DEC-290)

- `build_tokens.py` passa a gerar a «ilha clara» `[data-theme="light"]:not(:root)`: repõe os valores claros das cores e sombras que o tema escuro troca, para um elemento que deve ficar sempre claro. Nenhum valor de token mudou (continua a v0.15.0).
- `Boneco` com disco leva `data-theme="light"`: no escuro deixa de parecer um fantasma e fica igual ao do tema claro. Opções no canvas privado [Boneco no tema escuro](https://claude.ai/artifact/19sr6vuz5oYBGYCTp4tWKx).

## 12/12/2026 — Platform Admin: sai a sombra do interpretador do PA-07

- `admin/QualidadeIA` (PA-07) perde o cartão «Sombra do interpretador (H1)». A sombra saiu do servidor com a DEC-202 (#904), e o cartão pedia uma rota que já não existe. Ficam as métricas e as amostras. Preview refeito.

## 12/12/2026 — Perfil do contato onde a equipe decide (**Proposto**, DEC-281)

- Mocks alterados: `mobile/Conversa` (M-02) e `desktop/ConversaFocada` ganham a linha do perfil por baixo do nome; `mobile/AgendaHorarioFolha` (M-102) ganha o bloco Histórico; `desktop/ClientesLista` ganha o filtro por etiqueta, o resumo e as linhas com gasto.
- Mocks novos: `mobile/ClientesEtiquetas` (M-121), `mobile/InicioPerfilProposta` (M-122), `desktop/AgendaHorarioPainel` e `desktop/InicioPerfilProposta`. Entradas nos dois `canvas.json`, previews novos; `check_mocks.py` verde.
- O M-102 tinha um `</div>` a mais que fechava a tela antes dos botões (o preview saía com 988 px de altura e os botões fora da folha); corrigido.
- Nenhum mock dá ao perfil um efeito automático: não há botão nem texto que ligue a etiqueta a sinal, bloqueio, mensagem ou IA. Nenhum mock da página web do cliente mudou.

## 12/12/2026 — Tokens v0.15.0: direção «Pele e luz» implementada (**Confirmado**, DEC-284)

- **Cor (tema claro):** fundo `#FAF8FD`, rebaixado e seleção em lilás `#EEE8FB`, texto secundário `#5E5168`, linhas `#E9E2F3`, sálvia `#DDF1E8` / `#17604A` no sucesso e na assistente, âmbar `#FFF1D6` / `#7A4B00` no aviso e na atenção; grupo novo `care` (rosé `#F9E1E8`, borda `#F0CBD6`, texto `#8C2F52`). Tema escuro sem mudança (**Em aberto**).
- **Forma e sombra:** raios 8 / 12 / 16 / 20; três elevações tingidas de violeta; o cartão em repouso leva `e1` além da borda (revê a DEC-272 nesse ponto).
- **Tipografia:** `font.familyDisplay` (Fraunces 500, servida pelo Tredane) e dois tamanhos novos, `jumbo` (34) e `figure` (44), só para saudação, título de tela e número grande.
- **Boneco:** `tools/boneco.py` gera o SVG animado dos dez gestos para o painel, a página do cliente e a landing.
- `check_contrast.py`: 150 pares passam (cinco novos do rosé e dos tons de superfície). Mocks e previews **não** redesenhados; ver o [README](README.md).

## 12/12/2026 — Direção visual «Pele e luz» registada (**Proposto**, DEC-284)

- Registo da proposta em [decisions.md](../product/decisions.md) (DEC-284). A direção só existe no canvas privado «Painel Tredane no celular: revisão de UI/UX»; nenhum token, mock ou preview deste diretório mudou.
- Até haver decisão, os mocks continuam só com valores de `tokens.json`.

## 12/12/2026 — M-09 `Entrar`: passo do código sem botão e bloco no topo (**Confirmado**, DEC-282)

- `mobile/Entrar` redesenhado a partir do canvas «Telas de sign-in OTP»: bloco no topo com o logotipo à esquerda, texto do cartão à esquerda, «Passo N de 2» em duas barras, passo do código «Digite o código» sem botão «Entrar», reenvio como botão que conta o tempo e «Código confirmado» no mesmo cartão. O tweak `inicio` passa de sete para dez estados (novos: e-mail sem convite, conferindo e muitas tentativas).
- `mobile/EntrarEscuro` (M-93), `desktop/Entrar` e `desktop/EntrarEscuro` acompanham; no desktop o bloco continua centrado na tela. Previews dos quatro regenerados; `check_mocks.py` e `check_contrast.py` verdes.
- No painel: `ClerkLogin`, `OtpField` (prop `tone`) e `.panel-auth--form` em `panel.css`. Com muitas tentativas o reenvio continua à vista (**Confirmado**, Paulo 12/12/2026; o quadro do canvas foi atualizado).

## 11/12/2026 — DEC-274 implementada no painel (**Confirmado**)

- `InboxThread.tsx` e `ContactAgendaSheet.tsx` seguem M-114 a M-118: Agendar com texto no celular (também encerrada), faixa «Próximo» ou «Sem horários marcados · Marcar», agenda do contato em folha, enviar «Abrir agenda» com propósito e horário, cancelar com «Avisar {nome} pelo WhatsApp». O aviso de troca de mãos aparece tracejado (`.inbox-msg-bubble--notice`). Diferenças: «Horários anteriores (N)» ainda não está na folha; com sinal pago a folha leva a «Abrir compromisso» em vez de mostrar a regra do mock. CSS só com tokens (`check_css_vars.py` verde); mocks sem mudança.
- Depois do teste em staging: sem horários marcados, «Enviar «Abrir agenda»» não mostra Remarcar nem Cancelar (saiu o estilo `[data-disabled]` do segmento); «Assumir mesmo assim» só acompanha o aviso «X assumiu esta conversa antes de você»; a prévia da lista prefixa pelo autor da mensagem.
- Se os horários do contato não carregam, a faixa diz «A agenda não carregou · Ver» e a folha mostra o erro com «Tentar de novo» (`.contact-agenda-error`), em vez de «Sem horários marcados».
- A faixa «Próximo», a agenda do contato e a ficha do contato releem os horários quando a agenda muda em qualquer sítio (antes a ficha ficava com o horário cancelado na conversa).

## 11/12/2026 — M-114 a M-119: agenda do contato na conversa e aviso de transferência (**Proposto**, DEC-274)

- Seis mocks novos em `mobile/` (390×844): `ConversaAgendaContato`, `AgendaContatoFolha`, `EnviarAbrirAgenda`, `CancelarHorarioEquipe`, `AssumirDevolverAviso` e `AvisoTransferenciaContato`, exportados do canvas «Conversa assumida: telas melhoradas (v2)». Entradas no `canvas.json`, previews novos; `check_mocks.py` verde. Nenhum mock existente mudou.

## 11/12/2026 — Tokens v0.14.0: acabamento do painel (**Confirmado**, DEC-272)

- Camadas com nome (`--layer-base`, `fixed`, `overlay`, `dialog`, `toast`) e regras de uso de elevação, camada e movimento em `tokens.json`; `build_tokens.py` gera `--layer-*`.
- Tema claro: `surface.app` `#FBF9FF` → `#F3EEFB` e `surface.sunken` `#F0E9FF` → `#EBE3FB` (três planos: cartão, área, rebaixado). Escuro sem mudança. `check_contrast.py`: 140 pares verdes.
- Mocks `.dc.html` e `cliente/*.html` passados às cores novas; catálogo e previews regenerados; `check_mocks.py` verde.
- Seis estados em botões e chips, aviso com **Desfazer** (`UndoToast`), carregando dentro de folha (`InlineLoading`) e cinco pontos de quebra (480, 768, 1024, 1280, 1440), com guardas em `finish.test.ts`.

## 11/12/2026 — PA-29 e PA-30: mês aberto e infra «não medido» (**Proposto**, DEC-269)

- Novos `admin/CustosMesAberto` e `admin/ClinicaCustosMesAberto` (1440×900): dezembro aberto, infra à espera da fatura, sobra e comparação com a premissa adiadas. Previews em `admin/previews/`; `check_mocks.py` verde.

## 11/12/2026 — PA-28: diálogo «Mudar um valor» (**Proposto**, DEC-269)

- Novo `admin/DialogoMudarValor` (1440×900) sobre a PA-25: valor, novo valor com o de hoje, data de início, fonte e simulação com o uso de novembro. Preview em `admin/previews/`; `check_mocks.py` verde.

## 11/12/2026 — PA-27: diálogo «Novo preço» (**Proposto**, DEC-269)

- Novo `admin/DialogoNovoPreco` (1440×900) sobre a PA-25: data de início, quatro preços do modelo, fonte e simulação com o uso de novembro. Preview em `admin/previews/`; `check_mocks.py` verde.

## 11/12/2026 — PA-26: diálogo «Lançar fatura» (**Proposto**, DEC-269)

- Novo `admin/DialogoLancarFatura` (1440×900) sobre a PA-25: mês, valor em dólar, referência, câmbio e valor em reais. Preview em `admin/previews/`; `check_mocks.py` verde.

## 10/12/2026 — PA-25: Preços e câmbio (**Proposto**, DEC-269)

- Novo `admin/PrecosCambio` (1440×900): valores em vigor, modelos de IA com um «Sem preço», faturas da Cloudflare e histórico. Preview em `admin/previews/`; `check_mocks.py` verde.

## 10/12/2026 — PA-24: diálogo «Lançar tempo» (**Proposto**, DEC-269)

- Novo `admin/DialogoLancarTempo` (1440×900) sobre a PA-23: dia, minutos, tipo, nota opcional e custo do lançamento. Preview em `admin/previews/`; `check_mocks.py` verde.

## 10/12/2026 — PA-22 e PA-23: custos por clínica na Platform Admin (**Proposto**, DEC-269)

- Dois mocks novos em `admin/` (1440×900): `Custos` (PA-22, todas as clínicas no mês, com medido e premissa do estudo por plano) e `ClinicaCustos` (PA-23, aba Custos do detalhe, linha a linha, últimos seis meses e tempo lançado). Só estes dois mostram o item «Custos» no menu e a aba Custos. Valores fictícios. Previews em `admin/previews/`; `check_mocks.py` verde.

## 10/12/2026 — M-109 a M-112 e três telas largas: fila única, busca única, lista calma e Acompanhar (**Proposto**, DEC-271)

- Quatro mocks novos em `mobile/` (390×844): `InicioFilaUnica` (M-109), `ConversasListaCalma` (M-110), `BuscaCliente` (M-111) e `AcompanharEtapas` (M-112). Três em `desktop/` (1440×900): `InicioFilaPrevia`, `BuscaComandos` e `AcompanharArrastar`. Exportados do canvas «Tredane: análise e propostas de UI/UX»; no repositório, o Acompanhar e a lista seguem a DEC-228 (sem «Horário proposto») e a DEC-259 (etapas neutras). Entradas nos dois `canvas.json`; previews novos; `check_mocks.py` verde (os três desktop conferidos com as mesmas regras). Nenhum mock existente mudou.

## 10/12/2026 — C-28 a C-36: página web do cliente, segunda proposta de agenda, agendar, remarcar e cancelar (**Proposto**, DEC-268)

- Nove mocks novos em `cliente/` (390×844), exportados do canvas «Telas do cliente: agenda, agendar, remarcar e cancelar»: Início, agendar em três passos (serviço, zonas, quando, confirmar), Feito com sinal, Remarcar, Cancelar sem sinal e com sinal pago. Previews em `cliente/previews/`; `check_mocks.py` verde. C-01 a C-27 ficam como estão.

## 09/12/2026 — PA-01: clínica ativa com WhatsApp por ligar entra na fila (**Confirmado**, DEC-258)

- `admin/VisaoGeral` (PA-01): nova linha «Studio Bem Viver · WhatsApp por ligar há 21 dias» na categoria Configuração, depois de tudo o resto; contadores 6 / Configuração 2; altura 950. Preview regenerado; `check_mocks.py` verde.

## 09/12/2026 — `desktop/AgendaDiaPorSala` e `desktop/AgendaSemanaGrade`: Agenda com profundidade (**Confirmado**, DEC-249)

- Novo `desktop/AgendaDiaPorSala`, vindo do canvas «[Agenda semanal — mais profundidade](https://claude.ai/artifact/E1CBkQJEBbuTuwxUuaq6Ej)» (privado) e passado ao tema claro com valores de `tokens.json`: uma coluna por sala com uma só profissional, blocos na cor da sala, livres a atravessar as colunas e «Próxima».
- `desktop/AgendaSemanaGrade`: blocos com contorno de 1 px, cantos de 12 px e elevação E1 no lugar da margem colorida; resumo da semana (Marcações, Ocupação, Livre daqui para a frente, Precisa de você) por cima da grade. Previews destes dois regenerados; os outros não mudaram.
- Implementado no painel no mesmo dia, sem mudança na API.

## 09/12/2026 — Platform Admin: PA-01, PA-02 e PA-04 revistos, PA-20 novo (**Confirmado**, DEC-247)

- `admin/VisaoGeral` (PA-01): fila «Precisa de ação» por gravidade com uma ação por linha e filtros Saúde, Suporte e Configuração; clínicas por estado com barra; atividade recente com Ator e Resultado.
- `admin/Clinicas` (PA-02): coluna Saúde com o primeiro motivo, filtro «Com problemas», quem tem problemas primeiro, busca por nome ou id.
- `admin/ClinicaDetalhe` (PA-04): alerta de saúde comum às abas, ponto na aba Saúde, «Pedir suporte» em destaque, «Excluir» no menu «Mais ações», id copiável.
- Novo `admin/AdminCelular` (PA-20, 390×844): barra de cima com marca, ambiente e busca; cinco áreas fixas em baixo.
- Menu dos três: selo de ambiente (Staging, Local; nunca em produção) e «Ir para clínica» (⌘K). Só valores de `tokens.json` (`check_mocks.py` verde); previews regenerados. Origem: canvas «[Admin do Tredane — UI/UX](https://claude.ai/artifact/Gzcdy5Jkq6n37CZSBurQFE)» (privado).

## 05/12/2026 — M-101 a M-103 e `desktop/AgendaSemanaGrade`: Agenda no celular e semana (**Confirmado**, DEC-250)

- Novos `mobile/AgendaDiaPrecisaDeVoce` (M-101, interativo), `mobile/AgendaHorarioFolha` (M-102), `mobile/AgendaSemanaLinhas` (M-103) e `desktop/AgendaSemanaGrade`, vindos do canvas «Agenda — melhorias de UI/UX». Só valores de `tokens.json` e da paleta das pessoas (`check_mocks.py` verde; o âmbar da faixa passou a `warning.tint` e `warning.border`). Previews em `mobile/previews/M-101` a `M-103` e `desktop/previews/AgendaSemanaGrade.png`; os outros previews não foram regenerados.
- A grade da semana do desktop foi revista no mesmo dia a pedido de Paulo («this seems too cramped»): hora com 72 px, etiqueta de presença numa linha e a hora de «agora» na coluna das horas.
- M-57 `AgendaSemanaCartoes` e `desktop/AgendaSemana` ficam substituídos. Em M-102, «Trocar de sala» e o preço do canvas saíram do mock: não fazem parte da decisão.
- Implementado no painel no mesmo dia, sem mudança na API.

## 05/12/2026 — M-96 a M-100 e `desktop/Inicio`: Início, painel do dia (tela inicial e mocks **Confirmados**, DEC-240)

- **Mocks Confirmados (Paulo, 05/12/2026 — «Confirm the three Proposto points»):** o conteúdo de M-96 a M-100 e `desktop/Inicio`; sem WhatsApp, «Assistente hoje» e «Esta semana» escondidos e a agenda vazia com «A agenda já aceita marcações feitas pela equipe.»; a Atendente vê o Início normal com a clínica a configurar.
- **Tempo real da configuração Confirmado (Paulo, 05/12/2026 — «Confirm events for clinic settings»):** o Início relê com os eventos `config.*`, `whatsapp.channel_updated` e `pix.*`; sem alteração nos mocks.
- **Renumeração:** estes mocks eram M-93 a M-97 e a decisão era DEC-238 no PR #1083; passaram a M-96 a M-100 e DEC-239 porque `main` já usava M-93 a M-95 (tema escuro e carregando, TEL-08) e a DEC-238 (tipografia por papel), e em 06/12/2026 a DEC-240 porque a DEC-239 ficou com «o modelo só conversa» (PR #1088); todas entraram antes em `main`.
- Novos `mobile/Inicio` (M-96, 390×1352), `mobile/InicioTudoEmDia` (M-97) e `desktop/Inicio`, vindos do canvas «Tredane — Início (dashboard)»: «Precisa de você», Hoje na agenda, Assistente hoje e Esta semana. Só valores de `tokens.json` (`check_mocks.py` verde).
- DEC-240 (Paulo, 05/12/2026): o Início é a tela inicial do painel e a primeira aba; no celular a Clínica passa a um ícone no cabeçalho do Início. A Atendente vê o mesmo Início, sem «A clínica».
- Nova TEL-14 em `ux-ui.md`, com a origem de cada número: seis já chegam ao painel, quatro pedem uma consulta nova e dois («passadas à equipe», «o que mais perguntaram») não têm registro e saíram dos mocks (DEC-240). A profissional não tem Início e continua a abrir na Agenda (DEC-240). Não implementado.
- Novos `mobile/InicioCarregando` (M-98) e `mobile/InicioErro` (M-99): esqueletos, erro por bloco com **Tentar de novo** e faixa «Reconectando…»; sem permissão e acesso revogado ficam descritos na TEL-14 (M-08). 
- Novo `mobile/InicioClinicaAConfigurar` (M-100): com a clínica a configurar, o cartão de progresso do M-88 fica no lugar de «Precisa de você» (DEC-240, Paulo, 05/12/2026).

## 05/12/2026 — Tokens v0.13.0: tipografia por papel e movimento (**Confirmado**, DEC-238)

- `font.size`: `caption` 11 → 12, `headline` 18 → 20, `display` 22 → 24; novo `message` (15) para o balão da conversa. `font.lineHeight` ganha um valor por papel e `font.letterSpacing` os valores `label`, `headline`, `display` e `hero`. `motion` ganha `durationFastMs` (120), `durationBaseMs` (220), `durationSlowMs` (280) e `easingStandard`. `build_tokens.py` passa a gerar `--line-height-<papel>`, `--letter-spacing-*` e `--motion-*`.
- Painel (`panel.css`): cada regra com tamanho de token recebe a entrelinha do mesmo papel (375 regras, por script; as que já tinham entrelinha ficaram como estavam); títulos com espaçamento negativo; 13 rótulos em caixa alta unificados em `caption`, peso médio e `letter-spacing-label`; balão da conversa em `message`; nome lido da lista em peso médio. Transições de tela em `navTransition.ts` (View Transitions API).
- Mocks atualizados à nova escala (`mobile/`, `desktop/`, `admin/`, `cliente/`, `presenca/`; 165 arquivos, por script): 11 → 12, 18 → 20, 22 → 24 px, entrelinha do papel em cada texto, espaçamento negativo nos títulos e rótulos em caixa alta em 12 px, peso médio e 0,06em. `check_mocks.py` volta a aceitar só a escala de `tokens.json`. Previews regenerados (`render_previews.py`; os da `cliente/` por captura direta a 390×844). `marketing/` e `landing/` não mudaram: não são telas do produto. Origem: canvas «[Tredane — tipografia e transições](https://claude.ai/artifact/WXwCL8nhWnqgsn5cWp5ZAj)» (privado).

## 05/12/2026 — M-09 `Entrar`: e-mail e código redesenhados (**Confirmado**, DEC-237)

- `mobile/Entrar` refeito a partir do canvas «Entrar e código — Tredane»: «Enviar código», lead «sem senha», campo de 44 px e primário de 48 px, e-mail inteiro com «Trocar», seis casas 3 + 3 sobre um único campo, um só lugar para ajuda, erro e reenvio, contagem do reenvio e «Código confirmado». O tweak `inicio` mostra os sete estados; no protótipo `000000` é código incorreto e `999999` é expirado. Só valores de `tokens.json` (`check_mocks.py` verde). Preview `mobile/previews/M-09-Entrar.png` (passo de e-mail).
- `tools/expand_dc.mjs` passa a resolver `../brand/…` nos mocks expandidos: o preview do M-09 saía sem o logotipo. Os outros previews não foram regenerados.
- Implementado no painel no mesmo dia: o `/entrar` passa a formulário próprio sobre o Clerk (`ClerkLogin` + `useSignIn`, sem `<SignIn />`), com `OtpField` também no cadastro e no login sintético. `desktop/Entrar` não mudou.

## 05/12/2026 — M-92 e `desktop/AgendaDiaLivres`: melhorias da Agenda (**Confirmado**, DEC-235)

- Novos `mobile/AgendaFaixasProfissional` (M-92, interativo) e `desktop/AgendaDiaLivres`, vindos do canvas «Agenda — melhorias»: faixas recolhíveis por profissional como filtro no celular; livres na grade e «Precisa de você» abaixo do mês na coluna lateral do desktop. Só valores de `tokens.json` e da paleta das pessoas (`check_mocks.py` verde). Previews em `mobile/previews/M-92-…` e `desktop/previews/AgendaDiaLivres.png`.
- DEC-235 (Paulo, 05/12/2026): faixas recolhíveis, livres na grade a partir de agora, mês + «Precisa de você» e uma profissional de cada vez. Implementado no painel no mesmo dia.
- DEC-236 (Paulo, 05/12/2026): Pix pendente em «Precisa de você» (aguarda Pix, vence às, Abrir conversa), nota «Pix pendente às HH:MM» no livre (celular e grade) e aviso no Agendar com Marcar mesmo assim / Escolher outro; sem reserva. Implementado no mesmo dia; a resposta da Agenda passa a trazer `pendingPix` (sem valor).

## 05/12/2026 — Recebimento: escolha do provedor Pix (**Proposto**, DEC-233)

- Novos M-89 `RecebimentoEscolherProvedor` (Woovi ou Mercado Pago, com o e-mail da clínica), M-90 `RecebimentoMercadoPago` (conta conectada, prazo só 30 min) e M-91 `RecebimentoTrocarProvedor` (o que muda ao trocar), com previews. Só tokens existentes; `check_mocks.py` verde. O M-33 não foi redesenhado: ganha **Trocar de provedor** na implementação.

## 05/12/2026 — C-14 a C-21: melhorias de UI/UX da página web do cliente (DEC-232 **Confirmado** em parte, resto **Proposto**)

- Novos `cliente/C-14` a `C-21`, vindos do canvas «Tredane cliente — melhorias de UI/UX»: início com a próxima marcação em destaque, horário com resumo, horário ocupado, revisão com o sinal em passos, «Falta só o sinal», remarcar num passo, pedir cancelamento à equipe e detalhes da marcação. Só valores de `tokens.json` (`check_mocks.py` verde). Previews PNG em `cliente/previews/`.
- Confirmado pela DEC-232: toque na hora leva à revisão, remarcar num só passo, cancelar com sinal continua pedido à equipe, «Pôr no calendário», Detalhes e «Falta só o sinal». Implementado na página no mesmo dia, menos o que a página não recebe (valor do sinal, quanto falta pagar, hora-limite do Pix, endereço em texto).

## 05/12/2026 — M-85 a M-88: melhorias de UI/UX do painel no celular (DEC-231 **Confirmado** em parte, resto **Proposto**)

- Novos `mobile/ConversasTriagem`, `ConversaContexto`, `AgendaLinhaDoDia` e `ClinicaProgresso`, vindos do canvas «Tredane painel — melhorias de UI/UX». Só valores de `tokens.json` (`check_mocks.py` verde). Previews PNG em `mobile/previews/M-85` a `M-88`.
- Confirmado pela DEC-231: espera em âmbar a partir de 15 min no horário aberto, «Remarcar por ela» no compositor, livres só com uma profissional escolhida e grupo «Em dia». O resto dos mocks espera revisão.

## 27/11/2026 — Mocks de marketing «Lia» (**Proposto**, Paulo)

- Novo `marketing/lia-agendamento/`: nove ecrãs (bloqueio com notificações, notificação expandida, agenda celular e desktop, conversas celular e desktop, conversa celular e desktop, WhatsApp) em PNG, HTML estático e fonte do canvas. Dados fictícios (Maison Lótus). Não altera tokens nem telas do produto.

## 25/11/2026 — Token `font.size.hero` (28 px) (**Proposto**, DEC-227)

- Título do cabeçalho dos passos da página web do cliente (C-04, C-07, C-13); `--font-size-hero` em `tokens.css`. Cabeçalho relaxado, «encerrado» e fila neutra: ver DEC-227, revisão 25/11/2026.

## 23/11/2026 — Marca em violeta e lima: logo e favicon (**Confirmado**, Paulo)

- `brand/svg/*-cor.svg`: traço `#5C32C9`, ponto e nome `#211339`. `*-escuro.svg`: traço `#CBB8FF`, ponto `#D5FF55`, nome `#F1ECFA`. Ícone do app e favicon: placa `#211339`, símbolo `#F1ECFA`, ponto `#D5FF55`. `mono-*` iguais. Desenho e proporções iguais.
- PNG do ícone (1024, 512, 192, 32), `favicon.ico` e o ícone de fundo branco regenerados; `tools/build_brand.py` com as constantes novas. Copiados para `public/` (favicon, ícones do PWA) e `site/public/`.
- `BrandMark` troca de versão com o tema (símbolo `escuro` sobre a placa escura do menu); sem isso o símbolo violeta mal se lia no tema escuro. Avatares de contato, tom 4: de `ai.tint` para `person.avatar` (pessoas não usam a cor da IA).
- `index.html`: `theme-color` escuro de `#182628` para `#1B1430` (cartão escuro v0.12.0).

## 23/11/2026 — Tokens v0.12.0: paleta violeta e lima (**Confirmado**, Paulo «Sim, implementa»)

- Alinha o painel à landing (#1036). Superfícies `#FBF9FF`/`#F0E9FF`, texto `#211339`, primário violeta `#4C259E` (escuro `#7650E0` de preenchimento), navegação `#211339`/`#0E0818`.
- **Agendar** passa de coral a lima `#D5FF55` com texto `#211339`; tokens novos `accent.pressed` e `accent.border` (contorno, porque o lima mede 1,15:1 contra o cartão claro).
- **IA** passa a petróleo; tokens novos `person.avatar` e `person.ink` (areia) para pessoas, que usavam a cor da IA.
- Etapas: atendimento segue o primário; agendado e concluído ganham tons novos (agendado separa-se do atendimento: ΔE 2,7 → 7,9).
- 140 pares de contraste passam; os mocks `.dc.html` migrados com um mapa antigo → novo (`check_mocks.py` verde), botões Agendar redesenhados e PNG regenerados. `panel.css`: estados do Agendar (contorno, pressionado) e avatares de pessoas.

## 20/11/2026 — C-01: zonas/combo e preço no card (**Confirmado**, Paulo «layout confirmado»)

- Card «Suas próximas marcações»: linha 3 com variantes (ou nome do combo) · preço; serviço sem zonas mostra só o R$. Quando/duração ficam na linha 2. Preview: regenerar `cliente/previews/C-01-Inicio.png` com `render_previews.py` quando Playwright estiver disponível.

## 20/11/2026 — Serviços lista: preço e badge na mesma coluna (**Confirmado**, Paulo «fix layout»)

- M-72: quando a linha tem preço e badge («Sem profissional» / «Inativo»), ambos empilham em `.clinic-service-meta` (`flex-direction: column; align-items: center`) à direita do nome. Sem mock `.dc.html` novo (referência no Project store).

## 20/11/2026 — Sai filtro «Parados há mais de 2 dias» (DEC-072 revista / DEC-208)

- M-83 (`desktop/AcompanhamentoQuadro`): remove o chip de filtro «Parados há mais de 2 dias» e o chip «Parado» no cartão (idle 30 min torna o critério de 2 dias sempre vazio).
- PNG: regenerar com `render_previews.py` quando Playwright estiver disponível; a fonte `.dc.html` prevalece.

## 20/11/2026 — Sai persona do atendente IA (DEC-089 revista)

- **M-74** (`AssistenteDecisoes`): remove a linha «Como se apresenta». O índice fica com Respostas e Proteções.
- Mocks antigos `ClinicaPronta` / `ClinicaVisaoGeral`: deixam de citar «Luna» como apresentação da IA.
- PNG M-74: regenerar com `render_previews.py` quando Playwright estiver disponível neste ambiente.

## 19/11/2026 — Acompanhamento: cor por etapa (DEC-215, **Confirmado**)

- Tokens `stage*` (ink, tint, wash) para as seis etapas, claro e escuro; versão v0.11.0. Colunas do quadro e abas/lista do celular usam a cor da etapa. 138 pares de contraste passam.
- Faixa de etapas do celular só rola na horizontal (`overflow-y: hidden`, `touch-action: pan-x`). Mocks `desktop/AcompanhamentoQuadro.dc.html` (M-83) e `mobile/Pipeline.dc.html` (M-05) atualizados; PNG de preview regenerados com `render_previews.py` (o mock `ServicosPalavras` não expande e ficou como estava).

## 20/11/2026 — Clientes lista mobile: gutter 16 px (**Confirmado**, Paulo 20/11/2026)

- Shell flush em mobile quando o filho directo é `.clientes-mobile` (mesmo padrão M-54 / Conversas); busca, filtros e linhas mantêm `--space-4`. Remove o gutter duplo (32 px). Só Clientes; Acompanhar fora deste recorte.
- Implementado em `panel.css`; sem mock `.dc.html` novo (referência no Project store).

## 19/11/2026 — Clientes: navbar alinhada à Agenda (**Confirmado**, Paulo 19/11/2026)

- Desktop (≥ 1280 px): título «Clientes», ClinicSwitcher e «Ao vivo» passam ao `.panel-shell-header` full-width (padrão Agenda / Acompanhar / Clínica). A coluna da lista fica só com busca, filtros e lista.
- Mock `desktop/ClientesLista.dc.html` actualizado; Conversas mantém identidade na coluna da lista (fora deste recorte). Sem token novo.

## 19/11/2026 — Sai a previsão do tempo (**Confirmado**, DEC-213)

- Removidos o mock **M-53** (folha Tempo do serviço), a linha «Tempo» do mock **M-16** (Serviço) e a linha «Previsão do tempo» do M-74 (Assistente).

## 19/11/2026 — Assistente como índice (**Confirmado**, DEC-212)

- **M-74** passa a ser o índice do Assistente (atendimento automático, agenda online com Pausar, linhas com o valor atual) e **M-62** passa a ser «Respostas da clínica» (link do Google, regras gerais, perguntas frequentes). Substituem o desenho de 11/11/2026 (DEC-163).
- Nenhum token novo; `check_mocks.py` passa. Previews gerados só para M-62 e M-74 (o `render_previews.py` completo falha no `expand_dc.mjs`, `r is not defined`, por razão anterior a esta alteração).

## 19/11/2026 — Agenda: presença só onde falta (**Proposto**)

- Pedido de Paulo: a agenda estava «muito feia» (botões Chegou / Não veio em todos os cartões, texto cortado, horários passados a ocupar a tela). Mobile first: faixa de botões de 44 px só em horários começados sem presença; estado + Desfazer depois; horários resolvidos recolhidos numa linha. Sem token novo. Atualizadas `screens.md` (M-76) e `ux-ui.md`.

## 17/11/2026 — Página web do cliente (C-01 a C-12)

- Mocks novos em `cliente/` (DEC-196 a DEC-200): agendar, remarcar, cancelar, link usado, pesquisa e «Para quem é?».
- Layout compacto **Confirmado** (Paulo): cabeçalho com título do passo e barra de progresso, listas de ponta a ponta, escolha única que avança ao tocar, resumo junto do botão. Regras em `docs/product/ux-ui.md`.

## 17/11/2026 — Platform Admin: estados e diálogos PA-13 a PA-19 (**Confirmado**, Paulo 17/11/2026, #835)

- Seis mocks novos espelham os componentes já implementados: **PA-13** estados transversais, **PA-14** página não encontrada, **PA-15** suspender (e reativar), **PA-16** excluir, **PA-17** pedir suporte, **PA-18** substituir owner; e **PA-19**, a clínica «em configuração» com convite pendente (DEC-194).
- Nenhum token novo; `check_mocks.py` e `check_contrast.py` passam.

## 17/11/2026 — Platform Admin: PA-07 revisto e PA-12 novo (DEC-193)

- **PA-07** passa a refletir os dados reais: oito cartões de métricas (falsa confirmação a vermelho se > 0), sombra H1 por campo com Concorda, Diverge, Só LLM e Só regra, e amostras com telefone mascarado que abrem a conversa. Antes mostrava só ids e valores fictícios.
- **PA-12** (novo, **Proposto**): diálogo com o texto da conversa de uma amostra de revisão, comentários do cliente e o aviso de leitura auditada (Q-PA-01, DEC-193).

## 17/11/2026 — Leitura do destaque Agendar (**Proposto**)

- Paulo mostrou que o texto escuro no coral claro era difícil de ler. O ajuste v0.10.1 propõe coral profundo `#C34334` com texto branco, no claro e no escuro; hover `#C84738`. A paleta da landing não muda.
- `check_contrast.py` valida 90 pares: texto 5,03:1 normal e 4,76:1 hover; botão ≥ 3:1 contra o cartão nos dois temas. Mocks e previews afetados atualizados. **Em aberto:** aceite visual em aparelho.

## 16/11/2026 — Normalização do Agendar na app (**Confirmado**)

- Depois de ver a Agenda em staging, Paulo pediu que a paleta fosse normalizada em toda a app. A entrada principal **Agendar** usa o mesmo coral em Conversas, Agenda, ficha do cliente e Acompanhar; ações gerais continuam em turquesa.
- O balão enviado passa a usar `primary.tint` também no tema escuro, em vez de uma cor fixa anterior. Mocks e previews de Agenda e Contato atualizados.

## 16/11/2026 — Paleta do painel Coral & Menta (**Confirmado**)

- Paulo aprovou o [mock do app](paleta-app/README.md) com «gostei, implementa». Revisão de DEC-041/050/164 registada em [decisions.md](../product/decisions.md#revisão-visual-do-painel--coral--menta-16112026).
- Tokens v0.10.0: superfícies brancas/menta no claro e verdes profundas no escuro; turquesa em seleção e ações frequentes; novo `accent` coral para Agendar na conversa; âmbar, sucesso e IA conservam seus papéis. CSS do painel, catálogo e `theme-color` escuro atualizados.
- Mocks mobile e o mock `desktop/Horarios.dc.html` migrados para os valores novos. Previews mobile e de Horários no desktop regenerados. A validação visual das demais telas reais permanece **Em aberto**.

## 16/11/2026 — Platform Admin: mocks migrados para tokens v0.10.0

- Depois do merge com a paleta Coral & Menta (#858), os 19 mocks `admin/*.dc.html` passaram a usar os valores novos da escala (o `#EEEDE7` de fundo foi para `surface.sunken`, o das bordas para `line.divider`). `check_mocks.py` volta a passar. Os previews PNG do admin ainda não foram regenerados.

## 16/11/2026 — Platform Admin: mocks PA-01 a PA-07 (**Confirmado**, Paulo «aprovado», DEC-192)

- Pasta nova `admin/` com sete telas desktop (1440×900): visão geral, clínicas, nova clínica, detalhe da clínica, suporte, saúde e qualidade da IA. Navegação lateral com as cores `nav` existentes; nenhum token novo.
- Abas do detalhe da clínica **PA-08 a PA-11** (Membros, Saúde, Suporte, Auditoria), **Confirmadas** (Paulo, 16/11/2026), com spec em `platform-admin.md` §6.1.
- `check_mocks.py` passa a validar `admin/*.dc.html`; `render_previews.py` e `shot.mjs` geram `admin/previews/`. Só os previews do admin foram gerados nesta alteração.

## 16/11/2026 — «Precisa de alguém» no shell + título do separador (DEC-156 A+E)

- Faixa persistente montada no `PanelShell` (qualquer área), não só em Conversas/Acompanhar.
- Título do separador `(N) Precisa de alguém · Tredane` enquanto houver handoff aberto.
- Se a única conversa à espera é a aberta, a faixa some (DEC-161); o título mantém-se.

## 16/11/2026 — Acompanhar: coluna vazia sem «Ninguém aqui» (DEC-187)

- Quadro largo: coluna a 0 fica só com cabeçalho + contagem (sem caixa tracejada / «Ninguém aqui»). Mock M-83 `desktop/AcompanhamentoQuadro.dc.html` alinhado; preview PNG antigo ainda mostra o placeholder (fonte `.dc.html` prevalece).

## 14/11/2026 — Assistente alinhado ao mock M-74

- Os controlos «Ativar sugestões de resposta», «Aplicar limites de proteção» e «Pausar novas marcações automáticas por botão» passam de caixa de seleção a **interruptor** (`.panel-switch`, o desenho de «Mostrar inativos»).
- «Ativar sugestões» mostra «Salvo» por um instante depois de gravar; «Limites das automações» já mostrava «Limites salvos.».
- Novo cartão só de leitura **«O cliente confirma o horário no WhatsApp»** (DEC-060, DEC-061), entre as sugestões e os limites.

## 14/11/2026 — WhatsApp conectado e Profissionais alinhados aos mocks M-23 e M-20

- **WhatsApp conectado (M-23):** o estado passa de faixa com prosa a **cartão** com «Conectado», o nome da clínica e a lista Número · Nome exibido · Conectado em (data e por quem) · Última mensagem; nota «Os dados de acesso à conta da Meta ficam guardados com segurança e não aparecem aqui»; rótulo «Gerenciar» sobre as ações. A linha «Histórico da conexão» mantém-se (não está em M-23).
- **Profissionais (M-20):** avatar com iniciais e a cor de Conversas em cada profissional.
- A lista de modelos de mensagem já existia; só não aparece quando a conta não tem modelos (staging), e mostra então a frase de apoio.

## 14/11/2026 — Acompanhamento: elevação, avatar e chips (**Confirmado**, DEC-184) · tokens v0.9.0

- **Tokens:** grupo novo `elevation` (`e1`, `e2`, `e3`) e `elevationDark`; `build_tokens.py` gera `--elevation-e1/e2/e3` no claro e no escuro. E3 valida o que o painel já usava; E1 e E2 são novos.
- **Quadro:** cartão com E1 (E2 no hover real e no selecionado), borda a 60 %, avatar com iniciais, data da marcação em chip, «IA» em chip, ponto de etapa no título da coluna e coluna vazia tracejada. Celular: ponto na aba, avatar e E1.
- `check_contrast.py`: 4 pares novos sobre `surface.sunken` (74 → 78). Mocks: `mobile/Pipeline.dc.html` (M-05) atualizado (ponto na aba, avatar, E1) e `desktop/AcompanhamentoQuadro.dc.html` novo (M-83); previews PNG só dos dois (os demais não mudaram).

## 14/11/2026 — M-33 Recebimento: prazo 15/30, antecedência, janela Outro (**Confirmado**, DEC-182)

- Cartão **Sinal para reservar o horário**: prazo só **15 min · 30 min** (padrão 30); **Antecedência mínima** Desligado · 30 minutos · 1 hora · Outro…; janela de crédito 12/24/48 h + Outro…. Outro…: Número (máx. 2 dígitos) + Unidade **dropdown** min|h na mesma linha. Mock Project store `recebimento-sinal-lead-time.html` / `media/sinal-lead-time/`. Painel: `RecebimentoScreen`, `deadlinePresets`, `panel.css`.

## 14/11/2026 — Preço do serviço: prefixo R$ + máscara BR

- Pedido do Paulo (14/11/2026): no bloco «Para quem, tempo e preço» (e nos outros campos Preço do serviço), prefixo **R$** e máscara com decimais ao digitar (`R$ 120,00`). Painel: `MoneyField` + `maskPriceInput`. Mock M-81 `mobile/ServicoEditarOpcao` alinhado (prefixo fora do input).

## 13/11/2026 — M-33 Recebimento: prazo em presets (**Confirmado**, DEC-179)

- `mobile/Recebimento.dc.html`: cartão **Prazo e política de cancelamento** com presets **15 min · 30 min · 1 h · 2 h · 6 h · 24 h · 48 h** (2 h selecionado no estado inicial) e **Outro…** (número + unidade min|h; mín. 15 min, máx. 48 h; valor conceptual em minutos, `deadlineSeconds` no servidor). Mantém textarea da política e **Salvar prazo e política**. Alinha a DEC-175 (faixa + dois cartões). Fecha o Em aberto «prazo do Pix em opções» (**Confirmado** Paulo 13/11/2026 — mock #731). Painel: `RecebimentoScreen` + `deadlinePresets`.

## 12/11/2026 — DEC-176: ficha do serviço e «O que a IA reconhece»

- `ServicesScreen` / `VariantCatalog`: modo e «Para quem» em segmentos (`vc-seg`), aviso de singular igual ao plural, opções agrupadas pelo nome (`variantGroups`), folha da opção com uma linha por público e **Aplicar**, «Alterações por salvar», «Como fica na agenda» com exemplo. `ServiceWords` em `/clinica/servicos/palavras`. Mocks M-79 `mobile/ServicoTopo`, M-80 `mobile/ServicoOpcoesAgrupadas`, M-81 `mobile/ServicoEditarOpcao` e M-82 `desktop/ServicosPalavras`.

## 12/11/2026 — DEC-171: revisão da Equipe

- `EquipeScreen`: confirmação ao cancelar convite; selo de responsável em `primary.tint`; uma coluna de 760 px no desktop; contagens nos títulos; ações do convite em texto (desktop) ou no ⋮ com folha (celular); bloco «O que cada papel pode fazer». Mocks M-77 `mobile/EquipeConviteAcoes` e M-78 `mobile/EquipeCancelarConvite`.

## 12/11/2026 — DEC-170: topo da Agenda compacto

- `PanelShell` ganha o espaço `panel-shell-slot` (`ShellSlot`); a Agenda põe ali setas, Hoje, data, Dia/Semana e Agendar. No celular, uma linha com a data curta (`formatShortDate`) e a faixa de dias com setas de semana. Mocks M-76 `mobile/AgendaTopoCompacto` e `desktop/AgendaBarraCabecalho`.

## 19/11/2026 — DEC-209: Assumir a conversa = banner Devolver à IA

- Com a IA a atender, `InboxThread` mostra faixa `.inbox-assign` sob o cabeçalho («A IA está atendendo esta conversa.» + **Assumir a conversa**), igual ao banner **Devolver à IA**; remove a linha fraca (ponto + link «Assumir») junto ao compositor neste caso. DEC-083 / DEC-155 intactas. M-75 e DEC-169 revistas só no caso IA a atender.

## 12/11/2026 — DEC-169: Assumir em linha no compositor

- `InboxThread` troca o cartão de handoff (~132 px no celular) por uma linha de 44 px dentro do dock do compositor; **Precisa de alguém** em bloco âmbar compacto; mock M-75 `mobile/AssumirLinha`.

## 12/11/2026 — Tokens 0.8.0: densidade de toque (Confirmado, DEC-168)

Pedido do responsável pelo produto (12/11/2026): os botões ficavam pequenos no celular. O desktop mantém a v0.4.0 (DEC-081); em `@media (pointer: coarse)` os tokens mudam:

| Token | Desktop | Toque |
| --- | --- | --- |
| size controlSm / Md / Lg | 28 / 32 / 36 | 36 / 44 / 48 |
| size controlDefault | 36 | 44 |
| size bottomNav | 48 | 56 |
| font.size button (novo) | 14 | 16 |

- `build_tokens.py` gera o bloco `@media (pointer: coarse)` a partir de `touch` em `tokens.json`.
- `panel.css`: botões usam `--font-size-button`; secundário e perigo ficam em `--size-control-md` no toque (44), o primário em `--size-control-lg` (48).
- Área de toque ≥ 44 px também em `.panel-btn-ghost`, `.panel-btn-compact` (agora com `min-width: 44px`), `.panel-move`, `.panel-sheet-option` e `.panel-clinic-switch`, que ficavam em 36 px.
- Mocks `.dc.html` e PNG ainda mostram os tamanhos do desktop.

## 12/11/2026 — Bolhas da conversa nas laterais (revê DEC-162 item 7)

- **Conversas desktop:** a timeline deixa a coluna centrada de 680 px e a margem de 7 %; padding lateral ~12 px e bolhas até 65 % alinhadas às laterais do pai (como WhatsApp Web). Dock/handoff fechado mantêm 680 px. Mock `desktop/ConversasUrgenciaFicha` alinhado.

## 12/11/2026 — DEC-162 a DEC-165 implementadas no painel

- **Conversas (DEC-162):** `InboxList` agrupa por urgência (`urgency.ts`), mostra a espera e esconde busca e filtros na caixa vazia (`InboxEmptyStart`); `ShellIdentity` reduz «Ao vivo» a ponto no celular; `InboxThread` ganha o cartão único da conversa nova com janela fechada e «Vista por»; Agendar abre em folha no celular (`MobileThread`); Contato em tela focada com atalhos e ações em linhas.
- **Clínica (DEC-163):** índice com valores atuais e faixa do passo em falta (`ClinicHub`); cabeçalho único nas telas internas (`ClinicSubHeader`); Serviços com preço à direita e busca; Horário sem horário próprio com «Usar esse horário»; Assistente com a decisão primeiro e a previsão no fim.
- **Tema escuro (DEC-164):** botões e preenchimentos em teal usam `primary.fill` / `primary.onFill`; contadores e grupo «Sem responsável» em `attention`.
- **Agenda e Clientes (DEC-165):** cartões de duas linhas com cor da profissional; compromisso reorganizado; grade do dia por profissional no desktop; Clientes com próximo horário ou última visita (API `nextVisit` / `lastVisit`).

## 11/11/2026 — DEC-164: tema escuro revisto · tokens v0.7.0

- Superfícies escuras em cinza-azulado com três degraus (`surface.raised` novo); texto principal #E4E7E6; botão primário em `primary.fill` #1F7A7C com texto branco; nova cor `attention` (laranja da marca) para gente à espera.
- Tokens novos também no claro: `surface.raised`, `primary.fill`, `primary.onFill`, `attention.base|onBase|ink`.
- Oito pares novos em `contrastPairs`; `check_contrast.py` passa (74 pares). `tokens.css`, catálogo e `src/client/ui/tokens.css` regenerados.

## 11/11/2026 — DEC-163: Clínica em uso (**Confirmado**, mocks M-71 a M-74)

- Revisão do staging na clínica demo; Paulo aprovou as cinco propostas («Aprovo todas»).
- Mocks novos: `mobile/ClinicaIndice` (M-71), `ServicosLista` (M-72), `HorarioSemHorarioProprio` (M-73), `AssistenteDecisoes` (M-74) e `desktop/ClinicaServicosTabela`. Só tokens existentes (`check_mocks.py` passa).
- **Pendente:** previews PNG não gerados; quatro pontos Em aberto na DEC-163; nada implementado no painel.

## 11/11/2026 — DEC-162: Conversas por urgência (**Confirmado**, mocks M-66 a M-70)

- Revisão do staging em 390 px e 1440 px; Paulo aprovou as seis propostas («propostas aprovadas»).
- Mocks novos: `mobile/ConversasListaUrgencia` (M-66), `ConversasListaVaziaPasso` (M-67), `ConversaNovaJanelaFechada` (M-68), `AgendarFolhaConversa` (M-69), `ContatoFocado` (M-70) e `desktop/ConversasUrgenciaFicha`. Só tokens existentes (`check_mocks.py` passa); sem token novo.
- **Pendente:** previews PNG não gerados (Playwright não está instalado neste checkout); nada implementado no painel.

## 11/11/2026 — DEC-161 implementada no painel

- `InboxThread.tsx`: cabeçalho com Agendar primário (ícone de 44 px no celular) e ⋮ agrupado (`ThreadAction.group`); botão Contato removido (a ficha abre pelo nome); linha de estado em texto; cartão `inbox-handoff` acima do compositor (substitui a faixa «Ninguém/X está atendendo» e o cartão «Comunicação pendente»; «Assumir conversa»); `[Botão] X` → evento `inbox-msg-event`; `Agendado: …` → cartão verde; 3+ linhas «Rótulo: valor» → grade `inbox-msg-fields`; prazo 24 h dentro da barra (`windowHintShort`), pílula só com < 1 h.
- `InboxList.tsx`: «Precisam de alguém» em segundo, em aviso quando > 0; contadores 0 escondidos. `NeedsPersonAlerts.tsx`: faixa global some se a única conversa à espera é a aberta.
- `panel.css`: fundo liso, rail escuro `--color-nav-*` (≥ 1280 px), ficha em coluna de 300 px ≥ 1440 px (sem Agendar aberto). `src/client/ui/tokens.css` sincronizado com v0.6.0.

## 11/11/2026 — DEC-161: cinco pontos da Conversa focada (**Confirmado**) · tokens v0.6.0

- Paulo respondeu às divergências uma a uma: fundo liso; ficha em coluna fixa ~300 px no desktop ≥ 1440 px; Agendar como ícone no cabeçalho do celular; prazo 24 h dentro da barra (pílula só < 1 h); rail escuro.
- **Tokens v0.6.0:** grupo `color.nav` (`base`, `logo`, `active`, `icon`, `iconActive`) em claro e escuro, com dois pares novos em `contrastPairs` (3:1, ícones); `check_contrast.py` passa (58 pares).
- **Ampliado (Paulo, «Sim, confirma tudo»):** toda a proposta fica Confirmada — cabeçalho com Agendar + ⋮ (Contato pelo nome), linha de estado, cartão único «Precisa de alguém» com Assumir, mensagens do sistema em cartões, toques como eventos, filtro «Precisam de alguém». Atalhos de teclado seguem Proposto.
- `desktop/ConversaFocada` e `ConversaCabecalhoAntesDepois` passam a usar só tokens (o ponto do símbolo usa o damasco da marca `#E8875A`); a lista de valores fora de tokens da entrada abaixo deixa de valer.

## 11/11/2026 — Conversa focada: Agendar + ⋮ e handoff junto ao campo (**Proposto**)

- Revisão do staging pedida por Paulo («reduzir carga cognitiva», «muitos botões no canto superior direito», Agendar continua prioritário). Novos mocks `desktop/ConversaFocada` (interativo: ⋮ e nome), `desktop/ConversaCabecalhoAntesDepois` e `mobile/ConversaFocada` (M-65). Canvas de trabalho privado: «Tredane — Conversas redesign».
- Proposta: cabeçalho com 2 controles (Agendar, ⋮), Contato pelo nome; 1 linha de estado; um único cartão «Precisa de alguém» com Assumir acima do compositor; mensagens do sistema como cartões; toques em botões como eventos; painel de contexto com próxima visita; fundo liso.
- O mock mobile usa só tokens (`check_mocks.py` passa). O desktop usa valores **fora** de `tokens.json`, a converter em tokens se a proposta for aceite: rail `#0A2E2F` / `#134446` / `#1B5A5B` / `#9FC3C1`, avatar quente `#F7E6D2` / `#7A4A12`, IA `#F2EEFC` / `#E4DCF7`, aviso `#FFF1DC` / `#D98A1F` / `#5B4520`, sucesso `#CDE7D8` / `#145A38` / `#24533C`, superfícies `#F7F6F2` / `#F2F1EC` / `#ECEBE5` / `#E8E7E1`; raios 10 e 14 px; fonte 12 e 15 px.
- ⋮ mantém **Bloquear contato** e **Excluir contato** (só owner) no fim, conforme TR-488 (correção pedida por Paulo no mesmo dia).
- Divergências com decisões Confirmadas registadas no README e em `ux-ui.md`; nada implementado.

## 09/11/2026 — Novo serviço: teclado não cobre Nome (**Confirmado**)

- Mock `mobile/ServicoTeclado` (M-64) e painel: **Confirmado (Paulo, 09/11/2026, Opção A)** — com teclado aberto, `.clinic-footer-sticky` some via `:root[data-keyboard='open']` (`useKeyboardViewport`); ao fechar, o rodapé volta. Sem token novo. Opção B descartada.

## 20/11/2026 — Agenda dia sem cartões «Livre» + folga do FAB (**Confirmado**)

- **Confirmado (Paulo):** na visão Dia no celular, a lista deixa de mostrar cartões tracejados «Livre · … · Agendar» e linhas de hora vazias; só compromissos (e blocos de sala) + FAB **+ Agendar**. Semana mantém «N livres» e a barra de ocupação. FAB com folga = altura externa da tab bar (`--size-bottom-nav` + `2 × --space-2`) + `--space-4` (+ safe-area). Spec em `ux-ui.md` (TEL-04); índice M-59 em `screens.md` atualizado.

## 04/11/2026 — Faixa Horários livres sai da conversa (**Confirmado**)

- **Confirmado (Paulo, 04/11/2026, «Não quero isto»):** remove a faixa **Horários livres** e o ícone do compositor (carga cognitiva; redundante com **Agendar** no cabeçalho). Agendar / TEL-05 é o único caminho de marcação da atendente na thread. Mocks `ConversaCompositor` e `ConversaWhatsappWeb` sem o ícone; `FreeSlotsStrip.tsx` removido. Spec em `ux-ui.md`.

## 04/11/2026 — «Reservar bloco» sai do ⋮ da conversa (**Confirmado**)

- **Confirmado (Paulo, 04/11/2026, Opção A):** M-55 e `ConversasControlesMenu` sem «Reservar bloco»; agendamento a partir da conversa é só **Agendar** no cabeçalho. Modo Horário exato | Por período fora do chrome da conversa (Opção B adiada). M-39 permanece alcançável pelo Agendar da Agenda. Spec em `ux-ui.md`.

## 02/11/2026 — Horários livres bloqueia serviço com variantes (**Confirmado**; supersedido 04/11)

- **Confirmado (Paulo, 02/11/2026):** na faixa **Horários livres** do compositor, serviço com variantes (ex. Depilação) não mostra grade nem «Colocar no campo»; hint para usar **Agendar** no cabeçalho. **Supersedido em 04/11/2026:** a faixa foi removida por completo.

## 01/11/2026 — Conversa ao estilo WhatsApp Web e compositor em barra (**Confirmado**)

- Novos mocks `desktop/ConversaWhatsappWeb`, `ConversaCompositor` e `ConversaBolhas`, com previews PNG. Substituem o thread de `ConversasDesktopPropostaThread` como referência da conversa aberta; a lista não muda.
- **Confirmado e implementado (Paulo, 01/11/2026, «Sim, implementa»):** fundo com textura própria (claro e escuro), bolhas sem borda com sombra e cauda na primeira do grupo, hora em linha, remetente no início do grupo, chips centrais para data e eventos, margem de 7 % e bolhas até 65 % no desktop; compositor em barra flutuante com Sugerir resposta (e, até 04/11/2026, Horários livres) como ícones e avisos em pílulas. `InboxThread.tsx` e `panel.css`.
- Cores fora de `tokens.json`, locais à conversa em `panel.css` (`--chat-*`): fundo `#EFEAE2` / `#0B1413`, enviada `#D9F2EE` / `#163A38`, lida `#2A7FBF` / `#6CC4F0`. Fora: botão «+» do compositor.

## 31/10/2026 — Clínica: menos carga cognitiva (**Proposto**)

- Novos mocks `mobile/ClinicaPassoAgora` (M-60), `ClinicaPronta` (M-61), `ClinicaAssistente` (M-62) e `desktop/ClinicaVisaoGeral`. Não substituem M-15 até a confirmação; sem token novo.
- Proposta: um só próximo passo enquanto falta configurar; áreas agrupadas por pergunta quando pronta; «Conferir» vira alerta só com pendência; IA e limites saem do início para «Assistente e automações». Previews PNG ainda não gerados (falta Playwright neste ambiente).
- **Implementado a pedido de Paulo («implementa», 31/10/2026):** `ClinicHub` com próximo passo + «O caminho» (a configurar) e áreas por pergunta (pronta); nova rota `/clinica/assistente` com Local da previsão, Sugestões com IA e Limites das automações (só owner vê a entrada); alerta «N serviços não podem ser marcados» no lugar da linha «Conferir» no hub. Também: limites com «Personalizar os 9 limites» (números recolhidos por padrão) e hub pronto em duas colunas no desktop. Fora: opção «Neutro» de género (não está na DEC-089).


Registra mudanças nos tokens e nos mocks. Mais recente primeiro. IDs de telas não são renumerados.


## 31/10/2026 — Agenda: semana em cartões e Abrir conversa (**Proposto**)

- Propostas visuais (canvas externo «Agenda: segunda rodada de UI/UX», privado): Semana, Compromisso com cancelar e sinal, Dia sem horários, Semana desktop. Implementado só o que os dados permitem: semana no celular em cartões por dia e «Abrir conversa» no compromisso. Fora: barra de ocupação, horários livres sugeridos, cancelar com cartões de rádio.


## 31/10/2026 — Agenda: livres e ocupação do expediente (**Proposto**)

- Sem mock novo: segue o canvas privado «Agenda: segunda rodada de UI/UX» (Semana, Dia sem horários, Semana desktop). Texto em `ux-ui.md` (TEL-04).
- **Implementado:** `GET …/agenda` devolve `availability` (expediente, livres, bloqueios por profissional e dia); semana com «N livres» e barra de ocupação; dia com livres e «Agendar» que leva dia, hora e profissional ao Agendar; dia sem horários mostra os três primeiros livres. Sem token novo.

## 31/10/2026 — Tema claro/escuro/sistema (paleta **Confirmada**, DEC-098)

- `tokens.json` v0.5.0: novo grupo `colorDark` (mesmos papéis de `color`); `tokens.css` passa a emitir `:root[data-theme="dark"]` e `@media (prefers-color-scheme: dark)` com `:root:not([data-theme="light"])`. `check_contrast.py` valida os pares nos dois temas (54 verificações, todas dentro do mínimo).
- Mock M-56 `mobile/Aparencia.dc.html` (Sistema, Claro, Escuro; escolha só no aparelho). Preview PNG ainda não gerado.
- **Confirmado (Paulo, 31/10/2026, «Aprovar paleta» e «implementa»):** valores escuros, armazenamento no aparelho e Sistema como padrão.
- **Implementado:** `src/client/panel/theme.ts` (leitura, aplicação e escuta do sistema), script em `index.html` que aplica `data-theme` antes da primeira pintura, seção Aparência no `AccountMenu`, `tokens.css` sincronizado e cores fixas do `panel.css` trocadas por tokens. Fora do tema ainda: pessoas na agenda (paleta própria) e telas hospedadas do Clerk. Nada do painel implementado consome `colorDark` ainda.

## 31/10/2026 — Agenda: semana em cartões e Abrir conversa (**Proposto**)

- Propostas visuais (canvas externo «Agenda: segunda rodada de UI/UX», privado): Semana, Compromisso com cancelar e sinal, Dia sem horários, Semana desktop. Implementado só o que os dados permitem: semana no celular em cartões por dia e «Abrir conversa» no compromisso. Fora: barra de ocupação, horários livres sugeridos, cancelar com cartões de rádio.

## 31/10/2026 — Controlos da thread (Opção A **Confirmada**)

- **Confirmado (Paulo, 31/10/2026, Opção A):** Resumo da IA e Bloquear só no Contato; menu ⋮ / folha M-55 só conversa/pipeline; header Agendar · Contato · ⋮.
- Desktop: `ConversasControlesMenu.dc.html`, `ConversasControlesContato.dc.html` + previews.
- Mobile: M-55 `AcoesConversaProposta.dc.html` (M-40 histórico).
- Implementação: `InboxThread` / `InboxContact`; testes de menu e bloqueio no Contato.

## 31/10/2026 — M-54 Conversas lista mobile (**Confirmado**, Opção A)

- Mock `mobile/ConversasListaProposta.dc.html` + preview `M-54-ConversasListaProposta.png`: lista contínua full-bleed, busca sunken, densidade DEC-081, shell intacto.
- **Confirmado (Paulo, 31/10/2026, Opção A):** implementação em `panel.css` (`.inbox-root` / `.inbox-search-input` / `.inbox-list` / tipografia da linha). Sem mudança de filtros, jornada ou regras.

## 31/10/2026 — Conversas desktop densidade WA (**Confirmado**, Opção A)

- Mocks `desktop/ConversasDesktopProposta.dc.html` (empty) e `ConversasDesktopPropostaThread.dc.html` (thread): rail Tredane (DEC-068/070), lista ~400 px, empty simples, thread com bolhas/compositor; tokens DEC-041/050/073/081. Sem logo WhatsApp, verde Meta nem Meta AI.
- Previews: `desktop/previews/ConversasDesktopProposta.png`, `ConversasDesktopPropostaThread.png`.
- **Confirmado (Paulo, 31/10/2026, Opção A):** implementação no painel (`panel.css` / empty pane) — lista 400 px ≥1280, busca sunken, linhas densas, thread alinhada aos mocks.

## 31/10/2026 — Entrar / splash (Confirmado Paulo, «Faz»)

- **M-09 Entrar** e `desktop/Entrar.dc.html`: marca horizontal (DEC-070) + formulário + «Sem convite?» num bloco centrado; fundo `surface.app` com mancha `primary.tint`.
- **Implementação:** `.panel-auth` / `.panel-auth-stack` / `.panel-auth-atmosphere` em `panel.css`; `ClerkLogin` e `SyntheticLogin` usam o bloco centrado (fluxo Clerk inalterado).
- `tools/render_previews.py` resolve `../brand/` para `file://` absoluto nos HTML temporários.

## Tokens 0.4.0 — 30/10/2026 (Confirmado, DEC-081)

Pedido do responsável pelo produto (30/10/2026): alinhar a tipografia ao WhatsApp Web e deixar botões e campos menos altos. Valores **Confirmados** em 30/10/2026 (DEC-081).

| Token | Antes | Depois |
| --- | --- | --- |
| font.size caption / small / body / title / headline / display | 12 / 14 / 16 / 18 / 22 / 26 | 11 / 13 / 14 / 16 / 18 / 22 |
| font.lineHeight default / relaxed | 1,4 / 1,45 | 1,35 / 1,4 |
| radius sm / md / lg / xl | 8 / 12 / 16 / 20 | 6 / 8 / 12 / 16 |
| size controlSm / Md / Lg | 40 / 48 / 52 | 28 / 32 / 36 |
| size controlDefault (novo) | — | 36 (altura visual padrão; substitui `--size-touch` em `min-height` de controles com texto) |
| size avatarSm / avatarMd, rowMin, bottomNav | 40 / 44, 64, 52 | 32 / 40, 60, 48 |

`--size-touch` (44) fica para botões só de ícone. Pendências tratadas depois: área clicável de 44 px por pseudo-elemento nos controles que encolheram (campos de texto nativos ficam com 36 px, exceção **Confirmada** em `ux-ui.md`); campos em 16 px só em aparelho de toque; mocks e PNG regenerados. Confirmado pelo responsável (DEC-081).

## 29/10/2026 — Coluna de Conversas com 30% da janela

- Desktop: a lista deixa de ter 360 px fixos e passa a `30%` da janela, mín. 360 e máx. 520 px (medido no WhatsApp Web: 518 px a 1728 px). Mock `desktop/Main.dc.html` atualizado; preview `Main.png` regerado.

## 29/10/2026 — Redesenho do horário da clínica (#207, #224)

- **M-17 Horários** refeito: resumo, sete dias com editor único, folgas e fechamentos na mesma página, barra de salvar condicional. Novos: **M-49** (editar um dia), **M-50** (folga ou fechamento), **M-51** (quem fica fora). Desktop: `desktop/Horarios` na moldura #211 com painel #212 (**Proposto**, ainda não implementado).
- **Cores das pessoas** (azul `#2563A8`, laranja `#C2410C`, verde `#2F7D4F`, com fundo e texto próprios): exceção declarada em `tools/check_mocks.py`; não são tokens. 4.ª pessoa em diante: cinza (`text.muted`) com iniciais no ponto (**Confirmado**, 29/10/2026, #223).
- `tools/shot.mjs` passa a capturar o mobile em página inteira (mocks mais altos que 844 px).

## 29/10/2026 — Agendar em painel ao lado da conversa (DEC-074)

- **M-04 Agendar:** no desktop abre como painel de 420 px à direita da conversa (por cima, no lugar do contato). Conteúdo e estados do mock não mudam. Implementado em `ConversasThreeCol` e `AgendarScreen` (modo `embedded`). O canvas de design traz também «Preencher pela conversa» e a faixa «Agendado», ainda **Proposto** e fora do código.

## Tokens 0.3.1 — 29/10/2026 (Confirmado)

**Aprovado pelo responsável pelo produto em 29/10/2026** ([DEC-073](../product/decisions.md)): `font.family` passa de `Inter, system-ui, sans-serif` a `Roboto, "Helvetica Neue", Helvetica, Arial, sans-serif`, a fonte do WhatsApp Web. Tamanhos, pesos, alturas de linha e cores não mudam. Painel e login Clerk carregam Roboto 400/500/600 por `@fontsource/roboto` 5.3.0 (licença em `docs/licenses/Roboto-OFL.txt`); `@fontsource/inter` saiu do painel. A landing page continua com Inter. Os mocks `.dc.html` antigos ainda pedem Inter e não foram reescritos.

## 27/10/2026 — Ajustes da revisão de UX do staging (#134–#139)

- **M-02 Conversa:** botão **Agendar** com texto no cabeçalho; menu ⋮ passa a dizer «reservar bloco, encerrar».
- **M-05 Pipeline (Acompanhamento):** cabeçalho «N nesta etapa · M em andamento»; «Sem compromisso» → «Sem horário marcado»; botão **Abrir conversa** em cada cartão. O botão **Mover** não muda.
- **M-39 Reservar bloco** (novo): chips de dia como no Agendar, resumo com «Alterar», «Outra» para duração, aviso à paciente opcional. Antes não havia mock próprio.
- Previews M-02, M-05 e M-39 renderizados.

## Tokens 0.3.0 — 27/10/2026 (Confirmado)

**Aprovado pelo responsável pelo produto em 27/10/2026** (DEC-050 e DEC-041): a cor de ação passa do azul à cor da marca (Petróleo) e os neutros ganham um leve matiz da Tinta. Estrutura, tipografia, formas, espaçamento e as cores semânticas (sucesso, aviso, perigo, IA) não mudam. Conversão aplicada aos mocks mobile e desktop, ao catálogo, ao painel, ao login Clerk e ao site:

| Token | 0.2.0 | 0.3.0 |
| --- | --- | --- |
| primary.base | `#2F5BD3` | `#0E5A5C` |
| primary.ink | `#1E43A8` | `#0A4547` |
| primary.tint | `#EEF2FC` | `#E7F1F1` |
| primary.border | `#B9CBF2` | `#B3D1D1` |
| surface.app | `#F6F6F4` | `#F5F4EF` |
| surface.sunken · line.divider | `#F0F0EE` | `#EEEDE7` |
| text.primary | `#1C1E21` | `#142625` |
| text.secondary | `#474C54` | `#424B4A` |
| text.muted | `#5B616B` | `#566160` |
| line.border | `#E2E3E5` | `#E1E3E0` |
| line.control | `#80868F` | `#7A8584` |
| line.disabled | `#CDD0D4` | `#CBD0CF` |

Contraste: os 27 pares de `contrastPairs` continuam acima do mínimo (`check_contrast.py`). Pendente: os PNG de `mobile/previews` e `desktop/previews` ainda mostram o azul e precisam de nova renderização (`render_previews.py`); `site/public/og-image.png` também.

## 24/10/2026 — Pipeline vira Acompanhamento (DEC-045)

- Rótulos visíveis “Pipeline” → “Acompanhamento” e “oportunidade” → “contato em andamento” nos mocks mobile e desktop; nomes de arquivo e IDs mantidos. Previews regenerados.
## Tokens 0.2.0 — 24/10/2026 (Confirmado)

**Aprovado pelo responsável pelo produto em 24/10/2026** (DEC-041): paleta, tipografia, formas e espaçamento, componentes e estados, ícones Lucide. Biblioteca-base **Confirmada** depois na mesma data (DEC-048): React Aria Components; Radix descartado ([ADR-0013](../adr/0013-design-system-components.md)).

Consolidação dos valores que os mocks 0.1 usavam de forma acidental em escalas pequenas, aplicada aos 26 mocks mobile por regras fixas e conferida por `tools/check_mocks.py`. Os 4 mocks desktop receberam só cores, raios e fontes (sem espaçamento nem alturas) e seguem como referência de layout.

| Dimensão | Antes | Depois | Regra de conversão |
| --- | --- | --- | --- |
| Cores | 35 | 25 | `#F3F3F1`, `#EBEBE8`, `#FAFAF9`, `#EFEFF0` → `#F0F0EE` (surface.sunken); `#E8EEFB`, `#F3F5FB` → `#EEF2FC` (primary.tint); `#8F5600` → `#6E4200` (warning.ink); `#8A1C12` → `#B42318` (danger.ink); `#E9C2BD` → `#CDD0D4` e `#5C130C` → `#474C54` (desabilitado neutro); `#D8CCF3` → `#6B3FD4` (ai.border) |
| Borda de controle | `#CDD0D4` (1,55:1, falhava 3:1) | `#80868F` (3,67:1) | Toda borda `solid`/`dashed` em `#CDD0D4` → `line.control` |
| Fonte | 13 tamanhos (11 a 28) | 6: 12, 14, 16, 18, 22, 26 | 11→12; 13→14; 15→16; 17 e 19→18; 20 e 24→22; 28→26 |
| Raios | 10 valores | 5: 8, 12, 16, 20, 999 | 9 e 10→8; 14→16; 18, 22 e 28→999. Exceções declaradas: 3px (alça da folha) e 4px (canto do balão) |
| Espaçamento | valores soltos (6, 10, 13, 14, 18…) | escala 4, 8, 12, 16, 20, 24, 32 | 6→8; 10→12; 14 e 18→16 em padding, margin e gap. O 13px usado ao lado de uma borda esquerda de 3px permanece |
| Altura de controle pequeno | 32 e 36px | 40px | `height: 32/36px` → 40px. Área clicável continua exigindo ≥ 44px |

Correções de layout feitas junto: faixas de horário de M-17 em 14px (não quebram), selo de papel de M-18 abaixo do e-mail (não sobrepõe), listas com `overflow: hidden` sem encolher em M-15, M-17, M-18 e M-20, rótulo de aba de M-20 (“Salas · 3”).

Novos nesta versão: `tokens.css` (gerado), `catalog/index.html` (catálogo com estados), `tools/check_contrast.py`, `tools/check_mocks.py`, `icons.md`.

## Tokens 0.1.0 — 24/10/2026

Extração inicial dos 26 mocks mobile, sem consolidação.
