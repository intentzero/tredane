# Perfil do contato e sexo — base legal, retenção e aviso ao titular (rascunho)

**Estado:** **Proposto** (rascunho de 18/12/2026, para o Paulo e para o advogado reverem). **Não é parecer jurídico.** Cobre o ponto (v) da [DEC-281](decisions.md): o perfil de comportamento e o sexo do contato são dados pessoais novos. Pela decisão do Paulo (18/12/2026) o parecer **continua pendente e não bloqueia** o uso; este documento escreve a base legal, a retenção e o aviso ao titular como **hipóteses**. Qualificação jurídica (controlador, operador, base legal, dado sensível, prazos) a confirmar no [dossiê LGPD](legal-review-brief.md), perguntas 1, 2, 5 e 6.

## 1. O que existe (factos do código, em produção desde 18/12/2026)

| Dado | Onde vive | Como nasce | Quem vê |
| --- | --- | --- | --- |
| **Histórico** (compareceu, faltou, cancelou, remarcou, procedimentos, gasto) | **Não é gravado.** Lê-se na hora das marcações (`src/clinic/profile/contact-profile.ts`). | Das marcações e da presença que a equipe já regista na Agenda. | Equipe da clínica na ficha e no horário aberto da Agenda. O **gasto só a responsável** (`contactProfileForRole`, `directoryContactForRole`). |
| **Etiquetas** (Cliente frequente, Falta com frequência, Desmarca com frequência, Remarca com frequência, Sem voltar há 60 dias) | **Não são gravadas.** Regra fixa sobre o Histórico (`src/clinic/profile/label-rules.ts`). | Limites **Confirmados** (Paulo, 18/12/2026). | Equipe: ficha, horário aberto da Agenda e filtros de Clientes. Nunca nos cartões da grade. |
| **Sexo escolhido** | Coluna `contacts.sex`, com quem escolheu e quando (migração 0089). | Escolha da equipe na ficha. | Equipe. |
| **Sexo sugerido** | **Não é gravado.** Lê-se das marcações em que a própria pessoa é a titular, só quando todas concordam (`contact-sex.ts`). | Da linha (Feminino/Masculino) que a própria pessoa escolheu ao marcar. | Equipe (como sugestão) e a própria pessoa (pré-escolha de «Para quem é?» na página). |

**Limites que o código já garante (Confirmados, DEC-281):**

- Nada disto entra no contexto da IA, nenhuma regra automática o lê, e não liga sinal, bloqueio nem oferta de horário.
- Não se infere sexo pelo nome; a conversa nunca escreve o sexo.
- Sem nota de 0 a 100 nem pontuação.
- O sexo só pré-escolhe «Para quem é?» (página da cliente e Agendar do painel); a pessoa ou a equipe podem trocar.

## 2. Papéis e base legal (hipóteses)

| Tratamento | Controlador / operador (hipótese) | Base legal (hipótese) | Porquê |
| --- | --- | --- | --- |
| Histórico e etiquetas | Clínica controladora; Tredane operador. | Execução de contrato (art. 7.º, V) e legítimo interesse da clínica (art. 7.º, IX) em organizar a agenda. | O Histórico só reorganiza dados que a clínica já tem por causa das marcações; não cria dado novo nem decide nada sozinho. |
| Sexo escolhido ou sugerido | Clínica controladora; Tredane operador. | Execução de contrato (art. 7.º, V): escolher a sala, a profissional e a variante do serviço (DEC-075, DEC-079). | Sexo **não** é dado sensível no art. 5.º, II; serve só para pré-preencher uma escolha que a pessoa já faz. |
| Etiqueta de faltas em clínica de saúde (DEC-253) | A confirmar. | A confirmar. | **Em aberto para o advogado:** numa clínica de saúde, faltar a sessões pode revelar algo sobre a saúde. Pergunta nova: o Histórico entra no art. 11? |

**Teste de legítimo interesse (rascunho, art. 10):** finalidade legítima (reduzir faltas e chamar quem deixou de vir); necessidade (só contagens sobre marcações que já existem, sem dado novo); expectativa razoável (a pessoa sabe que a clínica regista se compareceu); salvaguardas (só leitura, nada automático, gasto só para a responsável, fora da IA, apagado com o contato).

## 3. Retenção (Proposto)

- **Histórico e etiquetas:** não têm retenção própria, porque não são gravados. Duram o que duram as marcações em que se baseiam, ou seja, enquanto a clínica for cliente ([dossiê, secção 4](legal-review-brief.md)).
- **Excluir um contato apaga o perfil** (facto do código, `src/clinic/retention/contact-delete.ts`): a linha do contato (com o sexo escolhido, quem escolheu e quando) é apagada, e as marcações ficam anonimizadas sem ligação ao contato. Sem ligação, não há Histórico, etiqueta nem sexo sugerido para ninguém.
- **Encerrar a conta da clínica:** exclusão total em até 30 dias, como o resto do SQLite da clínica.
- **Proposto:** não acrescentar prazo próprio enquanto o perfil não for gravado. Se um dia for gravado ou guardado em histórico, isso pede nova decisão.

## 4. Aviso ao titular (Proposto)

O titular é a pessoa que marca. Hoje nenhuma tela lhe diz que a clínica vê o Histórico. Proposta, para o Paulo decidir:

1. **Política de privacidade da clínica** (que a clínica publica; o Tredane fornece o modelo): uma frase sobre o Histórico e o sexo (rascunho na secção 6).
2. **Página da cliente:** nada novo na página (decisão (iv) da DEC-281, Paulo 18/12/2026: sem aviso na página ao cancelar ou remarcar). O link para a política, se a clínica o tiver, fica onde já estiver.
3. **Direitos do titular** (acesso, correção, exclusão): pela clínica. Acesso = a equipe lê o Histórico na ficha. Correção = trocar o sexo na ficha, ou corrigir a presença no horário. Exclusão = excluir o contato.

## 5. Perguntas novas para o advogado

1. O Histórico (faltas, cancelamentos) e as etiquetas são «perfil» no sentido do art. 20 da LGPD, mesmo sem decisão automática?
2. Numa clínica de saúde (DEC-253), contar faltas a sessões é dado sensível (art. 11)? Muda a base legal?
3. O legítimo interesse do quadro 2 aguenta, ou o Histórico precisa de consentimento?
4. O aviso da secção 6 na política da clínica chega, ou é preciso um aviso na página da cliente?

## 6. Rascunho para a política de privacidade da clínica (para o advogado rever)

> Para organizar a agenda, a clínica vê um resumo das suas marcações: quantas vezes compareceu, faltou, cancelou ou remarcou, e os procedimentos feitos. Esse resumo é calculado na hora, a partir das marcações, e não é usado para decisões automáticas nem por inteligência artificial. A clínica também pode registar o seu sexo, só para pré-escolher a opção «Para quem é?» ao marcar; pode pedir para o trocar ou apagar. Ao pedir a exclusão do seu cadastro, este resumo e o sexo registado deixam de existir.

## 7. Ligação aos outros documentos

- Decisão: [DEC-281](decisions.md) (ponto (v)). Requisitos: REQ-131 e REQ-132 em [requirements.md](requirements.md).
- Dossiê LGPD: [legal-review-brief.md](legal-review-brief.md). Modelo seguido: [suporte-base-legal-retencao.md](suporte-base-legal-retencao.md).
