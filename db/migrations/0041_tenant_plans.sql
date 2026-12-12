-- DEC-269 (passo 5; Q-PA-08 resolvida a 11/12/2026) — plano da clínica e preço dos planos (D1 0041, admin_schema 31).
-- O plano tem vigência: mudar de plano acrescenta uma linha com a data em que começa; nada se apaga.
-- `plan = 'none'` diz que a clínica não paga mensalidade a partir dessa data (demo, cortesia).
-- O preço de cada plano vive em cost_rates (metric plan_fee_brl, model = plano:ciclo), com a mesma regra de vigência.
-- Apagada na purga da clínica até a Q-PA-06 decidir outra retenção.

CREATE TABLE `tenant_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	`plan` text NOT NULL CHECK (`plan` IN ('estudio', 'clinica', 'casa', 'none')),
	`cycle` text CHECK (`cycle` IN ('mensal', 'anual')),
	`valid_from` text NOT NULL,
	`created_at` integer NOT NULL,
	`actor_clerk_user_id` text NOT NULL,
	CHECK ((`plan` = 'none') = (`cycle` IS NULL))
);
--> statement-breakpoint
CREATE INDEX `tenant_plans_lookup_idx` ON `tenant_plans` (`tenant_id`, `valid_from`, `created_at`);
--> statement-breakpoint
-- Mensalidades de referência Confirmadas (Paulo, 19/11/2026; docs/product/unit-economics-assinatura.md).
-- No anual, o mensal equivalente da tabela («No anual»).
INSERT INTO `cost_rates` (`id`, `metric`, `model`, `value_micros`, `valid_from`, `source`, `created_at`, `actor_clerk_user_id`) VALUES
	('plan-estudio-mensal-20261119', 'plan_fee_brl', 'estudio:mensal', 149000000, '2026-11-19', 'Mensalidades de referência confirmadas a 19/11/2026', 0, 'agent:migration-0041'),
	('plan-estudio-anual-20261119', 'plan_fee_brl', 'estudio:anual', 124000000, '2026-11-19', 'Mensalidades de referência confirmadas a 19/11/2026', 0, 'agent:migration-0041'),
	('plan-clinica-mensal-20261119', 'plan_fee_brl', 'clinica:mensal', 247000000, '2026-11-19', 'Mensalidades de referência confirmadas a 19/11/2026', 0, 'agent:migration-0041'),
	('plan-clinica-anual-20261119', 'plan_fee_brl', 'clinica:anual', 206000000, '2026-11-19', 'Mensalidades de referência confirmadas a 19/11/2026', 0, 'agent:migration-0041'),
	('plan-casa-mensal-20261119', 'plan_fee_brl', 'casa:mensal', 397000000, '2026-11-19', 'Mensalidades de referência confirmadas a 19/11/2026', 0, 'agent:migration-0041'),
	('plan-casa-anual-20261119', 'plan_fee_brl', 'casa:anual', 331000000, '2026-11-19', 'Mensalidades de referência confirmadas a 19/11/2026', 0, 'agent:migration-0041')
ON CONFLICT(`id`) DO NOTHING;
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 31, `applied_at` = 0 WHERE `id` = 1;
