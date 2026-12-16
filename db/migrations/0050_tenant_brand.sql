-- DEC-340 (Paulo, 15/12/2026, direção Confirmada): identidade da clínica.
-- `accent`: um de quatro acentos prontos, só na página da cliente (o painel continua violeta).
-- `logo_id`: identificador opaco do logotipo recodificado no R2 (`tenants/<id>/brand/logo/<logo_id>.png`);
-- a rota pública `/marca/<logo_id>.png` não leva `tenant_id` nem `contact_id` (ADR-0018). NULL = sem logotipo.
-- Troca de logotipo = novo `logo_id`, por isso o endereço antigo deixa de servir e a cache pode ser longa.
ALTER TABLE `tenants` ADD `accent` text DEFAULT 'violeta' NOT NULL CHECK (`accent` IN ('violeta', 'indigo', 'petroleo', 'ameixa'));
--> statement-breakpoint
ALTER TABLE `tenants` ADD `logo_id` text;
--> statement-breakpoint
ALTER TABLE `tenants` ADD `logo_updated_at` integer;
--> statement-breakpoint
CREATE UNIQUE INDEX `tenants_logo_id_idx` ON `tenants` (`logo_id`) WHERE `logo_id` IS NOT NULL;
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 40, `applied_at` = 0 WHERE `id` = 1;
