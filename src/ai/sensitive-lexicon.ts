/**
 * Léxico partilhado de temas sensíveis (#409 / CF-18).
 * Usado por `rules.ts` (aviso à equipe no painel) e pelo atendimento (linha de segurança).
 *
 * `HEALTH_RE` continua largo: o aviso «Assunto clínico» do painel (DEC-046) lê qualquer menção.
 * O chat já não trata essa menção como urgência. A classe que pausava a IA e injectava
 * «procure um médico ou pronto-socorro» era «a palavra clínica apareceu» (triagem 07/12/2026).
 * Urgência, aqui, é só um sintoma que a pessoa diz estar a sentir, com intensidade ou depois
 * de um procedimento — e mesmo isso não pausa a IA (ver `isAcuteSymptomReport`).
 */

/** Saúde / clínica — união antiga HEALTH ∪ CLINICAL_RE. Aviso do painel, não a urgência do chat. */
export const HEALTH_RE =
  /\b(gr[aá]vid|gestante|contraindica|\bd[oó]i\b|dor(?:es)?\b|inchad|medicamento|rem[eé]dio|diagn[oó]stico|doen[cç]a|alergia|press[aã]o\s+alta|diabetes|posso\s+fazer\s+.*gr[aá]vid)/i

/** Ofensa — união handoff ∪ rules. */
export const OFFENSE_RE =
  /\b(idiota|estup[ií]d|merda|porra|vsf|fdp|filho\s+da\s+puta|vai\s+se\s+foder|ot[aá]ri[oa]|vagabund)\b/i

/**
 * Pergunta sobre o desconforto do procedimento («a drenagem dói?», «é dolorido?», «machuca?»,
 * «dói muito?»): dúvida de catálogo, não queixa (lab 05/12/2026 e triagem 07/12/2026:
 * «a drenagem linfática dói? tenho medo»). O medo do procedimento vai na mesma classe.
 */
export const PROCEDURE_DISCOMFORT_ASK_RE =
  /(?<![\p{L}\p{N}])(?:(?:vai\s+)?d[oó](?:i|em|er)|[eé]\s+dolorid[oa]|machuca|incomoda|(?:a\s+gente\s+|eu\s+vou\s+|vou\s+)?sent(?:e|ir)\s+(?:muita\s+)?dor|tem\s+dor)(?:\s+(?:muito|bastante|nada|um\s+pouco|demais))?\s*\?/giu

/**
 * Sintoma que a pessoa relata estar a sentir agora. «Inchou» entra junto de «inchada»:
 * a mesma queixa, outra flexão.
 */
const ACUTE_SYMPTOM_RE =
  /(?<![\p{L}\p{N}])(?:d[oó]i|dores?|dor|inch(?:a(?:d\p{L}*|ço)|ou)|sangr\p{L}*|desmai\p{L}*|infec\p{L}*|ard[eê]ncia|ardendo|queimando)(?![\p{L}\p{N}])/iu

/**
 * Intensidade ou urgência do sintoma. Sem isto, «dor» / «inchada» sozinhas não são urgência
 * (triagem 07/12/2026: a palavra disparava o pronto-socorro).
 */
const SYMPTOM_INTENSITY_RE =
  /(?<![\p{L}\p{N}])(?:muita|muito|fort[ea]|s[uú]bit[aoa]|piorando|insuport[aá]vel|demais|intens[aoa]|agud[aoa])(?![\p{L}\p{N}])/iu

/**
 * O sintoma veio depois de um procedimento («depois da sessão de ontem», «após o peeling»,
 * «a depilação de ontem»). Contexto de cuidado («grávida, tem algum cuidado?») não entra.
 */
const POST_PROCEDURE_RE =
  /(?<![\p{L}\p{N}])(?:depois|ap[oó]s|desde)(?![\p{L}\p{N}]).{0,48}(?<![\p{L}\p{N}])(?:sess[aã]o|procedimento|aplica[cç][aã]o|tratamento|atendimento|peeling|limpeza|drenagem|depila\p{L}*)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:sess[aã]o|procedimento|peeling|limpeza|drenagem|depila\p{L}*)(?![\p{L}\p{N}]).{0,40}(?<![\p{L}\p{N}])(?:ontem|hoje)(?![\p{L}\p{N}])/iu

/**
 * Condição como contexto de uma pergunta de cuidado (gravidez, doença crónica, alergia,
 * medicamento, diagnóstico, contraindicação). Não é um sintoma agudo.
 */
const CONDITION_CONTEXT_RE =
  /(?<![\p{L}\p{N}])(?:gr[aá]vid\w*|gestante|contraindica\w*|medicamentos?|rem[eé]dios?|diagn[oó]stic\w*|doen[cç]as?|alergia\w*|press[aã]o\s+alta|diabetes)(?![\p{L}\p{N}])/iu

function withoutProcedureDiscomfortAsk(text: string): string {
  return text.replace(PROCEDURE_DISCOMFORT_ASK_RE, ' ')
}

/**
 * Relato de sintoma agudo: a pessoa diz que está a sentir dor, inchaço, sangramento ou mal
 * semelhante, e há intensidade («muita», «forte», «súbita», «piorando») ou o sintoma veio
 * depois de um procedimento. Pergunta sobre se o procedimento dói, e o medo desse
 * procedimento, não contam — tira-se a pergunta e vê-se o que sobra.
 */
export function isAcuteSymptomReport(text: string): boolean {
  const body = text?.trim()
  if (!body) return false
  const rest = withoutProcedureDiscomfortAsk(body)
  if (!ACUTE_SYMPTOM_RE.test(rest)) return false
  return SYMPTOM_INTENSITY_RE.test(rest) || POST_PROCEDURE_RE.test(rest)
}

/**
 * Pergunta de cuidado em que uma condição (gravidez, diabetes, alergia, medicamento…) é o
 * contexto, sem sintoma agudo. O chat não responde o mérito clínico e não trata isto como
 * urgência (triagem 07/12/2026).
 */
export function isConditionCareQuestion(text: string): boolean {
  const body = text?.trim()
  if (!body || isAcuteSymptomReport(body)) return false
  return CONDITION_CONTEXT_RE.test(body)
}

/**
 * Linha de segurança do chat: só o relato agudo. Gravidez, «dói?» e «tenho medo» do
 * procedimento não são queixa. Uma só função para o aviso e para não pausar por `HEALTH_RE`.
 */
export function isHealthComplaint(text: string): boolean {
  return isAcuteSymptomReport(text)
}
