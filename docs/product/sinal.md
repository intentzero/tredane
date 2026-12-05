# Sinal por Pix para confirmar agendamento

**Estado:** comportamento **Confirmado** pelo responsável pelo produto em 24/10/2026 ([DEC-047](decisions.md)), incluindo confirmação automática, prazo de 2 h e confirmar sem sinal; provedores de Pix **Confirmados: Woovi (OpenPix) ou Mercado Pago**, um por clínica ([DEC-231](decisions.md), que revê a [DEC-049](decisions.md); [ADR-0014](../adr/0014-pix-provider.md)) — o Mercado Pago ainda **não está ligado** (só adaptador com fixture); telas **Propostas** (TEL-11, M-31 a M-33). Muda a decisão anterior “pagamentos fora do MVP”: **o sinal por Pix entra no MVP**; qualquer outro pagamento continua fora. Dinheiro real continua bloqueado por DPA/jurídico e taxas contratuais (GATE-08). Adaptador **Woovi** + conta/sinal (#37 / [f4-pix-account.md](../implementation/f4-pix-account.md)); cobrança na conversa = #38 / [f4-pix-charge.md](../implementation/f4-pix-charge.md); confirmação de pagamento = #39 / [f4-pix-payment.md](../implementation/f4-pix-payment.md); exceções / estorno = #40 / [f4-pix-exceptions.md](../implementation/f4-pix-exceptions.md).

## Objetivo

Permitir que a clínica peça um sinal por Pix para garantir um horário e reduzir faltas, sem que o Tredane receba ou repasse dinheiro.

## Decisões (DEC-047, DEC-049, DEC-231)

| Item | Estado |
| --- | --- |
| Entra no MVP (antes: pagamentos fora do MVP) | **Confirmado** |
| O dinheiro vai direto para a conta da clínica no provedor; o Tredane só cria a cobrança, acompanha o pagamento e pede estorno pelo provedor | **Confirmado** |
| Meio de pagamento: **Pix**. Cartão e outros meios ficam fora do MVP | **Confirmado** |
| O horário **não é reservado** enquanto o sinal não é pago | **Confirmado** |
| Pago, mas o horário já foi ocupado: a cobrança fica **paga sem horário**, a equipe recebe alerta, oferece outro horário e, se a cliente recusar, a clínica devolve o Pix | **Confirmado** |
| Valor definido **por serviço**: a responsável liga “exige sinal” e escolhe valor fixo ou percentual do preço | **Confirmado** (24/10/2026) → **revista pela DEC-180** (13/11/2026): valor **global** na clínica (R$ ou %), sem sinal por serviço neste desenho |
| Cancelamento depois do pagamento: a clínica escreve sua política; a equipe escolhe devolver ou reter, com motivo registrado; a política aparece para a cliente antes de pagar | **Confirmado** (24/10/2026) → **revista pela DEC-180**: política estruturada (**Aplica no próximo horário** · **Não devolve** · **Outro…**); texto à cliente **gerado**; sem opção «Devolve»/estorno Pix na configuração (taxas do provedor). A equipe no cancelamento operacional ainda decide Devolver/Reter no compromisso (REQ-082) |
| Interruptor global «Pedir sinal ao agendar» (owner); desligado esconde UI de sinal em serviços e Agendar | **Confirmado** (DEC-180) |
| Isenção durável no Contato (owner + atendente), com motivo; faixa na conversa | **Confirmado** (DEC-180); distinto do «Confirmar sem sinal» pontual (AC-51) |
| Provedor escolhido por avaliação na F0 | **Confirmado** o método (DEC-047); escolha **Confirmado: Woovi (OpenPix)** (DEC-049 / [ADR-0014](../adr/0014-pix-provider.md)) → **revista pela DEC-231** (05/12/2026) |
| Dois provedores: a responsável escolhe **Woovi** (padrão) ou **Mercado Pago** em Recebimento; uma conta ativa por vez; trocar não apaga cobranças, e cada cobrança segue no provedor que a criou | **Confirmado** (DEC-231) |
| Com Mercado Pago, o e-mail do pagador que a API pede é **um e-mail fixo da clínica**, guardado na conexão; a cliente não informa e-mail | **Confirmado** (DEC-231) |
| Com Mercado Pago o prazo é só **30 min** (o provedor não aceita menos); com Woovi, 15 ou 30 min (DEC-182) | **Confirmado** (DEC-231) |
| Ao receber o pagamento, o Tredane confirma o compromisso **se o horário ainda estiver livre**, sem nova ação da equipe (regra do sistema, não da IA) | **Confirmado** (24/10/2026) |
| Prazo padrão para pagar: **30 min** (DEC-182; antes 2 h na DEC-047 / presets largos na DEC-179); a responsável escolhe só **15 min** ou **30 min** em Recebimento (M-33) | **Confirmado** (24/10/2026; forma revista DEC-182, 14/11/2026) |
| Antecedência mínima do agendamento: **Desligado** · 30 min · 1 h · Outro… (min\|h); padrão Desligado; corta oferta e Agendar | **Confirmado** (DEC-182, 14/11/2026) |
| Janela para cancelar/remarcar com crédito: **12 / 24 / 48 h** + **Outro…** (min\|h); padrão 24 h; texto gerado reflecte o valor | **Confirmado** (DEC-180 + DEC-182); **aplicação automática da janela no cancelamento operacional** ainda é gap de backend |
| Precedência do Recebimento sobre regras gerais do Assistente (prazos, crédito, devolução); B só atraso/falta; conflito bloqueia gravar; legado sem strip no chat | **Confirmado** (revisão DEC-210, Paulo, 20/11/2026) |
| A atendente pode **Confirmar sem sinal** um serviço que exige sinal, informando o motivo; o histórico guarda quem fez e o motivo | **Confirmado** (24/10/2026) |

## Fluxo principal (JRN-16)

1. A atendente escolhe serviço, profissional, sala e horário na tela Agendar (M-04). Se o serviço exige sinal, o botão principal passa a ser **Enviar sinal de R$ X**.
2. O Tredane cria a cobrança Pix no provedor, na conta da clínica, e envia na conversa uma mensagem com o valor, o horário pretendido, o prazo para pagar, a política de cancelamento e o link ou o código Pix copia-e-cola. Fora da janela de 24 h, o envio usa um modelo aprovado pela Meta (DEC-040).
3. A conversa e o cartão em **Em atendimento** mostram o chip **Aguardando Pix** (DEC-228). Não há etapa/coluna própria. O horário continua livre para outras pessoas.
4. O provedor avisa o pagamento (webhook). O Tredane valida o aviso, marca a cobrança como **Paga** e:
   - se o horário ainda estiver livre, confirma o compromisso (Confirmado, acima) e avisa a equipe em tempo real;
   - se o horário foi ocupado, marca **Pago sem horário** e mostra o alerta (M-32).
5. A atendente envia a confirmação à cliente pelo fluxo normal de mensagem.

## Alternativas e erros

- **Prazo vencido sem pagamento:** a cobrança passa a **Expirada** e não aceita mais pagamento; o chip **Aguardando Pix** desaparece e o cartão permanece em **Em atendimento**. Um novo envio cria nova cobrança. Prazo padrão de 30 min (15 ou 30), ajustável pela responsável (DEC-182).
- **Cancelar a cobrança antes do pagamento:** a atendente cancela; a cobrança fica **Cancelada** no provedor e na conversa.
- **Pago sem horário:** alerta para a equipe, com **Escolher outro horário** e **Devolver sinal**.
- **Cancelamento depois de pago:** o diálogo de cancelamento (motivo obrigatório, DEC-008) pergunta **Devolver** ou **Reter sinal**, mostrando a política da clínica.
- **Estorno:** pedido ao provedor; estados **Estorno solicitado**, **Devolvido** ou **Estorno falhou** (com **Tentar de novo**).
- **Aviso duplicado ou fora de ordem do provedor:** processado uma única vez por identificador da cobrança (idempotência); um aviso de pago após expiração vira **Pago sem horário**.
- **Provedor fora do ar:** “Não foi possível criar a cobrança agora. Tente de novo ou marque sem sinal.” A atendente pode usar **Confirmar sem sinal**, com motivo registrado.
- **Clínica sem conta de recebimento conectada:** serviços com sinal ficam bloqueados para envio de cobrança, com aviso para a responsável.

## Isolamento entre clínicas

- Cada clínica conecta a própria conta no provedor (M-33); credenciais ficam cifradas e só são usadas pelo backend daquela clínica.
- Cada cobrança carrega o tenant e o compromisso; o webhook é validado pela assinatura do provedor e roteado ao Durable Object da clínica dona da cobrança. Aviso de cobrança desconhecida ou de outra clínica é recusado e registrado.
- Eventos em tempo real de pagamento vão só para membros ativos da clínica.

## Tempo real

Eventos: `cobranca.criada`, `cobranca.paga`, `cobranca.expirada`, `cobranca.cancelada`, `cobranca.sem_horario`, `estorno.atualizado`. Atualizam conversa, Acompanhamento e agenda. Ao reconectar, a interface busca o estado atual das cobranças abertas.

## IA

A IA **não cria, cancela nem devolve** cobranças. Pode mencionar na sugestão que o serviço exige sinal e o valor cadastrado (DEC-046); a cobrança só é criada pela atendente.

## Dados pessoais

Ficam no Tredane: valor, estado, identificador da cobrança no provedor, horários e quem fez cada ação. **Não** ficam: dados bancários ou chave Pix da cliente além do que o provedor devolver como necessário para estorno (a definir com o provedor). O provedor é um novo terceiro no [dossiê jurídico](legal-review-brief.md).

## Requisitos e aceite

REQ-076 a REQ-082; AC-44 a AC-51 ([requisitos](requirements.md), [aceite](acceptance.md)).

## Em aberto

| Pergunta | Quem decide | Bloqueia |
| --- | --- | --- |
| Mercado Pago em sandbox real: o aviso de pagamento criado com o token da clínica chega à aplicação do Tredane? O prazo de exatamente 30 min é aceite? | Engenharia | Ligar o Mercado Pago (DEC-231); não bloqueia a Woovi |
| E-mail do pagador no Mercado Pago: validar em sandbox que o e-mail fixo da clínica (DEC-231) é aceite em todas as cobranças, inclusive quando é o da própria conta que recebe | Engenharia | Criar cobrança no Mercado Pago |
| Escolha do provedor em Recebimento: rever os mocks M-85 a M-87 (Proposto) | Responsável pelo produto | Implementar a tela de conexão do Mercado Pago |
| DPA, papel do Tredane e taxas contratuais finais com Woovi **e com Mercado Pago** | Jurídico + produto; revalidar notas públicas de taxa antes do piloto ([ADR-0014](../adr/0014-pix-provider.md)) | Dinheiro real / `PIX_MODE=live`; **não** bloqueia `WooviPixAdapter` + fixture sandbox nem `SimulatedPixAdapter` |
| Texto do modelo de WhatsApp com a cobrança e aprovação na Meta | Responsável pelo produto | Envio fora da janela de 24 h; rascunho TMPL-03 em [whatsapp-templates-draft.md](whatsapp-templates-draft.md); GATE-10 |
| Requisitos fiscais e contratuais do sinal (recibo, nota) e revisão jurídica | Advogado | Uso com clientes reais; GATE-11 em [pilot-gates.md](pilot-gates.md) |
