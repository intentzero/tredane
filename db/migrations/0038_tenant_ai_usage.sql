-- DEC-269 (passo 1) — uso do modelo por clínica (D1 0038, admin_schema 28).
-- Um evento por chamada ao provedor: modelo, propósito e tokens por tipo.
-- Só quantidades; sem texto, telefone, nome nem id de conversa.
-- Apagada na purga da clínica até a Q-PA-06 decidir outra retenção.

CREATE TABLE `tenant_ai_usage` (
	`call_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	`occurred_at` integer NOT NULL,
	`source` text NOT NULL,
	`model` text NOT NULL,
	`purpose` text NOT NULL,
	`ok` integer NOT NULL,
	`input_tokens` integer NOT NULL DEFAULT 0,
	`output_tokens` integer NOT NULL DEFAULT 0,
	`cache_write_tokens` integer NOT NULL DEFAULT 0,
	`cache_read_tokens` integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX `tenant_ai_usage_occurred_idx` ON `tenant_ai_usage` (`occurred_at`, `tenant_id`);
--> statement-breakpoint
CREATE INDEX `tenant_ai_usage_tenant_idx` ON `tenant_ai_usage` (`tenant_id`, `occurred_at`);
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 28, `applied_at` = 0 WHERE `id` = 1;
