-- DEC-285 (Proposto, fase 1) — interruptor de emergência do modelo (D1 0046, admin_schema 36).
-- Uma linha por âmbito: `platform` (todas as clínicas) ou o id de uma clínica. Sem linha = ligado.
-- Vale o mais restritivo dos dois. O Worker e o Durable Object leem esta tabela antes de cada chamada
-- ao provedor (cache de 30 s por isolate), por isso mudar o nível não exige publicar o Worker.
-- Em emergência, o runbook `docs/implementation/runbooks/custos-emergencia.md` escreve aqui à mão.
CREATE TABLE `ai_switches` (
	`scope` text PRIMARY KEY NOT NULL,
	`level` text NOT NULL CHECK (`level` IN ('on', 'off')),
	`reason` text,
	`actor_clerk_user_id` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 36, `applied_at` = 0 WHERE `id` = 1;
