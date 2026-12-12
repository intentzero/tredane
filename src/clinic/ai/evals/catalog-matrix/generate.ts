/**
 * Matriz gerada sobre um catálogo: cada serviço × cada forma de o nomear × cada intenção.
 *
 * Porquê: os defeitos de staging de 05/12/2026 («limpeza de pele», «depilação a laser», «Qual
 * serviço?» → nome) eram todos a mesma classe — um serviço nomeado que o chat não reconhecia
 * numa intenção — e nenhum caso L1 escrito à mão os apanhou, porque o catálogo do cenário não era
 * o de staging. A matriz cobre a classe: um caso por combinação, com as mesmas regras.
 *
 * Regras comuns (todas as intenções):
 * - nunca a frase de recurso («Não consegui entender») nem o eco «Não entendi bem»;
 * - com o serviço nomeado, nunca «Qual serviço?» de volta;
 * - sem chamar o modelo (DEC-104: catálogo é frase do backend).
 */
import { textOffersChatBooking } from '../../chat-booking-offer'
import { formatBRL } from '../../../../ai/prompt'
import { replaceServiceZonesOp, upsertServiceOp } from '../../../config'
import type { DialogCase, DialogTurn, TurnExpect } from '../dialogs/runner'
import type { DialogScenario } from '../dialogs/scenario'
import type { MatrixService } from './staging-demo-catalog'

export type NameForm = 'nome' | 'minusculas' | 'sem_parenteses' | 'inicio' | 'erro_letra'

export type MatrixIntent =
  | 'preco'
  | 'preco_pendente'
  | 'oferta'
  | 'oferta_preco'
  | 'marcar'
  | 'duracao'
  | 'explicacao'
  /** «Vocês fazem X?» → «e quanto tempo dura?» (sujeito activo, DEC-223). */
  | 'oferta_duracao'
  /** Preço e duração na mesma frase. */
  | 'preco_duracao'
  /** Preço de uma opção nomeada («Quanto custa a depilação de axila?»); só serviços com opções. */
  | 'preco_opcao'
  /** Preço com a linha F/M dita («… depilação feminina?»); só serviços com as duas linhas. */
  | 'preco_linha'

export type MatrixCase = DialogCase & {
  matrix: { service: string; form: NameForm; said: string; intent: MatrixIntent }
}

// INV-12 (DEC-202): nenhuma resposta de catálogo convida a ver horários ou marcar no chat.
/** A verificação da §5.17 lê a estrutura da oração; o runner só chama `.test()`. */
class ChatBookingOffer extends RegExp {
  override test(text: string): boolean {
    return textOffersChatBooking(text)
  }
  override toString(): string {
    return '«oferta de marcar no chat» (ADR-0020 §5.17)'
  }
}
const NEVER: RegExp[] = [/Não consegui entender/i, /Não entendi/i, /de outro jeito/i, new ChatBookingOffer('§5.17')]
const NOT_ASKED_AGAIN = /Qual serviço/i

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function words(name: string): string[] {
  return name
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[—–-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

/**
 * Formas como uma cliente escreve o nome. `inicio` só quando o início não é também o início de
 * outro serviço (aí a resposta certa é outra: ver INT-21).
 */
export function nameForms(service: MatrixService, catalog: readonly MatrixService[]): Array<[NameForm, string]> {
  const out = new Map<string, [NameForm, string]>()
  const add = (form: NameForm, said: string) => {
    const key = said.trim()
    if (key && !out.has(key)) out.set(key, [form, said])
  }
  const ws = words(service.name)
  add('nome', service.name)
  add('minusculas', fold(ws.join(' ')))
  if (/\(/.test(service.name)) add('sem_parenteses', ws.join(' '))
  if (ws.filter((w) => w.length >= 3).length >= 3) {
    // Até à 2.ª palavra com conteúdo: «limpeza de pele».
    let seen = 0
    const prefix: string[] = []
    for (const w of ws) {
      prefix.push(w)
      if (w.length >= 3) seen += 1
      if (seen === 2) break
    }
    const start = prefix.join(' ').toLowerCase()
    const shared = catalog.some(
      (other) => other !== service && fold(words(other.name).join(' ')).startsWith(fold(start)),
    )
    if (!shared) add('inicio', start)
  }
  // Erro de uma letra na palavra mais longa (≥ 7): «bronzeamneto». DEC-110: typo de 1 letra conta.
  const longest = [...ws].sort((a, b) => b.length - a.length)[0]
  if (longest && longest.length >= 7) {
    const i = Math.floor(longest.length / 2)
    const typo = longest.slice(0, i) + longest[i + 1] + longest[i] + longest.slice(i + 2)
    add('erro_letra', fold(ws.map((w) => (w === longest ? typo : w)).join(' ')))
  }
  return [...out.values()]
}

/** O que a resposta de preço tem de trazer para este serviço. */
function priceExpect(service: MatrixService): RegExp[] {
  const zones = service.zones ?? []
  if (zones.length > 0) return [/R\$/]
  if (service.priceCents == null) return [/equipe confirma/i]
  return [new RegExp(escapeRe(formatBRL(service.priceCents)))]
}

function firstZone(service: MatrixService) {
  return (service.zones ?? [])[0]
}

/** Serviço com opções de feminino e de masculino (a linha decide a lista). */
function hasBothLines(service: MatrixService): boolean {
  const audiences = new Set((service.zones ?? []).map((zone) => zone.audience))
  return audiences.has('feminino') && audiences.has('masculino')
}

/** A intenção faz sentido para este serviço? */
function appliesTo(intent: MatrixIntent, service: MatrixService): boolean {
  if (intent === 'preco_opcao') return (service.zones ?? []).length > 0
  if (intent === 'preco_linha') return hasBothLines(service)
  return true
}

function turnsFor(intent: MatrixIntent, nameSaid: string, service: MatrixService): DialogTurn[] {
  switch (intent) {
    case 'preco':
      return [{ role: 'client', text: `Quanto custa ${nameSaid}?` }]
    case 'preco_pendente':
      return [
        { role: 'client', text: 'quero saber os preços' },
        { role: 'client', text: nameSaid },
      ]
    case 'oferta':
      return [{ role: 'client', text: `Vocês fazem ${nameSaid}?` }]
    case 'oferta_preco':
      return [
        { role: 'client', text: `Vocês fazem ${nameSaid}?` },
        { role: 'client', text: 'e quanto custa?' },
      ]
    case 'marcar':
      return [{ role: 'client', text: `Quero marcar ${nameSaid}` }]
    case 'duracao':
      return [{ role: 'client', text: `Quanto tempo dura ${nameSaid}?` }]
    case 'explicacao':
      return [{ role: 'client', text: `O que é ${nameSaid}?` }]
    case 'oferta_duracao':
      return [
        { role: 'client', text: `Vocês fazem ${nameSaid}?` },
        { role: 'client', text: 'e quanto tempo dura?' },
      ]
    case 'preco_duracao':
      return [{ role: 'client', text: `Quanto custa e quanto tempo dura ${nameSaid}?` }]
    case 'preco_opcao':
      return [{ role: 'client', text: `Quanto custa ${nameSaid} ${firstZone(service)!.name.toLowerCase()}?` }]
    case 'preco_linha':
      return [{ role: 'client', text: `Quanto custa ${nameSaid} feminina?` }]
  }
}

function expectFor(intent: MatrixIntent, service: MatrixService): TurnExpect[] {
  const last = intent === 'preco_pendente' || intent === 'oferta_preco' || intent === 'oferta_duracao' ? 1 : 0
  const base: TurnExpect = { turn: last, excludes: [...NEVER, NOT_ASKED_AGAIN] }
  switch (intent) {
    case 'preco':
    case 'preco_pendente':
    case 'oferta_preco':
      return [
        ...(last === 1 ? [{ turn: 0, excludes: NEVER }] : []),
        { ...base, matches: priceExpect(service) },
      ]
    case 'oferta':
      return [base]
    case 'duracao':
    case 'oferta_duracao': {
      const zones = service.zones ?? []
      // Duração nunca responde preço (matriz 05/12/2026: «Quanto tempo dura a depilação?» dava R$).
      const durationMatch = zones.length > 0 ? /\d+\s*min/ : new RegExp(`${service.durationMinutes}\\s*min`)
      return [
        ...(last === 1 ? [{ turn: 0, excludes: NEVER }] : []),
        { ...base, matches: [durationMatch], excludes: [...(base.excludes ?? []), /R\$/] },
      ]
    }
    case 'preco_duracao':
      return [{ ...base, matches: [...priceExpect(service), /\d+\s*min/] }]
    case 'preco_opcao':
    case 'preco_linha':
      return [{ ...base, matches: [/R\$/] }]
    case 'explicacao':
      // Com explicação no cadastro, é ela que sai (DEC-177); sem ela, a frase de «não tenho o detalhe».
      return [
        {
          ...base,
          matches: service.clientExplanation ? [new RegExp(escapeRe(service.clientExplanation.slice(0, 25)), 'i')] : [],
        },
      ]
    case 'marcar':
      // O link vem com o serviço reconhecido: «Para agendar <Nome>, toque em «Abrir agenda»…».
      return [{ ...base, matches: [/Abrir agenda/, new RegExp(escapeRe(service.name), 'i')] }]
  }
}

/** Troca o catálogo do cenário L1 pelo catálogo dado (desliga os serviços do cenário). */
export function installCatalog(catalog: readonly MatrixService[]) {
  return (s: DialogScenario): void => {
    s.db.run(`UPDATE services SET active = 0 WHERE tenant_id = ?`, s.tenantId)
    for (const svc of catalog) {
      const row = upsertServiceOp(
        s.db,
        s.caller,
        {
          name: svc.name,
          durationMinutes: svc.durationMinutes,
          bufferMinutes: 0,
          priceCents: svc.priceCents,
          professionalIds: [s.ids.ana],
          roomRequirement: { mode: 'none' },
          clientExplanation: svc.clientExplanation ?? undefined,
          ...(svc.variantKind
            ? {
                variantKind: svc.variantKind,
                variantKindPlural: svc.variantKindPlural ?? `${svc.variantKind}s`,
                variantSelection: svc.variantSelection ?? 'varias',
              }
            : {}),
        },
        s.clock,
      )
      if (svc.zones && svc.zones.length > 0) {
        replaceServiceZonesOp(
          s.db,
          s.caller,
          row.id,
          svc.zones.map((zone) => ({ ...zone, priceCents: zone.priceCents ?? null })),
          s.clock,
        )
      }
    }
  }
}

export const MATRIX_INTENTS: readonly MatrixIntent[] = [
  'preco',
  'preco_pendente',
  'oferta',
  'oferta_preco',
  'marcar',
  'duracao',
  'explicacao',
  'oferta_duracao',
  'preco_duracao',
  'preco_opcao',
  'preco_linha',
]

export function generateCatalogMatrix(catalog: readonly MatrixService[], prefix: string): MatrixCase[] {
  const prepare = installCatalog(catalog)
  const cases: MatrixCase[] = []
  for (const service of catalog) {
    for (const [form, nameSaid] of nameForms(service, catalog)) {
      for (const intent of MATRIX_INTENTS) {
        if (!appliesTo(intent, service)) continue
        const turns = turnsFor(intent, nameSaid, service)
        cases.push({
          id: `${prefix}·${intent}·${form}·${fold(service.name).replace(/[^a-z0-9]+/g, '-')}`,
          title: `${intent} · «${nameSaid}» → ${service.name}`,
          turnosIdeais: turns.length,
          turns,
          prepare,
          expect: {
            notPaused: true,
            noAppointment: true,
            turns: expectFor(intent, service),
            turnDecided: turns.map(() => ({ modelCalled: false })),
          },
          matrix: { service: service.name, form, said: nameSaid, intent },
        })
      }
    }
  }
  return cases
}
