-- DEC-269 (passo 2) — tabela de preços com vigência (D1 0039, admin_schema 29).
-- Da plataforma, sem tenant_id: preço por modelo e tipo de token, câmbio, tributos e hora interna.
-- Nada se apaga nem se edita: um valor novo é uma linha nova com a data em que começa a valer.
-- O custo calcula-se na leitura; mudar um preço nunca reescreve uma linha de uso.

CREATE TABLE `cost_rates` (
	`id` text PRIMARY KEY NOT NULL,
	`metric` text NOT NULL,
	`model` text NOT NULL DEFAULT '',
	`value_micros` integer NOT NULL,
	`valid_from` text NOT NULL,
	`source` text,
	`created_at` integer NOT NULL,
	`actor_clerk_user_id` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `cost_rates_lookup_idx` ON `cost_rates` (`metric`, `model`, `valid_from`, `created_at`);
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 29, `applied_at` = 0 WHERE `id` = 1;
