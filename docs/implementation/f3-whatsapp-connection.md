# F3 — Embedded Signup e gestão da conexão WhatsApp (#31)

**Estado:** implementação da issue [#31](https://github.com/intentzero/tredane/issues/31) (épico [#14](https://github.com/intentzero/tredane/issues/14)). Webhooks/fila: [#32](f3-whatsapp-webhooks.md). **Sem** envio (#33). Dados sintéticos / `META_MODE=synthetic` até gates [#18](https://github.com/intentzero/tredane/issues/18).

## Decisões aplicadas (Confirmado)

| DEC / REQ / AC | Comportamento |
| --- | --- |
| DEC-009 / REQ-051 | Owner conecta via Embedded Signup; Tredane Tech Provider |
| DEC-042 | Só owner escreve (`clinic.config.write`); attendant lê estado |
| AC-14 | Readiness exige WhatsApp `connected` no espelho do DO |
| AC-39 | Estado `interrupted` + banner a todos; só owner reconecta; sem reenvio automático |
| AC-40 | Troca liberta número antigo no índice; conversas no DO preservadas |

## Localização do índice (documentado neste PR)

| Store | Responsabilidade |
| --- | --- |
| **D1 central** | Índice global `phone_number_id` → tenant (`whatsapp_phone_bindings` com UNIQUE parcial activo/interrompido); credenciais (`whatsapp_credentials`, nunca na API); sessões state/nonce; histórico de binding; auditoria central |
| **SQLite do Clinic DO** | Espelho `whatsapp_channel` para readiness/UI/eventos WS; **sem tokens** |
| **R2** | Anexos — [#34](f3-attachments.md) |
| **Queues** | Ingest webhook = [#32](f3-whatsapp-webhooks.md) |

Resolução de webhook (#32): `resolveTenantByPhoneNumberId` no D1 → se `released`/ausente, descartar (não cria dados; não reencaminha a outra clínica).

## Protocolo de troca / desconexão / trânsito

1. **Troca:** libertar binding antigo (`released`) + apagar credenciais; criar binding novo; espelhar DO. Webhooks do `phone_number_id` antigo deixam de resolver para a clínica.
2. **Desconexão:** igual (released + delete credentials); confirmação pelo nome da clínica (M-26).
3. **Interrupção:** status `interrupted`; credenciais removidas (não reenviar com segredo revogado); índice mantém associação até troca/desconexão (evita hijack). Em synthetic: `POST .../dev/interrupt`. Em produção: evento Meta via #32.
4. **Mensagens em trânsito:** outbox/envios com credencial revogada falham como «Não enviada» (#33); histórico de conversas no DO **não** é apagado.
5. **Cancelado/forjado:** state inválido ou código inválido → canal permanece `disconnected`; state consumido só após troca Meta bem-sucedida (antes do onboarding e da activação atómica).

## Onboarding Tech Provider depois do Embedded Signup

**Estado:** **Proposto** (implementação de 09/12/2026, ainda não corrida contra a Meta real). Segue a [doc de onboarding de Tech Provider](https://developers.facebook.com/docs/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider) conferida a 09/12/2026 e o [runbook de go-live](runbooks/go-live-meta.md) §3 (opção A) e passo 6.

`POST .../whatsapp/complete` faz, por esta ordem e com o business token da troca:

1. Troca do código (`GET /oauth/access_token`).
2. `POST /{WABA_ID}/subscribed_apps` com JSON `{ override_callback_uri, verify_token }`. O URI é a origem de `APP_BASE_URL` + `/api/webhooks/whatsapp` (≤ 200 caracteres) e o token é o `META_VERIFY_TOKEN` do mesmo Worker. Staging e produção partilham o App ID `3651532788318487`; cada ambiente recebe assim os webhooks das WABAs que ele próprio ligou.
3. `POST /{PHONE_NUMBER_ID}/register` com JSON `{ messaging_product: "whatsapp", pin }`.
4. Só então `activateBinding` (D1) e espelho no DO.

**Regra (DEC-244, a classe e não o caso):** o vínculo só fica activo se cada passo devolver HTTP 2xx **e** `{ "success": true }`. Erro HTTP, corpo sem `success: true`, rede, timeout, configuração em falta ou PIN ilegível lançam `WhatsappServiceError` antes de activar; o responsável vê uma frase que diz que nada foi conectado e a conexão fica como estava. Um único módulo (`src/whatsapp/onboarding.ts`) serve os dois caminhos (serviço síncrono e `d1-ops.ts`). Prova: matriz em `src/whatsapp/onboarding.test.ts` (2 passos × 9 formas de falha × 2 caminhos).

| Código | HTTP | Quando |
| --- | --- | --- |
| `whatsapp_onboarding_config_missing` | 503 | `live` (ou staging/produção) sem `APP_BASE_URL` https ou sem `META_VERIFY_TOKEN`; nenhuma chamada é feita |
| `whatsapp_webhook_subscribe_failed` | 502 | `subscribed_apps` sem sucesso; o register não corre |
| `whatsapp_register_pin_mismatch` | 409 | Graph 133005: o número já tem duas etapas com outro PIN (ex.: vem de outro BSP). A frase pede para desativar a verificação em duas etapas no WhatsApp Manager e conectar de novo |
| `whatsapp_register_rate_limited` | 429 | Graph 133008, 133009, 133016 (limite de 10 registos por número em 72 h) |
| `whatsapp_register_failed` | 502 | Qualquer outra falha do register |
| `whatsapp_pin_unavailable` | 503 | PIN guardado não decifra (chave trocada) ou falha a gravar |

**PIN de duas etapas.** Gerado pelo backend (6 dígitos, `crypto.getRandomValues`), um por número, na tabela D1 `whatsapp_phone_pins` (`0035`, `admin_schema_state=25`), cifrado com AES-GCM (`TOKEN_ENCRYPTION_KEY`, finalidade `wa_pin`) como os tokens. Grava-se **antes** do register, para não perder um PIN que a Meta possa ter aceitado numa resposta perdida. Reconectar ou voltar a ligar o mesmo número reusa o PIN, e a Meta trata esse re-registo como sucesso. O PIN não sai do backend: não vai para a API, para o DO nem para logs. Fica por número e não por vínculo (sobrevive a desconectar); é apagado com o tenant (FK em cascata). Os logs do onboarding levam só o passo e códigos numéricos.

**Número já registado.** Se foi registado pelo Tredane, o PIN guardado é o mesmo e o register passa. Se foi registado por outro fornecedor ou pelo dono com PIN próprio, a Meta devolve 133005 e o responsável recebe a frase acima. **Confirmado** (Paulo, 10/12/2026, «Message is enough»): basta essa frase, que pede para desativar a verificação em duas etapas no WhatsApp Manager; o painel não ganha campo para o dono indicar o PIN existente.

**Repetir depois de uma falha.** O código do Embedded Signup é de uso único; repetir exige abrir o Embedded Signup outra vez. Os dois passos são idempotentes (a subscrição substitui o override; o register com o mesmo PIN volta a passar), mas cada register conta para o limite de 72 h.

**Sintético.** O adaptador sintético aplica a mesma validação e a mesma regra; o id da WABA ou do número com `onb_fail`, `onb_timeout`, `onb_nosuccess`, `onb_pin_mismatch` ou `onb_rate_limited` (sufixo opcional `_subscribe` / `_register`) simula a falha. Fora de staging/produção, sem `APP_BASE_URL`, o override usa `http://localhost:8787`.

## APIs

| Método | Path | Quem |
| --- | --- | --- |
| GET | `/api/tenants/:id/whatsapp` | owner + attendant |
| POST | `.../whatsapp/session` | owner (`purpose`: connect \| reconnect \| replace) |
| POST | `.../whatsapp/complete` | owner (state, code, phoneNumberId, wabaId) |
| POST | `.../whatsapp/disconnect` | owner (`clinicNameConfirmation`) |
| POST | `.../whatsapp/dev/interrupt` | owner, só `META_MODE=synthetic` |

## UI

| Path | Ecrã |
| --- | --- |
| `/c/:id/clinica/whatsapp` | M-19 / M-23 / M-24 |
| `.../whatsapp/trocar` | M-25 |
| `.../whatsapp/desconectar` | M-26 |

Banner global de interrupção no `PanelShell` (todos os membros).

## Código

| Área | Path |
| --- | --- |
| Domínio D1 | `src/whatsapp/` |
| Espelho DO | `src/clinic/whatsapp/` |
| Migração D1 | `db/migrations/0008_whatsapp_bindings.sql` (`admin_schema_state=8`); PIN: `0035_whatsapp_phone_pins.sql` (`admin_schema_state=25`) |
| Onboarding Tech Provider | `src/whatsapp/onboarding.ts`; chamadas Graph em `src/whatsapp/meta.ts` (`subscribeWabaWebhooks`, `registerPhoneNumber`) |
| Migração DO | `src/clinic/migrations/0006_whatsapp_channel.ts` (`CLINIC_SCHEMA_VERSION=6`) |
| Testes | `src/whatsapp/whatsapp.test.ts`, `http.test.ts`, `onboarding.test.ts` |

## Em aberto / gates humanos

- Tech Provider + Business Verification + App Review: **Confirmado** a 08–09/12/2026 ([go-live-meta.md](runbooks/go-live-meta.md) §1); publicação da app pendente
- `META_MODE=live` + secrets no dashboard Cloudflare
- Textos finais Embedded Signup; modelos aprovados (GATE-10)
- Envio (#33); webhooks entregues em [#32](f3-whatsapp-webhooks.md)
- Limites de chamadas da Meta no envio (só o limite de registo tem tratamento): **Em aberto**, ver [f3-whatsapp-send.md](f3-whatsapp-send.md#limites-de-chamadas-da-meta-em-aberto)
- Onboarding pós-signup (subscribed_apps + register): implementado (ver acima), por correr contra a Meta real; método de pagamento da clínica continua do lado dela e vale também para respostas acima das 1.000 mensagens de serviço grátis por mês (runbook passo 7)
