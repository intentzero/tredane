# Componentes recorrentes

Padrões que se repetem nos mocks. Implemente cada um **uma vez** como componente React (sobre **React Aria Components**, DEC-048) e reutilize; as medidas vêm de [tokens.json](tokens.json) e **todos os estados** aparecem no [catálogo](catalog/index.html), que é a referência de aparência de cada componente. Onde houver dúvida, o mock indicado na coluna “Onde aparece”. Padrões visuais: **Proposto** nos mocks ([DEC-041](../product/decisions.md)); biblioteca-base **Confirmada** em [ADR-0013](../adr/0013-design-system-components.md) / DEC-048.

| Componente | Onde aparece | Anatomia e regras |
| --- | --- | --- |
| **Cabeçalho de tela** | M-02 a M-04, M-11 a M-26 | Botão voltar 44×44 (`aria-label` “Voltar para …”), título 17px/600 e subtítulo 13px muted. Telas de formulário fecham com “Fechar sem agendar”/“Voltar sem …” quando há alteração a perder |
| **Cabeçalho da conversa** | M-02 | Único (o cabeçalho de aba raiz some na conversa): voltar, avatar, nome, selo de estado e responsável; ícone **Agendar** e menu ⋮ com **Encerrar conversa** (confirmação em aviso, foco em **Cancelar**). Abaixo, faixa **Assumir** quando a conversa não é do usuário. Proposto (PR-7) |
| **Cabeçalho de aba raiz** | M-01, M-05, M-06, M-13, M-15 | Título 18px/600, subtítulo com clínica e estado (“Ao vivo”), avatar do usuário 40px à direita só em Conversas |
| **Barra inferior** | M-01, M-05, M-06, M-13, M-15 | 3 itens (4 para o Responsável), ícone 24 + rótulo 12px, item atual `aria-current="page"` em primary.ink/600, badge numérico no item Conversas, `padding-bottom` 22 para a área segura |
| **Chip de filtro / aba por etapa** | M-01, M-05, M-06, M-13, M-17 | Linha rolável horizontal, 28px visual (`size.controlSm`), área clicável 44px, `aria-pressed` ou `role="tab"`/`aria-selected`; selecionado = fundo text.primary e texto branco. **Hit area ≥ 44px** | **Contador** à direita do rótulo (pílula `surface.sunken`, 12px/600, `tabular-nums`; `primary.base` em “Novas” quando > 0), sempre visível em todos os filtros. Componente: classes `panel-chip` + `panel-chip-count`.
| **Item de lista de conversa** | M-01 | **Lista contínua** (um cartão com divisores, linha ≥ 64px, não cartões soltos). Avatar 44 com iniciais em 4 tons estáveis por nome (`primary`, `success`, `warning`, `ai`), nome 16/600, hora 13 (primary.ink e 600 se não lida), prévia 16 (600 se não lida), selo de estado e responsável em 13. Alvo todo clicável |
| **Selo de estado** | M-01, M-18, M-20 | Raio 8 (`radius.sm`), 12px/600 (`font.size.caption`), fundo tint e texto ink; nunca só cor: sempre texto (“Nova”, “Em atendimento”, “Encerrada”, “Ativa”) |
| **Balão de mensagem** | M-02, M-07, M-11 | Recebida à esquerda (branco, borda), enviada à direita (primary.tint), largura máx. 82%, raio 16 com um canto de 4. Linha de estado de envio abaixo (ícone + texto, 6 estados da spec §6.1). Evento de sistema centralizado em cápsula neutra | **Implementado (PR-7):** hora e estado de envio dentro do balão, com ícone (relógio, visto, dois vistos, alerta); falha em `danger.tint` com **Tentar de novo** abaixo; separador de dia (“Hoje”, “Ontem”, “20 de outubro”) no fuso da clínica.
| **Estado de envio** | M-02, M-07 | Enviando (relógio), Enviada (1 visto), Entregue (2), Lida (2, primary.ink), **Não enviada** (alerta + **Tentar de novo**), **Verificando envio…** (interrogação, sem nova tentativa). Falha e incerto: balão com fundo e borda de danger/warning |
| **Bloco de IA** | M-02, M-03, M-07 | Borda **tracejada** 1,5px ai.border, fundo ai.tint, rótulo “Sugestão da IA — revise antes de enviar” ou “Resumo da IA”. Sem botão de enviar dentro do bloco. Indisponível: borda cinza tracejada e “Você pode responder normalmente” |
| **Compositor** | M-02, M-07, M-11 | Botão de IA 44 à esquerda, campo 44+ com raio 22, enviar 44 à direita. Acompanha o teclado virtual. Fora da janela de 24 h: campo `disabled` e botão **Escolher modelo** |
| **Faixa de aviso (banner)** | M-04, M-07, M-11, M-15, M-19, M-24 | Ícone + título (o que aconteceu) + texto (o que fazer) + no máximo uma ação. Variantes `error` (danger, `role="alert"`: algo parou), `warn` (warning), `ok` (success: só depois de concluir algo) e `info` (primary). Código técnico nunca no texto: vai em “Detalhes para o suporte”. Componente `Banner`; dentro de folha, cartão ou junto de um campo, `Banner inline` (recuo menor, título opcional, nunca de borda a borda no celular). É o único aviso em caixa: ver «Um componente por padrão» |
| **Estado vazio / erro / bloqueio** | todas as telas com lista | Ícone de 28 em quadrado de 64 (raio 16): `primary.tint` (vazio), `danger.tint` (erro), `warning.tint` (acesso encerrado), `surface.sunken` (sem permissão). Título, uma frase do que vai aparecer ou do que fazer, e uma ação só se ela resolver. Erro aceita “Detalhes para o suporte”. Ferramentas de teste nunca ficam aqui: ver `TestOnly`. `EmptyState` aceita o ícone da tela (`icon`) e conteúdo por baixo da frase (atalhos, um link); a forma compacta para a linha vazia de uma lista está decidida (DEC-377 (4)) e por implementar |
| **Esqueleto de lista** | M-01, M-05, M-06 | Linhas de 64px com avatar e duas barras `surface.sunken` pulsando (desliga com `prefers-reduced-motion`). Rótulo só para leitor de tela (`role="status"`, `aria-busy`). Substitui o texto solto “Carregando…” em listas |
| **Aviso com Desfazer** | M-05 | Faixa escura (`nav.base`) com uma frase e, só quando a ação se desfaz por inteiro, **Desfazer** em lima. Camada `--layer-toast`, por cima da barra inferior no celular e no rodapé no desktop. Some em 8 s; para de contar com o ponteiro ou o foco nele. `role="status"`, sem roubar o foco. Componente `UndoToast` (DEC-272) |
| **Carregando em linha** | M-02, M-05 | Ícone que gira (16) e a frase em `text.secondary`, `role="status"`. Dentro de folha, campo ou lista curta; tela inteira usa esqueleto. Componente `InlineLoading` (DEC-272) |
| **Faixa sem conexão** | M-07 | Faixa escura (`text.primary`) com ícone e uma frase: dados podem estar desatualizados e agenda/pagamento só confirmam com internet. Some sozinha quando volta; o indicador do cabeçalho passa a `danger.ink` |
| **Folha inferior (bottom sheet)** | M-05 | Fundo escurecido, alça, título, opções de 52–56px, **Cancelar**. `role="dialog"`, foco preso, Esc fecha. Usada para escolhas curtas |
| **Diálogo de confirmação** | M-26, M-08 | `role="alertdialog"`, ícone, título, consequências, campo de confirmação quando destrutivo, botão destrutivo desabilitado até confirmar, **Cancelar** |
| **Rodapé de ação** | M-03, M-04, M-12, M-16 a M-22, M-24 a M-25 | Barra fixa com `padding-bottom` 30 (área segura), botão primário 36px (`size.controlLg`) de largura total; secundário ao lado (Cancelar) ou abaixo (link) |
| **Campo de formulário** | M-04, M-09, M-12, M-16, M-21, M-22 | Rótulo 13px acima (sempre `<label>`), controle 36px, raio 8, borda input, texto 14px (16px em aparelho de toque). Erro: borda danger + mensagem abaixo ligada por `aria-describedby` |
| **Lista de linhas com ação** | M-15, M-17, M-18, M-20 | Cartão branco com divisores; linha ≥ 64px com título 16/600, subtítulo 14 muted, estado à direita e seta. Linha toda clicável |
| **Seletor de horário** | M-04 | Faixa rolável de dias (60×64) e botões de horário de 52px com recurso à direita; selecionado = borda 2px primary e tint. Horário indisponível sai da lista |
| **Item de compromisso** | M-06, M-13 | Hora 14/600 + cartão com contato, serviço, recurso e estado. Bloqueio e fora do expediente em hachura com **rótulo de texto** |
| **Linha com ícone de estado** | M-15, M-19 a M-26 | `NavRow`: ícone de 20 em quadrado de 40 (`success.tint` pronto, `warning.tint` falta, `danger.tint` ação destrutiva, `surface.sunken` neutro), título 16/600, resumo 14 e seta. Falta mostra o selo **Falta**; pronto só anuncia “Pronto” para leitor de tela. Sem `onPress` vira linha informativa (ex.: Equipe, em breve). Proposto (PR-8) |
| **Barra de progresso** | M-15 | Dentro do banner de aviso: `role="progressbar"` com `aria-valuenow`/`aria-valuemax` e o texto “2 de 4 etapas prontas · Próxima: …”. As quatro etapas são Serviços, Profissionais e salas, Horários e bloqueios e WhatsApp. Proposto (PR-8) |
| **Alternador segmentado** | M-06, M-13 | `Segmented` (`src/client/panel/ui/Segmented.tsx`, [DEC-377](../product/decisions.md) (2)): `ToggleButtonGroup` com seleção única (`radiogroup`, um `radio` por opção; setas movem o foco, Espaço ou Enter escolhem), trilho `surface.sunken`, item ativo em `surface.raised` com e1; trilho de 48 px no celular (DEC-357), segmento de `size.control.default` a partir de 768 px. Nome por `aria-label` ou por `aria-labelledby` de um rótulo visível; `allowEmpty` só onde a tela explica que tocar de novo limpa. **Confirmado** |
| **Faixa da semana** | M-06, M-13 | Sete dias (seg a dom) de largura total, cada um com nome, número e ponto quando há horário marcado; selecionado em `primary.base`; “Hoje” em `primary.ink`. Rótulo acessível com data por extenso e quantidade de horários. Proposto (PR-8) |
| **Grade de horas do dia** | M-06 | Uma linha por hora (60px), compromissos posicionados pelo horário e altura mínima de 44px; compromissos que se sobrepõem ficam lado a lado; linha vermelha de “agora” só no dia de hoje. Faixa visível 8h–19h, ampliada se houver compromisso fora dela. **Ainda não mostra** bloqueios nem horários livres: a API de agenda não os devolve. Proposto (PR-8) |
| **Interruptor** | M-14, M-16, M-21, M-22, M-74 | Componente `Switch` (`src/client/ui/Switch.tsx`, [DEC-377](../product/decisions.md) (1)): `Switch` do React Aria com pista de 44 × 26 (`line.control`; ligado em `primary.fill`) e botão de 20 em `surface.card`; foco no anel da pista; área de toque ≥ 44px. O texto vai dentro dele, com a pista antes (`trackAt="start"`) ou no fim da linha (`trackAt="end"`, linha inteira tocável). É o único interruptor: ver «Um componente por padrão» |
| **Caixa de seleção** | M-14, M-16, M-21, M-22 | `<input type="checkbox">` nativo de 22–28px (`panel-checkbox`), na linha inteira clicável (≥ 44px) |

## Onde estão no código

| Componente | Arquivo |
| --- | --- |
| Botão (`panel-btn-primary`/`-secondary`/`-ghost`/`-danger`/`-compact`) e chip com contador, selo (classes), banner, estado, esqueleto e faixa | `src/client/ui/panel.css`, bloco «Componentes base» (fonte única; só tokens) |
| `Banner`, `Badge`, `ListSkeleton`, `OfflineStrip`, `TestOnly`, `EmptyState`/`ErrorState` | `src/client/panel/states/` |
| `Switch` (painel e página do cliente) | `src/client/ui/Switch.tsx` e `src/client/ui/switch.css` |

Regras do botão: um primário por tela ou bloco; primário, secundário e perigo ocupam a largura toda (use `panel-btn-compact` para botão em linha: 36px visuais no desktop e 44px no toque, largura mínima e área de toque de 44px); em aparelho de toque o primário tem 48px e o secundário/perigo 44px (DEC-168); fantasma é só texto na cor `primary.ink`.

## Um componente por padrão

Um padrão que o painel já tem como componente não se redesenha numa tela com uma classe própria em `panel.css`. A cerca `src/client/ui/component-fence.test.ts` conta, por arquivo, as classes feitas à mão de cinco famílias e só deixa descer (`component-fence.baseline.json`; desce com `COMPONENT_FENCE_SHRINK=1 npx vitest run src/client/ui/component-fence.test.ts`).

| Família | Referência | Classes feitas à mão que a cerca conta |
| --- | --- | --- |
| Aviso em linha | `Banner` (`inline` dentro de folha ou cartão) | `inbox-notice`, `panel-alert`, `clinic-banner`, `clinic-warn`, `acomp-alert`, `words-warn`, `panel-auth-warn`, `panel-warn-text`, `clinic-footnote-warn`, `contact-agenda-notice` |
| Estado vazio | `EmptyState` | `clinic-empty`, `conferir-empty`, `agd-empty`, `agenda-dayfoot-empty`, `clientes-empty-pane`, `conversas-empty-pane` |
| Interruptor | **Implementado** ([DEC-377](../product/decisions.md) (1)): `Switch` (`ui/Switch.tsx`) com a pele de `panel-switch`; a cerca também recusa `role="switch"` e o `Switch` do React Aria fora dele, em todo o `src/client` | `clinic-switch`, `kn-switch`, `week-switch`, `bday-switch`, `panel-switch` (contagem a zero) |
| Seletor de segmentos | **Confirmado e implementado** (DEC-377 (2)): `Segmented` (`panel/ui/Segmented.tsx`), sobre `ToggleButtonGroup`, com a pele de `panel-segmented`; família a zero, e só ele usa `ToggleButtonGroup` e as classes `panel-segmented*` | `vc-seg`, `contact-agenda-segment`, `agenda-view-toggle`, `agenda-layout-toggle`, `clientes-view-switch`, `acomp-strip-seg` |
| «Salvar» da Clínica | **Confirmado e implementado** (DEC-377 (3)): `DraftSaveBar` (`screens/clinic/DraftSaveBar.tsx`), barra fixa no fim da rolagem que só aparece com mudanças por salvar («N alterações» ou a frase da tela, «Descartar», «Salvar…»/«Salvando…»), em Horário da clínica, Recursos, Serviços (ficha), Identidade e Recebimento. A resposta de uma ação fica no cartão, em `Banner inline`. Folhas, diálogos e formulários curtos (bloqueio, folga, nova pessoa, convite) mantêm o botão no rodapé da folha (`clinic-footer-actions`, fora da cerca); o passo da configuração inicial («Salvar e continuar» com «A seguir: …») também fica, porque é passo de um fluxo e se salva sem mudança | `clinic-card-footer`, `clinic-footer-dock`, `hours-savebar` (fora do próprio `DraftSaveBar`) |

As três famílias da DEC-377 (interruptor, segmentos e «Salvar» da Clínica) estão a zero e a cerca recusa uma pele nova. A DEC-377 (4) e (5) acrescentam `EmptyState` `compact` (uma linha, sem ícone, dentro de cartão ou folha) e `Banner` `plain` (ícone pequeno e frase no tom, sem fundo). O vazio do dia na Agenda (`agenda-empty-day`, boneco da DEC-333) é desenho próprio e fica fora da cerca.

## Estados dos componentes interativos

Valem para todos os componentes da tabela acima; o [catálogo](catalog/index.html) mostra cada um.

| Estado | Regra |
| --- | --- |
| Normal | Como nos mocks |
| Pressionado (`:active`) | Botão primário: fundo `primary.ink`. Botão secundário e chip: fundo `surface.sunken`. Linha de lista: fundo `surface.sunken`. Sem animação além de 100 ms |
| Foco (`:focus-visible`) | Anel de 2px em `primary.base`, deslocado 2px (`size.focusRingWidth`/`focusRingOffset`), nunca removido. Em campo de texto, a borda também passa a `primary.base` |
| Desabilitado | Botão: fundo `line.disabled` e texto `text.secondary`, cursor “not-allowed”. Campo: fundo `surface.sunken`. Campo ativo: `field.bg` com contorno `field.border`, exemplo em `field.placeholder`; ao escrever, `field.focusBorder` com halo `field.focusHalo` (DEC-319). O motivo aparece em texto quando não for óbvio (por exemplo, “Marque a caixa para continuar”) |
| Carregando | Botão mantém largura e cor, troca o rótulo (“Confirmando…”), `aria-busy="true"` e não aceita novo toque |
| Erro (campo) | Borda de 2px em `danger.ink` e mensagem abaixo, com ícone, ligada por `aria-describedby`; `aria-invalid="true"` |
| Selecionado | Chip: fundo `text.primary` e texto branco. Opção de lista: borda de 2px em `primary.base` e fundo `primary.tint` |
| Hover | Não faz parte do desenho mobile; no desktop, usar o mesmo tratamento do estado pressionado com intensidade menor |

## Regras gerais de implementação

- **HTML semântico primeiro:** `<button>`, `<a href>`, `<label>` + `<input>`, listas reais. Nada de `div` com `onClick`.
- **Texto em português exatamente como nos mocks** quando o mock é a referência do texto (mensagens de erro, avisos, rótulos de estado); mudanças de copy passam por revisão do produto.
- **Cores, raios, fontes e espaços só por token**, nunca valores soltos no componente (`tools/check_mocks.py` faz essa verificação nos mocks).
- **Dados dos mocks são fictícios** (nomes, telefones, horários); não os copie para fixtures de teste sem marcar como sintéticos.
- **Tempo real:** nenhum componente de lista pode assumir que o evento chegou uma vez; deduplicar por ID e reconciliar com a API ao reconectar (REQ-041). Evento remoto não rouba foco nem rolagem (UX-07).
