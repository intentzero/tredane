-- ADR-0021 passo 3 (DEC-271 revista, Paulo 13/12/2026: «Papel no medidor»).
-- Papel de cada chamada ao modelo (classificador, redator, sugestao_painel, resumo), para o custo
-- por papel sair do mesmo uso da DEC-269 com a tabela de preços do admin. NULL nas linhas antigas
-- e nos pedidos que não disseram o papel.

ALTER TABLE `tenant_ai_usage` ADD `role` text;
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 39, `applied_at` = 0 WHERE `id` = 1;
