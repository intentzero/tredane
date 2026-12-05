# Plano de entrada no mercado (go-to-market)

**Estado:** **Proposto** (05/12/2026). Fases, datas, metas e números de acompanhamento são recomendações à espera de decisão do Paulo. Só está **Confirmado** o que a secção 1 marca como tal, com a origem. Este documento não muda o recorte do MVP nem cria requisito de implementação.

**O que falta para sair de Proposto:** as decisões da secção 6 e a pesquisa de mercado da secção 7.

## 1. Ponto de partida

| Tema | Situação | Estado e origem |
| --- | --- | --- |
| Empresa | Tredane é um produto da Lucimark; o CNPJ da Lucimark é válido | **Confirmado** (Paulo, 27/11/2026) |
| Momento | Piloto sem receita; começa por uma clínica piloto | **Confirmado** (Paulo, 27/11/2026) |
| Segmento | Clínicas de estética de pequeno e médio porte. A depilação faz parte deste segmento e não é nomeada à parte | **Confirmado** (Paulo, 27/11/2026) |
| Quem compra | A responsável pela clínica, que hoje marca à mão pelo WhatsApp | **Confirmado** como hipótese de trabalho (Paulo, 27/11/2026); a VAL-01 do [registro de validação](validation-register.md) continua por validar no piloto |
| Oferta | A cliente marca, remarca e cancela na página da agenda; sinal por Pix opcional para confirmar; a IA conduz a conversa e responde com o que a clínica cadastrou | **Confirmado** (Paulo, 27/11/2026; DEC-202) |
| Piloto | Gratuito. Serve para validar adoção e satisfação, sem reclamações da cliente nem da responsável | **Confirmado** (Paulo, 27/11/2026) |
| Meta | Pedido de Tech Provider enviado em 18/11/2026; resposta esperada cerca de 20 dias depois, perto de 08/12/2026 | **Confirmado** como expectativa (Paulo, 27/11/2026); a data é estimativa |
| Equipe | Paulo, sozinho: constrói, vende, implanta e atende | **Confirmado** (Paulo, 27/11/2026) |
| Funil | Não há números de leads, conversão ou ciclo de venda, nem CRM | **Confirmado** (Paulo, 27/11/2026) |
| Preços | Estúdio R$ 149, Clínica R$ 247, Casa R$ 397 por mês | **Confirmado** ([unit economics](unit-economics-assinatura.md), 19/11/2026); a DEC-230 (05/12/2026) passa a contar só profissionais |

A clínica piloto é um estúdio pequeno em Brasília-DF. O número de profissionais e a ferramenta de agenda que usa hoje estão **Em aberto** (secção 6).

## 2. O que a revisão encontrou

1. **A resposta da Meta não basta para começar.** O [pilot-gates.md](pilot-gates.md) mantém pendentes o parecer LGPD (GATE-04), os modelos de mensagem aprovados (GATE-10), a configuração do piloto (GATE-12) e os critérios e consentimentos (GATE-13). Cada um bloqueia dados reais. São eles que fixam a data de início.
2. **O piloto não tem fim nem passo de conversão.** Sem prazo e sem o que acontece depois, a data da primeira receita fica solta.
3. **«Sem reclamações» não se mede.** A confirmação de presença pelo WhatsApp (DEC-234, 05/12/2026) passa a dar um número de faltas.
4. **Ponto de equilíbrio não é meta de 2027.** O estudo de unit economics pede de 45 a 130 clínicas para cobrir um custo fixo de R$ 12.000 por mês, que é ele próprio uma hipótese.
5. **O Product Hunt não alcança quem compra.** Fala com gente de tecnologia, não com responsáveis de clínica em Brasília. Fica como visibilidade opcional, depois do piloto.
6. **Textos desalinhados.** A landing dizia «clínicas de estética e depilação», contra o segmento Confirmado; corrigido em 05/12/2026 para «clínicas de estética» (ver [landing.md](landing.md), «Segmento só «estética»»). O GATE-01 ainda diz «sem CNPJ».

## 3. Fases

Todas **Propostas**.

| Fase | Quando | Objetivo | Concluída quando |
| --- | --- | --- | --- |
| 0. Fechar as liberações | Até meados de dezembro de 2026 | Ter pronto tudo o que não depende da Meta antes da resposta dela | Termos e consentimentos do piloto assinados, clínica configurada, modelos prontos para enviar, parecer LGPD pedido, texto do segmento corrigido na landing |
| 1. Piloto | 60 dias a contar do primeiro dia com clientes reais (cerca de dezembro a fevereiro) | Uma clínica a funcionar no WhatsApp real | Os números da secção 4 são medidos toda semana e a responsável diz que pagaria |
| 2. Primeira venda | Fim do piloto (cerca de março de 2027) | A clínica piloto passa a um plano pago | Primeira mensalidade paga; caso escrito e depoimento autorizado |
| 3. Repetir em Brasília | Março a junho de 2027 | 5 clínicas pagantes | Vêm por indicação da clínica piloto e por contato direto do Paulo no WhatsApp e no Instagram |
| 4. Canal que se repete | Julho a dezembro de 2027 | 10 a 15 clínicas pagantes | Um canal traz clínicas sem apresentação pessoal |

## 4. Números do piloto

**Proposto.** Medidos toda semana, sem alvo fixado até haver as duas primeiras semanas de dados:

- marcações feitas na página da agenda;
- parte das conversas que a IA fecha sem a equipe;
- faltas, sobre o total de horários marcados;
- reclamações da cliente e da responsável.

Os critérios formais de avaliação do piloto continuam no GATE-13 do [pilot-gates.md](pilot-gates.md) §6; esta lista é a proposta de produto para esse gate.

## 5. O que se pode anunciar

Vale a regra do projeto: só o que está Confirmado e em produção. O sinal por Pix está em implementação, com Woovi e Mercado Pago (DEC-233) e o GATE-08 pendente; a confirmação de presença (DEC-234) também. Nenhum dos dois entra em campanha antes de estar em produção.

## 6. Em aberto

| Pergunta | Quem decide | Bloqueia |
| --- | --- | --- |
| Duração do piloto e condição de saída: 60 dias gratuitos e depois plano pago? | Paulo, com a clínica piloto | Fase 1 e a data da primeira receita |
| Quantas profissionais tem a clínica piloto? Usa hoje outra ferramenta de agenda? | Paulo | Saber se o piloto testa só o plano Estúdio e se há troca de ferramenta |
| Metas de clínicas pagantes da secção 3 | Paulo | Fases 3 e 4 |
| O custo fixo de R$ 12.000 por mês é real? | Paulo | Qualquer meta de ponto de equilíbrio |
| A política de privacidade ainda diz «clínicas de estética, depilação e similares»: manter ou alinhar ao segmento? | Paulo, com revisão jurídica | Nada; é texto jurídico |

## 7. O que este plano ainda não tem

- Mapa de concorrentes além da lista do [unit economics](unit-economics-assinatura.md).
- Posicionamento: categoria e promessa escritas e testadas com clínicas.
- Custo e volume esperados por canal. Não há dados próprios; qualquer estimativa virá de referências públicas e será marcada como tal.
