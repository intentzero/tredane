# Confirmação de presença pelo WhatsApp — 05/12/2026

**Confirmado** por Paulo em 05/12/2026 («Sim, implementa»), sobre a [proposta em canvas](https://claude.ai/artifact/Vj7PsgDyPnsesEr6ki6S6f) (privado). Decisão: [DEC-231](../../product/decisions.md); requisito REQ-121; aceite AC-102.

Fontes do canvas (abrem no canvas; não há preview PNG neste diretório):

| Ficheiro | Tela | Conteúdo |
|---|---|---|
| `Main.dc.html` | TEL-04 agenda do dia (celular) | Cartões com o estado de presença: confirmada, sem resposta, aguardando resposta, pergunta agendada, marcou há pouco |
| `Mensagem.dc.html` | WhatsApp da cliente | Pergunta com «Confirmo presença» e «Remarcar ou cancelar» |
| `Compromisso.dc.html` | TEL-06 | Secção «Presença» com a sequência e as ações da equipe |
| `Regra.dc.html` | Clínica › Assistente | Cartão «Perguntar presença pelo WhatsApp» e explicação da regra |
| `Estados.dc.html` | TEL-04 | Todos os estados, incluindo «Não foi entregue» |

**Diferenças entre o mock e o que foi implementado** (a especificação em [ux-ui.md](../../product/ux-ui.md) prevalece):

- O mock previa uma nova tentativa automática quando a entrega falha. **Não implementado**: a agenda mostra «Não foi entregue» e a equipe usa «Perguntar de novo». **Em aberto.**
- O mock citava «pediu para não receber mensagens». Não existe essa opção no produto; só o bloqueio do contato impede a pergunta. **Em aberto.**
- A sequência do compromisso mostra o recibo junto do envio («Pergunta enviada e lida pela cliente»), sem hora própria para a leitura.
- Na grade do desktop, o estado aparece só como ícone ao lado do nome; o texto fica no `title` e para leitor de tela.

Exemplos com nomes fictícios; sem dados reais.
