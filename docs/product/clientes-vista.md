# Vista Clientes / Contato — ficha operacional

**Estado:** **Confirmado** — navegação **Opção C** (híbrido) (Paulo, 31/10/2026).  
**Fase 1 (leitura)** implementada no painel (TEL-12): lista + ficha partilhada com Contato; `GET /inbox/contacts` e horários no detalhe.  
Recorte da **fase 2** (edição/comparecimento) e campos extras continuam **Proposto** / Em aberto.

## Problema

O contacto vive sobretudo no sidepane Contato da thread ([#365](https://github.com/intentzero/tredane/pull/365), Opção A Confirmada). Falta uma ficha operacional unificada (dados explícitos + conversas + horários/serviços derivados) e uma forma de encontrar a pessoa sem abrir conversa. Não é CRM clínico nem prontuário (ACT-01).

## Contexto Confirmado (âncoras)

- Contato = ficha; ⋮ = conversa/pipeline ([#365](https://github.com/intentzero/tredane/pull/365); [ux-ui.md](ux-ui.md) TEL-01).
- Contatos no SQLite do DO por clínica ([DEC-038](decisions.md)).
- Configuração de clínica só pela responsável ([DEC-042](decisions.md)) — não decide ainda quem edita a ficha do contacto.
- Exclusão / expurgo: [REQ-071](requirements.md), [AC-52](acceptance.md), DEC-011.
- **Revisto pela DEC-279 (Paulo, 12/12/2026):** a ficha tem Histórico e sexo (das marcações da própria pessoa ou escolhido pela equipe). Continua sem inferência pelo nome (DEC-075).
- Nome humano outbound ([DEC-088](decisions.md)) é só da pessoa da equipe; a IA não tem persona configurável ([DEC-089](decisions.md) revista).

## Navegação

| Opção | Ideia | Estado |
| --- | --- | --- |
| A | Novo item «Clientes» na nav (lista + ficha). | Descartada |
| B | Só aprofundar o Contato actual / a partir de Conversas. | Descartada |
| **C** | Híbrido: manter Contato Confirmado na thread + área **Clientes** com a **mesma ficha** canónica. | **Confirmado** (Paulo, 31/10/2026) |

## Recorte MVP+

1. **Fase 1 — leitura:** **Confirmado** no produto; **implementado** no painel (TEL-12 / mocks `desktop/Clientes*`). Lista, busca, ficha com dados existentes, conversas e compromissos derivados; Resumo da IA e Bloquear como em #365; exclusão REQ-071 intacta. Sem sexo / prontuário. Desktop: chrome em `.panel-shell-header` como Agenda (**Confirmado**, Paulo 19/11/2026). **Celular:** lista com shell flush e gutter `--space-4` (16 px) na busca/linha — sem gutter duplo (**Confirmado**, Paulo 20/11/2026).
2. **Fase 2 — edição + comparecimento (Proposto):** nome (e só campos explícitos aprovados); estados compareceu/faltou alinhados a REQ-032 (**Proposto**).
3. **Fora:** prontuário, marketing, campos novos sem decisão LGPD.

## Perguntas ainda abertas

1. Rótulo «Clientes» vs «Contato» no interior da ficha?  
2. Quem edita na fase 2 (atendente + owner, ou só owner)?  
3. Campos pessoais novos no MVP+?  
4. Comparecimento: só motivo de cancelamento ou estado próprio?  
5. Contactos sem conversa activa na lista? Bloqueados: filtro ou secção?  
6. Prioridade face ao trabalho F5/F6 em curso?

## Relação com a spec

[ux-ui.md](ux-ui.md) TEL-12 · mocks `docs/design/desktop/ClientesLista.dc.html` e `ClientesFicha.dc.html` · índice em [screens.md](../design/screens.md).
