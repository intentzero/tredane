# Página web da cliente — mocks C-01 a C-36

**Estado:** **Proposto** (17/11/2026). A direção está **Confirmada** (DEC-196 a DEC-200, Paulo); estes mocks ainda não foram revistos por ele. Desenho técnico em [ADR-0018](../../adr/0018-pagina-web-cliente.md); spec de UX em [ux-ui.md](../../product/ux-ui.md) (secção «Página web da cliente»).

Mobile first (390×844), com o **layout compacto Confirmado** (Paulo, 17/11/2026; regras em [ux-ui.md](../../product/ux-ui.md)), só com valores de [tokens.json](../tokens.json) (validado por `tools/check_mocks.py`). Nomes, valores e datas são **fictícios**. Cada `.html` é estático e autocontido, exportado do canvas de design (privado); o PNG está em `previews/`.

Os mocks **C-14 a C-21** (05/12/2026) vêm do canvas «Tredane cliente — melhorias de UI/UX» e são propostas de melhoria sobre os anteriores; o estado de cada parte está na tabela e na [DEC-232](../../product/decisions.md). Não substituem C-01 a C-13 enquanto não forem implementados.

Os mocks **C-28 a C-36** (10/12/2026) vêm do canvas «Telas da cliente: agenda, agendar, remarcar e cancelar» e são uma segunda proposta sobre o Início, o agendar, o remarcar e o cancelar: três passos nomeados, faixa de dias no horário, «Marcar de novo» e cancelar sem sinal. Todos **Propostos** ([DEC-268](../../product/decisions.md)); não substituem C-01 a C-27 enquanto Paulo não decidir.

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
| C-28 | `C-28-AgendaInicio.html` | Início: próxima marcação com bloco de data, «em 4 dias», estado em palavras, «Como chegar», «Pôr no calendário», **Remarcar** e Cancelar; as seguintes numa linha que abre os Detalhes; «Falar com a equipe» no cabeçalho (**Proposto**, DEC-268) | JRN-20 · REQ-115 |
| C-29 | `C-29-AgendarServico.html` | Agendar 1 de 3: progresso com nomes (Serviço · Horário · Confirmar), pesquisa, «Para quem é?» segmentado, **Marcar de novo** com o último serviço e preço à direita na lista (**Proposto**, DEC-268) | JRN-21 · REQ-112, REQ-117 |
| C-30 | `C-30-AgendarZonas.html` | Agendar 1 de 3, zonas: caixas de seleção, total e duração somados no rodapé, «Escolher horário» só com uma zona (**Proposto**, DEC-268) | JRN-21 · REQ-112 |
| C-31 | `C-31-AgendarQuando.html` | Agendar 2 de 3: resumo com «Alterar», faixa de dias (cheio e fechado à vista, «Outra data»), **Com quem**, três sugeridos com a profissional e todos os horários do dia por Manhã · Tarde · Noite; «Outra hora?» (**Proposto**, DEC-268; revê a fila curada da DEC-227) | JRN-21 · REQ-112 |
| C-32 | `C-32-AgendarConfirmar.html` | Agendar 3 de 3: data e hora com «Mudar», serviço, zonas, Com e valor em lista, sinal em três passos com o valor, «Confirmar e receber o Pix» e «Agora não» (**Proposto**, DEC-268; conteúdo da DEC-232) | JRN-21 · REQ-112 |
| C-33 | `C-33-FeitoSinal.html` | Feito: «Falta só o sinal» com andamento em três estados e «Foi fácil marcar?» (**Proposto**, DEC-268; mantém a DEC-232 e a DEC-252) | JRN-21 · REQ-116, REQ-122 |
| C-34 | `C-34-RemarcarFaixa.html` | Remarcar num passo com a mesma faixa de dias e grade do agendar; o cartão Atual → Nova e o botão mudam com a hora escolhida (**Proposto**, DEC-268; mantém o passo único da DEC-232) | JRN-22 · REQ-113 |
| C-35 | `C-35-CancelarSemSinal.html` | Cancelar sem sinal: o que acontece (sem custo, horário liberado, aviso no WhatsApp), «Remarcar em vez de cancelar» e **Cancelar horário** (**Proposto**, DEC-268) | JRN-22 · REQ-114 |
| C-36 | `C-36-CancelarComSinal.html` | Pedir cancelamento com sinal pago: oferta de remarcar em cor, três passos neutros, «Pedir cancelamento à equipe» (**Proposto**, DEC-268; arranjo sobre a DEC-232) | JRN-22 · REQ-114 |

Estados que a UI real ainda precisa (não desenhados): carregando, erro de rede, sessão expirada, página pausada pela owner, lista vazia em C-01, pesquisa a carregar. Sem horários na conveniência e vaga perdida ao confirmar estão desenhados em C-16 (**Proposto**); «Pedir à equipe» com sinal pago está em C-20 (**Confirmado**, DEC-232).
