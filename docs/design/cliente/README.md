# Página web do cliente — mocks C-01 a C-57

**Estado:** **Proposto** (17/11/2026). A direção está **Confirmada** (DEC-196 a DEC-200, Paulo); estes mocks ainda não foram revistos por ele. Desenho técnico em [ADR-0018](../../adr/0018-pagina-web-cliente.md); spec de UX em [ux-ui.md](../../product/ux-ui.md) (secção «Página web do cliente»).

Mobile first (390×844), com o **layout compacto Confirmado** (Paulo, 17/11/2026; regras em [ux-ui.md](../../product/ux-ui.md)), só com valores de [tokens.json](../tokens.json) (validado por `tools/check_mocks.py`). Nomes, valores e datas são **fictícios**. Cada `.html` é estático e autocontido, exportado do canvas de design (privado); o PNG está em `previews/`.

Os mocks **C-14 a C-21** (05/12/2026) vêm do canvas «Tredane cliente — melhorias de UI/UX» e são propostas de melhoria sobre os anteriores; o estado de cada parte está na tabela e na [DEC-232](../../product/decisions.md). Não substituem C-01 a C-13 enquanto não forem implementados.

Os mocks **C-37 a C-47** (14/12/2026) vêm do canvas privado «Fluxo de agendamento no celular» e são a referência de Início, agendar, remarcar e cancelar (**Confirmado**, [DEC-321](../../product/decisions.md), Paulo; **implementado** a 14/12/2026, ainda não publicado). Substituem os C-28 a C-36 da DEC-268, que saíram do repositório (ficam no histórico do git). C-01 a C-27 continuam a referência dos estados que estes não cobrem. Os **C-48 a C-53** ([DEC-322](../../product/decisions.md), Paulo, 14/12/2026; **implementado** a 14/12/2026) prevalecem sobre C-37 a C-42 no Início vazio, no «Para quem é?», nas zonas sem escolha e no pedido com sinal pela equipe.

Os mocks **C-54 a C-57** (16/12/2026) vêm do canvas privado «Foto e aniversário no perfil da cliente»: aniversário opcional, seletor de aniversário e «Seus dados» (direção **Confirmada**, [DEC-349](../../product/decisions.md), Paulo; mocks **Propostos**, nada implementado).

| ID | Arquivo | Tela | Jornada · requisito |
| --- | --- | --- | --- |
| C-01 | `C-01-Inicio.html` | Início: marcações com zonas/combo · preço, Agendar, Falar com a equipe | JRN-20 · REQ-115 |
| C-02 | `C-02-Servico.html` | Agendar 1 de 4: procurar, «Para quem é?» e serviço (tocar avança) | JRN-21 · REQ-112, REQ-117 |
| C-03 | `C-03-Variantes.html` | Agendar 2 de 4: procurar zona e zonas (seleção múltipla, total) | JRN-21 · REQ-112, REQ-117 |
| C-04 | `C-04-Horario.html` | Agendar 3 de 4: «Quem prefere?» (DEC-218), faixa de dias (Hoje · Amanhã · …, «cheio» sem vaga, sem contagens; «Outra data» abre C-12), **3 horas** sugeridas pelo servidor e **fila horizontal curada** do dia (Manhã · Tarde · Noite saltam na fila; «Outra hora?» pergunta uma hora ao servidor) (DEC-227, **Confirmado**, 24/11/2026; revisão 24/11/2026 **Proposto**: fila curada em vez de «Mais cedo» / «Mais tarde»; substitui a semana com setas e a grade Manhã/Tarde/Noite) | JRN-21 · REQ-112 |
| C-05 | `C-05-Revisao.html` | Agendar 4 de 4: revisão com linha **Com**, **Confirmar** (aviso de sinal e validade) | JRN-21 · REQ-112 |
| C-06 | `C-06-Feito.html` | Horário marcado (nome da profissional) e recibo no WhatsApp | JRN-21 · REQ-116 |
| C-07 | `C-07-Remarcar.html` | Remarcar: mesmo serviço e zonas, sem novo sinal; mesmo «Quando prefere?» e 3 horas (DEC-227) | JRN-22 · REQ-113 |
| C-08 | `C-08-Cancelar.html` | Cancelar com sinal fora da janela: política e aceite explícito | JRN-22 · REQ-114 |
| C-09 | `C-09-LinkUsado.html` | Link usado ou expirado | JRN-23 · REQ-111 |
| C-10 | `C-10-Busca.html` | Procurar: zonas e serviços encontrados, termo destacado | JRN-21 · REQ-117 |
| C-11 | `C-11-BuscaVazia.html` | Procurar: nada encontrado, com «Perguntar no WhatsApp» | JRN-21 · REQ-117 |
| C-13 | `C-13-Agora.html` | Agendar 3 de 4 com «Agora»: antecedência mínima explicada só quando corta («O mais cedo possível é às 09:45.») (DEC-227, **Confirmado**) | JRN-21 · REQ-112 |
| C-12 | `C-12-Calendario.html` | Escolher data: calendário do mês com dias livres marcados e «Primeira livre»; **«Que horas lhe dá jeito?»** em cima (Qualquer · Manhã · Tarde · Hora certa, uma só escolha) e **«Ver horários»** confirma dia + hora (DEC-227, revisão 24/11/2026) | JRN-21, JRN-22 · REQ-112, REQ-113 |
| C-14 | `C-14-InicioDestaque.html` | Início com a próxima marcação em destaque («em 3 dias»), «Como chegar», «Pôr no calendário», «Cancelar» discreto e as outras marcações compactas (arranjo **Proposto**; «Pôr no calendário» **Confirmado**, DEC-232) | JRN-20 · REQ-115 |
| C-15 | `C-15-HorarioResumo.html` | Agendar 3 de 4 com resumo do serviço e «Alterar» no topo e a profissional em cada hora; tocar numa hora leva à revisão (**Confirmado**, DEC-232; o resto **Proposto**) | JRN-21 · REQ-112 |
| C-16 | `C-16-HorarioOcupado.html` | Estado: a vaga foi ocupada ao confirmar e a conveniência ficou sem horários; «Próximo livre» e alternativa com outra profissional (**Proposto**) | JRN-21 · REQ-112 |
| C-17 | `C-17-RevisaoSinal.html` | Agendar 4 de 4: data e hora em destaque, sinal em três passos, «Confirmar e receber o Pix» (**Proposto**) | JRN-21 · REQ-112 |
| C-18 | `C-18-FaltaSinal.html` | Ecrã final com sinal: «Falta só o sinal», prazo do Pix, andamento e «Abrir o WhatsApp para pagar» (**Confirmado**, DEC-232; a hora-limite na página está **Em aberto**) | JRN-21 · REQ-116 |
| C-19 | `C-19-RemarcarUmPasso.html` | Remarcar num só passo: hora atual e nova lado a lado, «Remarcar para qui 26/11, 10:15» (**Confirmado**, DEC-232; revê o passo de confirmação do C-07) | JRN-22 · REQ-113 |
| C-20 | `C-20-PedirCancelamento.html` | Cancelar com sinal pago: «Remarcar em vez de cancelar», três passos e «Pedir cancelamento à equipe» (**Confirmado**, DEC-232; o C-08 fica **Proposto**) | JRN-22 · REQ-114 |
| C-26 | `C-26-FeitoAvaliar.html` | Horário marcado com «Foi fácil marcar?» e Fácil / Mais ou menos / Difícil por baixo do aviso do recibo (comportamento e mock **Confirmados**, DEC-252). Remarcar e cancelar trocam o verbo | JRN-21, JRN-22 · REQ-122 |
| C-27 | `C-27-AvaliarComentario.html` | «Difícil» escolhido: comentário opcional, aviso para não pôr nome nem telefone e **Enviar**; o resultado do horário fica compacto no topo (mock e textos **Confirmados**, DEC-252) | JRN-21, JRN-22 · REQ-122 |
| C-21 | `C-21-Detalhes.html` | Detalhes da marcação: zonas, preço, sinal pago, quanto falta pagar, local, «Como chegar» e «Pôr no calendário» (**Confirmado**, DEC-232; endereço em texto **Em aberto**) | JRN-20 · REQ-115 |
| C-37 | `C-37-Inicio.html` | Início: próximo horário em destaque (bloco de data, «em 2 dias», estado em palavras, «Como chegar», «Pôr no calendário», **Remarcar** e Cancelar); os seguintes numa linha | JRN-20 · REQ-115 |
| C-38 | `C-38-Servico.html` | Agendar 1 de 4: «O que vai fazer?», pesquisa branca com contorno, **Marcar de novo** e lista de serviços com tempo e preço | JRN-21 · REQ-112, REQ-117 |
| C-39 | `C-39-ZonasCombos.html` | Agendar 2 de 4: «Para quem é?» (Feminino · Masculino), «Procurar zona», **combos** com preço e economia (aplicam-se sozinhos, DEC-080) e zonas; total com a economia no rodapé | JRN-21 · REQ-112 |
| C-40 | `C-40-QuandoPrefere.html` | Agendar 3 de 4: «Quando prefere?» (Agora · Hoje à tarde · Amanhã · Outra data), «Quem prefere?» com Sem preferência, **3 horas** com quem atende e «Outros horários»; tocar numa hora leva à revisão (DEC-227, DEC-218, DEC-232) | JRN-21 · REQ-112 |
| C-41 | `C-41-Confirmar.html` | Agendar 4 de 4: dia e hora em destaque com «Mudar», serviço, zonas, valor com combo, sinal em três passos, «Confirmar e receber o Pix» e «Agora não» | JRN-21 · REQ-112 |
| C-42 | `C-42-FaltaSinal.html` | Feito: «Falta só o sinal», andamento em três estados, «Abrir o WhatsApp para pagar» e «Foi fácil marcar?» (com «Pague até HH:MM» e aviso se o prazo passar, DEC-323) | JRN-21 · REQ-116, REQ-122 |
| C-43 | `C-43-Remarcar.html` | Remarcar num passo: Atual → Nova, «Quando prefere?», 3 horas da mesma profissional e «Remarcar para ter 15/12, 10:00» (DEC-232 b) | JRN-22 · REQ-113 |
| C-44 | `C-44-Remarcado.html` | Horário mudado: nova hora em destaque, a antiga riscada, «Como chegar», «Pôr no calendário» e «Foi fácil remarcar?» | JRN-22 · REQ-113, REQ-122 |
| C-45 | `C-45-CancelarSemSinal.html` | Cancelar sem sinal: o que acontece, «Remarcar em vez de cancelar» com cor e **Cancelar horário** em contorno vermelho | JRN-22 · REQ-114 |
| C-46 | `C-46-PedirCancelamento.html` | Pedir cancelamento com sinal pago: oferta de remarcar, três passos e «Pedir cancelamento à equipe» (DEC-232 c) | JRN-22 · REQ-114 |
| C-47 | `C-47-Cancelado.html` | Horário cancelado: a marcação riscada, «Agendar outro horário» e «Foi fácil cancelar?» | JRN-22 · REQ-114, REQ-122 |
| C-48 | `C-48-InicioVazio.html` | Início sem horários: «Repetir» a última marcação a que o cliente compareceu, os 3 serviços mais marcados e a morada (DEC-322) | JRN-20 · REQ-115 |
| C-49 | `C-49-ServicoParaQuem.html` | Agendar 1 de 4 com «Para quem é?» em duas cápsulas no topo da lista, como os dias (pré-escolhido, DEC-281; cápsulas pela DEC-337) e «sem custo» no preço zero (DEC-322) | JRN-21 · REQ-112 |
| C-50 | `C-50-ZonasSemEscolha.html` | Zonas sem escolha: o rodapé diz «Escolha pelo menos uma zona» (DEC-322) | JRN-21 · REQ-112 |
| C-51 | `C-51-QuandoPedido.html` | «Quando prefere?» com sinal pela equipe: aviso «Aqui você pede o horário» no topo (DEC-322) | JRN-21 · REQ-112 |
| C-52 | `C-52-PecaHorario.html` | Revisão «Peça este horário»: o que acontece a seguir em três passos e «Pedir este horário» (DEC-322) | JRN-21 · REQ-112 |
| C-53 | `C-53-PedidoEnviado.html` | «Pedido enviado» com o andamento, «Abrir o WhatsApp» e «Foi fácil pedir?» (DEC-322) | JRN-21 · REQ-122 |
| C-54 | `C-54-AniversarioConfirmacao.html` | Horário marcado com o cartão opcional «Quando é o seu aniversário?», campo único «Escolher dia e mês», caixa de ofertas desmarcada e separada, Salvar e «Agora não» (DEC-349) | JRN-21 · REQ-135 |
| C-55 | `C-55-SeletorAniversario.html` | Seletor de aniversário em folha: data grande, Mês · Dia, grade dos 12 meses e depois os dias desse mês (sem dia da semana), «Incluir o ano» desligado, Limpar e Salvar; o preview mostra o passo do dia com 14 de março (DEC-349) | JRN-21 · REQ-135 |
| C-56 | `C-56-InicioSeusDados.html` | Início com o botão «Seus dados» no topo e o cartão «Conte quando é o seu aniversário» por baixo das marcações enquanto não há data (DEC-349) | JRN-20 · REQ-136 |
| C-57 | `C-57-SeusDados.html` | «Seus dados»: foto com Trocar foto e Remover, nome do cadastro e WhatsApp só leitura, «Como quer ser chamada», aniversário, «Ofertas pelo WhatsApp» com a data do «sim», «Pedir para apagar meus dados» (DEC-349) | JRN-20 · REQ-134, REQ-135, REQ-136 |

Estados que a UI real ainda precisa (não desenhados): carregando, erro de rede, sessão expirada, página pausada pela owner, lista vazia em C-01, pesquisa a carregar. Sem horários na conveniência e vaga perdida ao confirmar estão desenhados em C-16 (**Proposto**); «Pedir à equipe» com sinal pago está em C-20 (**Confirmado**, DEC-232).
