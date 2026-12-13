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
import { applyLlmResultOp } from './llm-apply'
import { enqueueAutoDraft, runDueAutoDrafts } from './index'
import { FAQ_PARTIAL_DETAIL_SUFFIX } from './faq-clarification'
import { recordModelCallTowardDailyCap } from './usage'
import { AI_DAILY_DRAFT_CAP } from '../../ai'
import type { AiAssistDeps } from './types'
import { createClientWebHarness } from './evals/dialogs/clientweb-driver'
import { bootDialogScenario, type DialogScenario } from './evals/dialogs/scenario'

/** Respostas marcadas para se saber qual entrada respondeu. */
const FAQ = [
  { question: 'Tem estacionamento?', answer: '[ESTAC] Há vagas na rua em frente.', cues: ['estacionamento', 'estacionar'] },
  { question: 'Posso levar o meu pet?', answer: '[PET] Pets são bem-vindos.', cues: ['pet', 'cachorro'] },
  { question: 'Aceitam cartão?', answer: '[CARTAO] Aceitamos crédito e débito.', cues: ['cartao', 'credito', 'debito', 'pix'] },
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

type TurnOpts = {
  /** Fila do Worker para o redator (produção e staging: ligada). */
  llmOutOfDo?: boolean
  /** A fila recusa a mensagem. */
  enqueueFails?: boolean
  /** Teto diário de chamadas ao modelo já atingido. */
  capReached?: boolean
}

/**
 * Turno inteiro pela ordem real, sem classificador (produção de hoje). Devolve o cenário aberto
 * para o teste aplicar o resultado do redator; quem chama fecha-o.
 */
async function lexicalTurn(text: string, opts: TurnOpts = {}) {
  const s = bootDialogScenario()
  publishFaq(s)
  const clientWeb = createClientWebHarness()
  s.prepareClientWebOffer = clientWeb.prepareOffer
  const before = s.outboundBodies().length
  if (opts.capReached) {
    for (let i = 0; i < AI_DAILY_DRAFT_CAP; i++) recordModelCallTowardDailyCap(s.db, s.tenantId, s.clock)
  }
  const messageId = s.sayInbound(text)
  enqueueAutoDraft(s.db, s.tenantId, { conversationId: s.conversationId, messageId }, s.clock)
  s.clock.advance(7_000)
  const deps: AiAssistDeps = {
    mode: 'synthetic',
    adapter: s.adapter,
    prepareClientWebOffer: clientWeb.prepareOffer,
    clinicName: 'Clínica Teste',
    llmOutOfDo: opts.llmOutOfDo ?? true,
    intentLlmEnabled: false,
    ...(opts.enqueueFails
      ? {
          enqueueLlmJob: async () => {
            throw new Error('fila indisponível')
          },
        }
      : {}),
  }
  const out = await runDueAutoDrafts(s.db, s.caller, s.clock, deps)
  const replies = () => s.outboundBodies().slice(before).join('\n')
  const first = out[0]
  /** Aplica a saída do redator (JSON do envelope) ao job que o turno criou. */
  const redactorSays = async (tipo: 'resposta' | 'parcial' | 'nao_sei', fatos: string[] = ['calculado']) => {
    const msg = first?.llmQueueMessage
    if (!msg) throw new Error('o turno não criou job do redator')
    await applyLlmResultOp(s.db, s.caller, s.clock, deps, {
      jobId: msg.jobId,
      idempotencyKey: msg.idempotencyKey,
      result: {
        ok: true,
        model: 'm',
        inputTokens: 1,
        outputTokens: 1,
        latencyMs: null,
        text: JSON.stringify({ mensagem: 'Prosa do modelo que nunca sai.', notas: '', tipo, fatos_usados: fatos }),
        intent: null,
        modelCalls: 1,
      },
    })
  }
  const snapshot = () =>
    first?.llmQueueMessage
      ? (JSON.parse(
          s.db.get<{ snapshot_json: string }>(
            'SELECT snapshot_json FROM llm_jobs WHERE tenant_id = ? AND id = ?',
            s.tenantId,
            first.llmQueueMessage.jobId,
          )?.snapshot_json ?? '{}',
        ) as { computedFacts?: string; computedFactsWhole?: boolean; openAfterLabel?: string })
      : null
  const teamAlertOpen = () =>
    Boolean(
      s.db.get<{ id: string }>(
        `SELECT id FROM pending_communications
         WHERE tenant_id = ? AND conversation_id = ? AND kind = 'alter_awaiting_team' AND status != 'resolved'`,
        s.tenantId,
        s.conversationId,
      ),
    )
  const aiPaused = () =>
    s.db.get<{ p: number | null }>(
      'SELECT ai_reply_paused_at AS p FROM conversations WHERE tenant_id = ? AND id = ?',
      s.tenantId,
      s.conversationId,
    )?.p != null
  return {
    status: first?.status,
    reason: first?.reason,
    point: first?.decisionPoint,
    replies,
    redactorSays,
    snapshot,
    teamAlertOpen,
    aiPaused,
    close: () => s.close(),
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
  describe('caminho do léxico: a FAQ casa, por mais que a frase nomeie dia, período ou hora', () => {
    // DEC-295: sem classificador, a entrada casada vai ao redator como facto e sai se ele diz
    // `resposta`. Antes da correção a FAQ nem casava e o redator não recebia a entrada.
    for (const [text, tag] of FAQ_WITH_AGENDA_WORDS) {
      it(`«${text}» → [${tag}]`, async () => {
        const turn = await lexicalTurn(text)
        try {
          expect(turn.point).toBe('modelo←catalogo.faq_clinica')
          expect(turn.snapshot()?.computedFacts).toContain(`[${tag}]`)
          await turn.redactorSays('resposta')
          expect(turn.replies()).toContain(`[${tag}]`)
          expect(turn.replies()).not.toContain('Prosa do modelo')
        } finally {
          turn.close()
        }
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
        try {
          expect(turn.reason).toBe('web_agendar_link')
          expect(turn.point).toMatch(/^ordem\.link\.agendar/)
          // Nenhuma entrada de horário da FAQ responde por cima do pedido.
          expect(turn.replies()).not.toMatch(/\[(NOITE|FUNC)\]/)
        } finally {
          turn.close()
        }
      })
    }
    for (const text of BOOKING_CONTROL_TO_MODEL) {
      it(`«${text}» → nenhuma entrada da FAQ`, async () => {
        const turn = await lexicalTurn(text)
        try {
          expect(turn.point).not.toMatch(/catalogo\.faq_clinica/)
          expect(turn.snapshot()?.computedFacts ?? '').not.toMatch(/\[[A-Z]+\]/)
          expect(turn.replies()).not.toMatch(/\[[A-Z]+\]/)
        } finally {
          turn.close()
        }
      })
    }
  })

  // DEC-295 (Paulo, 13/12/2026, opção (c)): o que a pista não sabe, o redator decide; a resposta é
  // sempre texto do cadastro ou frase fixa, nunca a prosa do modelo.
  describe('DEC-295: sem classificador, a FAQ casada vai ao redator', () => {
    const PIX_COMPLAINTS = [
      'paguei o pix e não confirmou',
      'o pix não foi, e agora?',
      'mandei o pix mas o horário sumiu',
      'fiz o pix do sinal e ainda aparece pendente',
      'Paguei o Pix do sinal e o horário não confirmou',
    ]
    for (const text of PIX_COMPLAINTS) {
      it(`relato de problema «${text}» → «nao_sei»: frase de falta e alerta, sem as formas de pagamento`, async () => {
        const turn = await lexicalTurn(text)
        try {
          expect(turn.point).toBe('modelo←catalogo.faq_clinica')
          expect(turn.replies()).toBe('')
          await turn.redactorSays('nao_sei', [])
          expect(turn.replies()).not.toContain('[CARTAO]')
          expect(turn.replies()).toMatch(/a equipe confirma/i)
          expect(turn.teamAlertOpen()).toBe(true)
          expect(turn.aiPaused()).toBe(false)
        } finally {
          turn.close()
        }
      })
    }

    for (const text of ['tem estacionamento? e precisa deixar sinal?', 'aceitam cartão? e quanto tempo dura a limpeza de pele?']) {
      it(`pergunta com duas partes «${text}» → «parcial»: a entrada, a frase da parte em falta e o alerta`, async () => {
        const turn = await lexicalTurn(text)
        try {
          await turn.redactorSays('parcial')
          expect(turn.replies()).toMatch(/\[(ESTAC|CARTAO)\]/)
          expect(turn.replies()).toContain(FAQ_PARTIAL_DETAIL_SUFFIX)
          expect(turn.teamAlertOpen()).toBe(true)
          expect(turn.aiPaused()).toBe(false)
        } finally {
          turn.close()
        }
      })
    }

    const NO_MODEL: Array<[string, TurnOpts]> = [
      ['teto diário atingido', { capReached: true }],
      ['fila indisponível', { enqueueFails: true }],
      ['sem fila do Worker', { llmOutOfDo: false }],
    ]
    for (const [why, opts] of NO_MODEL) {
      it(`${why}: sem redator, a entrada publicada sai como antes`, async () => {
        const turn = await lexicalTurn('tem estacionamento perto?', opts)
        try {
          expect(turn.point).toBe('catalogo.faq_clinica')
          expect(turn.replies()).toContain('[ESTAC]')
        } finally {
          turn.close()
        }
      })
    }
  })
})
