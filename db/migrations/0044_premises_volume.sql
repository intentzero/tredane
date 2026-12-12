-- DEC-269 (Paulo, 12/12/2026: «Tabela editável», «Já neste passo») — comparação com a premissa do estudo
-- e divisor de volume (D1 0044, admin_schema 34).

-- Volume por clínica e mês: às mensagens juntam-se as conversas (com mensagem da cliente no mês) e as
-- marcações (criadas no mês e não canceladas), contadas no DO e trazidas pelo cron do resumo de saúde.
-- O SQLite não muda um CHECK: a tabela refaz-se com os dados que já tem.
CREATE TABLE `tenant_usage_monthly_new` (
	`tenant_id` text NOT NULL REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	`month` text NOT NULL,
	`metric` text NOT NULL CHECK (`metric` IN ('messages', 'conversations', 'bookings')),
	`quantity` integer NOT NULL CHECK (`quantity` >= 0),
	`read_at` integer NOT NULL,
	PRIMARY KEY (`tenant_id`, `month`, `metric`)
);
--> statement-breakpoint
INSERT INTO `tenant_usage_monthly_new` (`tenant_id`, `month`, `metric`, `quantity`, `read_at`)
	SELECT `tenant_id`, `month`, `metric`, `quantity`, `read_at` FROM `tenant_usage_monthly`;
--> statement-breakpoint
DROP TABLE `tenant_usage_monthly`;
--> statement-breakpoint
ALTER TABLE `tenant_usage_monthly_new` RENAME TO `tenant_usage_monthly`;
--> statement-breakpoint
CREATE INDEX `tenant_usage_monthly_month_idx` ON `tenant_usage_monthly` (`month`, `metric`);
--> statement-breakpoint
-- Premissas do estudo de 18/11/2026 (unit-economics-assinatura, canvas, piloto), em reais por mês, por plano e
-- linha. Mudam-se em Preços e câmbio, com vigência, como os outros valores.
INSERT INTO `cost_rates` (`id`, `metric`, `model`, `value_micros`, `valid_from`, `source`, `created_at`, `actor_clerk_user_id`) VALUES
	('premise-estudio-ai-20261001', 'premise_brl', 'estudio:ai', 880000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-estudio-infra-20261001', 'premise_brl', 'estudio:infra', 5400000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-estudio-remittance-20261001', 'premise_brl', 'estudio:remittance', 2950000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-estudio-support-20261001', 'premise_brl', 'estudio:support', 80000000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-estudio-onboarding-20261001', 'premise_brl', 'estudio:onboarding', 20000000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-clinica-ai-20261001', 'premise_brl', 'clinica:ai', 2440000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-clinica-infra-20261001', 'premise_brl', 'clinica:infra', 5400000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-clinica-remittance-20261001', 'premise_brl', 'clinica:remittance', 3680000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-clinica-support-20261001', 'premise_brl', 'clinica:support', 120000000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-clinica-onboarding-20261001', 'premise_brl', 'clinica:onboarding', 26670000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-casa-ai-20261001', 'premise_brl', 'casa:ai', 5680000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-casa-infra-20261001', 'premise_brl', 'casa:infra', 5400000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-casa-remittance-20261001', 'premise_brl', 'casa:remittance', 5200000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-casa-support-20261001', 'premise_brl', 'casa:support', 200000000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044'),
	('premise-casa-onboarding-20261001', 'premise_brl', 'casa:onboarding', 40000000, '2026-10-01', 'Estudo de 18/11/2026 (canvas, piloto)', 0, 'agent:migration-0044')
ON CONFLICT(`id`) DO NOTHING;
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 34, `applied_at` = 0 WHERE `id` = 1;
