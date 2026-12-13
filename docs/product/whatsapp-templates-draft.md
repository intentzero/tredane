# Rascunhos de modelos WhatsApp (piloto)

**Estado:** **Proposto**, 24/10/2026. Textos para submissão à Meta após GATE-01/02 ([pilot-gates.md](pilot-gates.md)). **Não aprovados** pela Meta nem pela clínica. Nomes e valores são fictícios.

**Confirmado (DEC-040 / Q-UX-06):** no piloto, cadastrar modelos de **retomada de contato** e **confirmação de horário**; lembrete de consulta fica **posterior** (fora deste recorte).

**Confirmado (DEC-047):** cobrança de sinal por Pix fora da janela de 24 h usa modelo aprovado; texto final e aprovação Meta estavam **Em aberto** — este documento propõe o rascunho.

Categoria Meta, custo por conversa e nome interno do modelo: **não inventar**. Preencher só após consulta à tabela vigente da Meta e decisão de produto.

## Variáveis (proposta)

Usar nomes estáveis na implementação F3; a prévia no painel (M-12) mostra o aviso de custo antes do envio.

| Variável | Uso |
| --- | --- |
| `{{nome_contato}}` | Primeiro nome ou tratamento acordado (sem telefone) |
| `{{nome_clinica}}` | Nome público da clínica |
| `{{servico}}` | Nome do serviço |
| `{{data_hora}}` | Data e hora no fuso da clínica |
| `{{profissional}}` | Nome do profissional (se aplicável) |
| `{{valor_sinal}}` | Valor do sinal formatado em BRL |
| `{{prazo_pagamento}}` | Prazo para pagar (ex.: 2 horas) |
| `{{link_ou_codigo_pix}}` | Link ou instrução de Pix copia-e-cola fornecida pelo provedor |

## TMPL-01 — Retomada de contato

**Objetivo:** retomar conversa após > 24 h sem mensagem do contato.  
**Estado:** Proposto · **Aprovação Meta:** Pendente

```text
Olá, {{nome_contato}}! Aqui é a {{nome_clinica}}.
Podemos continuar seu atendimento? Responda esta mensagem para falarmos sobre horários e serviços.
```

**Notas:** tom cordial; sem promessa de resultado; sem dados de saúde. Ajustar com a clínica piloto antes de submeter.

## TMPL-02 — Confirmação de horário

**Objetivo:** confirmar compromisso já marcado (após sinal pago ou confirmação sem sinal).  
**Estado:** Proposto · **Aprovação Meta:** Pendente

```text
Olá, {{nome_contato}}! Seu horário na {{nome_clinica}} está confirmado.
Serviço: {{servico}}
Quando: {{data_hora}}
Profissional: {{profissional}}
Se precisar remarcar, responda esta mensagem.
```

**Notas:** não incluir endereço ou dados clínicos neste rascunho; validar com a clínica se o profissional deve aparecer.

## TMPL-03 — Cobrança de sinal por Pix

**Objetivo:** enviar pedido de sinal quando a janela de 24 h está fechada (DEC-047).  
**Estado:** Proposto · **Aprovação Meta:** Pendente · **Revisão jurídica/fiscal:** Pendente (GATE-11)

```text
Olá, {{nome_contato}}! Para garantir o horário de {{servico}} em {{data_hora}} na {{nome_clinica}}, pedimos um sinal de {{valor_sinal}} por Pix.
O prazo para pagar é {{prazo_pagamento}}. O horário só é reservado após o pagamento.
Política de cancelamento: a clínica informa a regra antes de você pagar; em caso de cancelamento, a equipe pode devolver ou reter o sinal conforme essa política.
Pagamento: {{link_ou_codigo_pix}}
Dúvidas? Responda esta mensagem.
```

**Notas:** o texto da política específica da clínica substitui a frase genérica acima antes da submissão. Requisitos de recibo/nota fiscal: pergunta 10 do [dossiê jurídico](legal-review-brief.md) — **não afirmar conformidade** até o parecer.

## TMPL-04 — Proposta de horário com botões (S4 / DEC-061) — **Em aberto**

**Objetivo:** quando a janela de 24 h está fechada, apresentar a proposta versionada fora da sessão (hoje o código **não** envia interactive irregularmente; faz handoff à equipe).

**Estado:** Em aberto · **Aprovação Meta:** Pendente · **Gate staging:** validação live Cloud API interactive + eventual template com botões/CTA ainda não submetido.

No MVP S4 (#175), com janela aberta usa-se `type=interactive` / `button` (Confirmar · Alterar detalhes) com corpo determinístico do snapshot. Com janela fechada: mensagem de sistema + comunicação pendente; **sem** template inventado.

## TMPL-05 — Link da página web da cliente (DEC-196 / DEC-199) — **Em aberto**

**Objetivo:** com a janela de 24 h fechada, enviar o link pessoal da página de agendamento. Dentro da janela usa-se `interactive` com botão de URL (CTA), sem template.

**Texto proposto:** «Olá, {{1}}! Para agendar, remarcar ou cancelar na {{2}}, toque no botão. Esta página não pede pagamento nem senha.» Botão de URL dinâmico «Abrir agenda» → `/c/{{3}}`.

**Estado:** Em aberto · **Aprovação Meta:** Pendente (categoria e aceitação de botão URL dinâmico por confirmar) · **Gate:** GATE-10. Sem aprovação, a janela fechada continua a ser handoff, sem template inventado (DEC-040(d)). Domínio da página em aberto.

## TMPL-06 — Confirmação de presença (DEC-234 / REQ-121) — **Em aberto**

**Objetivo:** com a janela de 24 h fechada, perguntar se a cliente vem ao horário marcado. Dentro da janela usa-se `interactive` com dois botões de resposta, sem template.

**Nome no catálogo:** `tredane_confirmacao_presenca` (pt_BR, UTILITY).

**Texto proposto:** «Olá, {{nome_contato}}! Seu horário na {{nome_clinica}} está chegando. Serviço: {{servico}}. Quando: {{data_hora}}. Você confirma presença? Para remarcar ou cancelar, faça isso até {{prazo}}.» Dois botões de resposta rápida: «Confirmo presença» e «Remarcar ou cancelar». O texto dos botões na Meta tem de ser exatamente este: a resposta é reconhecida pelo texto do botão.

**Estado:** Em aberto · **Aprovação Meta:** Pendente · **Gate:** GATE-10. No catálogo sintético (local) o modelo consta como aprovado; em staging e produção o estado passa a vir da Meta e, sem aprovação real, o painel deixa de oferecer o envio fora da janela ([DEC-310](decisions.md#dec-310--estado-real-dos-modelos-de-whatsapp-lido-da-meta-confirmado), Confirmado e implementado em 13/12/2026: o cartão em Clínica › Assistente diz «A pergunta ainda espera a aprovação da Meta. Até lá, nenhuma sai.» e o servidor não envia). A função fica desligada por defeito em cada clínica.

## TMPL-07 — Aviso: precisamos remarcar (DEC-304) — **Em aberto**

**Objetivo:** com a janela de 24 h fechada, avisar que a clínica precisa remarcar um horário já marcado.

**Nome no catálogo:** `tredane_remarcar_horario` (pt_BR, UTILITY).

**Texto proposto:** «Olá, {{1}}. A {{2}} precisa remarcar o seu horário de {{3}} ({{4}}). Escolha outro horário no botão abaixo.» Variáveis, por esta ordem: `{{1}}` nome do contato, `{{2}}` nome da clínica, `{{3}}` data e hora, `{{4}}` serviço. Um botão de **resposta rápida** «Abrir agenda» (não botão de URL: o link da página dura 60 min, DEC-199; o toque abre a janela e só então sai o link novo). O código identifica a resposta pelo payload `notice:<id>:agenda`, não pelo texto do botão.

**Estado:** Em aberto · **Aprovação Meta:** Pendente · **Gate:** GATE-10. No catálogo sintético (local) o modelo consta como aprovado; em staging e produção o estado passa a vir da Meta e, sem aprovação real, o painel deixa de oferecer o envio fora da janela ([DEC-310](decisions.md#dec-310--estado-real-dos-modelos-de-whatsapp-lido-da-meta-confirmado), Confirmado e implementado em 13/12/2026: «O aviso fora das 24 h ainda espera a aprovação da Meta.», sem botão; o servidor também recusa). Dentro das 24 h o aviso sai como mensagem normal com botão, sem modelo.

## TMPL-08 — Aviso: precisamos falar com você (DEC-304) — **Em aberto**

**Objetivo:** com a janela fechada, pedir que a cliente responda para a equipe tratar de um horário. A resposta passa a conversa a quem avisou.

**Nome no catálogo:** `tredane_falar_sobre_horario` (pt_BR, UTILITY).

**Texto proposto:** «Olá, {{1}}. A {{2}} precisa falar com você sobre o seu horário de {{3}} ({{4}}). Pode responder aqui quando puder.» Variáveis, por esta ordem: `{{1}}` nome do contato, `{{2}}` nome da clínica, `{{3}}` data e hora, `{{4}}` serviço. Um botão de **resposta rápida** «Pode falar» (não botão de URL: o link da página dura 60 min, DEC-199; o toque abre a janela e só então sai o link novo). O código identifica a resposta pelo payload `notice:<id>:talk`, não pelo texto do botão.

**Estado:** Em aberto · **Aprovação Meta:** Pendente · **Gate:** GATE-10. No catálogo sintético (local) o modelo consta como aprovado; em staging e produção o estado passa a vir da Meta e, sem aprovação real, o painel deixa de oferecer o envio fora da janela ([DEC-310](decisions.md#dec-310--estado-real-dos-modelos-de-whatsapp-lido-da-meta-confirmado), Confirmado e implementado em 13/12/2026: «O aviso fora das 24 h ainda espera a aprovação da Meta.», sem botão; o servidor também recusa). Dentro das 24 h o aviso sai como mensagem normal com botão, sem modelo.

## TMPL-09 — Aviso: a clínica cancelou (DEC-304) — **Em aberto**

**Objetivo:** com a janela fechada, avisar o cancelamento feito pela equipe (a responsável pode desligar o aviso na tela de cancelar).

**Nome no catálogo:** `tredane_cancelamento_clinica` (pt_BR, UTILITY).

**Texto proposto:** «Olá, {{1}}. A {{2}} cancelou o seu horário de {{3}} ({{4}}). Se quiser marcar outro, use o botão abaixo.» Variáveis, por esta ordem: `{{1}}` nome do contato, `{{2}}` nome da clínica, `{{3}}` data e hora, `{{4}}` serviço. Um botão de **resposta rápida** «Abrir agenda» (não botão de URL: o link da página dura 60 min, DEC-199; o toque abre a janela e só então sai o link novo). O código identifica a resposta pelo payload `notice:<id>:agenda`, não pelo texto do botão.

**Estado:** Em aberto · **Aprovação Meta:** Pendente · **Gate:** GATE-10. No catálogo sintético (local) o modelo consta como aprovado; em staging e produção o estado passa a vir da Meta e, sem aprovação real, o painel deixa de oferecer o envio fora da janela ([DEC-310](decisions.md#dec-310--estado-real-dos-modelos-de-whatsapp-lido-da-meta-confirmado), Confirmado e implementado em 13/12/2026: «O aviso fora das 24 h ainda espera a aprovação da Meta.», sem botão; o servidor também recusa). Dentro das 24 h o aviso sai como mensagem normal com botão, sem modelo.

## TMPL-10 — Aviso: o horário mudou (DEC-304) — **Em aberto**

**Objetivo:** com a janela fechada, avisar que a equipe remarcou o horário.

**Nome no catálogo:** `tredane_horario_alterado` (pt_BR, UTILITY).

**Texto proposto:** «Olá, {{1}}. O seu horário na {{2}} mudou para {{3}} ({{4}}). Se não puder, use o botão abaixo.» Variáveis, por esta ordem: `{{1}}` nome do contato, `{{2}}` nome da clínica, `{{3}}` data e hora, `{{4}}` serviço. Um botão de **resposta rápida** «Abrir agenda» (não botão de URL: o link da página dura 60 min, DEC-199; o toque abre a janela e só então sai o link novo). O código identifica a resposta pelo payload `notice:<id>:agenda`, não pelo texto do botão.

**Estado:** Em aberto · **Aprovação Meta:** Pendente · **Gate:** GATE-10. No catálogo sintético (local) o modelo consta como aprovado; em staging e produção o estado passa a vir da Meta e, sem aprovação real, o painel deixa de oferecer o envio fora da janela ([DEC-310](decisions.md#dec-310--estado-real-dos-modelos-de-whatsapp-lido-da-meta-confirmado), Confirmado e implementado em 13/12/2026: «O aviso fora das 24 h ainda espera a aprovação da Meta.», sem botão; o servidor também recusa). Dentro das 24 h o aviso sai como mensagem normal com botão, sem modelo.

## Fora deste recorte

- Lembrete automático de consulta sem pergunta (**posterior**, Q-UX-06). A confirmação de presença (TMPL-06, DEC-234) é a exceção Confirmada.
- Modelos de marketing em massa (**Fora do MVP**).
- Envio autónomo pela IA (**Fora do MVP**; DEC-006/040).

## Próximos passos humanos

1. Produto + clínica: validar tom e variáveis.
2. Jurídico: política de cancelamento e menções fiscais do sinal.
3. Engenharia: submeter na conta Meta após GATE-01/02; registar ID/estado em GATE-10. O painel lê o estado de cada modelo na Meta (DEC-310): só o aprovado libera o envio fora da janela.
4. Não usar estes textos em produção sem estado **Aprovado** na Meta e evidência em [pilot-gates.md](pilot-gates.md).
