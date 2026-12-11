# Linha de base real dos modelos de hoje — 11/12/2026

Primeira corrida live da L2 e do classificador (ADR-0021 passo 5, DEC-271; fecha a parte «nunca correu» do G-03). Modelos de hoje em todos os papéis: `claude-haiku-5-5` no redator, no classificador e no juiz. Diálogos e frases fictícios. Corrida no GitHub Actions, environment `staging`: [run 48798360748](https://github.com/intentzero/tredane/actions/runs/48798360748), commit `e1f98f2`.

Ficheiros para `npm run eval:compare`: `l2.json` (relatório L2 sem as transcrições; o original tem 2 MB) e `intent-llm.json` (frase a frase).

```bash
npm run eval:compare -- --l2 docs/implementation/evals/linha-de-base-2026-12-11/l2.json .eval/l2.json \
  --intent docs/implementation/evals/linha-de-base-2026-12-11/intent-llm.json .eval/intent-llm.json
```

## Resultados

| Medida | Valor |
| --- | --- |
| L2 | completa: 153 casos × N=3, 31 reservados |
| passRate [IC95] | 100,0 % [97,6–100,0 %] |
| pass^3 | 100,0 % |
| Falhas de invariante | 0 |
| Recusa do validador | 3 de 33 chamadas do redator (9,1 %) |
| Frase DEC-107 | 3 de 513 turnos (0,6 %) |
| Latência do redator | p50 2264 ms, p95 3053 ms (33 chamadas) |
| Custo do redator | US$ 0,0070 em 513 turnos: US$ 0,0137 por mil turnos |
| Nota média do juiz | 1,42 de 2 (426 avaliações; 27 abstenções) |
| Gasto total da L2 | US$ 0,205 (juiz US$ 0,198), teto US$ 10 |
| Classificador, agenda sim/não | recall 99 % (106/107); informação tratada como agenda 0/99 |
| Classificador, classe exata | 158/206 (só as 122 frases que chegam ao modelo: 75/122) |
| Gasto do classificador | US$ 0,011 em 122 chamadas, sem falhas do provedor |

## Como ler

- **O redator é raro.** Só 33 dos 513 turnos chamam o modelo; o resto é frase do backend (DEC-104, DEC-202). Por isso o custo por mil turnos é baixo e a latência tem poucas amostras. Um candidato tem de ser comparado com N e casos iguais para o p95 dizer alguma coisa.
- **O custo da L2 não inclui o classificador.** No harness de diálogo o turno não passa pela fila, onde o classificador corre. O custo do classificador mede-se no `eval:intent`.
- **A classe exata do classificador subestima-o.** 44 dos 48 erros são frases que o corpus rotula `nenhum` e o modelo classifica como `faq_catalog` (29), `price` (8) ou `faq_clinic` (7), por exemplo «Quanto custa a limpeza de pele?» → `price`. **Em aberto:** se o rótulo do corpus está desatualizado face às classes de hoje. Para comparar candidatos não importa: o `eval:compare` só conta frases que a linha de base acerta e o candidato erra.
- **O juiz ainda não está calibrado.** É o mesmo modelo do redator e nunca foi comparado com notas humanas (resto do G-03). A nota 1,42 serve para comparar duas corridas com o mesmo juiz; não é uma medida absoluta de qualidade.

## A primeira tentativa não mediu

A [run 48790767613](https://github.com/intentzero/tredane/actions/runs/48790767613), do mesmo dia, foi descartada:

- **O juiz não avaliou.** Ia com o prompt da assistente do painel e respondia como a clínica; as 453 avaliações caíram como «JSON ilegível». A cliente simulada da L3 tinha o mesmo defeito.
- **34 de 122 chamadas do classificador falharam por rate limit** do gateway e contaram como erro do modelo.

Os dois foram corrigidos no PR #1179 antes desta corrida.
