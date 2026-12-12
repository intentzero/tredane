/**
 * DEC-279 — sexo no contato, para pré-escolher «Para quem é?» na marcação seguinte.
 * Só guarda o que a equipe escolheu na ficha. A sugestão tirada das marcações da própria
 * pessoa não é gravada: lê-se das marcações (src/clinic/profile/contact-profile.ts).
 * Revê a DEC-075 («não se grava sexo no contato») e a DEC-200(3).
 */
export const MIGRATION_ID = 89
export const MIGRATION_NAME = '0089_contact_sex'

export const STATEMENTS: readonly string[] = [
  `ALTER TABLE contacts ADD COLUMN sex TEXT
    CHECK (sex IS NULL OR sex IN ('feminino', 'masculino'))`,
  `ALTER TABLE contacts ADD COLUMN sex_set_by_clerk_user_id TEXT`,
  `ALTER TABLE contacts ADD COLUMN sex_set_by_display_name TEXT`,
  `ALTER TABLE contacts ADD COLUMN sex_set_at INTEGER`,
]
