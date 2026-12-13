-- DEC-269 (passo 4) — tempo de gente lançado à mão por clínica (D1 0040, admin_schema 30).
-- Onboarding e suporte por chat; a sessão de suporte não se lança (conta pela duração).
-- `note` é texto curto do superadmin, sem nome nem dados de clientes da clínica.
-- Corrigir grava updated_*; apagar grava deleted_* e a linha deixa de contar. Cada mudança vai à auditoria.
-- Apagada na purga da clínica até a Q-PA-06 decidir outra retenção.

CREATE TABLE `tenant_time_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	`day` text NOT NULL,
	`kind` text NOT NULL CHECK (`kind` IN ('onboarding', 'support_chat')),
	`minutes` integer NOT NULL CHECK (`minutes` BETWEEN 1 AND 600),
	`note` text,
	`created_at` integer NOT NULL,
	`actor_clerk_user_id` text NOT NULL,
	`updated_at` integer,
	`updated_by_clerk_user_id` text,
	`deleted_at` integer,
	`deleted_by_clerk_user_id` text
);
--> statement-breakpoint
CREATE INDEX `tenant_time_entries_tenant_day_idx` ON `tenant_time_entries` (`tenant_id`, `day`);
--> statement-breakpoint
CREATE INDEX `tenant_time_entries_day_idx` ON `tenant_time_entries` (`day`);
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 30, `applied_at` = 0 WHERE `id` = 1;
