-- DEC-269 (passo 6; Q-PA-07 resolvida a 12/12/2026) — infra Cloudflare por rateio (D1 0042, admin_schema 32).
-- A fatura do mês fechado, menos o mínimo da conta (cost_rates cf_minimum_usd), reparte-se pelas clínicas
-- na proporção das mensagens de cada uma nesse mês. O mínimo fica como custo fixo da plataforma.

-- Mensagens da clínica por mês (recebidas e enviadas), contadas no DO e trazidas pelo cron do resumo de saúde.
-- O cron regrava o mês corrente e o anterior a cada leitura: a contagem de um mês fecha sozinha.
-- Só quantidades. Apagada na purga da clínica até a Q-PA-06 decidir outra retenção.
CREATE TABLE `tenant_usage_monthly` (
	`tenant_id` text NOT NULL REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	`month` text NOT NULL,
	`metric` text NOT NULL CHECK (`metric` IN ('messages')),
	`quantity` integer NOT NULL CHECK (`quantity` >= 0),
	`read_at` integer NOT NULL,
	PRIMARY KEY (`tenant_id`, `month`, `metric`)
);
--> statement-breakpoint
CREATE INDEX `tenant_usage_monthly_month_idx` ON `tenant_usage_monthly` (`month`, `metric`);
--> statement-breakpoint
-- Fatura da Cloudflare por mês fechado (PA-26). Da plataforma: sem tenant_id.
-- Não se edita: lançar de novo para o mesmo mês acrescenta uma linha e vale a última; todas ficam no histórico.
CREATE TABLE `cloudflare_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`amount_usd_micros` integer NOT NULL CHECK (`amount_usd_micros` > 0),
	`reference` text,
	`created_at` integer NOT NULL,
	`actor_clerk_user_id` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `cloudflare_invoices_month_idx` ON `cloudflare_invoices` (`month`, `created_at`);
--> statement-breakpoint
-- Mínimo da conta: plano Workers Paid, US$ 5 por mês (preço público da Cloudflare). Muda-se em Preços e câmbio.
INSERT INTO `cost_rates` (`id`, `metric`, `model`, `value_micros`, `valid_from`, `source`, `created_at`, `actor_clerk_user_id`) VALUES
	('cf-minimum-20261001', 'cf_minimum_usd', '', 5000000, '2026-10-01', 'Plano Workers Paid da Cloudflare', 0, 'agent:migration-0042')
ON CONFLICT(`id`) DO NOTHING;
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 32, `applied_at` = 0 WHERE `id` = 1;
