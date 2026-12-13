/**
 * Cor das iniciais de cada clínica no seletor (roxo, rosé, sálvia, âmbar da direção «Pele e luz», DEC-284).
 * Sai do `tenantId`, nunca do nome: a mesma clínica tem a mesma cor no gatilho, no menu e na folha,
 * e mudar o nome não muda a cor. Serve só para distinguir clínicas à vista; não diz nada sobre elas.
 */
export const CLINIC_TONES = ['primary', 'care', 'success', 'warning'] as const
export type ClinicTone = (typeof CLINIC_TONES)[number]

export function clinicTone(tenantId: string): ClinicTone {
  let h = 0
  for (let i = 0; i < tenantId.length; i++) h = (h * 31 + tenantId.charCodeAt(i)) >>> 0
  return CLINIC_TONES[h % CLINIC_TONES.length]!
}

/** Iniciais da clínica: duas palavras com mais de duas letras, sem o que está entre parênteses. */
export function clinicInitials(name: string): string {
  const parts = name.replace(/\([^)]*\)/g, '').trim().split(/\s+/).filter(Boolean)
  const significant = parts.filter((p) => p.length > 2)
  const pick = (significant.length >= 2 ? significant : parts).slice(0, 2)
  return pick.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
}
