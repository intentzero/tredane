-- DEC-285 (fase 3; Paulo, 12/12/2026: «US$ estimados», «Só avisar», «Medir uma semana antes»)
-- — uso da conta Cloudflare por dia (D1 0047, admin_schema 37).
-- O cron de 10 min lê a API de Analytics da conta e regrava o mês corrente (UTC, como a fatura).
-- Só quantidades da conta inteira; nada de clínica, nada de pessoa.
CREATE TABLE `platform_usage_daily` (
	`day` text NOT NULL,
	`metric` text NOT NULL CHECK (`metric` IN (
		'workers_requests', 'workers_cpu_ms', 'do_requests', 'do_gb_s',
		'd1_rows_read', 'd1_rows_written', 'do_rows_read', 'do_rows_written'
	)),
	`quantity` real NOT NULL CHECK (`quantity` >= 0),
	`read_at` integer NOT NULL,
	PRIMARY KEY (`day`, `metric`)
);
--> statement-breakpoint
-- Preços públicos da Cloudflare (plano Workers Paid), em US$ por milhão de unidades, conferidos na
-- documentação a 12/12/2026. Mudam-se em Preços e câmbio. As linhas lidas e escritas têm o mesmo
-- preço no D1 e no SQLite dos Durable Objects.
INSERT INTO `cost_rates` (`id`, `metric`, `model`, `value_micros`, `valid_from`, `source`, `created_at`, `actor_clerk_user_id`) VALUES
	('cf-workers-requests-20261201', 'cf_workers_requests_usd', '', 300000, '2026-12-01', 'Preço público da Cloudflare (Workers Paid)', 0, 'agent:migration-0047'),
	('cf-workers-cpu-20261201', 'cf_workers_cpu_usd', '', 20000, '2026-12-01', 'Preço público da Cloudflare (Workers Paid)', 0, 'agent:migration-0047'),
	('cf-do-requests-20261201', 'cf_do_requests_usd', '', 150000, '2026-12-01', 'Preço público da Cloudflare (Workers Paid)', 0, 'agent:migration-0047'),
	('cf-do-duration-20261201', 'cf_do_duration_usd', '', 12500000, '2026-12-01', 'Preço público da Cloudflare (Workers Paid)', 0, 'agent:migration-0047'),
	('cf-rows-read-20261201', 'cf_rows_read_usd', '', 1000, '2026-12-01', 'Preço público da Cloudflare (Workers Paid)', 0, 'agent:migration-0047'),
	('cf-rows-written-20261201', 'cf_rows_written_usd', '', 1000000, '2026-12-01', 'Preço público da Cloudflare (Workers Paid)', 0, 'agent:migration-0047')
ON CONFLICT(`id`) DO NOTHING;
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 37, `applied_at` = 0 WHERE `id` = 1;
