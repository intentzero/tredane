/**
 * DEC-281 — limites e nomes das etiquetas do perfil do contato. Módulo sem dependências: o servidor
 * aplica a regra (`contact-profile.ts`) e o painel usa os mesmos números nos textos do filtro.
 * Limites **Confirmados** (Paulo, 18/12/2026, ponto (i)); «Sem voltar há 60 dias» pelo ponto (vi).
 */
export const PROFILE_LABEL_RULES = {
  frequente: { minAttended: 5 },
  falta: { minCount: 2, minSharePct: 30 },
  desmarca: { minCount: 3, minSharePct: 40 },
  remarca: { minCount: 3, minSharePct: 50 },
  /** Compareceu, nada marcado à frente e a última visita há 60 dias ou mais. */
  semVoltar: { minDays: 60 },
} as const

/** Nome curto de cada etiqueta, para filtros e cabeçalhos. */
export const PROFILE_LABEL_TEXT = {
  frequente: 'Cliente frequente',
  falta: 'Falta com frequência',
  desmarca: 'Desmarca com frequência',
  remarca: 'Remarca com frequência',
  semVoltar: `Sem voltar há ${PROFILE_LABEL_RULES.semVoltar.minDays} dias`,
} as const satisfies Record<keyof typeof PROFILE_LABEL_RULES, string>

export type ProfileLabelId = keyof typeof PROFILE_LABEL_RULES
