# Landing page do piloto

**Estado:** desenho **Confirmado** pelo responsável pelo produto em 24/10/2026 ([DEC-044](decisions.md)); implementação **Proposta** em `site/`; **não publicar** antes de fechar os itens em aberto abaixo. A landing page é um item novo, fora do fluxo piloto do [MVP](../MVP.md): não muda o recorte do painel.

## Objetivo e público

Atrair clínicas de estética para o piloto. Leitora principal: dona ou responsável pela recepção da clínica, lendo no celular. Ação esperada: abrir uma conversa com o Tredane pelo botão **Conversar no WhatsApp** (revisão de 04/11/2026; antes, **Falar com o Tredane** por e-mail).

## Decisões (DEC-044, 24/10/2026)

| Item | Estado |
| --- | --- |
| Objetivo: atrair clínicas para o piloto, com contato por e-mail e **sem formulário** (não coleta dados pessoais antes da política de privacidade) | **Confirmado** |
| Visual do design system do painel ([tokens.json](../design/tokens.json)); a tela escura da F0 em `src/client` não é referência | **Confirmado** |
| Site separado do painel | **Confirmado** |
| Desenho aprovado: [mock](../design/landing/Main.dc.html) e previews em [design/landing/previews](../design/landing/previews/) | **Confirmado** |
| Títulos acima da escala de tokens (até 68px no topo e 64px nas seções) só no site | **Confirmado** com o desenho |
| **Versões v3 a v7 (24/10/2026):** o mock em `design/landing` é a v7 do canvas; o site acrescenta os conceitos de DEC-045 e DEC-046 e, onde divergirem, vale o site e seus previews. Mensagem orientada a valor (“Cada mensagem no WhatsApp vira um horário na agenda”), seção “Por que o Tredane” (Hoje × Com o Tredane), faixa escura da IA, seção da agenda, sem a palavra “pipeline” (DEC-045) e com as respostas da IA de DEC-046 | **Confirmado** (pedido do responsável) |
| Extensões visuais só do site: sombras, fundo de pontos, faixa escura com `text.primary` de fundo e `line.disabled` como texto secundário | **Confirmado** (24/10/2026) |
| Tecnologia: **Astro**, gerando HTML estático (24/10/2026, escolha do responsável), em `site/`, com pacote próprio e independente do painel; servido por Cloudflare Workers com arquivos estáticos (`site/wrangler.jsonc`, pasta `dist`) | **Confirmado** |
| Sem JavaScript no navegador, sem fontes ou scripts de terceiros; Geist hospedada no próprio site (`@fontsource/geist`, licença SIL OFL, a conferir antes de publicar, [ADR-0013](../adr/0013-design-system-components.md)) | **Proposto** |

## Revisão visual e de copy (04/11/2026)

- **Implementação responsiva para revisão em staging (04/11/2026):** a nova conversa aprovou o hero escuro e a jornada simplificada em desktop e celular. A página em `site/src/pages/index.astro` apresenta conversa → proposta → confirmação, três passos e três garantias de controle humano. Ela identifica a demonstração como ilustrativa. O e-mail comercial e o endereço do painel só aparecem quando configurados com valores que não sejam `.example`; enquanto isso, o bloco do piloto informa que o canal de contato será divulgado. Os mocks antigos em `docs/design/landing` continuam desatualizados; esta implementação ainda exige revisão visual no staging e não autoriza publicação em produção.

- **Direção «Luz»** (fundo quase branco, texto Tinta, Petróleo só na ação, Damasco em um único detalhe, cantos arredondados): escolhida entre três aberturas apresentadas em conversa com o responsável pelo produto ("Opção 1 · Luz", 04/11/2026). **Confirmado** como direção visual; o mock aprovado está no canvas de design e **ainda não** foi exportado para `docs/design/landing` (os `.dc.html` e previews de lá seguem na v7 e ficam **desatualizados** até essa exportação).
- **Fonte:** Geist (Google Fonts, licença SIL OFL) hospedada no próprio site, no lugar da Inter, só no site; o painel segue em Roboto (DEC-073). **Proposto**; conferir a licença antes de publicar.
- **Cores:** só a paleta da marca (DEC-050) e neutros próprios do site (`#FAFAF8`, `#E4E6E3`, `#5A6463`); Damasco nunca como texto sobre claro (contraste 2,31 : 1). **Proposto**; rodar a verificação de contraste antes de publicar.
- **Copy:** nova mensagem «A cliente marca pelo WhatsApp. A recepção respira.», seção de atendimento automático, seção «Para a recepção» (Assumir/Devolver, «Precisa de alguém», prefixo `[Nome]` da DEC-088) e perguntas frequentes revistas. **Proposto**.
- **Abertura escura (04/11/2026):** o responsável pelo produto achou a abertura «Luz» sem impacto e cortada no celular, e pediu a implementação («Implementa») da proposta do [canvas do hero](https://claude.ai/artifact/2UEbhagS5CAvf3eLzCRMCM) (privado). **Confirmado** só para o topo e a abertura: fundo Tinta `#101817` com brilhos de Petróleo e Damasco, título alinhado à esquerda com «A recepção respira.» em Damasco (Damasco sobre Tinta 6,9 : 1), um botão principal Damasco com texto Tinta, «Ver como funciona» como link, selo curto abaixo de 520px e cena ilustrativa (mensagem, proposta com Confirmar, «Na agenda · Marcado pela IA» e, no computador, «Precisa de alguém») no lugar do telefone, que ficava cortado. O resto da página continua «Luz». Neutros escuros novos, só do site: `#B7C1BF`, `#D5DCDB`, `#2A3534`. A copy não mudou. Medido em 04/11/2026: axe sem violações em 390px e 1440px e sem rolagem horizontal em 360px e 390px; o Lighthouse ainda está **Em aberto**.
- **Sem alteração:** o resto das decisões da DEC-044 (sem formulário, e-mail como contato, sem «em desenvolvimento», nota «Telas ilustrativas, com nomes e valores fictícios»).
- **Em aberto (bloqueia a publicação):** os mesmos itens da tabela final, mais a nova medição de LP-AC-06 (`og-image.png` regenerada em 23/11/2026).

## Revisão de comunicação (04/11/2026, segunda rodada)

Origem: review da landing pedido pelo responsável pelo produto ([canvas do review](https://claude.ai/artifact/UhYFee8eHZFztYAb2UAPGy), privado) e «Sim, implementa» em 04/11/2026. **Substitui** a jornada simplificada de três passos do PR #547 (mesmo dia), por escolha do responsável («Nossa + ideias do #547»), mantendo dela a regra de só mostrar endereços configurados. **Confirmado** como estrutura e copy do site; os itens abaixo marcados **Em aberto** continuam bloqueando a publicação.

- **Estrutura em 7 blocos** (eram 13): 1. Abertura; 2. «Uma conversa inteira» (história de uma cliente fictícia, Lívia, das 21:47 às 08:00) com «O que muda para a clínica»; 3. «Você continua no controle» (único lugar das garantias de atendimento); 4. «A equipe e a agenda» (caixa de conversas e agenda lado a lado, mais quatro fatos curtos); 5. Sinal por Pix; 6. Piloto; 7. Perguntas frequentes. Saíram «O que pesa hoje» (hipótese VAL-01 não validada), «Como funciona» (absorvido pela história) e a grade de rotina.
- **Motivo:** a garantia «só marca com o toque da cliente» aparecia cinco vezes e soava defensiva; a página falava com a recepção, mas quem decide o piloto é a dona; cada ilustração tinha outra cliente; todos os H2 tinham o mesmo peso.
- **Leitora:** a dona continua sendo a leitora principal; a recepção aparece como cenário.
- **CTA:** **«Conversar no WhatsApp»** (link `wa.me` do próprio Tredane, `PUBLIC_WHATSAPP_URL`) no topo, no piloto e nas perguntas; o e-mail passa a ser alternativa («Prefiro e-mail»). Continua **sem formulário** (DEC-044). **Substitui** o CTA «Quero participar do piloto» e o botão «Falar com o Tredane». A abertura usa «Quero minha agenda cheia» (mensagem de 05/11/2026). **Confirmado** (Paulo Santos, 19/11/2026): no celular o topo deixa de encurtar para só «WhatsApp»; o rótulo completo vale em qualquer largura (ver secção «CTA do header» abaixo).
- **Endereços só quando reais (do PR #547):** WhatsApp, e-mail e **Entrar** só aparecem quando a variável está configurada com valor sem `.example`. Sem WhatsApp, os botões viram «Conhecer o piloto» e levam ao bloco do piloto; sem WhatsApp nem e-mail, o piloto informa que o canal de contato será divulgado.
- **Títulos:** 56px só na abertura, na história e no piloto; os demais blocos usam um segundo nível (até 40px).
- **«Entrar»** (**Proposto**, 18/11/2026; revê a regra de sair do topo abaixo de 480px): botão de contorno verde com ícone de entrada (Lucide log-in), 44px de altura, ao lado do botão cheio «Quero participar», que continua o único preenchido. No celular fica no topo, e o botão principal encurta para «Participar»; abaixo de 340px perde o ícone. O rodapé mantém o link de texto. Mock: `docs/design/landing/Main.dc.html`; proposta em [canvas privado](https://claude.ai/artifact/1mwjGnPazS3AK9mUp3f1qu).
- **Confirmado (Paulo Santos, 19/11/2026, America/Sao_Paulo):** WhatsApp do Tredane `+55 61 99588 8039` (`PUBLIC_WHATSAPP_URL` / default `https://wa.me/5561995888039?text=…`); quem acompanha o piloto é **Paulo Santos**, com foto em `site/src/assets/paulo-santos-piloto.jpg`. A mensagem pronta do `wa.me` segue o padrão já documentado («Quero conhecer o piloto do Tredane») — **Proposto** o texto exacto da pré-mensagem.
- **Em aberto (bloqueia a publicação):** como a política de privacidade trata o contato por WhatsApp; confirmar com o backend que a marcação pelo botão Confirmar funciona fora do expediente, como a história mostra (21:47, clínica fechada; a DEC-110 cobre só a passagem para a equipe). Responsável: responsável pelo produto.
- **Mocks:** os `.dc.html` de `docs/design/landing` continuam na v7 e **desatualizados**; a referência visual desta rodada é o canvas do review e o próprio site.

## Telas do aplicativo na landing (04/11/2026)

Origem: pergunta do responsável pelo produto («podemos adicionar alguns screenshots do aplicativo em mobile?»), proposta no [canvas das capturas](https://claude.ai/artifact/RpZJmgb6QhNcHDFuBoDLWH) (privado) e «Sim, implementa». **Confirmado** como seção; as imagens atuais são **provisórias**.

- **Onde:** o bloco «A equipe e a agenda» passa a se chamar «Do lado da equipe» e troca as ilustrações em CSS (caixa de conversas e grade da agenda) por três telas do celular em moldura: Conversas (Júlia em «Precisa de alguém», Lívia agendada), a conversa da Lívia (pergunta das 21:47, resposta automática, proposta confirmada pela cliente, Assumir conversa) e a agenda de sexta (Lívia às 10:00 na Sala 1, intervalo, bloqueio do aparelho, horário livre). No computador ficam lado a lado; no celular, em faixa horizontal com rolagem por encaixe, sem JavaScript.
- **Imagens:** `site/src/assets/app/*.png` (560×1160), convertidas pelo Astro em WebP de cerca de 15 KB (1×) e 35 KB (2×), carregadas só ao aparecer na tela, com texto alternativo que descreve cada tela e a nota «Telas do aplicativo, com dados fictícios».
- **Provisório:** as três imagens são desenhos das telas do painel feitos para a landing (`site/capturas/*.html`, geradas por `site/capturas/gerar.sh`), não capturas do aplicativo. Os mocks de `docs/design/mobile` **não** servem: mostram o modelo antigo de sugestão da IA (anterior à DEC-104) e usam «Lívia» como nome de profissional.
- **Em aberto (bloqueia a publicação):** substituir pelas capturas do aplicativo real com um seed fictício próprio da landing (Clínica Aurora, Lívia Moraes, Júlia Santos, sexta 06/11), mantendo os nomes e o conteúdo descritos no texto alternativo; depois, apagar `site/capturas/`. Responsável: responsável pelo produto.

## Mensagem «parceira no crescimento» (05/11/2026)

Origem: três rodadas de `/design` com o responsável pelo produto em 05/11/2026 ([canvas da mensagem](https://claude.ai/artifact/ANpCh81EamAM4Y2hpCKe5d) e [canvas do título](https://claude.ai/artifact/SLUVokPv8rfTKLuapWHX7T), privados), com «Sim, aplica a A» e «Sim, implementa». **Confirmado** como mensagem, estrutura e copy do site; **substitui** a copy da «Revisão de comunicação» acima, mantendo dela a regra dos endereços reais, a abertura escura e a ausência de formulário.

- **Público:** clínicas de estética de pequeno e médio porte, com equipe (a depilação faz parte do segmento e deixa de ser nomeada à parte: Paulo, 27/11/2026; ver «Segmento só «estética»» abaixo); a leitora principal é a dona ou sócia-gestora. **Substitui** o tom de clínica de uma pessoa só («Você não precisa dar conta de tudo sozinha»), recusado pelo responsável.
- **Mensagem:** a clínica é a protagonista e cresce; o Tredane é a parceira que apoia, não «uma assistente a mais» e não «cresce junto». Emoção de crescimento e receita, não de cansaço: ficam fora «a qualquer hora», «madrugada», «sobrecarregada», «a recepção respira» e «substituir».
- **Título (no presente):** «Sua clínica cresce. E você tem uma parceira do lado.» Subtítulo: «O Tredane responde cada cliente no WhatsApp com o seu preço, mostra os horários livres e marca quando ela confirma. Você só vê a agenda enchendo.» Botão: «Quero minha agenda cheia».
- **Tom:** popular e emocional; frases curtas, palavras do balcão, imagem antes da explicação.
- **Estrutura:** 1. Abertura com as telas do aplicativo (três no computador, Conversas e Agenda no celular) no lugar da cena ilustrativa; 2. «Como o Tredane ajuda» (três cartões: cliente perguntou, cliente marcou; cresce sem virar bagunça; sua equipe cuidando de gente); 3. «Na prática» (a conversa da Lívia em quatro passos numerados, sem horário noturno); 4. Sinal por Pix («Marcou, pagou o sinal, garantiu.»); 5. «Pode confiar» (três garantias: fala o que você ensinou; quem escolhe o horário é a cliente; na hora certa, chama a equipe; transparência sobre IA e pausa ficam no texto de abertura do bloco); 6. «Feito para equipe» (quatro fatos, sem as telas, que subiram para a abertura); 7. Piloto («Sua clínica merece crescer. Vamos começar?»); 8. Perguntas, abrindo com «Isso me ajuda a faturar mais?» e «Funciona com várias profissionais e salas?».
- **Limites:** «cresce» é desejo, não garantia; nenhum número de faturamento até medir no piloto. A IA só marca com o toque da cliente em Confirmar (DEC-061).
- **Proposto:** a reação das donas a este tom; validar com clínicas do piloto.
- **Em aberto (bloqueia a publicação):** capturas do aplicativo real (`og-image.png` regenerada em 23/11/2026); faixa de porte («pequeno e médio») — os tetos de profissionais dos planos Confirmados em 19/11/2026 (sem teto de logins desde a DEC-230, 05/12/2026) (Estúdio 1 / Clínica até 4 / Casa até 10) fecham a referência comercial, mas a definição de porte do piloto em copy continua a validar. Responsável: responsável pelo produto.
- **Medido em 05/11/2026:** `astro check` sem erros; sem rolagem horizontal em 360px; revisão visual em 1440px e 360px. axe e Lighthouse **não** foram rodados nesta rodada.

## Logo maior e fundos com ritmo (05/11/2026)

Origem: pedido do responsável pelo produto («podemos aumentar o logo?», «o background do hero está muito escuro») e duas rodadas de `/design` ([canvas do hero](https://claude.ai/artifact/7EsuiPZFNkY2dJLovsS3nz) e [canvas dos fundos](https://claude.ai/artifact/T6iFVqimrVDiaKBUyUMct8), privados), com a escolha da opção A e «Sim, implementa». **Confirmado** como visual do site; **substitui** a abertura Tinta de 04/11/2026, mantendo a mensagem e a estrutura da seção anterior.

- **Logo:** 36 px de altura no computador e 30 px no celular (era 26 px); topo de 92 px (72 px no celular).
- **Abertura «Aurora Petróleo»:** degradê de Petróleo (`#0E5A5C` → `#0A3A3C`) no topo e na abertura, com três manchas de luz (verde-azulado e Damasco) que se movem devagar (18 a 26 s); os celulares flutuam de leve. Destaque do título em Damasco claro `#F2B596` e texto secundário `#D5E6E4`, para manter o contraste sobre o Petróleo.
- **Ritmo das seções:** Como ajuda em creme `#FBF1E9` com brilho Damasco no canto; Na prática em menta `#EAF3F2` com trama de pontos; Sinal Pix em branco com halo Damasco que «respira»; Pode confiar em painel Petróleo com eco da aurora; Feito para equipe em creme, com os fatos em cartões; Piloto em painel Damasco com texto Tinta e botão escuro; Perguntas em fundo neutro.
- **Limite do movimento:** só na abertura, no Pix, em Pode confiar e no piloto; ciclos de 8 s ou mais, nunca atrás do texto; tudo para com `prefers-reduced-motion`. Só CSS, sem JavaScript nem vídeo.
- **Medido em 05/11/2026:** `astro check` sem erros; sem rolagem horizontal em 360px; revisão visual em 1440px e 360px. axe e Lighthouse **não** foram rodados; o contraste dos textos novos foi escolhido para passar 4,5 : 1, mas não foi medido com ferramenta.

## Header fixo e animações (05/11/2026)

Origem: perguntas do responsável pelo produto («header sticky?», «podemos adicionar animações?») e duas rodadas de `/design` ([canvas do header](https://claude.ai/artifact/3SSipXrjat9s5opGx2mvNS) e [canvas das animações](https://claude.ai/artifact/JxopLe1MdZ637ieyhi8XTj), privados), com a escolha da opção A e «Sim, implementa tudo». **Confirmado** como comportamento do site; **substitui** o logo de 36 px da seção anterior por 32 px (28 px no celular), tamanho único para o topo e a barra fixa.

- **Header fixo «Petróleo translúcido»:** fica no topo ao rolar; Petróleo sólido sobre a abertura e translúcido, com desfoque e sombra, depois dela. O botão do topo passa a Damasco. O item do menu da seção em que a pessoa está ganha um sublinhado Damasco claro. Sem encolher nem esconder ao rolar.
- **Abertura:** título, texto, botão e celulares deslizam 18 px na carga, em sequência. Sem opacidade, para que o título nunca fique invisível.
- **Entrada ao rolar:** títulos e cartões sobem 16 px e aparecem uma vez, ao entrar na tela, com 80 ms entre cartões.
- **Cenas:** Na prática mostra a conversa em sequência (pergunta, resposta, toque em Confirmar, horário na agenda), com o cartão ativo contornado; Sinal Pix passa de «Aguardando Pix» a «Sinal pago · quinta 14:00 garantida». Cada cena roda uma vez.
- **Ao toque:** botões sobem 2 px; cartões ganham sombra; o «+» das perguntas gira.
- **Limites:** CSS mais um script de poucas linhas (`IntersectionObserver`), sem biblioteca. O CSS só esconde conteúdo depois que o script marca a página; sem script, ou com `prefers-reduced-motion`, tudo aparece pronto e parado.
- **Medido em 05/11/2026:** `astro check` sem erros; sem rolagem horizontal em 360px; header, destaque do menu e as duas cenas conferidos em 1440px. axe e Lighthouse **não** foram rodados.

## Composição nova e fundos com padrão (13/11/2026)

Origem: pedido do responsável pelo produto («dá um upgrade na landing page», «o background está meio monótono e sem vida») e duas rodadas de `/design` ([canvas do upgrade](https://claude.ai/artifact/5iAMLUphLUFMVy2ppwpWJc), privado), com «Sim, implementa». **Confirmado** como visual do site. A mensagem, a copy e a ordem dos oito blocos de 05/11/2026 **não mudaram**; o header fixo, a entrada ao rolar e as duas cenas continuam como estavam.

- **Abertura:** a conversa da Lívia fica à frente e a agenda atrás, nos dois tamanhos de tela, com um aviso «Lívia confirmou · sexta · 10:00 · Sala 1» (decorativo, repete o que as telas mostram) e anéis atrás dos celulares. **Substitui** as três telas lado a lado; a tela Conversas desce para «Feito para equipe».
- **Como ajuda:** o primeiro cartão fica maior, em Petróleo, com uma mini conversa (pergunta, preço e três horários). Os outros dois ganham um detalhe cada: «Profissional, Sala, Intervalo» e «Júlia Santos · Precisa de alguém».
- **Na prática:** número em círculo com trilho; o passo do Confirmar tem contorno Petróleo; a fala da cliente fica à esquerda e a resposta à direita, como na tela do aplicativo.
- **Sinal Pix:** sequência ligada sobre creme, do pedido ao «Sinal pago» em verde (`success.ink` `#1F7A4D`, texto branco).
- **Pode confiar:** as três garantias em cartões com ícone.
- **Feito para equipe:** os quatro fatos em grade de duas colunas, com ícone, ao lado da tela Conversas.
- **Piloto:** texto alinhado à esquerda, com a pessoa que acompanha ao lado do título.
- **Motivos de fundo:** linhas de seda (abertura, em movimento; Pode confiar, paradas), anéis (abertura, Pix, Feito para equipe) e uma flor de oito pétalas em traço fino (Como ajuda e piloto). **Proposto** como parte da marca: só existem no site.
- **Movimento:** dentro do limite de 05/11/2026 (abertura, Pix, Pode confiar e piloto; ciclos de 8 s ou mais; tudo para com `prefers-reduced-motion`). Novo: as linhas de seda da abertura (24 s) e uma segunda luz no piloto (24 s).
- **Proposto:** os horários «sex 11:00» e «sáb 09:30» da mini conversa são ilustrativos e não vêm da história da Lívia; validar com o responsável ou trocar por horários da agenda de sexta.
- **Mocks:** os `.dc.html` e previews de `docs/design/landing` continuam na v7 e **desatualizados**; a referência desta rodada é o canvas do upgrade e o próprio site.
- **Em aberto (bloqueia a publicação):** os mesmos itens das seções anteriores; nenhum foi fechado nesta rodada.
- **Medido em 13/11/2026:** `astro check` sem erros e `astro build` concluído; sem rolagem horizontal em 360px, 390px e 1440px; revisão visual em 1440px e 390px. axe e Lighthouse **não** foram rodados; o contraste dos textos novos foi escolhido para passar 4,5 : 1, mas não foi medido com ferramenta.

## Exploração de paleta «Coral & Menta» — 16/11/2026

**Confirmado:** Paulo pediu uma alternativa mais vibrante e alegre, adequada ao contexto de saúde e beleza, com mock antes da implementação. **Confirmado (Paulo, 16/11/2026, «gosto, implementa»):** [mock navegável](../design/landing/paleta-viva/PaletaViva.dc.html), com alternador Atual/Proposta; [preview desktop](../design/landing/paleta-viva/previews/desktop.png) e [celular](../design/landing/paleta-viva/previews/celular.png). A referência desta comparação é o código local de `site/` em `6b65453f`, não uma auditoria do site publicado.

A paleta aprovada usa coral `#FF745F` nas ações, turquesa `#007F78` nos destaques e no painel de confiança, menta `#E4F8EF`, pêssego `#FFF2E9` e branco quente `#FFFDF9` nas superfícies. Texto principal `#203632`, secundário `#52645F` e turquesa escuro `#00665F` nos rótulos pequenos. A intenção é transmitir acolhimento e energia; a adequação percebida pelo público continua **Proposta**, sem pesquisa de validação.

**Confirmado (Paulo, 18/11/2026):** o botão coral da landing deixa o texto escuro. `#203632` sobre `#FF745F` mede 4,84:1 e foi lido como fraco; branco sobre esse mesmo coral cai para 2,65:1. O botão (repouso e hover) passa a usar o par já medido no painel: fundo `#C34334`, texto branco (5,03:1) e hover `#C84738` (4,76:1). O restante da paleta da landing não muda.

O mock conserva estrutura, copy, fonte Geist, símbolo da marca e imagens ilustrativas da implementação local. Usa a versão existente da marca para fundo claro; os telefones recebem moldura branca. A barra de comparação não faz parte da landing. O snapshot é autocontido, tem `noindex`, suspende animações para comparar as cores e impede a abertura de canais comerciais. Os marcadores comerciais já existentes permanecem visíveis; não representam condições definidas.

**Confirmado:** implementar esta paleta em `site/`, substituindo a abertura Aurora Petróleo e os fundos de 05/11/2026. Esta revisão da DEC-044 permite cores próprias da landing; os tokens do painel, o escopo do MVP e os gates comerciais/de publicação permanecem os mesmos. As animações e interações existentes continuam no site; a barra Atual/Proposta fica somente no mock. **Confirmado (Paulo, 16/11/2026, «publica»):** publicar esta revisão em produção após os checks. Publicação ainda pendente de execução. Critérios desta revisão: comparar as duas paletas, manter o conteúdo, verificar contraste de texto e ausência de rolagem horizontal em 360, 390 e 1440 px. Ver instruções e evidência em [README do mock](../design/landing/paleta-viva/README.md).

**Integração com main (16/11/2026):** a publicação preserva a composição de 13/11/2026 (conversa e agenda na abertura, cartão de ajuda ampliado e Conversas na seção da equipe), aplicando nela as cores aprovadas. O mock comparativo permanece como registro da base anterior; os previews `implementado-*` mostram a integração atual.

**Implementado localmente em 16/11/2026:** paleta em `site/src/styles/coral-menta.css`, marca para fundo claro e cor do navegador atualizadas. `astro check` e `build:staging` passaram. Sem overflow ou violações axe em 360/390/1440 px, incluindo verificação das cenas animadas em desktop. [Previews e evidência](../design/landing/paleta-viva/README.md#implementação-aprovada). Publicação, Lighthouse e validação manual completa com leitor de tela continuam **Em aberto**.

## Seções e regras de conteúdo (v7, aprovada em 24/10/2026)

1. **Topo:** marca provisória, atalhos (Como funciona, IA, Agenda, Sinal; escondidos abaixo de 720px), **Entrar** e **Quero participar**.
2. **Abertura:** “Menos peso na recepção. Do primeiro ‘oi’ ao horário marcado.”, selo do hero sem «Em piloto» — **Confirmado** (Paulo Santos, 19/11/2026): `chip-long` «clínicas de estética e depilação» e `chip-short` «estética e depilação» (substitui «Em piloto · …» / o selo v7 «Para clínicas de estética e depilação · Piloto aberto»), três garantias, nota “Telas ilustrativas, com nomes e valores fictícios” e composição do produto (`role="img"`, sem controles reais).
3. **O que pesa hoje:** “Atender no WhatsApp cansa. Não precisa ser assim.” Quatro pares “O que fica na sua cabeça × O que o Tredane carrega”. A coluna da esquerda é **hipótese** (VAL-01), a validar antes de publicar; a da direita usa só decisões confirmadas.
4. **Como funciona:** quatro passos, do WhatsApp ao horário confirmado.
5. **Atendimento automático (painel escuro):** garantias alinhadas às decisões de atendimento (DEC-061, DEC-083, DEC-104, DEC-107 a DEC-115; **DEC-202**): preço só do cadastro; o chat informa e encaminha; marcar, remarcar e cancelar são só na página web da cliente (não «vão para a equipe» pelo chat); saúde e pedido de uma pessoa vão para a equipe; honesta sobre ser assistente e para quando a cliente pede; a responsável pausa as marcações. **Substitui** a versão v7 («só sugere e nunca envia») e a frase antiga «saúde, remarcação e cancelamento vão para a equipe». Estado: **Proposto** a restante redação desta secção até revisão do texto pelo responsável; o ponto DEC-202 do proof/FAQ está **Confirmado** abaixo.
6. **Agenda:** salas, intervalo, bloqueio e próximo horário possível (DEC-008).
7. **Sinal por Pix:** direto na conta da clínica, valor por serviço, confirma ao pagar, política clara (DEC-047).
8. **Rotina da recepção**, **piloto** (“Sua equipe merece terminar o dia mais leve.”), **perguntas frequentes** e **rodapé**.

**Confirmado (24/10/2026):** a página **não** diz que o produto está em desenvolvimento; o público inclui clínicas de depilação; as ilustrações levam a nota “Telas ilustrativas, com nomes e valores fictícios”; mensagens ofensivas aparecem só como uma garantia da IA, sem seção própria.

Toda afirmação da página precisa corresponder a uma decisão confirmada: atendimento automático com frases determinísticas do backend e marcação só pelo toque da cliente em Confirmar (DEC-061, DEC-083, DEC-104, DEC-107 a DEC-115; a regra antiga «IA só sugere e uma pessoa envia» foi substituída por essas decisões); WhatsApp oficial com Embedded Signup (DEC-009); agenda com profissional, sala e intervalo (DEC-008); nome “Acompanhamento” (DEC-045); preço, explicação de procedimentos, assunto clínico e mensagem ofensiva (DEC-046); sinal por Pix na conta da clínica, confirmação ao pagar e prazo de 2 h (DEC-047); PWA (DEC-039, DEC-040); papéis (DEC-020, DEC-042); dados separados por clínica (DEC-038) e suporte por 30 minutos com aprovação (DEC-029, DEC-032). **Não** prometer conformidade com a LGPD, números de clientes, resultados ou funcionalidades fora do MVP (lembretes; agendamento sem o toque da cliente em Confirmar; respostas livres do modelo fora do que a DEC-104 permite).

## CTA do header: rótulo completo no celular (19/11/2026)

**Confirmado** (Paulo Santos, 19/11/2026, America/Sao_Paulo, screenshot): o botão do header no celular dizia só «WhatsApp» — rótulo vago, sem verbo de acção. Texto final em todo o canal WhatsApp da landing (header, bloco do piloto): **«Conversar no WhatsApp»**. Motivo: a leitora precisa saber que o botão abre uma conversa com o Tredane, não só o nome do app. O hero mantém «Quero minha agenda cheia»; o FAQ mantém «Pergunte no WhatsApp» (link de texto, não botão). Remove a variante curta `cta-short` / `cta-long` em `site/src/styles/global.css`. Número e `wa.me` seguem Confirmados (+55 61 99588 8039).

## Revisão dos CTAs (23/11/2026)

**Confirmado** (Paulo Santos, 23/11/2026, «Yes, implement A–F», sobre a revisão no [canvas privado](https://claude.ai/artifact/DAETgby9hbRzw86nyvrdD1)). Os rótulos confirmados em 19/11 não mudam. Implementado em `site/src/pages/index.astro` e `site/src/styles/coral-menta.css`:

- **A. Um botão principal por vez:** enquanto a abertura está na tela, o botão do topo fica em contorno coral (`#C34334` sobre `#FFFDF9`, 4,95:1). Depois de rolar, volta a ser cheio. O script põe `is-over-hero` no topo; sem script, o botão fica cheio.
- **B. Para onde o botão leva:** logo abaixo de «Quero minha agenda cheia» aparece «Abre uma conversa no WhatsApp com o Paulo. Sem formulário.» (`#52645F`, 4,95:1 ou mais sobre o fundo da abertura). No celular, a linha fica entre o botão e «Ver na prática».
- **C. Hover e pressionado:** coral `#C34334` → hover `#A93A2D` (6,31:1) → pressionado `#8F3125` (7,97:1). O escuro fica na mesma família: `#203632` → hover `#2E4B46` (9,5:1) → pressionado `#152622` (15,8:1). Ao pressionar, o botão não se move. O hover para petróleo deixa de valer.
- **D. Botão no fim do bloco de planos:** «Algum plano cabe na sua clínica?» / «Fala direto com quem constrói o produto.» + «Conversar no WhatsApp».
- **E. Uma mensagem pronta por posição** (só muda o `?text=` do `wa.me`; sem cookie nem rastreamento): topo «Quero conhecer o piloto do Tredane»; abertura «Quero minha agenda cheia. Como funciona o piloto do Tredane?»; piloto (os dois botões) «Vi os planos do Tredane e quero entrar no piloto»; perguntas «Tenho uma dúvida sobre o Tredane». O texto exato continua **Proposto**, como a mensagem-base.
- **F. O mesmo ícone de mensagem** em todo botão de WhatsApp, inclusive no topo. No topo, o ícone some abaixo de 400px; abaixo de 420px o rótulo passa a 14px; e abaixo de 375px o logo passa a 24px, para «Conversar no WhatsApp» caber numa linha até 360px. A revisão apontou um hover que se movia com movimento reduzido, mas isso estava errado: `global.css` já anula `transform` nesse caso.

Verificado em 23/11/2026: `astro build` e `astro check` sem erros, e o preview local em 1280px, 375px e 360px sem rolagem horizontal. **Em aberto:** rodar axe e Lighthouse antes de publicar e atualizar o mock em `docs/design/landing`.

## Direção violeta e lima (23/11/2026)

> **Substituída em 12/12/2026** pela [«Direção Pele e luz»](#direção-pele-e-luz-12122026) (DEC-284). O que segue é o registro da direção anterior; `violeta-lima.css` e `coral-menta.css` foram apagados.

**Confirmado** (Paulo Santos, 23/11/2026, «implementa», depois da [avaliação em canvas privado](https://claude.ai/artifact/1L3UWK8Ux8aXHYJ4rhZAAh) da versão ajustada). **Revê** só a paleta «Coral & Menta» da landing (16/11/2026, DEC-044); o texto e a estrutura não mudam. Painel, ícone do app, favicon, imagem de partilha e logo oficial seguem em Petróleo/Damasco: mudar a identidade é uma decisão à parte (DEC-050). Implementado em `site/src/styles/violeta-lima.css` (carregada depois de `coral-menta.css`).

| Papel | Cor |
| --- | --- |
| Abertura e piloto | violeta profundo `#211339`; título branco; «do oi ao horário marcado» em lavanda `#DCCBFF` |
| Botão do WhatsApp sobre fundo escuro | lima `#D5FF55`, texto `#211339` (15,0:1); hover `#E4FF96`, pressionado `#C2EB3C` |
| Botão do cabeçalho claro | violeta profundo `#211339`, texto branco (17,3:1; 16,5:1 contra o fundo); hover `#3A2560`, pressionado `#150C26` |
| Seções claras | alternam `#FBF9FF` e `#F0E9FF`; linhas `#DFD5EF`; texto `#211339` e `#544364` |
| «Pode confiar» | bloco `#5C32C9`, sobretítulo e texto brancos (7,6:1); cartões `#4C259E` |
| Eyebrow, link e foco no claro | `#4C259E` (8,6:1 ou mais); foco branco sobre fundo escuro |

- **Regras:** o lima só aparece sobre fundo escuro (sobre `#FBF9FF` mede 1,10:1). O texto sobre lima é sempre `#211339`, nunca branco (1,15:1).
- **Logo:** o cabeçalho e o rodapé usam o **mono-preto oficial** (`site/public/tredane-horizontal-mono-preto.svg`, cópia de `docs/design/brand/svg`), sem recolorir nem redesenhar o símbolo. Não existe variante violeta.
- **Revê a revisão dos CTAs de 23/11 (acima):** o botão do topo deixa de ficar em contorno sobre a abertura e fica sempre violeta profundo (A); os valores de hover e pressionado do coral (C) deixam de valer, e os do botão escuro mudam para a família violeta. B, D, E e F continuam.
- **Meta tag** `theme-color`: `#FBF9FF`.

Verificado em 23/11/2026: `astro build` e `astro check` sem erros; axe (contraste) sem violações e sem rolagem horizontal em 360, 390 e 1440 px; contrastes calculados nos pontos críticos entre 7,3:1 e 17,3:1. Na revisão visual apareceram os rótulos da tabela de planos no celular (`td::before`), que o axe não mede; ficaram `#DCCBFF` (10,2:1). **Em aberto:** percorrer a página com Tab, ver o lima em celular de verdade e sob sol, Lighthouse, e decidir se o violeta chega à marca, ao app e à imagem de partilha. Mock em `docs/design/landing` e previews seguem na paleta antiga.


**Capturas do app na landing (23/11/2026, Confirmado, Paulo: «atualiza os screenshots do app com os novos tokens»):** as três telas (`site/src/assets/app/conversas.png`, `conversa.png`, `agenda.png`) foram geradas de novo com `site/capturas/gerar.sh`. O `capturas.css` deixou de ter cores fixas da marca antiga (petróleo `#0E5A5C`, damasco) e passa a importar `docs/design/tokens.css` (v0.12.0), então as telas acompanham o painel: **Agendar** em lima com contorno (no horário livre da agenda), primário violeta, «Marcado pela IA» em petróleo, «Precisa de alguém» em âmbar, «Agendado» na cor da etapa, avatar da atendente em areia. O conteúdo das telas não mudou. Continuam **provisórias**: desenho em HTML com dados fictícios, não captura do aplicativo real.


**Imagem de partilha (23/11/2026, Confirmado, Paulo: «Sim, faz»):** `site/public/og-image.png` (1200 × 630, a que aparece ao colar o link no WhatsApp, LinkedIn ou Slack) vinha do primeiro commit do site, com um «T» azul genérico, fundo cinza e o texto «Piloto aberto». Foi refeita com a linguagem do hero: fundo violeta profundo `#211339`, logo horizontal da versão escura, o título da página com «do «oi» ao horário marcado» em lavanda `#DCCBFF`, as telas da conversa e da agenda, e a frase «Para clínicas de estética e depilação. Em piloto.». A fonte é `site/capturas/og-image.html`, gerada pelo mesmo `gerar.sh` das capturas. O `og:image` ganhou `?v=20261123` (as redes guardam a imagem por URL; trocar o valor quando o arquivo mudar) e o texto alternativo acompanha o novo cartão.

## Badge do hero sem «Em piloto» (19/11/2026)

**Confirmado** (Paulo Santos, 19/11/2026, America/Sao_Paulo, screenshot): o pill do hero deixa de dizer «Em piloto · …». Texto final em `site/src/pages/index.astro`: desktop/largo «clínicas de estética e depilação»; abaixo de 520px «estética e depilação». **Revisto em 05/12/2026:** o texto do pill passa a «clínicas de estética» (secção seguinte).

## Segmento só «estética» (05/12/2026)

> **Revista em 09/12/2026** pela [DEC-253](decisions.md): o segmento passa a «estética e saúde»; ver [a secção de 09/12/2026](#hero-em-três-passos-e-segmento-estética-e-saúde-09122026). O que segue é o registro da decisão anterior.

**Confirmado** (Paulo Santos, 27/11/2026: «do not mention the hair-removal clinics specifically, this is included in small and medium aestethics clinics»; pedido de correção da landing em 05/12/2026: «fix the landing copy to say only estética»). A landing deixa de nomear a depilação como segmento. **Revê** o texto do pill de 19/11/2026 e a frase da imagem de partilha de 23/11/2026.

| Onde | Antes | Agora |
| --- | --- | --- |
| Pill do hero (`site/src/pages/index.astro`) | «clínicas de estética e depilação»; abaixo de 520px «estética e depilação» | «clínicas de estética» em todas as larguras; as classes `chip-long` e `chip-short` saem |
| `description` da página | «Para clínicas de estética e depilação: …» | «Para clínicas de estética: …» |
| Imagem de partilha (`site/capturas/og-image.html` e `site/public/og-image.png`) | «Para clínicas de estética e depilação. Em piloto.» | «Para clínicas de estética. Em piloto.»; `og:image` passa a `?v=20261205` |

**Não muda:** os exemplos de serviço nas telas ilustrativas («Depilação a laser», axila e meia perna) continuam, porque são um serviço de uma clínica de estética e não o nome do segmento.

**Em aberto** (Paulo, com revisão jurídica; não bloqueia a landing): a política de privacidade em `site/src/legal/privacidade.md` diz «Em clínicas de estética, depilação e similares». É texto jurídico e não foi alterado aqui. Os mocks antigos em `docs/design/landing/` e o [conceito de 23/10/2026](landing-page-concept.md) guardam a redação da época.

## Hero em três passos e segmento «estética e saúde» (09/12/2026)

**Confirmado** ([DEC-253](decisions.md); Paulo Santos, 09/12/2026, respostas ponto a ponto). **Revê** a secção [«Segmento só estética»](#segmento-só-estética-05122026) quanto ao pill, à `description` e à imagem de partilha. A redação final dos textos novos segue **Proposta** até Paulo a ver no site. **Implementado e publicado** no mesmo dia, dentro da [landing redesenhada](#landing-redesenhada-para-estética-e-saúde-09122026).

| Onde | Antes | Agora |
| --- | --- | --- |
| Título do hero | «O atendimento da sua clínica no WhatsApp, do «oi» ao horário marcado.» | «Cada «oi» respondido na hora. Sem tirar ninguém do atendimento.» |
| Frase do hero | «Responde com o seu preço, mostra só horários livres e marca quando a cliente toca em Confirmar.» | «O Tredane é o agente de atendimento da sua clínica no WhatsApp: responde com o seu preço, mostra os horários livres e a cliente marca sozinha. A equipe entra quando precisa.» |
| Cena do hero | Duas capturas do aplicativo e o aviso «Lívia confirmou» | Três cartões desenhados, numerados 1 a 3: «A cliente pergunta no WhatsApp», «Ela escolhe a hora e confirma», «O horário entra na sua agenda», cada um com uma legenda |
| Ações do hero | Botão, «Ver na prática», nota do WhatsApp, «Ver planos» e três provas | Um botão, «Quero minha agenda cheia» |
| Pill do hero | «clínicas de estética» | «Para clínicas de estética e de saúde» |
| `description` da página e imagem de partilha | «Para clínicas de estética: …» | «Para clínicas de estética e de saúde: …» |
| Exemplos de serviço nas telas ilustrativas | Só estética | Um exemplo de saúde por sessão ao lado dos de estética (no mock, «Fisioterapia» na agenda) |
| Seção de confiança e perguntas frequentes | Saúde vai para a equipe, dito só numa resposta | Linha de garantia visível, na direção de «Dúvida de saúde nunca é respondida pela IA: vai para a sua equipe.» |
| Perguntas frequentes | Sem menção | Convênio, plano de saúde e prontuário não fazem parte do produto (**Fora do MVP**) |

**Segmento:** estética e clínicas de saúde que vendem sessões com preço e duração fixos, em atendimento particular (fisioterapia, nutrição, psicologia, podologia). Consultório médico e odontologia não entram.

**Mock:** canvas [«Hero Tredane»](https://claude.ai/artifact/R5gV8QcBfQNMBh3BH1VScV), direção D, desktop e celular. As direções A, B e C, não escolhidas, estão no canvas [«Hero da landing Tredane»](https://claude.ai/artifact/KD1uLVML2UvzevqyQFM4yZ). A cena segue a DEC-202: o chat informa e encaminha, e quem marca é a cliente, na página.

**Publicação:** Paulo decidiu publicar «e de saúde» antes do parecer jurídico. **Em aberto** (Paulo, com advogado): parecer e política de privacidade para dados de saúde, que a LGPD trata como sensíveis; clínica de saúde para validar no piloto; modelos de catálogo para saúde por sessão. Detalhe na DEC-253.

## Landing redesenhada para estética e saúde (09/12/2026)

**Confirmado** (Paulo Santos, 09/12/2026, America/Sao_Paulo, «Sim, implementar» sobre o canvas privado [«Landing Tredane: estética e saúde»](https://claude.ai/artifact/QVaARhPtMWSkn5tsxNCmTv)). Aplica a [DEC-253](decisions.md) à página inteira, não só à abertura. A redação dos textos novos segue **Proposta** até Paulo a ver no site. **Publicado** em staging (versão `a5409992` do Worker) e em produção em tredane.com (versão `6adeb982`), a 09/12/2026, a partir do branch do PR #1122 com o CI verde, a pedido do Paulo («publica em staging», «publica em produção»), antes da integração em `main`. O PR foi integrado em `main` no mesmo dia (squash `cead87b8`); `site/` em `main` é o que está publicado.

**Substitui** a estrutura das secções «Estrutura enxuta», «Fundos: folhas, luz e ritmo», «O produto em cena», «Uma história só» e «Fundos que se movem» (05/12/2026): `estrutura-dez.css`, `fundos.css` e `produto.css` foram apagados; o estilo da página está em `site/src/styles/landing.css`, com classes `lp-`, carregado só pela página inicial. Paleta violeta e lima, fonte Geist, logo, contato só por WhatsApp, preços e textos legais **não mudam**.

| Ordem | Secção | O que mostra |
| --- | --- | --- |
| 1 | Abertura | Até 09/12/2026: hero D da DEC-253, seletor «Estética \| Saúde» e os três passos (WhatsApp, página, agenda). Desde 10/12/2026: ver [«Hero: o agente em ação»](#hero-o-agente-em-ação-10122026); desde 11/12/2026, [«Hero com molduras de iPhone»](#hero-com-molduras-de-iphone-11122026); revista no mesmo dia por [«Hero com um aparelho e passos à vista»](#hero-com-um-aparelho-e-passos-à-vista-11122026) |
| 2 | Para quem é (nova) | Cartão Estética e cartão Saúde por sessão, com exemplos; linha «O que o Tredane não faz: convênio e plano de saúde, prontuário, consultório médico e odontologia» |
| 3 | Por que um agente | «Sem agente» e «Com o Tredane» na mesma noite, e «De dia é igual» |
| 4 | Como funciona | Marcar, remarcar e cancelar na página; tirar dúvidas no chat (DEC-202) |
| 5 | Sinal por Pix | Sinal na conta da clínica e política à vista |
| 6 | Feito para equipe | «Precisa de alguém» no topo, agenda com salas, avisos em tempo real |
| 7 | Confiança | Faixa lima «Dúvida de saúde nunca é respondida pela IA. Vai para a sua equipe.» e três cartões |
| 8 | Planos | Estúdio, Clínica e Casa com os preços Confirmados |
| 9 | Piloto | Chamada, citação e foto do Paulo, o que a clínica recebe e o que pedimos |
| 10 | Perguntas frequentes | As seis anteriores e duas novas: «Funciona para clínica de saúde?» e «Trabalha com convênio, plano de saúde ou prontuário?» |

**Seletor «Estética | Saúde» (Proposto):** troca os exemplos da página inteira (nomes, serviço, «cliente» ou «paciente», a pergunta de saúde no painel). Alterna sozinho a cada 6 s (desde 10/12/2026, a cada recomeço da cena do hero, cerca de 10 s) só enquanto a abertura está na tela; para de vez quando a pessoa escolhe, foca o seletor ou rola para baixo, e não alterna com «menos movimento». Sem JavaScript o seletor não aparece e vale Estética. Exemplos de saúde (Rafael Lima, fisioterapia, 50 min) são fictícios.

**O que saiu:** a tira «Na prática» de cinco passos (o hero já conta o fluxo), as capturas PNG na página (continuam só na imagem de partilha), as animações de fundo e o cabeçalho que muda ao rolar. «Uma parceira que joga do seu lado» passou a «Um agente que joga do seu lado». **Em aberto (Paulo):** o prazo do sinal Pix. O site dizia «Pague em até 2 horas» e o resumo do MVP fala em 15 ou 30 minutos; a página nova não cita prazo até isto ser confirmado.

**Imagem de partilha:** `site/public/og-image.png` gerada de novo a partir de `site/capturas/og-image.html` com o título novo e «Para clínicas de estética e de saúde. Em piloto.»; `?v=20261209` no `Base.astro`.

**Verificado em local (09/12/2026):** `astro check` sem erros, build, e a página vista a 1440 e a 375 px de largura, sem rolagem horizontal e sem erros no console, com o seletor a trocar os textos. **Medido em produção (tredane.com, 09/12/2026, depois da publicação):**
- **axe** 4.14.0 (WCAG 2.0 a 2.2 AA e boas práticas, Chromium do Playwright, menos movimento): **0 violações** a 390 e a 1440 px, com o seletor em Estética e em Saúde. O único item «a rever» é o contraste do texto do hero, que o axe não calcula sobre o degradê; calculado à mão contra as duas pontas (`#1A0E30` e `#3B1F7A`), o pior caso é `#DCCBFF` sobre `#3B1F7A`, 8,4:1.
- **Lighthouse** 12: celular 98 em desempenho e 100 em acessibilidade, boas práticas e SEO (LCP 2,0 s, CLS 0, TBT 0 ms); computador 100 nas quatro (LCP 0,6 s, CLS 0,038). Cumpre o LP-AC-06.
- **Em aberto:** teste manual com leitor de tela.

## Hero: o agente em ação (10/12/2026)

**Confirmado** (Paulo Santos, 10/12/2026, America/Sao_Paulo, «Sim, aplicar» sobre o canvas privado [«Hero mobile: o agente em ação»](https://claude.ai/artifact/KJU6jsToaZgEGutMqNNya1)). Origem: captura do hero no celular («este hero em mobile está ruim») e, sobre uma proposta intermédia, «este hero não transmite a essência do que é o Tredane, agente de atendimento, qual o valor?». **Revê** a abertura da secção [«Hero em três passos»](#hero-em-três-passos-e-segmento-estética-e-saúde-09122026); o resto da página, a paleta e a DEC-253 não mudam. A redação dos textos novos segue **Proposta** até Paulo a ver no site. **Publicado em staging** (staging.tredane.com, Worker `tredane-site-staging`, `noindex`; versão `35f2d334` e, com a imagem de partilha nova, `f361f4e4`) a 10/12/2026, a pedido do Paulo («publica em staging»), a partir do branch do PR #1153, antes da integração em `main`. **Publicado em produção** em tredane.com (versão `853f05ed` do Worker `tredane-site-production`) a 10/12/2026, a pedido do Paulo («publica em produção»), com a imagem de partilha nova, a partir do mesmo branch e antes da integração em `main`; o check `verify` do PR ainda estava a correr. Conferido depois da publicação: tredane.com serve o título novo, a cena e `og-image.png?v=20261210` igual ao do branch, sem `noindex`.

| Onde | Antes (09/12/2026) | Agora |
| --- | --- | --- |
| Título do hero | «Cada «oi» respondido na hora. Sem tirar ninguém do atendimento.» | «O agente que atende o WhatsApp da sua clínica.» (**Proposto** como redação) |
| Linha de apoio | Parágrafo «O Tredane é o agente de atendimento da sua clínica no WhatsApp: …» | O título anterior, em lima: «Cada «oi» respondido na hora. Sem tirar ninguém do atendimento.» O parágrafo saiu |
| Alinhamento | Centrado | À esquerda, no celular e no computador |
| Cena | Três cartões numerados, empilhados no celular (a conversa começava abaixo da primeira tela) | Uma cena só: «A equipe: Em atendimento» ao lado de «O agente Tredane: Respondendo… / Respondeu na hora», a conversa (pergunta, digitando, resposta com «Abrir agenda») e o aviso «Lívia marcou · sexta, 10:00. Já está na agenda. Ninguém parou para responder.» (**Proposto** como redação) |
| Passo da página web | Cartão 2, com horas e «Confirmar» | Fica implícito no toque em «Abrir agenda»; o detalhe continua em «Como funciona». A cena segue a DEC-202: o agente responde e encaminha, e quem marca é a cliente («Lívia marcou») |
| Legendas dos passos | Uma por cartão | Três benefícios abaixo da cena, com os mesmos textos: «Resposta na hora, com o seu preço», «A cliente marca sozinha» / «O paciente marca sozinho», «A equipe segue atendendo» |
| Ações | Botão e «Ver planos» lado a lado | Botão «Quero minha agenda cheia» (largura toda no celular); «Ver planos» depois dos benefícios |
| Seletor «Estética \| Saúde» | Centrado, entre o texto e os passos | Abaixo da cena, com o rótulo «Exemplo de clínica de» |
| Computador | Três cartões em linha | Texto à esquerda e a cena à direita (até 440 px); benefícios em três colunas |

**Movimento:** a cena toca em laço de cerca de 10 s (passos de 900 ms) só enquanto a abertura está na tela; ao rolar para fora, para no estado final. Sem JavaScript ou com «menos movimento», fica parada no estado final, com tudo visível. O seletor alterna a cada recomeço da cena, com as mesmas regras de paragem de antes.

**Cabeçalho no celular:** o rótulo «Conversar no WhatsApp» continua completo em qualquer largura (Confirmado em 19/11/2026), mas deixa de quebrar em duas linhas; «Entrar» passa a esconder-se até 480 px (era até 420 px) para o botão caber.

**Verificado em local (10/12/2026):** `astro check` sem erros, build, e a página vista no navegador a 375 e a 1440 px: sem rolagem horizontal, sem erros no console, cena a tocar. No celular (375 × 812) o botão termina a 402 px e a cena começa a 428 px, ou seja, os dois estados e o início da conversa aparecem na primeira tela.

**Medido em produção (tredane.com, 10/12/2026, depois da publicação da versão `853f05ed`; pedido do Paulo, «roda o axe e o Lighthouse em produção»):**
- **axe** 4.14.1 (WCAG 2.0 a 2.2 A/AA e boas práticas, Chrome, menos movimento): **0 violações** a 390 e a 1440 px, com o seletor em Estética e em Saúde, e sem rolagem horizontal. O axe deixa «a rever» o contraste de 15 a 18 textos da abertura, por estarem sobre o degradê. Calculado à mão contra as duas pontas (`#3B1F7A` e `#1A0E30`), o pior caso é `#DCCBFF` sobre `#3B1F7A`, 8,4:1; branco 12,6:1, `#E3D9F6` 9,3:1 e lima 11,0:1.
- **Lighthouse** 12.8.2, uma corrida por alvo, a partir do computador do Paulo: celular 98 em desempenho e 100 em acessibilidade, boas práticas e SEO (LCP 1,9 s, CLS 0, TBT 0 ms); computador 100 nas quatro (LCP 0,3 s, CLS 0,025). Iguais às de 09/12/2026, ou seja, o hero novo não as piorou. Cumpre o LP-AC-06 nesta medição.

**Imagem de partilha (Paulo, 10/12/2026, «gera de novo a imagem de partilha com o título novo»):** `site/public/og-image.png` gerada de novo a partir de `site/capturas/og-image.html`, só esse PNG (as capturas do aplicativo não mudaram). Título «O agente que atende o WhatsApp da sua clínica.», em lima «Cada «oi» respondido na hora. Sem tirar ninguém do atendimento.» e a mesma linha «Para clínicas de estética e de saúde. Em piloto.»; `og:image` passa a `?v=20261210` e o texto alternativo diz «o agente que atende o WhatsApp». As redes guardam a imagem anterior em cache até voltarem a ler a página.

**Em aberto:**
- Paulo: ver a redação nova no site (título, aviso «Já está na agenda. Ninguém parou para responder.» e rótulo do seletor).
- Teste manual com leitor de tela; o canvas do mock não foi exportado para `docs/design/landing`.

## Hero com molduras de iPhone (11/12/2026)

**Confirmado** (Paulo Santos, 11/12/2026, America/Sao_Paulo, «implementa» sobre o canvas privado [«Hero da landing com frames de iPhone»](https://claude.ai/artifact/9BZkniSa32BhGL9ZXq9qWF)). Origem: «quero melhorar o hero da landing page, podemos criar frames de iphone nas conversas de whatsapp?», com três pedidos de ajuste no canvas: trazer de volta a animação e a marcação passo a passo; no celular, um aparelho só e sem precisar rolar para ver a cena («dois celulares lado a lado não funcionam bem em vista de celular»); legendas em balão, ao lado do aparelho no celular e por cima no computador. **Revê** a cena da secção [«Hero: o agente em ação»](#hero-o-agente-em-ação-10122026); título, linha de apoio, botão, benefícios, paleta e DEC-253 não mudam. A redação dos textos novos segue **Proposta** até Paulo a ver no site. **Ainda não publicado.**

| Onde | Antes (10/12/2026) | Agora |
| --- | --- | --- |
| Cena | Cartão da conversa, com «A equipe: Em atendimento» e «O agente Tredane: Respondendo…» por cima | A conversa e a página da agenda em molduras de iPhone desenhadas em CSS (sem barra de estado nem imagem). Os dois estados «A equipe» e «O agente» saíram; quem fica parado é dito no aviso final |
| Marcação | Implícita no toque em «Abrir agenda» | Mostrada na página da clínica: escolhe sexta, escolhe 10:00, toca em «Confirmar sexta, 10:00» e vê «Horário marcado». Segue a DEC-202: o chat só encaminha, quem marca é a cliente na página |
| Legendas | Nenhuma | Balões lima numerados: 1 «Lívia pergunta o preço», 2 «O agente responde na hora», 3 «Lívia toca em «Abrir agenda»», 4 «Escolhe o dia e o horário», 5 «Pronto: horário marcado» (Rafael no exemplo de saúde) |
| Celular e tablet (até 1000 px) | Cartão da conversa | Um aparelho, cortado na base (336 px à vista), cuja tela passa da conversa à página; o balão fica à esquerda e acompanha a altura do passo. Título 32 px e linha de apoio 17 px até 600 px |
| Computador | Texto à esquerda, cartão à direita (até 440 px), seletor abaixo do cartão | Dois aparelhos lado a lado (até 608 px), cada um com o seu balão; a página fica esbatida até ser aberta; seletor «Estética \| Saúde» abaixo do botão |

**Movimento:** laço de cerca de 14 s (16 passos de 900 ms) com as mesmas regras de antes: só enquanto a abertura está na tela, para no estado final ao rolar para fora, e sem JavaScript ou com «menos movimento» fica parado no estado final (página marcada, legenda 5, aviso visível). O seletor alterna a cada recomeço, como antes.

**Verificado em local (11/12/2026):** `astro check` sem erros e build. No navegador, a 1440 px os dois aparelhos e as legendas; a 375 × 812 a cena acaba a 511 px e o seletor a 544 px, tudo na primeira tela; a 360 × 740 sem rolagem horizontal, balão e aparelho sem se sobrepor (aparelho com 228 px), cena a tocar e console sem erros. Lima `#D5FF55` com texto `#211339` nos balões: 15,0:1; «Escolha um horário» (`#544364` sobre `#DFD5EF`) 6,3:1; branco sobre o violeta da hora escolhida 7,6:1.

**Em aberto:**
- Paulo: ver no site a redação das legendas e das telas da página («Escolha o horário», «Escolha um horário», «Horário marcado»).
- axe e Lighthouse sobre a versão nova; teste com leitor de tela.
- A tela da página no hero é simplificada e não segue os mocks `docs/design/cliente/` (DEC-268, **Proposto**); a imagem de partilha não muda.

## Hero com um aparelho e passos à vista (11/12/2026)

**Confirmado** (Paulo Santos, 11/12/2026, America/Sao_Paulo, «implementa a A» sobre o canvas privado [«Landing hero no desktop»](https://claude.ai/artifact/7m2EnGrYSUFKJWx4ovqU8v), direção A; a direção B, três quadros sem aparelho, não foi escolhida). Origem: «não gosto da versão desktop com dois celulares lado a lado, muito confuso» e, sobre o celular do canvas, «o celular deve ser visível [sem rolar], encontra uma alternativa da legenda dos passos». **Revê** a cena, as legendas e as duas linhas de tamanho de tela da secção [«Hero com molduras de iPhone»](#hero-com-molduras-de-iphone-11122026); título, linha de apoio, botão, seletor, telas dentro do aparelho, benefícios e regras de movimento não mudam.

| Onde | Antes (11/12/2026, primeira versão) | Agora |
| --- | --- | --- |
| Aparelhos | Um no celular, dois lado a lado no computador (a página esbatida até ser aberta) | Um só em todas as larguras: a tela passa da conversa à página da agenda e a «Horário marcado» |
| Legendas | Balões lima numerados, ao lado do aparelho no celular e por cima de cada aparelho no computador | Os mesmos cinco textos, fora do aparelho, como lista de passos (`.lp-steps`); o passo aberto fica em lima |
| Computador (a partir de 1001 px) | Dois aparelhos (até 608 px) | Lista dos cinco passos à esquerda do aparelho, com a linha «Um atendimento, do «oi» ao horário» por cima (**Proposto** como redação) |
| Celular e tablet (até 1000 px) | Balão à esquerda do aparelho, acompanhando a altura do passo | Barra de progresso de cinco traços e uma frase só (número e passo aberto) por cima do aparelho, centrado e cortado na base (336 px à vista) |
| Tocar num passo | Não havia | Para o laço e mostra esse passo; tocar no passo aberto mostra o seguinte. No celular só a frase do passo aberto é tocável (44 px de altura); os traços são indicação |

**Movimento:** o mesmo laço (16 passos de 900 ms, só com a abertura na tela, parado no estado final sem JavaScript ou com «menos movimento»). Depois de um toque num passo o laço não recomeça; com «menos movimento» os passos continuam a responder ao toque, sem animação.

**Verificado em local (11/12/2026):** `astro check` sem erros e build. No navegador, a 1440 × 900 a lista e o aparelho lado a lado, com o passo 4 aberto pelo toque; a 390 × 844 o botão acaba a 376 px, a barra e a frase vão de 396 a 456 px, o aparelho de 462 a 798 px e o seletor começa a 818 px; sem rolagem horizontal e console sem erros. O toque na frase passou de 5 a 1 e a 2.

**Botões numa linha só (Paulo, 12/12/2026, «corrige esse cta, esta muito grande»):** no celular, «Quero minha agenda cheia» quebrava em duas linhas e o ícone ficava no meio. Todos os `.lp-btn` passam a não quebrar a frase: até 600 px a letra desce a 16 px, o ícone a 20 px e as margens a 14 × 20 px; até 340 px, letra de 15 px. Verificado a 320, 336 e 390 px: os quatro botões ficam numa linha, com 48 px de altura e sem transbordar.

**Em aberto:**
- Paulo: ver no site a linha «Um atendimento, do «oi» ao horário».
- Não foram feitos: larguras de 360 e 375 px, tablet, axe, Lighthouse e leitor de tela sobre esta versão.
- Sem JavaScript, os botões da lista ficam à vista mas não fazem nada.

## Hero com a legenda na figura (12/12/2026)

**Confirmado** (Paulo Santos, 12/12/2026, America/Sao_Paulo, «Sim, implementa» sobre o canvas privado [«Hero: a figura conta a sequência»](https://claude.ai/artifact/4mDm2S2HCfLXqUBGFaMgJ6)). Origem: «o usuário tem de olhar para a figura e para a legenda de lado para acompanhar a sequência»; depois, «a sequência está muito monótona e mecânica», «a legenda em baixo da tela parece fazer parte do aplicativo», a barra de estado do iOS, uma imagem final da agenda da clínica, as quatro funções no hero e um indicador de quem é o celular. **Revê** a cena e a lista de passos da secção [«Hero com um aparelho e passos à vista»](#hero-com-um-aparelho-e-passos-à-vista-11122026); título, linha de apoio, botão, seletor, benefícios e nota de ilustração não mudam.

| Onde | Agora |
| --- | --- |
| Lista de passos | Sai. A legenda é uma etiqueta lima, ligeiramente inclinada, que sai da moldura do aparelho ao lado do que acabou de acontecer: lê-se como anotação, não como parte do aplicativo |
| Legendas (**Proposto** como redação) | «21:40. A clínica já fechou.», «Resposta na hora, com o seu preço.», «Um toque e a agenda abre.», «Só aparecem horários livres.», «Marcado. Ninguém parou para responder.», «De manhã, já está na agenda da clínica.» |
| De quem é o celular | Por cima do aparelho, «Celular do cliente» (discreto, ícone de pessoa) e, no último momento, «Celular da clínica» (lima, ícone de casa); a moldura passa a lima e a tela entra da direita |
| Aparelho | Um só, inteiro também no celular (290 px; 330 px a partir de 1001 px), com a barra de estado do iOS: o relógio acompanha a história (21:40, 21:41, 21:42 e 08:00 na manhã seguinte) |
| Sexto momento | A agenda da clínica, «Agenda · sexta», com a marcação nova destacada e a etiqueta «Novo». Ilustração simplificada, não segue a tela real do painel (**Proposto**) |
| Movimento | Doze momentos com duração própria (cerca de 21 s por volta), toque visível em «Abrir agenda», «Sexta», «10:00» e «Confirmar», balões que saltam, a página que sobe e o visto que se desenha; seis pontos de progresso por baixo do aparelho |
| Conversa | A cliente acrescenta «Queria ir ainda esta semana.»; a resposta começa por «Oi, Lívia!» e o fecho diz «Até sexta, Lívia!» (**Proposto**: não conferido com as frases reais do produto) |
| O que o Tredane faz | Entre a linha de apoio e o botão: «Pelo WhatsApp, a cliente resolve sozinha:» e quatro etiquetas «Marcar», «Remarcar», «Cancelar», «Tirar dúvidas»; no celular, uma linha só, sem a introdução |

**Fidelidade (DEC-202):** marcar acontece no toque em «Confirmar» da página; a conversa só leva ao botão «Abrir agenda». A linha das quatro funções não diz onde cada uma acontece; isso fica em «Como funciona».

**Sem JavaScript ou com «menos movimento»:** a cena fica no último momento, a agenda da clínica. Deixa de haver passos tocáveis.

**Verificado em local (12/12/2026):** build sem erros. No navegador, a 1440 × 900, 1024 × 768, 390 × 844 e 320 × 640: a cena passa pela conversa, pela página, pelo horário marcado e pela agenda; a legenda e a etiqueta de dono trocam; o console não mostra erros. A 320 px a página transbordava 7 px por causa do botão do cabeçalho (corrigido na secção seguinte).

**Em aberto:**
- Paulo: a redação das legendas e se a agenda ilustrada basta ou deve seguir a tela real do painel.
- Não foram feitos: «menos movimento» emulado, tablet a 768 px, axe, Lighthouse e leitor de tela.

## Logotipo do Tredane na cena do hero (12/12/2026)

**Confirmado** (Paulo Santos, 12/12/2026, America/Sao_Paulo, «adiciona logos do tredane nas imagens da sequência», «no topo», «implementa»; canvas privado [«Hero: logotipo do Tredane na sequência»](https://claude.ai/artifact/YUooWKY91CNzJxWfYN2AA6)). O logotipo horizontal em cores (`/tredane-horizontal-cor.svg`) aparece no topo das quatro telas da cena:

| Tela | Onde |
| --- | --- |
| Conversa | À direita do cabeçalho «WhatsApp da clínica» (12 px de altura; 14 px a partir de 1001 px) |
| Página da agenda | Faixa logo abaixo da barra de estado, antes do serviço |
| Horário marcado | A mesma faixa, no topo |
| Painel da clínica | A mesma faixa, com «Painel da clínica» ao lado; substitui «Tredane · painel da clínica» |

**Fidelidade (Proposto):** no WhatsApp real a mensagem sai em nome da clínica e não mostra o Tredane, e os mocks da página da cliente (`docs/design/cliente/`) não têm o logotipo no topo. Nestas duas telas o logotipo é marca na ilustração, não retrato do produto. O painel é do Tredane.

**Verificado em local (12/12/2026):** build sem erros; a 320, 390, 1024 e 1440 px a página não transborda, o logotipo fica dentro da tela nas quatro vistas, «WhatsApp da clínica» fica numa linha sem cortar (a 320 px a letra desce para 13 px) e a agenda continua a caber (73 px livres a 320 px). O canvas ainda mostra a versão anterior, com rodapés.

## Cabeçalho em todas as larguras (12/12/2026)

**Confirmado** (Paulo Santos, 12/12/2026, America/Sao_Paulo, «Sim, corrige»). Classe do defeito: o cabeçalho deixava um item quebrar ou sair da tela quando o conteúdo não cabia na largura. Camada: CSS do cabeçalho em `site/src/styles/landing.css`.

- Os links do menu e «Entrar» nunca quebram em duas linhas; o espaço entre links desce de 28 para 24 px.
- O menu some até 1100 px (antes, 1000 px), largura em que deixa de caber com «Entrar» e o botão.
- O logotipo não encolhe. Até 340 px, o botão «Conversar no WhatsApp» usa letra de 13 px e margens menores; continua com 44 px de altura.

**Verificado em local (12/12/2026)**, com «Entrar» presente, em quinze larguras de 320 a 1440 px (incluindo os dois lados de cada ponto de quebra: 340/341, 400/401, 480/481, 1100/1101): a página não transborda em nenhuma, e com o menu à vista nenhum link quebra (62 px livres antes de «Entrar» a 1101 px). Não cobre larguras abaixo de 320 px nem letra ampliada pelo navegador.

## Ordem das seções, repetições e perguntas (12/12/2026)

**Confirmado** como direção (Paulo Santos, 12/12/2026, America/Sao_Paulo, «Sim, implementa» sobre a análise de copy e estrutura feita na conversa). A redação dos textos novos segue **Proposta** até Paulo a ver no site. **Publicado** em staging (staging.tredane.com, versão `91eae74d` do Worker `tredane-site-staging`) a 12/12/2026, a partir do branch do PR #1209, a pedido do Paulo («publica em staging»), antes da integração em `main`; e em produção (tredane.com, versão `eabed497` do Worker `tredane-site-production`) no mesmo dia, a pedido do Paulo («publica em produção»). **Revê** a ordem da tabela de [«Landing redesenhada para estética e saúde»](#landing-redesenhada-para-estética-e-saúde-09122026); título do hero, rótulos dos botões, preços, Pix e textos legais não mudam.

Origem: a 375 px a página tinha 16,5 telas; a história das 21:40 era contada três vezes (cena do hero, linha do tempo de «Por que um agente» e «Como funciona»); «Confiança» só chegava na 7.ª seção; e entre o hero e os planos não havia botão no corpo da página.

| O quê | Agora |
| --- | --- |
| Ordem | Abertura, Por que um agente, Como funciona, Confiança, Feito para equipe, Sinal por Pix, Para quem é, Planos, Piloto, Perguntas. Os atalhos do topo seguem a mesma ordem |
| Por que um agente | Sai a linha do tempo «Sem agente» / «Com o Tredane» (repetia a cena do hero). Fica o título e um parágrafo: «À noite, a mensagem fica esperando até de manhã, e a vontade de marcar não espera. Com o Tredane, a resposta sai na hora. De dia é igual: enquanto a equipe atende quem está na clínica, ninguém no WhatsApp fica sem resposta.» (**Proposto**) |
| Linha do botão do hero | Reposta a linha **Confirmada** em 23/11/2026 (item B), perdida no redesenho de 09/12: «Abre uma conversa no WhatsApp com o Paulo. Sem formulário.» |
| De quem é o celular | «Celular da cliente» em Estética e «Celular do paciente» em Saúde (era «Celular do cliente») |
| Saúde vai para a equipe | Dita na faixa da «Confiança» e na pergunta «O que a IA responde sozinha?»; sai do cartão «Saúde por sessão», da nota de «Como funciona» e da pergunta «Funciona para clínica de saúde?» |
| «Horas» e «horários» | «Só em horários livres da agenda.» (era «Só em horas que cabem na agenda.») |
| Botões no corpo | «Conversar no WhatsApp» no fim de «Confiança» e de «Feito para equipe», com a mensagem pronta do topo («Quero conhecer o piloto do Tredane»): não distingue a posição |
| Perguntas | Nova ordem, a começar por «O que a IA responde sozinha?»; «Isso me ajuda a faturar mais?» desce; «Quanto custa?» aponta para os planos em vez de repetir os três preços. Três novas (**Propostas**): «E se a IA errar?» (preço e duração vêm do cadastro; sem a informação, «a equipe confirma» e a conversa sobe no painel, DEC-241; nada é marcado sem Confirmar, DEC-202), «Posso assumir a conversa?» (Assumir e Devolver à IA, DEC-274) e «Quanto tempo leva para começar?» (não cita prazo: depende da conexão do número pela Meta, DEC-009) |

**Verificado em local (12/12/2026):** `astro check` sem erros e build. No navegador, a 375 × 812 e a 1440 × 900: sem rolagem horizontal; a página passa de 16,5 para 15,9 telas a 375 px («Por que um agente» de 1,6 para 0,5; as perguntas de 1,2 para 1,5). Não foram feitos em local: 320 px, tablet e leitor de tela.

**Medido em produção (tredane.com, versão `eabed497`, 12/12/2026):**
- **axe** 4.14.0 (WCAG 2.0 a 2.2 AA e boas práticas, Chromium do Playwright, menos movimento): **0 violações** a 390 e a 1440 px, com o seletor em Estética e em Saúde, e sem rolagem horizontal. Os itens «a rever» (18 a 21 nós) são contraste sobre o degradê do hero, que o axe não calcula, e dois da cena animada; a linha nova por baixo do botão é `#E3D9F6`, mais clara que o pior caso de 09/12 (`#DCCBFF` sobre `#3B1F7A`, 8,4:1).
- **Lighthouse** 12.8.2: **100 nas quatro categorias** no celular (LCP 1,0 s, CLS 0, TBT 0 ms) e no computador (LCP 0,4 s, CLS 0,01, TBT 0 ms). Cumpre o LP-AC-06. Avisos sem efeito na nota: cache curto dos arquivos e CSS que bloqueia a primeira pintura.
- **Em aberto:** teste manual com leitor de tela.

**Em aberto (Paulo):**
- ~~Dizer que o piloto é gratuito~~: decidido a 12/12/2026, ver [«Piloto gratuito na página»](#piloto-gratuito-na-página-12122026).
- A seção «Sinal por Pix» no presente, enquanto o go-to-market (Proposto) pede que o Pix só se anuncie em produção.
- Dizer a cidade e o número de vagas do piloto.
- Título do hero e rótulo «Quero minha agenda cheia» (Confirmados; a análise propôs revê-los).
- Fundir Planos e Piloto, e escolher um só nome entre «agente», «IA» e «atendimento automático».
- O mock em `docs/design/landing` continua por atualizar.

## Piloto gratuito na página (12/12/2026)

**Confirmado** (Paulo Santos, 12/12/2026, America/Sao_Paulo, «diz que o piloto é gratuito na landing»). Alinha a página ao [go-to-market](go-to-market.md) («Piloto: gratuito», Confirmado em 27/11/2026). A redação segue **Proposta** até Paulo a ver no site. **Publicado** em staging (staging.tredane.com, versão `e4b33d42` do Worker) a 12/12/2026, a partir do branch do PR #1215, a pedido do Paulo («PR e staging»); e em produção (tredane.com, versão `0dca8d12` do Worker `tredane-site-production`) no mesmo dia, a pedido do Paulo («publica em produção»).

| Onde | Agora |
| --- | --- |
| Linha por baixo do botão do hero | «O piloto é gratuito. Abre uma conversa no WhatsApp com o Paulo. Sem formulário.» |
| Planos | «O piloto é gratuito; estes são os preços depois dele. Toda a equipe acessa, em qualquer plano.» (era «… No piloto alinhamos o plano à sua clínica.») |
| Piloto | «O piloto é gratuito. Conectamos o WhatsApp com você, …» (era «No piloto, conectamos …») |
| Perguntas, «Quanto custa?» | «O piloto é gratuito. Depois dele, a partir de R$ 149/mês para 1 profissional; …» |
| Descrição da página (busca e partilha) | Termina em «Piloto gratuito.» (era «Em piloto.») |

**Não diz** quanto tempo dura o piloto nem o que acontece no fim: duração e condição de saída continuam **Em aberto** no go-to-market. A imagem de partilha passou a dizer «Para clínicas de estética e de saúde. Piloto gratuito.» no mesmo dia (`site/capturas/og-image.html`; só `og-image.png` foi gerada de novo, com o comando da imagem de partilha em `gerar.sh`; `?v=20261212` no `Base.astro`). **Publicada** a 12/12/2026 a partir do branch do PR #1217, a pedido do Paulo («PR, staging e produção»): staging versão `2a5dfa9d`, produção versão `fea46fa3`.

**Verificado em local (12/12/2026):** `astro check` sem erros e build; a 375 px a linha do hero cabe em duas linhas e não há rolagem horizontal.

## Hero no celular: um só aparelho (15/12/2026)

**Confirmado** (Paulo Santos, 15/12/2026, America/Sao_Paulo, «Implement A» sobre o canvas privado [«Landing — hero no celular»](https://claude.ai/artifact/1quukTg8Ya5xnWBVrhkpRU)). Origem: «no celular vejo o mock do celular por cima do ecrã do assistente, isto confunde; no computador funciona bem». **Revê**, só até 1000 px, a cena da secção [«Seis seções, movimento e o boneco»](#seis-seções-movimento-e-o-boneco-14122026); o computador não muda.

| Até 1000 px (celular e tablet) | Antes | Agora |
|---|---|---|
| Ao lado do aparelho | O boneco que fala e o cartão «Agenda · sexta» vinham por baixo do aparelho e contavam a mesma marcação outra vez | Saem. A agenda da clínica é só o último passo dentro do aparelho |
| Legenda de cada passo | Balão rosa inclinado por cima da tela do aparelho | Cartão branco por baixo do aparelho, com o boneco (acena; festeja com o horário marcado) e o texto do passo. Altura fixa de 72 px, a página não salta |
| Momentos sem legenda (vazio e «digitando») | — | O cartão mantém o passo anterior em vez de ficar vazio (`data-cap` no script; o `data-note` do computador não muda) |

**Verificado em local (15/12/2026):** build de produção; no navegador a 390, 360, 768 e 1280 px, sem rolagem horizontal; o texto mais longo da legenda cabe em duas linhas a 360 px; no computador o cartão não existe e os balões e o cartão da agenda continuam como antes. No simulador do iPhone 16 Pro, o cartão fica por baixo do aparelho e nada o tapa. Não verificado: tema de «menos movimento» no aparelho.

## Seis seções, movimento e o boneco (14/12/2026)

**Confirmado** (Paulo Santos, 14/12/2026, America/Sao_Paulo). Sete decisões, uma a uma, sobre o canvas privado «Melhorias da landing page do Tredane»; o movimento e o boneco sobre o canvas privado «Landing Tredane: animações e o boneco» (quadros 1440 px, 390 px e 390 px com a barra), com «Sim, fala» para o boneco falar como o agente e «Sim, implementa» para levar ao site. A redação nova segue **Proposta** até Paulo a ver no site. **Publicado** a 14/12/2026, a partir do branch do PR #1353, a pedido do Paulo («abre o PR e publica em staging e produção»): staging (staging.tredane.com) versão `e0cf79ec` do Worker `tredane-site-staging`; produção (tredane.com) versão `638f6778` do Worker `tredane-site-production`. Conferido depois do deploy só que o HTML publicado tem a estrutura nova; a página publicada não foi vista num navegador.

**Revê:** a [«Ordem das seções, repetições e perguntas»](#ordem-das-seções-repetições-e-perguntas-12122026) (os botões no meio de «Confiança» e de «Feito para equipe» saem; a ordem passa a ser a de baixo), a [«Estrutura enxuta e planos em seção própria»](#estrutura-enxuta-e-planos-em-seção-própria-05122026) (os planos voltam para dentro do piloto) e, na [«Direção Pele e luz»](#direção-pele-e-luz-12122026), as linhas «Por que um agente», «Sinal por Pix», «Para quem é», «Planos», as etiquetas das quatro funções na abertura e o ponto «a agenda da clínica não é um cartão fixo ao lado do aparelho». Cores, fontes, botões, cena de doze momentos e seletor «Estética | Saúde» ficam como estavam.

| # | Decisão | Agora no site |
| --- | --- | --- |
| 1 | Juntar planos e piloto | Uma seção «Piloto e planos» (`#piloto`). Os três preços entram no cartão escuro do piloto, por baixo da citação: «Depois do piloto, os planos de referência. Toda a equipe acessa, em qualquer plano.» Sai a faixa «Algum plano cabe na sua clínica?» e o seu botão. `#planos` continua como âncora dos preços («Ver planos» na abertura) |
| 2 | Fundir «Por que um agente» em «Como funciona» | O título passa a «A cliente quer marcar agora. A clínica só responde amanhã.» (no exemplo de saúde, «O paciente…»), com «Com o Tredane, a resposta sai na hora, de noite e de dia. E a cliente resolve sozinha, sem ligar e sem esperar:» ao lado. Saem o cartão lilás, o título «O que a cliente resolve sozinha.» e o boneco que esperava |
| 3 | Sinal por Pix em faixa curta | Faixa âmbar dentro de «Feito para equipe»: «Sinal por Pix, nos serviços que você escolher.» / «Marcou, pagou o sinal, garantiu. O dinheiro cai direto na sua conta, e a política de cancelamento aparece antes do pagamento.» e a etiqueta que passa de «Aguardando sinal» a «Sinal pago · sexta 10:00 garantida». Saem a seção própria, os três pontos e o cartão com a conversa |
| 4 | «Para quem é» num cartão do piloto | Cartão ao lado de «A clínica recebe» e «O que pedimos», por baixo do cartão escuro: Estética, Saúde por sessão (em atendimento particular) e «Não faz: convênio e plano de saúde, prontuário, consultório médico e odontologia.» Sai do menu |
| 5 | Abertura | Cartão fixo «Agenda · sexta» ao lado do aparelho (Júlia Santos às 09:00; às 10:00 «Livre» até a marcação e depois a pessoa da cena com «Novo»; «Ninguém parou para responder.»). Saem as quatro etiquetas Marcar, Remarcar, Cancelar e Tirar dúvidas |
| 6 | Botão fixo no celular | Até 760 px, depois da abertura, uma barra no fundo com «Piloto gratuito / Sem formulário» e «Conversar no WhatsApp» (mensagem do topo). Some quando o piloto está na tela. Saem, em todas as larguras, os botões do fim de «Confiança» e de «Feito para equipe» |
| 7 | «Agente» em vez de «IA» | «Dúvida de saúde nunca é respondida pelo agente. Vai para a sua equipe.»; «O que o agente responde sozinho?»; «E se o agente errar?» («… vêm do seu cadastro, não do agente»); «… e devolve para o agente quando terminar.» «IA» fica só em «responde que é uma IA». Ficam seis perguntas à vista e «Ver as outras 5 perguntas» abre as restantes |

**Menu:** Como funciona, Confiança, Para a equipe, Piloto e planos, Perguntas. Seções: abertura, Como funciona, Pode confiar, Feito para equipe (com o Pix), Piloto e planos (com Para quem é), Perguntas.

**O boneco** (desenho de `docs/design/tools/boneco.py`; o gesto `festejar` entrou em `site/src/components/boneco.generated.ts`, gerado, sem edição à mão):
- Abertura: por cima do cartão da agenda (no celular, ao lado dele, por baixo do aparelho). Acena com o balão «Oi! Eu respondo por aqui.»; quando o horário é marcado na cena, salta com os braços no ar e confete e o balão passa a «Marcado!». Fala como o agente (Paulo, «Sim, fala»).
- «Pode confiar»: acolhe sobre um disco branco (só a partir de 761 px, como antes).
- Citação do piloto: aceno pequeno, sem olhos. Perguntas: olha para os lados (só a partir de 901 px).
- Celular: acena dentro da barra fixa, à esquerda de «Piloto gratuito» (36 px; some abaixo de 360 px; até 440 px o botão perde o ícone para o texto caber numa linha). Antes espreitava 44 px acima da barra e ficava por cima do texto que rolava por baixo, por exemplo «equipe.» e «Nova conversa: Carla Dias» (Paulo, 15/12/2026, «fix the mascot overlap»); a regra passa a ser que nada da barra sai da sua caixa.
- Sempre `aria-hidden`; o balão também é decorativo, porque a cena já tem a sua descrição.

**Movimento:** anel que pulsa no «Quero minha agenda cheia»; em «Como funciona» os cartões levantam um de cada vez a cada 2 s e o controle de cada um cresce; em «Feito para equipe» os avisos chegam um a um, «Precisa de alguém» pulsa e a etiqueta do Pix troca de estado; os blocos sobem 28 px ao entrar na tela (só onde o navegador tem `animation-timeline: view()`), sem mudar a opacidade; nas perguntas o «+» roda e a resposta aparece. Os laços só correm com a seção na tela e os desenhos do boneco na abertura param fora dela. Com «menos movimento» nada se move e o boneco fica na pose parada; sem script a cena fica no fim (marcado), o seletor não aparece e a barra fixa não existe.

**Contraste dos pares novos** (WCAG 2): lilás `#CBB8FF` (preço anual) sobre a caixa do plano no cartão escuro `#2E2145` 8,3:1; `#E3D9F6` sobre a mesma caixa 10,9:1; âmbar `#7A4B00` sobre a faixa `#FFF1D6` 6,6:1 e sobre branco 7,4:1; rosé `#8C2F52` sobre `#F9E1E8` 6,4:1; branco sobre sálvia `#17604A` («Novo») 7,5:1; sálvia sobre `#DDF1E8` 6,3:1.

**Onde o site difere do canvas, de propósito:**
- No celular o cartão da agenda e o boneco ficam por baixo do aparelho, lado a lado, e não por cima do ecrã: por cima tapariam a resposta do agente e as legendas.
- No computador a legenda rosé da cena passa a sair pela direita do aparelho, porque à esquerda ficam agora o boneco e o cartão da agenda.
- O canvas encurta o balão do celular para «Oi!»; o site usa a mesma frase em todas as larguras.

**Verificado na página publicada (14/12/2026, tredane.com, Chrome 159):**
- **Lighthouse:** desktop 99 em desempenho e 100 em acessibilidade, boas práticas e SEO; celular 100 nas quatro. A primeira corrida no celular deu 68 (TBT de 3,6 s, uma tarefa longa sem script atrás); três corridas seguintes deram 100 (TBT 0 ms, LCP 0,9 s), e o mesmo build servido localmente também deu 100, com e sem animações. Tratado como variação do ambiente, não como defeito. Staging: 100, 100 e 100 (SEO 69, por causa do `noindex`).
- **axe-core** (WCAG 2.0 a 2.2 A e AA e boas práticas, via `puppeteer-core`): 0 violações a 390 e a 1440 px. Contraste «incompleto» (o axe não decide sobre degradê ou sobreposição): título, linha de apoio, nota do botão e legendas da abertura sobre o banho de cor (pior ponto 6,0:1, já calculado acima), e, a 1440 px, a citação do Paulo e a linha da foto, tinta sobre o cartão branco do piloto.

**Em aberto** (não bloqueia o desenvolvimento): o «reduzir movimento» visto num navegador; leitor de ecrã (VoiceOver) e um celular real, incluindo a barra fixa com o teclado e a área segura do iPhone. Os mocks em `docs/design/landing/` continuam na estrutura anterior.

## Direção Pele e luz (12/12/2026)

**Confirmado** (Paulo Santos, 12/12/2026, America/Sao_Paulo, «implementa tudo do canvas»; [DEC-284](decisions.md)). **Substitui** a [«Direção violeta e lima»](#direção-violeta-e-lima-23112026) na landing. É uma mudança só de visual: textos, ordem das seções, links, preços, perguntas, rodapé legal, meta tags e o comportamento da cena do hero e do seletor «Estética | Saúde» ficam como estavam. Desenho aprovado: os quadros «Landing no desktop» (1440 px) e «Landing no celular» (390 px) do canvas privado da direção. **Ainda não publicado.**

| O quê | Agora |
| --- | --- |
| Fundo e cartões | Página clara `#FAF8FD`; cartões brancos com contorno `#E9E2F3`, cantos de 20 px e sombra violeta suave |
| Uma cor por assunto | Abertura com dois banhos de cor (rosé e lilás); «Por que um agente» num cartão lilás `#EEE8FB`; «Como funciona» com uma cor por função (marcar em sálvia, remarcar em lilás, cancelar em rosé, tirar dúvidas em âmbar); «Pode confiar» numa faixa sálvia `#DDF1E8`; «Sinal por Pix» num cartão âmbar `#FFF1D6`; «Para quem é» com um cartão rosé `#F9E1E8` (Estética) e um sálvia (Saúde por sessão); «Planos» numa faixa branca |
| Único bloco escuro | O piloto, num cartão Tinta `#211339` com botão branco e a citação num cartão branco. A abertura, «Pode confiar» e o Pix deixam de ser escuros |
| Botões | Cápsulas. «Quero minha agenda cheia» em violeta `#4C259E` com texto branco; «Conversar no WhatsApp» em Tinta (branco no cartão do piloto); «Prefiro e-mail» em contorno |
| Lima `#D5FF55` | Só nos botões «Abrir agenda» e «Confirmar» dentro do aparelho da cena, com texto e contorno Tinta. Sai do resto da página |
| Fontes | Fraunces 500 nos títulos (H1, H2), nos preços dos planos, na citação do piloto, em «Estética», «Saúde por sessão», na frase da faixa de confiança e nos títulos das telas da cena; Roboto 400, 500 e 700 no resto. Hospedadas no site (`@fontsource/fraunces` 5.3.2 e `@fontsource/roboto` 5.3.0, só o recorte latino e esses pesos, `font-display: swap`). A Geist sai da página; o pacote fica só para gerar a imagem de partilha (`site/capturas/og-image.html`), que não mudou |
| Logotipo | Cabeçalho e rodapé passam ao horizontal em cores (`/tredane-horizontal-cor.svg`, símbolo violeta), que já era usado na cena |
| Boneco | O boneco do símbolo aparece cinco vezes: acena ao lado do aparelho na abertura, espera em «Por que um agente», acolhe em «Pode confiar» (só no computador), acena pequeno na citação do piloto e olha para os lados junto às perguntas (só no computador). É SVG em linha com SMIL e CSS (`site/src/components/Boneco.astro`, gerado de `docs/design/tools/boneco.py`), sempre `aria-hidden`, sem biblioteca e sem JavaScript; com «menos movimento» fica parado |
| Cena do hero | Os mesmos doze momentos, legendas, relógio, pontos e etiquetas de dono. Muda a pele: moldura Tinta sobre fundo claro, balões brancos e sálvia, legenda em etiqueta rosé (à esquerda do aparelho no computador, à direita no celular), «Celular da clínica» e o aro do aparelho em sálvia no último momento |
| Abertura | As três provas e «Ver planos» passam a um cartão branco. No celular, o seletor «Estética \| Saúde» fica antes do aparelho e as quatro funções voltam a ser etiquetas |
| Piloto | A citação e a foto do Paulo ficam num cartão branco ao lado do título; «A clínica recebe» e «O que pedimos» ficam lado a lado por baixo |
| Perguntas | Lista num cartão branco; o «+» fica num círculo lilás e, aberto, num círculo Tinta |

**Onde o site difere do desenho, de propósito** (o desenho abrevia; vale o conteúdo e o comportamento do site):
- A agenda da clínica não é um cartão fixo ao lado do aparelho: continua a ser o último momento da cena, dentro do aparelho.
- O rodapé mantém as quatro linhas legais; as perguntas abrem e fecham com `<details>` e o «+» roda para «×» (o desenho mostra uma seta); a citação usa a foto do Paulo, não as iniciais.
- «Entrar» continua a sair do cabeçalho até 480 px e o menu até 1100 px, pela regra do [cabeçalho](#cabeçalho-em-todas-as-larguras-12122026).
- Os títulos usam o corte fixo da Fraunces 500. O desenho usa a Fraunces variável do Google Fonts, com tamanho óptico, que deixa os títulos grandes com traços mais finos.
- O exemplo escolhido no seletor leva um aro violeta, que o desenho não tem: branco sobre lilás não chega a 3:1.
- A meta tag `theme-color` continua `#FBF9FF` (as meta tags não mudaram nesta rodada); o fundo novo é `#FAF8FD`.

**Camadas de CSS:** `global.css` → `pele-e-luz.css` (cores de base, fonte e foco de todas as páginas, incluindo as legais) e, só na página inicial, `landing.css`, reescrito nesta direção. `coral-menta.css` e `violeta-lima.css` foram apagados: só restavam neles as variáveis de cor e o foco. `global.css` ainda guarda regras de classes antigas que nenhuma página usa.

**Contraste** (calculado pela fórmula da WCAG 2; texto normal pede 4,5:1):

| Texto | Fundo | Razão |
| --- | --- | --- |
| Tinta `#211339` | página `#FAF8FD` / branco | 16,4:1 / 17,3:1 |
| Tinta | lilás `#EEE8FB` / sálvia `#DDF1E8` / âmbar `#FFF1D6` / rosé `#F9E1E8` | 14,4:1 / 14,7:1 / 15,5:1 / 13,9:1 |
| Secundário `#5E5168` | página / branco | 7,0:1 / 7,4:1 |
| Secundário | lilás / sálvia / âmbar | 6,2:1 / 6,3:1 / 6,6:1 |
| Secundário | rosé (pior ponto do banho de cor da abertura) | 6,0:1 |
| Secundário | `#E9E2F3` («Escolha um horário») | 5,8:1 |
| Violeta `#4C259E` (sobretítulo, link, linha de apoio, foco) | página / branco / lilás / rosé | 9,6:1 / 10,2:1 / 8,5:1 / 8,2:1 |
| Violeta (foco) | sálvia / âmbar | 8,6:1 / 9,1:1 |
| Branco | violeta `#4C259E`; ao passar o mouse `#3B1D7E` | 10,2:1; 12,6:1 |
| Branco | Tinta; ao passar o mouse `#3A2560` | 17,3:1; 13,0:1 |
| Sálvia `#17604A` | sálvia `#DDF1E8` / branco / página | 6,4:1 / 7,5:1 / 7,1:1 |
| Âmbar `#7A4B00` | âmbar `#FFF1D6` | 6,6:1 |
| Rosé `#8C2F52` | rosé `#F9E1E8` / branco | 6,4:1 / 7,9:1 |
| Tinta | lima `#D5FF55`; pressionado `#C2EB3C` | 15,0:1; 12,5:1 |
| `#E3D9F6` (piloto) | Tinta / caixas do piloto (`#2E2145`) | 12,8:1 / 10,9:1 |
| `#CBB8FF` («Em piloto», «Vamos começar?») | Tinta; pior ponto do brilho (`#412488`) | 9,7:1; 6,5:1 |

O lima nunca aparece como texto nem sobre fundo claro sem o contorno Tinta. Contornos de cartão (`#E9E2F3`) e tracejados (`#CBB8FF`) são decorativos e ficam abaixo de 3:1; os cartões distinguem-se também pela sombra.

**Verificado em local (12/12/2026):** `astro check` sem erros e `astro build` concluído. No Chromium do Playwright, sobre o build servido em local, com «Entrar» presente:
- sem rolagem horizontal em 24 larguras de 320 a 1920 px (incluindo os dois lados de 340, 400, 480, 600, 1000 e 1100 px), em Estética e em Saúde; o menu aparece só a partir de 1101 px, nenhum link do cabeçalho quebra e nenhum botão fica em duas linhas;
- **axe** 4.14.0 (WCAG 2.0 a 2.2 AA e boas práticas, «menos movimento»): 0 violações a 390 e a 1440 px, em Estética e em Saúde, com a cena na conversa, na página e na agenda e com duas perguntas abertas. Os itens «a rever» são o contraste sobre o degradê da abertura e sobre o cartão da citação, calculados à mão na tabela acima;
- a cena toca os momentos todos e alterna o exemplo, sem erros no console; sem JavaScript fica na agenda da clínica e o seletor não aparece; o foco é visível no cabeçalho, nos botões, no seletor, nas perguntas e no rodapé (branco no cartão do piloto);
- a página só pede arquivos do próprio site (quatro fontes `woff2`, cerca de 84 KB no total);
- revisão visual a 1440, 1100, 768 e 390 px, seção a seção contra os dois quadros do desenho.

**Em aberto:**
- Lighthouse não foi medido de novo (local nem publicado); o 100 de 12/12/2026 é da versão anterior.
- Não foi visto em aparelho real nem no iOS Simulator; o boneco (SMIL) só foi visto no Chromium.
- Teste manual com leitor de tela.
- Paulo: se os títulos devem usar a Fraunces variável (com tamanho óptico, como no desenho), que pesa mais; se a agenda deve também aparecer como cartão fixo ao lado do aparelho; se «Entrar» volta ao cabeçalho no celular, como no desenho; e a cor do `theme-color`.
- A imagem de partilha (`og-image.png`), o favicon e os mocks de `docs/design/landing` continuam na direção anterior.

## Proof do hero: remarcação e cancelamento (19/11/2026)

**Confirmado** (Paulo Santos, 19/11/2026, America/Sao_Paulo, screenshot; alinhado à **DEC-202**): a frase «Remarcação e cancelamento vão para a equipe» sai do proof sob a abertura. Texto final do terceiro item: «Marca, remarca e cancela na página da cliente». FAQ «O que a IA responde sozinha?» e o bloco «Pode confiar» deixam de dizer que remarcação/cancelamento vão para a equipe pelo chat; saúde e pedido de uma pessoa continuam a ir.

## Contacto do piloto e preços de referência (19/11/2026)

**Confirmado** (Paulo Santos, 19/11/2026, America/Sao_Paulo):

| Item | Valor |
| --- | --- |
| Quem acompanha o piloto | Paulo Santos (foto em `site/src/assets/paulo-santos-piloto.jpg`) |
| Frase no cartão (ao lado da foto) | **Confirmado** (Paulo Santos, 19/11/2026): «Dúvidas no começo? Fala comigo no WhatsApp.» Substitui «Acompanha o piloto…» / «Fica com a sua clínica…» (jargão e vago para o público da clínica). |
| WhatsApp Tredane | `+55 61 99588 8039` → `wa.me/5561995888039` |
| Estúdio | mensal R$ 149 · no anual R$ 124 · 1 profissional (DEC-230) |
| Clínica | mensal R$ 247 · no anual R$ 206 · até 4 profissionais (DEC-230) |
| Casa | mensal R$ 397 · no anual R$ 331 · até 10 profissionais |

**Revisão DEC-230 (Confirmado, Paulo, 05/12/2026):** os planos contam só profissionais; login deixa de ser dimensão de cobrança e toda a equipe acessa em qualquer plano. Frase **Proposta** para a página: «Toda a equipe acessa, em qualquer plano.» Aplicado em `site/src/pages/index.astro` (tabela de planos e FAQ «Quanto custa?») em 05/12/2026; a frase Proposta ainda não está na página. A proposta de UI/UX no [canvas privado](https://claude.ai/artifact/TXyvfZEBe5euEm3Dv42BSD) (planos em seção própria, «Como ajuda» e «Na prática» numa só, abertura do celular) continua **Proposta**.

Na página (`site/src/pages/index.astro`): o bloco do piloto mostra a foto, o nome e a frase do cartão acima; os CTAs de WhatsApp usam o número; a tabela de planos e a FAQ «Quanto custa?» usam estes valores. Os mocks em `docs/design/landing` podem ficar atrás; a fonte activa é `site/` e este documento. E-mail comercial continua **Em aberto** (só aparece se `PUBLIC_CONTACT_EMAIL` for real).

## Estrutura enxuta e planos em seção própria (05/12/2026)

**Confirmado** (Paulo, 05/12/2026, America/Sao_Paulo, «implement the canvas proposal in site/»), sobre a revisão de UI/UX no [canvas privado](https://claude.ai/artifact/TXyvfZEBe5euEm3Dv42BSD). A paleta violeta e lima, a fonte, o logo, o contato só por WhatsApp e os títulos e botões Confirmados **não mudam**. Implementado em `site/src/pages/index.astro` e `site/src/styles/estrutura-dez.css` (carregada depois de `violeta-lima.css`).

- **Problema medido no site anterior:** 7.404 px no computador (1440) e 11.731 px no celular (375); os planos começavam por volta de 8.700 px no celular, dentro do bloco do piloto (2.284 px), sem link no menu; a mesma conversa da Lívia aparecia três vezes (abertura, «Como ajuda» e «Na prática»); no celular, as telas do aplicativo começavam a 700 px.
- **Ordem nova (8 seções → 8, uma trocada):** Abertura; Na prática (com os dois ganhos de «Como ajuda» em linha: «Cresce sem virar bagunça.» e «Sua equipe cuidando de gente.»); Sinal Pix; Pode confiar; Feito para equipe; **Planos** (nova); Piloto; Perguntas. Sai a seção «Como ajuda» e o cartão com a mini conversa (repetia a história).
- **Menu:** Como funciona, Sinal Pix, Planos, Perguntas (antes: Como ajuda, Na prática, Sinal Pix, Confiança).
- **Abertura:** as três provas sobem para baixo do botão, com ícone; no computador a conversa fica maior (até 330 px) à frente da agenda. No celular o título passa a 34 px e um link «Ver planos» entra ao lado da nota do botão (no lugar de «Ver na prática»), para a conversa aparecer na primeira tela.
- **Planos:** três cartões (preço mensal grande, anual, profissionais), uma linha por plano no celular, e a faixa «Algum plano cabe na sua clínica?» com o botão do WhatsApp. Frase nova: «Toda a equipe acessa, em qualquer plano.» (DEC-230).
- **Piloto:** faixa escura de ponta a ponta só com o piloto (convite, botão, Paulo e as duas listas). Saem a tabela de planos e «Estado atual: em piloto.», que repetia o sobretítulo.
- **Perguntas:** «Quanto custa?» passa a segunda. Respostas sem mudança.
- **Visual:** saem as linhas de seda, os anéis, a flor de oito pétalas, as luzes e o halo do Pix (**revê** os motivos de fundo de 13/11/2026); os fatos de «Feito para equipe» ficam em lista, sem cartões. A entrada ao rolar só desliza e não esconde mais o conteúdo (revê «Header fixo e animações», 05/11/2026), para um salto pelo menu não cair numa seção vazia; as cenas de «Na prática» e do Pix continuam.
- **Medido em 05/12/2026:** `astro check` sem erros; 6.617 px no computador e 10.014 px no celular; planos a 6.727 px no celular; sem rolagem horizontal em 360, 375 e 1440 px; revisão visual em 1440 e 375 px. Cores de texto reaproveitam pares já medidos da direção violeta e lima.
- **axe e Lighthouse (05/12/2026, build de produção servido em local, Chrome sem janela):** axe 4.14 (WCAG 2.0 a 2.2 A/AA e boas práticas), com as cenas tocadas e todo o conteúdo revelado, achou 2 problemas, corrigidos: o estado «Aguardando sinal» da cena do Pix esmaecia a 55% depois do pago e o texto caía para 4,1:1 e 2,85:1 (o esmaecimento sai; vinha de 05/11/2026); `aria-label` num `div` sem papel no rodapé legal (sai). Depois: **0 violações em 390 e 1440 px**. Os 10 textos que o axe deixa «a rever» por estarem sobre o degradê da abertura foram medidos à mão contra as duas pontas (`#211339` e `#291744`): o menor é 10,8:1. **Lighthouse 13.7:** 100 em desempenho, acessibilidade, boas práticas e SEO, no celular (LCP 1,4 s, CLS 0) e no computador (LCP 0,3 s, CLS 0); medido em local, sem a rede real. Cumpre LP-AC-06 nesta medição. **Em aberto:** teste manual com leitor de tela e repetir o Lighthouse no domínio publicado; o mock em `docs/design/landing` segue desatualizado.

## Fundos: folhas, luz e ritmo (05/12/2026)

**Confirmado** (Paulo Santos, 05/12/2026, «Yes, implement» sobre a proposta no canvas «Landing Tredane: fundos de seção com mais energia»). Problema: os fundos das seções pareciam chapados e sem energia. Pedido: mais energia, sem ruído e com harmonia. Três regras para a página inteira, em `site/src/styles/fundos.css` (carregada depois de `estrutura-dez.css`):

- **Folhas:** cada seção sobe sobre a anterior com o topo arredondado (`--sheet`, 28 a 56 px).
- **Luz:** um disco violeta, com centro aceso e borda que encontra o fundo, atrás das telas da abertura, na cena do Pix, atrás da tela de «Feito para equipe» (em lilás), no convite de Planos e no canto do Piloto. É sempre a mesma forma. Revê a retirada de halo e disco da estrutura enxuta (mesmo dia), agora com uma forma só.
- **Ritmo:** escuro, lilás, claro, violeta, claro, lilás, escuro, claro, e o rodapé em lilás. «Pode confiar» deixa de ser painel dentro do claro e vira faixa violeta de ponta a ponta. Em «Na prática» e «Planos», a trama de pontos volta, mas some a partir de um canto.

Lima continua só sobre escuro, em mais lugares: ícones de «Pode confiar», passo 4 da história (agora no escuro da marca), «Sinal pago» na cena do Pix (que passa a ser um palco escuro), confirmação da abertura e «Vamos começar?» no título do piloto.

- **axe e Lighthouse (05/12/2026, build de produção em local):** axe 4.14 com **0 violações em 390 e 1440 px**. Os textos que o axe deixa «a rever» por estarem sobre discos e tramas foram medidos contra a cor mais clara que pode ficar atrás de cada um. Os menores: 4,54:1 na nota da abertura (`#E3D9F6` contra o centro do disco, `#6B43D8`), 4,60:1 nos textos de «Na prática» contra um ponto da trama, e 4,10:1 no destaque grande do título da abertura (limite 3:1). **Lighthouse 13.7:** celular 99 em desempenho (LCP 1,4 s, CLS 0,001) e 100 nas outras; computador 100 nas quatro (LCP 0,3 s, CLS 0). Cumpre LP-AC-06.
- **Em aberto:** os mesmos itens da estrutura enxuta (leitor de tela, Lighthouse no domínio publicado e mock em `docs/design/landing`).
- **Rolagem mais leve (05/12/2026, Paulo relatou rolagem «engasgando» no staging):** no Chrome do Mac não reproduziu (quadros estáveis em 16,7 ms e custo de pintura igual ao da produção, por rolagem programada e por roda do mouse). Mesmo assim saíram as técnicas que costumam pesar no Safari e no celular, sem mudar o desenho: a trama de pontos some por uma camada de fundo em vez de máscara; os discos de «Pode confiar» e do Piloto passam a ser desenhados no próprio fundo, e as seções deixam de recortar o conteúdo (`overflow: hidden`); o desfoque atrás do cabeçalho fixo sai (não se via com o fundo a 96%); as telas da abertura param de balançar quando a abertura sai da tela. Corrigido junto: «Perguntas» não tinha fundo próprio, e o topo arredondado não aparecia sobre o Piloto. Medido em local: axe 0 violações em 390 e 1440 px; Lighthouse 100 nas quatro categorias no celular e no computador. Publicado em staging no mesmo dia; **Confirmado** por Paulo Santos (05/12/2026): «It's smooth now», no aparelho e navegador onde tinha visto o problema.

## O produto em cena (05/12/2026)

**Confirmado** (Paulo Santos, 05/12/2026, America/Sao_Paulo: «Sim, implementa», sobre o canvas «Landing Tredane: o produto em cena»; e «adiciona a landing page a descricao funcionalides - marcar, reagendar, cancelar e pedido de informacoes da clinica»). Vale para a landing; não muda nenhuma decisão de produto.

- **Seção nova «A página da cliente» (`#agenda`), entre «Na prática» e «Sinal por Pix».** Fundo escuro com o disco de luz. Um celular desenhado toca sozinho cinco passos (botão «Abrir agenda» no WhatsApp, serviço, hora, revisão, «Horário marcado»), com uma legenda por vez, cinco barras de progresso, botão de pausar e toque na tela para avançar. Só toca com a seção na tela; com `prefers-reduced-motion` começa pausada e sem animação.
- **Seção própria «O que a cliente resolve sozinha» (`#funcionalidades`), entre «A página da cliente» e «Sinal por Pix».** Desenhada no canvas «Landing Tredane: marcar, remarcar, cancelar e tirar dúvidas» e aprovada por Paulo («Sim, implementa», 05/12/2026); substitui os quatro cartões compactos que estavam dentro da demonstração. Fundo lilás, para manter o ritmo escuro → lilás → claro. Quatro cartões, cada um com um recorte desenhado e uma frase: Marcar, Remarcar e Cancelar marcados «Na página» (DEC-202; REQ-112 a REQ-114; DEC-198, direção Confirmada) e Tirar dúvidas marcado «No chat», em cartão escuro: preço, duração, horário de funcionamento e localização, com o cadastro da clínica (DEC-202, DEC-211). Nota no fim: saúde e pedido de falar com alguém vão para a equipe. O pedido dizia «reagendar»; a landing usa «Remarcar», o termo do produto e do proof da abertura.
- **«Feito para equipe» (`#equipe`) passa a mostrar três recortes desenhados do painel** (conversas com «Precisa de alguém» no topo; agenda com sala, preparo e bloqueio; avisos em tempo real) em vez da captura da tela Conversas. Ficam dois fatos: «Papéis claros» e «Dados separados». O movimento dos recortes também só corre com a seção na tela.
- **Ilustração, não captura.** Nomes, datas e valores são fictícios e a seção diz isso. A demonstração resume a página em três passos; o mock tem também o passo das variantes (C-03).
- **Limites (Em aberto, decisão do Paulo antes de publicar em produção):** (1) os mocks C-01 a C-13 e o ADR-0018 seguem **Proposto** e a página web da cliente só está ligada em staging; a landing descreve-a como funcionalidade do produto. (2) O cancelamento de marcação com sinal pago ainda mostra «Pedir à equipe» até o backend aplicar a janela de crédito (REQ-114, regras **Propostas**); a landing diz só «Cancela pela página», sem falar de sinal. (3) ~~O passo 3 de «Na prática» ainda mostra a confirmação dentro do WhatsApp~~: resolvido em «Uma história só», abaixo.
- **Medições (05/12/2026, build local, já com `#funcionalidades`):** axe com 0 violações a 390 e 1440; Lighthouse 100 em desempenho, acessibilidade, boas práticas e SEO no celular e no computador (CLS 0,001 e 0); rolagem a 16,7 ms por quadro, sem quadros acima de 25 ms. Não publicado em staging nem em produção.

## Uma história só (05/12/2026)

**Confirmado** (Paulo Santos, 05/12/2026, America/Sao_Paulo: «sim» ao desenho e «Sim, implementa» sobre o canvas «Landing Tredane: uma história só», depois de avisado de que a cena do «antes» e «na mesma noite» são afirmações novas). Revê a ordem e os exemplos de «O produto em cena»; não muda nenhuma decisão de produto.

- **Ordem nova:** abertura, Antes, Na prática, Sinal por Pix, O que a cliente resolve sozinha, Feito para equipe, Pode confiar, Planos, Piloto, Perguntas. Fundos: escuro, lilás, escuro, claro, lilás, claro, violeta, lilás, escuro, claro.
- **Uma protagonista.** A Lívia (axila e meia perna, sexta 06/11 às 10:00, Paula, Sala 1) aparece da abertura aos recortes da equipe. Sai a segunda cliente («Marina», limpeza de pele, quinta 14:00).
- **Seção nova «Antes» (`#antes`):** «A cliente quer marcar agora. A clínica só responde amanhã.» Três momentos (21:40, 08:15, 08:20) e a virada «Com o Tredane, a Lívia tem a resposta às 21:40». É uma cena ilustrativa, dita como tal na página, sem números nem promessa de resultado.
- **«Na prática» e «A página da cliente» passam a ser uma seção (`#conversa`).** Saem os quatro cartões da história, incluindo o passo 3 que mostrava a confirmação dentro do WhatsApp (anterior à DEC-202). Fica a demonstração: a Lívia pergunta o preço, recebe o preço cadastrado e o botão «Abrir agenda», escolhe o serviço e a hora, confirma e o horário entra na agenda. Título: «Do «oi» ao horário marcado, na mesma noite.» As zonas aparecem resumidas no serviço e na revisão; a demonstração continua sem o passo próprio das variantes (C-03).
- **Sinal por Pix** vira capítulo da mesma história: «E se você quiser garantir o horário da Lívia?», com a mesma depilação de sexta às 10:00.
- **Recortes alinhados:** os de «O que a cliente resolve sozinha» e de «Feito para equipe» usam a sexta 10:00 da Lívia; no recorte do chat, as perguntas passam a ser de horário de funcionamento e localização (horário fictício). «Cresce sem virar bagunça» e «Sua equipe cuidando de gente» mudam para «Feito para equipe».
- **Em aberto:** (1) a frase do Paulo no Piloto não entrou: falta o texto dele. (2) As capturas da abertura ainda mostram a proposta confirmada no chat e «marcada pela IA»; trocar quando houver capturas do aplicativo real. (3) Continuam os limites de «O produto em cena»: página da cliente **Proposto** e só em staging; cancelamento com sinal pago pela equipe (REQ-114).
- **Medições (05/12/2026, build local):** axe com 0 violações a 390 e 1440; Lighthouse 100 em desempenho, acessibilidade, boas práticas e SEO no celular e no computador (CLS 0). Não publicado em staging nem em produção.


## Fundos que se movem e a tira (05/12/2026)

Origem: pedido de Paulo Santos (05/12/2026, America/Sao_Paulo): fundos dinâmicos, «more lively and exciting without creating noise», e «Na prática» «takes a lot of vertical space and it is difficult to follow the sequence, depends on timing when the user scrolls». Desenho no canvas [«Landing: fundos dinâmicos e «Na prática»»](https://claude.ai/artifact/Ntg8pQ2sqTjAYNhDSvPpfT), com duas opções para a seção. Vale para a landing; não muda nenhuma decisão de produto.

- **«Na prática» vira uma tira (`#conversa`). Confirmado** (Paulo: «Opção A, a tira»). Os cinco passos ficam à vista de uma vez, numerados da esquerda para a direita, cada um com um recorte desenhado e a legenda: No WhatsApp (pergunta o preço), Na página (serviço, hora, confirmação) e Na sua agenda (horário marcado). **Revê** «O produto em cena» e «Uma história só» neste ponto: saem o celular que tocava sozinho, as cinco barras, o botão de pausar, o «dedo» lima e o aviso «Entrou na agenda da clínica». Nada troca com o tempo. O controle que a Lívia usa em cada passo tem contorno lima. Textos, nomes e valores são os mesmos de antes; a legenda do passo 1 passa a «Pergunta o preço», porque «No WhatsApp» já está no rótulo.
- **Sem rolagem lateral. Confirmado** (Paulo, 05/12/2026: «nao gosto que o usuario tenha de scrollar o na pratica»; «Sim, implementa» sobre o canvas [««Na prática» sem rolagem lateral»](https://claude.ai/artifact/DG9xXMTxBSEjMQQ5RMkPyx)). A primeira versão da tira era, abaixo de 1080 px, uma fila que a pessoa arrastava para o lado; saiu no mesmo dia. Abaixo de 960 px os cinco passos empilham numa linha do tempo vertical: número lima ligado ao seguinte por um traço, a legenda no meio (com «No WhatsApp», «Na página» ou «Na sua agenda» por cima) e, à direita, uma caixa de 136 px só com o controle do passo («Abrir agenda»; «Depilação a laser · 40 min»; 09:00 e 10:00; Confirmar; «Horário marcado»). A partir de 960 px ficam as cinco colunas com os recortes inteiros.
- **Altura medida (servidor local):** 818 px em 1440, 853 px em 820 e 1.060 px em 390. A seção usa menos respiro que as outras (64 a 96 px em vez de 72 a 128). A altura anterior não foi medida nesta rodada.
- **Movimento nos fundos. Confirmado** (Paulo Santos, 05/12/2026, «Ficam assim», depois de ver em staging). O desenho segue a página A do canvas. Quarta regra em `site/src/styles/fundos.css`, junto de folhas, luz e ritmo:
  - o disco de luz deriva e cresce um pouco, em ciclos de 22 a 26 s, na abertura, em «Na prática», no palco do Pix, em «Pode confiar» e no Piloto;
  - um anel fino nasce dentro do disco e some na borda dele, a cada 9 s na abertura e 11 s no Piloto;
  - a trama de pontos de «Antes» e «Planos» desliza 24 px a cada 9 s e continua a sumir a partir do canto;
  - as seções claras, o disco lilás de «Feito para equipe» e o convite de Planos ficam parados.
- **Rolagem.** Só `transform` e `opacity`, sem desfoque nem máscara. Em «Na prática», «Pode confiar» e Piloto o disco sai do fundo da seção e passa a uma camada própria (`.luz`), que recorta só a si mesma; a seção continua sem recortar o conteúdo, como ficou em «Rolagem mais leve». A trama usa a camada `.trama`. O movimento só corre com a seção na tela (`.is-live`; na abertura, sem `.is-away`) e para com `prefers-reduced-motion`.
- **Conferido no navegador (servidor local, 1440, 820 e 390 px):** sem rolagem horizontal na página nem na tira, nenhum texto das caixas transborda, sem erros no console, animações ativas só na seção visível.
- **axe e Lighthouse (05/12/2026, build de produção servido em local, Chromium sem janela):** axe 4.14 (WCAG 2.0 a 2.2 A/AA e boas práticas), com a página rolada até o fim e todo o conteúdo revelado: **0 violações em 390 e 1440 px**. O axe deixa «a rever» o contraste dos textos sobre discos e tramas (29 a 390, 41 a 1440); os novos são as legendas da tira e a nota de «Na prática», sobre o disco que agora se mexe. Medidos contra a cor mais clara que pode ficar atrás deles (`#6B43D8`, centro do disco): `#E3D9F6` dá 4,54:1 e `#FFFFFF` 6,14:1. Os rótulos lilás `#DCCBFF` dariam 4,1:1 nesse centro, mas o centro fica na margem de baixo da seção, abaixo da nota final, mesmo com a deriva. **Lighthouse 13.7:** no celular 99 em desempenho (LCP 1,4 s, CLS 0,001, TBT 100 ms) e 100 em acessibilidade, boas práticas e SEO; no computador 100 nas quatro (LCP 0,3 s, CLS 0). Cumpre LP-AC-06 (desempenho de pelo menos 95). Medido em local, sem a rede real.
- **Em aberto:** (1) Repetir o Lighthouse no domínio publicado de produção (em staging o SEO cai por causa do `noindex`). (2) Conferir a rolagem no aparelho onde o Paulo viu o engasgo. (3) O texto alternativo das capturas da abertura não mudou. (4) Não publicado em produção.
- **Publicado em staging (05/12/2026):** `staging.tredane.com`, versão do Worker `2e06417a`. Conferido no navegador a 390 e 1440 px: tira e linha do tempo como em local (1.060 e 818 px), sem rolagem horizontal, `noindex` presente, console sem erros, disco animado com a seção na tela.

## Correções depois da publicação (05/12/2026)

**Confirmado** (Paulo Santos, 05/12/2026, America/Sao_Paulo: «merge the PR and deploy to prodution», depois «fix», sobre os pontos em aberto listados na entrega). Publicado em produção no mesmo dia.

- **Página da cliente em produção:** a nota de que «só está ligada em staging» estava errada. Desde a decisão de 18/11/2026 («tira a flag», [runbook](../implementation/runbooks/pagina-web-cliente.md)) a página faz parte do aplicativo em qualquer ambiente; em 05/12/2026 `app.tredane.com/c/…` responde 200 e `/api/c/state` sem sessão responde 401, como em staging. O ADR-0018 e os mocks C-01 a C-13 continuam **Proposto** como documentos de desenho; a landing descreve uma funcionalidade que está no ar.
- **Cancelamento com sinal pago:** a nota no fim de «O que a cliente resolve sozinha» passa a dizer «Com sinal pago, o cancelamento passa pela equipe» (REQ-114: até o backend aplicar a janela de crédito, a página mostra «Pedir à equipe»).
- **Capturas da abertura e imagem de partilha** (`site/capturas/`, geradas de novo com `gerar.sh`): a conversa mostra a resposta com o botão «Abrir agenda» e o recibo «Agendado: sexta 06/11 às 10:00 … Marcado pela página. Não foi você? Fale com a equipe.» (a frase de `WEB_RECEIPT_SENTENCE`); sai a proposta confirmada no chat. Na agenda e na lista de conversas sai «Marcado pela IA»: o painel só usa essa etiqueta quando quem confirma é a IA (`system:ai-autobook`), não nas marcações da página. Pelo mesmo motivo, os recortes de «Feito para equipe» deixam de dizer «Pela cliente» (na lista fica «Agendado»). As capturas continuam desenhos em HTML com dados fictícios.
- **Frase do Paulo no Piloto (Confirmado, Paulo Santos, 05/12/2026, «tua recomendacao», sobre três opções propostas):** «No piloto, quem configura a sua clínica e responde às suas dúvidas sou eu. O que não funcionar no seu dia a dia, eu corrijo.» Fica antes da foto, na seção «Em piloto». É um compromisso pessoal do Paulo com as clínicas do piloto; rever quando o piloto deixar de ser acompanhado por ele.
- **Medições (build local):** axe com 0 violações a 390 e 1440; Lighthouse 100 nas quatro categorias, celular e computador.

## Critérios de aceite

- **LP-AC-01:** em 360px e 390px de largura não há rolagem horizontal; no computador, o conteúdo fica limitado a 1120px.
- **LP-AC-02:** todos os links e botões têm área de toque de pelo menos 44px e foco visível; a página navega inteira pelo teclado, com link “Ir para o conteúdo”.
- **LP-AC-03:** painel mantém [tokens.json](../design/tokens.json); a landing usa a paleta Coral & Menta aprovada em 16/11/2026 (revisão DEC-044), em `site/src/styles/coral-menta.css`, com contraste de texto ≥ 4,5:1. Validar também foco, hover e header fixo após rolar.
- **LP-AC-04:** a página não carrega recursos de terceiros (fontes, scripts, rastreadores).
- **LP-AC-05:** nenhum texto `[A DEFINIR]`, `[A PUBLICAR]` ou endereço `.example` existe na versão publicada.
- **LP-AC-06:** verificador automático de acessibilidade (axe, regras WCAG 2.0 a 2.2 AA e boas práticas) sem violações em 390px e 1440px, e Lighthouse com 100 em acessibilidade, SEO e boas práticas e pelo menos 95 em desempenho (**Confirmado**, 24/10/2026; exigir 100 foi descartado). Medido em 24/10/2026 na v7 com marcadores: axe 0 violações; Lighthouse 100 em acessibilidade, SEO e boas práticas e 99 em desempenho; repetir antes de publicar. Repetido em 05/12/2026 na estrutura enxuta: axe 0 violações e Lighthouse 100 nas quatro categorias, em local (ver «Estrutura enxuta e planos em seção própria»); de novo no mesmo dia com os fundos novos: axe 0 violações, Lighthouse 99 em desempenho no celular e 100 no resto (ver «Fundos: folhas, luz e ritmo»), de novo a 09/12/2026 em produção, na landing de estética e saúde: axe 0 violações a 390 e 1440 px e Lighthouse 98 em desempenho no celular e 100 no resto (ver «Landing redesenhada para estética e saúde»); e fazer teste manual com leitor de tela (**Em aberto**).
- **LP-AC-07 (SEO):** cada página tem título único, descrição, `lang`, URL canônica, Open Graph com imagem de 1200×630, ícone, `robots.txt`, mapa do site e dados estruturados `Organization` sem informações inventadas.

## Em aberto (bloqueia a publicação, não o desenvolvimento)

| Pergunta | Quem decide |
| --- | --- |
| Domínio de **staging** da landing: `https://staging.tredane.com` (Worker `tredane-site-staging`, `site/wrangler.jsonc` env `staging`) | **Confirmado** (pedido do responsável, 24/10/2026); DNS/custom domain ainda dependem do deploy na conta Cloudflare da zona `tredane.com` |
| Domínio de **produção** do site | Responsável pelo produto |
| Endereço do painel para **Entrar** (`PUBLIC_APP_URL`): produção `https://app.tredane.com`, staging `https://staging.app.tredane.com` | **Confirmado** (Paulo Santos, 18/11/2026) |
| E-mail de contato (hoje `contato@tredane.example`) | Responsável pelo produto |
| WhatsApp do Tredane para o CTA (`PUBLIC_WHATSAPP_URL`) e nome/foto de quem acompanha o piloto | **Confirmado** (Paulo Santos, 19/11/2026): `+55 61 99588 8039`; piloto acompanhado por Paulo Santos com foto em `site/src/assets/paulo-santos-piloto.jpg`. Mensagem pronta do `wa.me` **Proposta** («Quero conhecer o piloto do Tredane») |
| Política de privacidade publicada em `/privacidade`; depende do parecer jurídico ([dossiê](legal-review-brief.md)) e do CNPJ (VAL-13); rastreio GATE-03 em [pilot-gates.md](pilot-gates.md) | Responsável pelo produto + advogado |
| Preços de referência da assinatura na landing (Estúdio / Clínica / Casa) | **Confirmado** (Paulo Santos, 19/11/2026): Estúdio R$ 149 mensal · R$ 124 no anual (1 profissional); Clínica R$ 247 · R$ 206 (até 4 profissionais); Casa R$ 397 · R$ 331 (até 10 profissionais). Alinhado a [unit-economics-assinatura.md](unit-economics-assinatura.md). O piloto é gratuito (**Confirmado**, Paulo Santos, 12/12/2026; ver «Piloto gratuito na página»). Duração do piloto, condição de saída e quem paga a Meta continuam **Em aberto** |
| Logo e marca definitivos (hoje provisórios) | Responsável pelo produto |
| `SITE_URL` de **produção** (canônica, Open Graph e mapa do site; staging usa `https://staging.tredane.com` via `npm run build:staging`) e o e-mail em `PUBLIC_CONTACT_EMAIL` | Responsável pelo produto |
| Medição de visitas: só com ferramenta sem cookies e após a política de privacidade | Responsável pelo produto |
