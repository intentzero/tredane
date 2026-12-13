-- DEC-269 (Paulo, 12/12/2026: «Marca no cadastro», «Custo da plataforma»): clínica de teste.
-- Fica fora dos totais e da sobra na área Custos; a parte dela na fatura da Cloudflare soma-se ao
-- custo fixo da plataforma. O superadmin liga e desliga na aba Custos da clínica (auditoria
-- `tenant.test_clinic.set`).
ALTER TABLE `tenants` ADD `is_test` integer DEFAULT 0 NOT NULL CHECK (`is_test` IN (0, 1));
--> statement-breakpoint
-- As clínicas de teste conhecidas em staging: a demo (Bella Pele) e a do laboratório. Em produção não existem.
UPDATE `tenants` SET `is_test` = 1 WHERE `id` IN ('tenant_dec0de000000000000000001', 'tenant_b40dc579540c30130840b9ac');
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 33, `applied_at` = 0 WHERE `id` = 1;
