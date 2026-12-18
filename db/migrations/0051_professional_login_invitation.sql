-- DEC-371 (Paulo, 18/12/2026): a ficha da profissional convida por e-mail quem ainda não está na Equipe.
-- `invitation_id`: o convite que esta ficha mandou (NULL se ligou a um membro ou se o convite já
-- existia, mandado pela Equipe). Quando a ficha deixa de pedir esse e-mail (troca de e-mail,
-- desativar ou excluir), só esse convite é anulado; o da Equipe nunca.
ALTER TABLE `professional_logins` ADD `invitation_id` text;
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 41, `applied_at` = 0 WHERE `id` = 1;
