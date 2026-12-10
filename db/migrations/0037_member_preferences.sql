-- DEC-264 — preferências da pessoa nesta clínica (D1 0037, admin_schema 27).
-- Hoje só a vista da Agenda («Linhas» ou «Grade», à parte no Dia e na Semana).
-- Escopo tenant + utilizador; sem dados de clientes. Apagada ao revogar o membro e na purga da clínica.

CREATE TABLE `member_preferences` (
	`tenant_id` text NOT NULL REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	`clerk_user_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY (`tenant_id`, `clerk_user_id`, `key`)
);
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 27, `applied_at` = 0 WHERE `id` = 1;
