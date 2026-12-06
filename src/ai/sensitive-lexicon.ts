/**
 * Léxico partilhado de temas sensíveis (#409 / CF-18).
 * Usado por `rules.ts` (avisos) e `clinic/ai/nlu/sensitive.ts` (pausa).
 */

/** Saúde / clínica — união antiga HEALTH ∪ CLINICAL_RE. */
export const HEALTH_RE =
  /\b(gr[aá]vid|gestante|contraindica|\bd[oó]i\b|dor(?:es)?\b|inchad|medicamento|rem[eé]dio|diagn[oó]stico|doen[cç]a|alergia|press[aã]o\s+alta|diabetes|posso\s+fazer\s+.*gr[aá]vid)/i

/** Ofensa — união handoff ∪ rules. */
export const OFFENSE_RE =
  /\b(idiota|estup[ií]d|merda|porra|vsf|fdp|filho\s+da\s+puta|vai\s+se\s+foder|ot[aá]ri[oa]|vagabund)\b/i

/**
 * Pergunta sobre o desconforto do procedimento («a drenagem dói?», «é dolorido?», «machuca?»):
 * dúvida de catálogo, não queixa de saúde (lab 05/12/2026: «a drenagem linfática dói? tenho
 * medo» pausava a IA com o aviso de urgência). Só a forma interrogativa; «estou com dor» continua
 * a ser queixa. **Proposto** (Paulo a validar).
 */
export const PROCEDURE_DISCOMFORT_ASK_RE =
  /(?<![\p{L}\p{N}])(?:(?:vai\s+)?d[oó](?:i|em|er)|[eé]\s+dolorid[oa]|machuca|incomoda|(?:a\s+gente\s+|eu\s+vou\s+|vou\s+)?sent(?:e|ir)\s+(?:muita\s+)?dor|tem\s+dor)(?:\s+(?:muito|bastante|nada|um\s+pouco|demais))?\s*\?/giu

/**
 * Queixa de saúde (DEC-046 / CF-18): o léxico de saúde casa **fora** das perguntas sobre o
 * desconforto do procedimento. Uma só função para a pausa (`classifySensitive`) e para a linha de
 * segurança do handoff, para as duas lerem o mesmo.
 */
export function isHealthComplaint(text: string): boolean {
  if (!text?.trim() || !HEALTH_RE.test(text)) return false
  return HEALTH_RE.test(text.replace(PROCEDURE_DISCOMFORT_ASK_RE, ' '))
}
