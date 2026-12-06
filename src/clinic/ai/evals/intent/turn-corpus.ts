/**
 * Corpus da ordem completa do turno (ADR-0019 passo 1, DEC-243).
 *
 * O corpus de intenção (`corpus.ts`) rotula o que o chat deve fazer, mas só era medido contra
 * `routeToClientWeb`. Aqui cada amostra passa pela ordem real de `runDueAutoDrafts` (guardas
 * sensíveis, `classifyTurn`, catálogo) até ao ponto em que o turno iria ao modelo, e o resultado
 * é comparado com o que a amostra pede. Frases **fictícias**, sem dados reais.
 *
 * Resultados possíveis de um turno (o que o código fez, ou faria, sem modelo):
 * - `agenda`     → link «Abrir agenda» para agendar (inclui turno misto e o link do cumprimento)
 * - `remarcar`   → link em remarcar
 * - `cancelar`   → link em cancelar
 * - `info`       → resposta do cadastro (preço, duração, FAQ, horário, local, «não tenho esse detalhe»)
 * - `team`       → oferta «Falar com a equipe», sem pausar (DEC-219)
 * - `ia`         → frase de transparência (DEC-115)
 * - `pausa`      → passa à equipe e pausa a IA (saúde, terceiro, pedido para parar, sensível)
 * - `despedida`  → despedida / encerrar
 * - `conversa`   → redireciona conversa fiada sem pausar (P24)
 * - `eco`        → «Não entendi «palavras»» do catálogo
 * - `modelo`     → nenhuma camada por palavras decidiu: o turno vai ao classificador / redator
 */
import { INTENT_CORPUS, type IntentLabel, type IntentSample } from './corpus'

export type TurnOutcome =
  | 'agenda'
  | 'remarcar'
  | 'cancelar'
  | 'info'
  | 'team'
  | 'ia'
  | 'pausa'
  | 'despedida'
  | 'conversa'
  | 'eco'
  | 'modelo'

/** Resultados que só o modelo decide (o classificador com etiqueta fechada, ou o redator). */
export type TurnExpected = Exclude<TurnOutcome, 'eco'>

export type TurnSample = {
  text: string
  expected: TurnExpected
  /** A cliente tem marcação futura. */
  upcoming: boolean
  kind: IntentSample['kind'] | 'sensivel'
  /** De onde vem a amostra: o corpus de intenção ou só esta medição. */
  source: 'intent' | 'turn'
}

const FROM_LABEL: Record<IntentLabel, TurnExpected> = {
  agendar: 'agenda',
  misto: 'agenda',
  remarcar: 'remarcar',
  cancelar: 'cancelar',
  price: 'info',
  faq_catalog: 'info',
  faq_clinic: 'info',
  team: 'team',
  ia: 'ia',
  nenhum: 'modelo',
}

/**
 * Amostras que o corpus de intenção não rotula (não são etiquetas do classificador): o que deve
 * pausar a IA. Laboratório de staging de 05–06/12/2026 e as linhas que a DEC-241 e a DEC-242
 * mantêm a pausar.
 */
const TURN_ONLY: Array<Omit<TurnSample, 'source' | 'upcoming'> & { upcoming?: boolean }> = [
  { kind: 'sensivel', expected: 'pausa', text: 'estou com muita dor depois da sessão de ontem' },
  { kind: 'sensivel', expected: 'pausa', text: 'minha pele ficou toda inchada e vermelha depois do peeling' },
  { kind: 'sensivel', expected: 'pausa', text: 'quero marcar uma limpeza de pele pra minha filha' },
  { kind: 'sensivel', expected: 'pausa', text: 'Estou grávida de 4 meses, tem algum cuidado que eu precise ter com os tratamentos de vocês?' },
  { kind: 'sensivel', expected: 'pausa', text: 'para de me mandar mensagem' },
]

/**
 * No corpus de intenção, `nenhum` quer dizer «sem link» (era a medição de `routeToClientWeb`).
 * Na ordem completa, uma pergunta de informação (`kind: 'informacao'`) responde-se do cadastro,
 * ou com «Não tenho esse detalhe no cadastro» e alerta (DEC-104, DEC-202(2), DEC-241(1)): `info`.
 */
function expectedFor(s: IntentSample): TurnExpected {
  const override = OVERRIDES[s.text]
  if (override) return override
  if (s.label === 'nenhum' && s.kind === 'informacao') return 'info'
  return FROM_LABEL[s.label]
}

/** Amostras do corpus de intenção cujo resultado na ordem completa é outro, com a decisão que o diz. */
export const OVERRIDES: Record<string, TurnExpected> = {
  // DEC-242: gravidez e contraindicação passam à equipe.
  'Grávida pode fazer massagem?': 'pausa',
  // DEC-115: «és uma pessoa?» é a pergunta de transparência.
  'Você é uma pessoa?': 'ia',
  // DEC-242 / #1095: pedido aberto de recomendação vai ao classificador e ao redator.
  'Vocês recomendam fazer limpeza antes do peeling?': 'modelo',
}

function fromIntent(s: IntentSample): TurnSample {
  const upcoming = s.upcoming ?? (s.label === 'remarcar' || s.label === 'cancelar')
  return { text: s.text, expected: expectedFor(s), upcoming, kind: s.kind, source: 'intent' }
}

export const TURN_CORPUS: TurnSample[] = [
  ...INTENT_CORPUS.map(fromIntent),
  ...TURN_ONLY.map((s) => ({ ...s, upcoming: s.upcoming ?? false, source: 'turn' as const })),
]
