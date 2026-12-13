/**
 * FAQ da clínica (DEC-185) com palavras de agenda na mesma mensagem (DEC-244: a classe, não a frase).
 *
 * **Classe:** uma guarda por palavras de agenda sobre a mensagem inteira (período ou dia, relógio,
 * verbo de marcação como «quero», «preciso», «fazer») impedia o casamento da FAQ publicada em
 * `catalogReplyCore`, antes de olhar para o que casava. «tem estacionamento perto? vou de carro à
 * noite» nunca recebia a entrada «Tem estacionamento?»; «o que preciso levar?» também não.
 * **Camada:** o catálogo (`catalog-reply.ts`), partilhado pelo caminho do léxico e pelo handler da
 * etiqueta `faq_clinic` do classificador (`turn-handlers.ts`), que por isso caía em `open_reply`
 * com a etiqueta já decidida (ADR-0019 §3.4: a etiqueta decide, o léxico não a desfaz).
 *
 * **Correção:** quem separa «pedido de agenda» de «pergunta» é a ordem do turno, que corre antes
 * do catálogo (`ordem.link.*` no léxico; a etiqueta `agendar`/`misto` com o classificador). O
 * catálogo deixa de repetir essa decisão com uma guarda por palavras: a FAQ responde pelo que casa.
 *
 * **Prova:** corpus de paráfrases de FAQ que nomeiam manhã, tarde, noite, dia da semana, hora ou
 * verbo de agenda, medido no caminho do léxico (turno inteiro, sem classificador) e no do
 * handler da etiqueta; e um controlo de pedidos de horário reais, com FAQ publicada que até fala de
 * horário, que tem de continuar a ir para «Abrir agenda». Frases e respostas fictícias.
 */
import { describe, expect, it } from 'vitest'
import { upsertKnowledgeCategory, upsertKnowledgeEntry } from '../config/knowledge'
import { CATALOG_FACT_EXITS, catalogReplyPlan } from './catalog-reply'
import { enqueueAutoDraft, runDueAutoDrafts } from './index'
import { createClientWebHarness } from './evals/dialogs/clientweb-driver'
import { bootDialogScenario, type DialogScenario } from './evals/dialogs/scenario'

/** Respostas marcadas para se saber qual entrada respondeu. */
const FAQ = [
  { question: 'Tem estacionamento?', answer: '[ESTAC] Há vagas na rua em frente.', cues: ['estacionamento', 'estacionar'] },
  { question: 'Posso levar o meu pet?', answer: '[PET] Pets são bem-vindos.', cues: ['pet', 'cachorro'] },
  { question: 'Aceitam cartão?', answer: '[CARTAO] Aceitamos crédito e débito.', cues: ['cartao', 'credito', 'debito'] },
  { question: 'O que preciso levar?', answer: '[LEVAR] Só um documento com foto.', cues: [] },
  { question: 'Posso levar acompanhante?', answer: '[ACOMP] Sim, um acompanhante.', cues: ['acompanhante'] },
  // Entradas que falam de horário: o controlo prova que não roubam pedidos de agenda.
  { question: 'Atendem à noite?', answer: '[NOITE] Atendemos até às 18h.', cues: ['atendem a noite'] },
  { question: 'Qual o horário de funcionamento?', answer: '[FUNC] Das 9h às 18h.', cues: [] },
] as const

/** Paráfrases de FAQ com palavra de agenda; o marcador esperado na resposta. */
const FAQ_WITH_AGENDA_WORDS: Array<[string, string]> = [
  ['tem estacionamento perto? vou de carro à noite', 'ESTAC'],
  ['tem estacionamento? vou amanhã de manhã', 'ESTAC'],
  ['tem onde estacionar? minha sessão é sexta à tarde', 'ESTAC'],
  ['dá pra estacionar aí no sábado?', 'ESTAC'],
  ['tem estacionamento às 19h?', 'ESTAC'],
  ['boa noite! tem estacionamento? amanhã cedo vou aí', 'ESTAC'],
  ['posso levar meu cachorro de tarde?', 'PET'],
  ['posso levar o pet na quarta?', 'PET'],
  ['aceitam cartão? vou na segunda', 'CARTAO'],
  ['aceitam cartão de crédito à noite?', 'CARTAO'],
  ['hoje à tarde dá pra pagar no débito?', 'CARTAO'],
  ['quero saber se aceitam cartão', 'CARTAO'],
  ['o que preciso levar?', 'LEVAR'],
  ['o que preciso levar pra sessão de amanhã?', 'LEVAR'],
  ['posso levar acompanhante na terça de manhã?', 'ACOMP'],
]

/** Pedidos de horário reais: continuam a ir para «Abrir agenda», nunca para uma entrada da FAQ. */
const BOOKING_CONTROL = [
  'quero marcar à noite',
  'tem horário amanhã à tarde?',
  'quero agendar sexta de manhã',
  'tem vaga sábado às 10h?',
  'dá pra marcar hoje à noite?',
  'queria agendar pra amanhã às 15h',
  'quero marcar à noite, tem estacionamento?',
]

/**
 * Pedidos de horário que o léxico já não encaminhava antes desta correção (vão ao modelo; com o
 * classificador, à etiqueta `agendar`). Aqui só se prova que a FAQ não os rouba.
 */
const BOOKING_CONTROL_TO_MODEL = ['vocês têm horário na quinta à tarde?']

function publishFaq(s: DialogScenario): void {
  const cat = upsertKnowledgeCategory(s.db, s.tenantId, { name: 'Geral' }, s.clock)
  for (const entry of FAQ) {
    upsertKnowledgeEntry(
      s.db,
      s.tenantId,
      { categoryId: cat.id, question: entry.question, answer: entry.answer, matchCues: [...entry.cues], status: 'published' },
      'owner',
      s.clock,
    )
  }
}

/** Turno inteiro pela ordem real, sem classificador (produção de hoje). */
async function lexicalTurn(text: string) {
  const s = bootDialogScenario()
  try {
    publishFaq(s)
    const clientWeb = createClientWebHarness()
    s.prepareClientWebOffer = clientWeb.prepareOffer
    const before = s.outboundBodies().length
    const messageId = s.sayInbound(text)
    enqueueAutoDraft(s.db, s.tenantId, { conversationId: s.conversationId, messageId }, s.clock)
    s.clock.advance(7_000)
    const out = await runDueAutoDrafts(s.db, s.caller, s.clock, {
      mode: 'synthetic',
      adapter: s.adapter,
      prepareClientWebOffer: clientWeb.prepareOffer,
      clinicName: 'Clínica Teste',
      llmOutOfDo: true,
      intentLlmEnabled: false,
    })
    return { reason: out[0]?.reason, point: out[0]?.decisionPoint, reply: s.outboundBodies().slice(before).join('\n') }
  } finally {
    s.close()
  }
}

/** A chamada do handler da etiqueta (`handleClosedIntentLabel`): só saídas de facto do cadastro. */
function labelPlan(text: string) {
  const s = bootDialogScenario()
  try {
    publishFaq(s)
    return catalogReplyPlan(s.db, s.tenantId, text, s.clock, {
      conversationId: s.conversationId,
      deferExit: (exit) => !CATALOG_FACT_EXITS.has(exit),
    })
  } finally {
    s.close()
  }
}

describe('FAQ da clínica com palavras de agenda (DEC-185, DEC-244)', () => {
  describe('caminho do léxico: a FAQ responde, por mais que a frase nomeie dia, período ou hora', () => {
    for (const [text, tag] of FAQ_WITH_AGENDA_WORDS) {
      it(`«${text}» → [${tag}]`, async () => {
        const turn = await lexicalTurn(text)
        expect(turn.point).toBe('catalogo.faq_clinica')
        expect(turn.reply).toContain(`[${tag}]`)
      })
    }
  })

  describe('etiqueta faq_clinic: a etiqueta decidiu informação e a FAQ casada responde', () => {
    for (const [text, tag] of FAQ_WITH_AGENDA_WORDS) {
      it(`«${text}» → [${tag}]`, () => {
        const plan = labelPlan(text)
        expect(plan?.exit).toBe('faq_clinica')
        expect(plan?.text).toContain(`[${tag}]`)
      })
    }
  })

  describe('controlo: pedidos de horário reais continuam na agenda, com FAQ de horário publicada', () => {
    for (const text of BOOKING_CONTROL) {
      it(`«${text}» → Abrir agenda`, async () => {
        const turn = await lexicalTurn(text)
        expect(turn.reason).toBe('web_agendar_link')
        expect(turn.point).toMatch(/^ordem\.link\.agendar/)
        // Nenhuma entrada de horário da FAQ responde por cima do pedido.
        expect(turn.reply).not.toMatch(/\[(NOITE|FUNC)\]/)
      })
    }
    for (const text of BOOKING_CONTROL_TO_MODEL) {
      it(`«${text}» → nenhuma entrada da FAQ`, async () => {
        const turn = await lexicalTurn(text)
        expect(turn.point).not.toBe('catalogo.faq_clinica')
        expect(turn.reply).not.toMatch(/\[[A-Z]+\]/)
      })
    }
  })
})
