-- DEC-285 (Paulo, 13/12/2026) — destinatários dos avisos de custo, definidos na Platform Admin
-- (D1 0048, admin_schema 38). Até 10 endereços; o vigia do gasto de IA e o da Cloudflare leem esta
-- tabela em cada volta do cron. Lista vazia = sem e-mail (o aviso fica no log e na auditoria).
-- Substitui o segredo `OPS_ALERT_EMAIL`. Só endereços: nenhum conteúdo de cliente.
CREATE TABLE `cost_alert_recipients` (
	`email` text PRIMARY KEY NOT NULL,
	`added_at` integer NOT NULL,
	`actor_clerk_user_id` text NOT NULL
);
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 38, `applied_at` = 0 WHERE `id` = 1;
