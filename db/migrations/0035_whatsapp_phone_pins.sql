-- Onboarding Tech Provider (go-live Meta): PIN de verificação em duas etapas
-- gerado pelo backend para `POST /{PHONE_NUMBER_ID}/register`. Um PIN por número,
-- cifrado (AES-GCM, finalidade `wa_pin`, TOKEN_ENCRYPTION_KEY) como os tokens.
-- Fica por número e não por vínculo: reconectar ou trocar de clínica volta a
-- registar com o mesmo PIN. Nunca sai do backend.
CREATE TABLE `whatsapp_phone_pins` (
	`phone_number_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`pin_cipher` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
UPDATE `admin_schema_state` SET `version` = 25, `applied_at` = 0 WHERE `id` = 1;
