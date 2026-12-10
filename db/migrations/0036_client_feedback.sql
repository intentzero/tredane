-- DEC-252 / REQ-123 — cópia central das avaliações da cliente (página web) para a Platform Admin. (D1 0036, admin_schema 26)
-- Sem nome nem telefone da cliente; o texto do comentário some aos 90 dias (comment_expires_at).

CREATE TABLE `client_feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`tenant_name` text,
	`conversation_id` text NOT NULL,
	`purpose` text NOT NULL,
	`service_name` text,
	`had_signal` integer NOT NULL DEFAULT 0,
	`page_version` text,
	`page_version_at` integer,
	`offered_at` integer NOT NULL,
	`choice` text NOT NULL,
	`answered_at` integer NOT NULL,
	`comment` text,
	`commented_at` integer,
	`comment_expires_at` integer,
	`copied_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `client_feedback_answered_idx`
	ON `client_feedback` (`answered_at` DESC);
--> statement-breakpoint
CREATE INDEX `client_feedback_tenant_answered_idx`
	ON `client_feedback` (`tenant_id`, `answered_at` DESC);
--> statement-breakpoint
CREATE INDEX `client_feedback_conversation_idx`
	ON `client_feedback` (`tenant_id`, `conversation_id`);
--> statement-breakpoint
CREATE INDEX `client_feedback_comment_expires_idx`
	ON `client_feedback` (`comment_expires_at`);
--> statement-breakpoint
CREATE TABLE `client_feedback_settings` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL DEFAULT 1,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 26, `applied_at` = 0 WHERE `id` = 1;
