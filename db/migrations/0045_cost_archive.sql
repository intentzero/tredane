-- DEC-269, Q-PA-06 resolvida (Paulo, 12/12/2026: «Totais sem a clínica») — arquivo de custo na purga
-- (D1 0045, admin_schema 35).
-- Na purga de uma clínica, antes de apagar a razão de uso, grava-se por mês o plano e as quantidades
-- (tokens e chamadas por modelo, minutos de suporte e de onboarding, mensagens, conversas e marcações),
-- sem tenant_id nem nome. `archive_id` é aleatório e só junta os meses da mesma clínica excluída.
-- Só quantidades: o custo continua a calcular-se na leitura com a tabela de preços (que não se apaga).
CREATE TABLE `cost_archive` (
	`archive_id` text NOT NULL,
	`month` text NOT NULL,
	`plan` text NOT NULL CHECK (`plan` IN ('estudio', 'clinica', 'casa', 'none')),
	`cycle` text CHECK (`cycle` IN ('mensal', 'anual')),
	`is_test` integer NOT NULL DEFAULT 0 CHECK (`is_test` IN (0, 1)),
	`metric` text NOT NULL CHECK (`metric` IN (
		'ai_input', 'ai_output', 'ai_cache_write', 'ai_cache_read', 'ai_calls',
		'support_session_minutes', 'support_chat_minutes', 'onboarding_minutes',
		'messages', 'conversations', 'bookings'
	)),
	`model` text NOT NULL DEFAULT '',
	`quantity` integer NOT NULL CHECK (`quantity` >= 0),
	`archived_at` integer NOT NULL,
	PRIMARY KEY (`archive_id`, `month`, `metric`, `model`)
);
--> statement-breakpoint
CREATE INDEX `cost_archive_month_idx` ON `cost_archive` (`month`, `metric`);
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 35, `applied_at` = 0 WHERE `id` = 1;
