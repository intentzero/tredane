# Rascunhos de modelos WhatsApp (piloto)

**Estado:** **Proposto**. Criado a 24/10/2026; revisto para submissão a 13/12/2026, com os textos alinhados ao catálogo do código. Textos para submeter à Meta depois do GATE-01/02 ([pilot-gates.md](pilot-gates.md)). **Não estão aprovados** pela Meta nem pela clínica. Os exemplos são fictícios.

**Confirmado (DEC-040 / Q-UX-06):** no piloto há modelos de **retomada de contato** e de **confirmação de horário**. O lembrete de consulta fica **posterior**, fora deste recorte. A confirmação de presença (TMPL-06, DEC-234) é a exceção Confirmada.

**Confirmado (DEC-047):** a cobrança de sinal por Pix fora da janela de 24 h usa um modelo aprovado. O texto final é o TMPL-03, que continua bloqueado (ver abaixo).

**Confirmado (DEC-310, Paulo 13/12/2026):** o estado de cada modelo é lido na conta Meta da clínica. Fora da janela, o painel e o servidor só enviam com o modelo aprovado.

**Confirmado (DEC-311, Paulo 13/12/2026):**
1. O Tredane cria os modelos na conta WhatsApp Business de cada clínica, por API, ao ligar o WhatsApp e no cron diário. Está implementado: os modelos marcados `submitToMeta` no catálogo vão com os exemplos da tabela abaixo.
2. A retomada (TMPL-01) fica fora da primeira submissão.
3. A política de cancelamento é uma variável no modelo do sinal (TMPL-03).
4. O TMPL-04 saiu.

Não inventar a categoria cobrada pela Meta nem o preço: a Meta decide a categoria na aprovação, e o preço vem da tabela vigente.

## Fonte da verdade dos textos

O catálogo `SYNTHETIC_WHATSAPP_TEMPLATES` em `src/clinic/whatsapp/templates.ts` é o que o painel mostra como prévia. Também dá a ordem dos parâmetros no envio. O texto submetido à Meta tem de ser **igual** ao `bodyPreview` desse catálogo, com `{{nome}}` trocado por `{{n}}` na ordem de `paramKeys`. Quem muda um texto muda os dois no mesmo PR.

**Mudar o texto de um modelo já criado (DEC-311).** A Meta não deixa editar o texto de um modelo aprovado sem nova análise. No catálogo:
1. Copiar o texto atual (`bodyPreview`, `paramKeys`, `quickReplies`) para `previousVersions`, com o número da versão atual.
2. Subir `version` (omisso = 1) e escrever o texto novo.

O Tredane cria `nome_v2` na conta de cada clínica no cron seguinte. A v1 continua a sair até a v2 ser aprovada, desde que as variáveis e o número de botões sejam os mesmos. Se as variáveis mudarem, o modelo só volta a sair com a v2 aprovada. O Platform Admin mostra que versão sai.

## Como o envio passa as variáveis (Confirmado no código)

O envio (`src/whatsapp/meta.ts`, `buildTemplateComponents`) manda os parâmetros do corpo **por posição**, sem `parameter_name`, na ordem de `paramKeys`. Por isso:

- o modelo é criado na Meta com variáveis numeradas `{{1}}`, `{{2}}`…, e não com nomes;
- `{{1}}` é o primeiro item de `paramKeys`, `{{2}}` o segundo, e assim por diante;
- em todos os modelos abaixo, as variáveis aparecem no texto pela mesma ordem dos números.

Os botões de resposta rápida levam um payload próprio. O código reconhece a resposta pelo payload (`rsvp:` na presença, `notice:` nos avisos), não pelo texto do botão.

## Regras da Meta a verificar na submissão (Proposto)

Lidas na documentação da Meta; confirmar no gestor de modelos no momento da submissão:

- nome em minúsculas, números e `_`; idioma `pt_BR`;
- variáveis numeradas em sequência, sem saltos;
- nenhuma variável no início ou no fim do corpo, nem duas seguidas sem texto entre elas;
- um **exemplo** por variável (usar os da tabela de cada modelo);
- o valor de uma variável não pode ter quebra de linha, tabulação nem mais de quatro espaços seguidos;
- corpo até 1024 caracteres; texto de cada botão até 25 caracteres;
- a Meta pode recategorizar um modelo pedido como `UTILITY` para `MARKETING`. A categoria final muda o custo e, em marketing, exige consentimento.

## O que ainda bloqueia a submissão

1. **A primeira clínica real** (GATE-01/02): falta confirmar que o token da ligação consegue criar e ler os modelos.
2. **TMPL-03 (sinal Pix):** espera o texto jurídico (GATE-11) e um teste com um Pix copia-e-cola real, para garantir que cabe na variável.
3. **TMPL-05:** espera o domínio da página e uma decisão sobre o link, que dura 60 min (ver o ponto do modelo).

## Defeitos encontrados na revisão (corrigidos a 13/12/2026)

- **O sinal não levava o nome da clínica.** O modelo e o texto livre passavam a palavra fixa «clínica». Agora o Clinic DO passa o nome público à criação e ao lembrete da cobrança.
- **Presença reaberta depois do prazo.** Fora da janela, o modelo dizia «faça isso até o quanto antes». Agora diz a hora do início do horário, que é até quando a resposta vale nesse caso.

## Primeira criação em staging (14/12/2026)

- «Sincronizar agora» criou os quatro avisos (TMPL-07 a 10), que ficaram em análise na Meta.
- A Meta recusou a criação do TMPL-02 e do TMPL-06 (HTTP 400, código 2388299). Os dois textos acabavam numa variável seguida só de ponto («Profissional: {{5}}.», «faça isso até {{5}}.»), e a Meta conta isso como variável no fim do texto.
- Textos mudados com a escolha do Paulo (14/12/2026): o TMPL-02 acaba em «Até lá!» e o TMPL-06 em «até {{5}} pelos botões abaixo.». Como nunca chegaram a existir na conta, não precisam de versão nova (`_v2`).
- O teste das regras da Meta passa a recusar uma variável seguida só de pontuação no fim ou precedida só de pontuação no início.

## Exemplos comuns (fictícios)

| Chave no código | Exemplo para a Meta |
| --- | --- |
| `nome_contato` | Ana |
| `nome_clinica` | Clínica Exemplo |
| `servico` | Limpeza de pele |
| `data_hora` | sexta, 20/03 às 14h30 |
| `profissional` | Júlia |
| `valor_sinal` | R$ 50,00 |
| `prazo_pagamento` | até 15h30 |
| `link_ou_codigo_pix` | 00020101021226830014br.gov.bcb.pix2561exemplo5204000053039865802BR6304ABCD |
| `politica_cancelamento` | Cancelamento até 24 h antes do horário: devolvemos o sinal |
| `prazo` | quinta, 19/03 às 14h30 |

Não usar nos exemplos serviços que revelem um dado de saúde (por exemplo, psicologia), mesmo que sejam fictícios.

## TMPL-01 — Retomada de contato

**Nome:** `tredane_retomada_contato` · **Idioma:** `pt_BR` · **Categoria:** decide-se quando houver uso (DEC-311(2))
**Objetivo:** retomar a conversa após mais de 24 h sem mensagem do contato.
**Estado:** Proposto · **Fora da primeira submissão** (DEC-311(2)) · Hoje nenhum código o envia.

```text
Olá, {{1}}! Aqui é a {{2}}. Podemos continuar seu atendimento?
```

| n | Chave | Exemplo |
| --- | --- | --- |
| 1 | `nome_contato` | Ana |
| 2 | `nome_clinica` | Clínica Exemplo |

Sem botões. Tom cordial, sem promessa de resultado e sem dados de saúde.

## TMPL-02 — Confirmação de horário

**Nome:** `tredane_confirmacao_horario` · **Idioma:** `pt_BR` · **Categoria pedida:** `UTILITY`
**Objetivo:** confirmar um horário já marcado.
**Estado:** Proposto · **Aprovação Meta:** Pendente · Hoje nenhum código o envia.

```text
Olá, {{1}}! Seu horário na {{2}} está confirmado. Serviço: {{3}}. Quando: {{4}}. Profissional: {{5}}. Até lá!
```

| n | Chave | Exemplo |
| --- | --- | --- |
| 1 | `nome_contato` | Ana |
| 2 | `nome_clinica` | Clínica Exemplo |
| 3 | `servico` | Limpeza de pele |
| 4 | `data_hora` | sexta, 20/03 às 14h30 |
| 5 | `profissional` | Júlia |

Sem botões. A versão anterior acabava com «Se precisar remarcar, responda esta mensagem.». A frase saiu porque, pela DEC-202, o chat não remarca. Falta validar com a clínica se a profissional deve aparecer.

## TMPL-03 — Cobrança de sinal por Pix — **Bloqueado**

**Nome:** `tredane_cobranca_sinal_pix` · **Idioma:** `pt_BR` · **Categoria pedida:** `UTILITY`
**Objetivo:** pedir o sinal quando a janela de 24 h está fechada (DEC-047, DEC-271(a)).
**Estado:** Proposto · **Aprovação Meta:** Pendente · **Revisão jurídica/fiscal:** Pendente (GATE-11) · Fora da primeira submissão até ao GATE-11.

```text
Olá, {{1}}! A {{2}} pede um sinal para {{3}} em {{4}}. Valor: {{5}} por Pix. Prazo para pagar: {{6}}. Política de cancelamento: {{7}}. Pix copia-e-cola: {{8}}. O horário só fica reservado depois do pagamento.
```

| n | Chave | Exemplo |
| --- | --- | --- |
| 1 | `nome_contato` | Ana |
| 2 | `nome_clinica` | Clínica Exemplo |
| 3 | `servico` | Limpeza de pele (total R$ 200,00) |
| 4 | `data_hora` | sexta, 20/03 às 14h30 |
| 5 | `valor_sinal` | R$ 50,00 |
| 6 | `prazo_pagamento` | até 15h30 |
| 7 | `politica_cancelamento` | Cancelamento até 24 h antes do horário: devolvemos o sinal |
| 8 | `link_ou_codigo_pix` | 00020101021226830014br.gov.bcb.pix2561exemplo5204000053039865802BR6304ABCD |

Sem botões. Notas:

- A ordem das variáveis segue `paramKeys`. Numa versão anterior o serviço vinha antes da clínica, e as duas sairiam trocadas no envio por posição.
- **Política (DEC-311(3), implementado):** `signalTemplatePolicy` junta as linhas da política numa só e tira a pontuação final.
  - Se a política estiver vazia, ou se o corpo preenchido passar dos 1024 caracteres, sai a frase de reserva «responda esta mensagem para ver a regra completa». Esta frase é **Proposta**.
  - A regra nunca é cortada a meio.
- Recibo e nota fiscal: pergunta 10 do [dossiê jurídico](legal-review-brief.md). **Não afirmar conformidade** até ao parecer.

## TMPL-04 — Proposta de horário com botões (S4 / DEC-061) — **Substituído**

**Retirado pela DEC-311(4)** (Paulo, 13/12/2026). Pela DEC-202, o chat já não faz propostas de horário: marcar, remarcar e cancelar são só na página da cliente. Por isso não há proposta a enviar fora da janela, e este modelo não se submete. O identificador fica reservado para não renumerar os outros.

## TMPL-05 — Link da página web da cliente (DEC-196 / DEC-199) — **Em aberto**

**Objetivo:** com a janela de 24 h fechada, enviar o link pessoal da página de agendamento. Dentro da janela usa-se `interactive` com botão de URL, sem modelo.

**Nome:** por definir · **Categoria pedida:** `UTILITY` (a Meta pode tratá-lo como marketing) · Não está no catálogo do código.

```text
Olá, {{1}}! Para agendar, remarcar ou cancelar na {{2}}, toque no botão. Esta página não pede pagamento nem senha.
```

| n | Chave | Exemplo |
| --- | --- | --- |
| 1 | `nome_contato` | Ana |
| 2 | `nome_clinica` | Clínica Exemplo |

**Botão:** URL dinâmica «Abrir agenda» → `https://<domínio>/c/{{1}}`. Na Meta, a variável do botão conta à parte da numeração do corpo, por isso é `{{1}}` e não `{{3}}`. O exemplo é um código fictício.

**Estado:** Em aberto · **Aprovação Meta:** Pendente · **Gate:** GATE-10. Bloqueado por duas coisas: o domínio da página (em aberto) e o prazo do link. O link dura 60 min (DEC-199), e um modelo fora da janela pode ser lido muito depois. Os avisos TMPL-07 a 10 já evitam isso com um botão de resposta rápida. Sem aprovação, a janela fechada continua a passar à equipe, sem modelo inventado (DEC-040(d)).

## TMPL-06 — Confirmação de presença (DEC-234 / REQ-121) — **Em aberto**

**Nome:** `tredane_confirmacao_presenca` · **Idioma:** `pt_BR` · **Categoria pedida:** `UTILITY`
**Objetivo:** com a janela de 24 h fechada, perguntar se a cliente vem ao horário marcado. Dentro da janela usa-se `interactive` com dois botões de resposta, sem modelo.

```text
Olá, {{1}}! Seu horário na {{2}} está chegando. Serviço: {{3}}. Quando: {{4}}. Você confirma presença? Para remarcar ou cancelar, faça isso até {{5}} pelos botões abaixo.
```

| n | Chave | Exemplo |
| --- | --- | --- |
| 1 | `nome_contato` | Ana |
| 2 | `nome_clinica` | Clínica Exemplo |
| 3 | `servico` | Limpeza de pele |
| 4 | `data_hora` | sexta, 20/03 às 14h30 |
| 5 | `prazo` | quinta, 19/03 às 14h30 |

**Botões de resposta rápida:** «Confirmo presença» e «Remarcar ou cancelar», por esta ordem. O envio leva o payload `rsvp:<id>:yes` e `rsvp:<id>:change`, e o código reconhece a resposta por ele, não pelo texto do botão (DEC-311). Um clique sem payload (pergunta enviada antes desta mudança) é reconhecido pelo texto de qualquer versão do modelo, pela posição do botão. Numa versão nova, o primeiro botão continua a ser «sim» e o segundo «remarcar ou cancelar».

**Estado:** Em aberto · **Aprovação Meta:** Pendente · **Gate:** GATE-10. No catálogo sintético (local) consta como aprovado. Em staging e produção o estado vem da Meta (DEC-310). Sem aprovação real, o cartão em Clínica › Assistente diz «A pergunta ainda espera a aprovação da Meta. Até lá, nenhuma sai.» e o servidor não envia. A função vem desligada por defeito em cada clínica.

## TMPL-07 a TMPL-10 — Avisos sobre um horário (DEC-304) — **Em aberto**

Os quatro modelos têm as mesmas variáveis, pela mesma ordem, e um botão de **resposta rápida**. Não usam botão de URL porque o link da página dura 60 min (DEC-199). O toque abre a janela, e só então sai o link novo. O código reconhece a resposta pelo payload `notice:<id>:<ação>`, não pelo texto do botão. Os textos também estão em `src/clinic/scheduling/appointment-notice-copy.ts` e têm de continuar iguais.

| n | Chave | Exemplo |
| --- | --- | --- |
| 1 | `nome_contato` | Ana |
| 2 | `nome_clinica` | Clínica Exemplo |
| 3 | `data_hora` | sexta, 20/03 às 14h30 |
| 4 | `servico` | Limpeza de pele |

**Estado (os quatro):** Em aberto · **Aprovação Meta:** Pendente · **Gate:** GATE-10. No catálogo sintético (local) constam como aprovados. Em staging e produção o estado vem da Meta (DEC-310). Sem aprovação real, o painel mostra «O aviso fora das 24 h ainda espera a aprovação da Meta.», sem botão, e o servidor também recusa. Dentro das 24 h o aviso sai como mensagem normal com botão, sem modelo.

### TMPL-07 — Precisamos remarcar

**Nome:** `tredane_remarcar_horario` · `pt_BR` · `UTILITY` · **Botão:** «Abrir agenda» (payload `notice:<id>:agenda`)

```text
Olá, {{1}}. A {{2}} precisa remarcar o seu horário de {{3}} ({{4}}). Escolha outro horário no botão abaixo.
```

### TMPL-08 — Precisamos falar com você

**Nome:** `tredane_falar_sobre_horario` · `pt_BR` · `UTILITY` · **Botão:** «Pode falar» (payload `notice:<id>:talk`). A resposta passa a conversa a quem avisou.

```text
Olá, {{1}}. A {{2}} precisa falar com você sobre o seu horário de {{3}} ({{4}}). Pode responder aqui quando puder.
```

### TMPL-09 — A clínica cancelou

**Nome:** `tredane_cancelamento_clinica` · `pt_BR` · `UTILITY` · **Botão:** «Abrir agenda» (payload `notice:<id>:agenda`). A responsável pode desligar o aviso na tela de cancelar.

```text
Olá, {{1}}. A {{2}} cancelou o seu horário de {{3}} ({{4}}). Se quiser marcar outro, use o botão abaixo.
```

### TMPL-10 — O horário mudou

**Nome:** `tredane_horario_alterado` · `pt_BR` · `UTILITY` · **Botão:** «Abrir agenda» (payload `notice:<id>:agenda`)

```text
Olá, {{1}}. O seu horário na {{2}} mudou para {{3}} ({{4}}). Se não puder, use o botão abaixo.
```

## Primeira submissão (Proposto)

Entram na criação por API (DEC-311(1)):

1. TMPL-06 e TMPL-07 a 10: o código já os envia e o painel já espera pela aprovação.
2. TMPL-02: sem bloqueios.

Ficam de fora:

- TMPL-01: até haver uma tela que o envie (DEC-311(2)).
- TMPL-03: até ao GATE-11.
- TMPL-05: até se decidirem o domínio e o link.
- TMPL-04: retirado.

## Fora deste recorte

- Lembrete automático de consulta sem pergunta (**posterior**, Q-UX-06). A confirmação de presença (TMPL-06, DEC-234) é a exceção Confirmada.
- Modelos de marketing em massa (**Fora do MVP**).
- Envio autónomo pela IA (**Fora do MVP**; DEC-006/040).

## Próximos passos humanos

1. Engenharia: acompanhar a primeira criação em staging. O estado e o motivo de cada modelo aparecem no Platform Admin, no cartão «Modelos do WhatsApp» da aba Saúde da clínica; «Sincronizar agora», no mesmo cartão, cria e lê os modelos sem esperar pelo cron. Um texto que a Meta rejeite corrige-se com uma versão nova (ver «Mudar o texto de um modelo já criado»).
2. Produto e clínica: validar o tom, as variáveis e se a profissional aparece no TMPL-02.
3. Jurídico: política de cancelamento e menções fiscais do sinal (GATE-11).
4. Engenharia: confirmar com a primeira clínica real (GATE-01/02) que a permissão da ligação chega para criar e ler os modelos; registar a evidência em GATE-10. O painel lê o estado de cada modelo na Meta (DEC-310), e só o aprovado libera o envio fora da janela.
5. Não usar estes textos em produção sem o estado **Aprovado** na Meta e a evidência em [pilot-gates.md](pilot-gates.md).
