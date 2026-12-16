/**
 * Adaptador WhatsApp, lado da clínica: renderizar uma intenção de saída (ADR-0024 §3.2 e
 * §3.3, F2; DEC-335).
 *
 * O domínio diz propósito, texto, respostas, link e os factos da mensagem pré-aprovada; aqui
 * decide-se a forma da Cloud API: respostas viram botões (ou lista, acima de três), o link
 * vira `cta_url`, e fora da janela o propósito escolhe o modelo aprovado e os factos
 * preenchem-no. O que sai é a mesma forma que o envio gravava antes da F2: nada muda no que
 * a cliente recebe nem no que fica gravado.
 */
import type { ChannelCapabilities } from '../channel/port'
import type { OutboundIntent, OutboundPurpose } from '../channel/intent'
import { ValidationError } from '../errors'
import type {
  SendOutboundInteractiveInput,
  SendOutboundTemplateInput,
} from '../inbox/types'
import type { ClinicDb } from '../store'
import {
  isWhatsappTemplateApproved,
  SYNTHETIC_WHATSAPP_TEMPLATES,
  whatsappTemplateVersions,
} from './templates'

/** Limites da Cloud API, em dados (eram comentários «≤3», «≤20»). */
export const WHATSAPP_CAPABILITIES: ChannelCapabilities = {
  maxActions: 3,
  maxActionLabel: 20,
  maxListRows: 10,
  maxListLabel: 24,
  link: true,
  maxLinkLabel: 20,
  maxTextWithActions: 1024,
  maxText: 4000,
  preApproved: true,
  typingIndicator: true,
  readReceipts: true,
  outgoingMedia: false,
}

/** Rótulo do botão que abre a lista quando há mais respostas do que botões. */
export const WHATSAPP_LIST_BUTTON_LABEL = 'Ver opções'

const PRE_APPROVED_LANGUAGE = 'pt_BR'

/**
 * O modelo aprovado de cada propósito (DEC-310, DEC-311). Propósitos sem entrada não têm
 * mensagem pré-aprovada: fora da janela só a equipe fala.
 */
export const WHATSAPP_PRE_APPROVED: Readonly<Partial<Record<OutboundPurpose, string>>> = {
  confirmar_presenca: 'tredane_confirmacao_presenca',
  aviso_remarcar: 'tredane_remarcar_horario',
  aviso_falar: 'tredane_falar_sobre_horario',
  aviso_cancelado: 'tredane_cancelamento_clinica',
  aviso_alterado: 'tredane_horario_alterado',
  cobrar_sinal: 'tredane_cobranca_sinal_pix',
}

/** O propósito tem mensagem pré-aprovada aprovada nesta clínica (só o estado gravado decide). */
export function whatsappPreApprovedReady(
  db: ClinicDb,
  tenantId: string,
  purpose: OutboundPurpose,
): boolean {
  const name = WHATSAPP_PRE_APPROVED[purpose]
  return name ? isWhatsappTemplateApproved(db, tenantId, name, PRE_APPROVED_LANGUAGE) : false
}

/**
 * Os rótulos das respostas da mensagem pré-aprovada do propósito em cada versão que já saiu
 * (DEC-311), pela posição. Serve para reconhecer um toque que chegou sem o identificador.
 */
export function whatsappPreApprovedActionLabels(
  purpose: OutboundPurpose,
): ReadonlyArray<readonly string[]> {
  const name = WHATSAPP_PRE_APPROVED[purpose]
  const entry = SYNTHETIC_WHATSAPP_TEMPLATES.find(
    (t) => t.name === name && t.language === PRE_APPROVED_LANGUAGE,
  )
  return entry ? whatsappTemplateVersions(entry).map((v) => v.quickReplies) : []
}

/** Limite da Meta para o corpo de um modelo já com as variáveis preenchidas. */
const TEMPLATE_BODY_MAX_CHARS = 1024

/**
 * Política no modelo do sinal quando a da clínica está vazia ou não cabe no corpo
 * (DEC-311(3); frase **Proposta**). A resposta abre a janela e a etiqueta `politica` responde.
 */
export const SIGNAL_TEMPLATE_POLICY_FALLBACK = 'responda esta mensagem para ver a regra completa'

function renderCatalogBody(name: string, params: Record<string, string>): string {
  const tpl = SYNTHETIC_WHATSAPP_TEMPLATES.find((t) => t.name === name)
  return (tpl?.bodyPreview ?? '').replace(/\{\{([a-z_]+)\}\}/g, (_, k: string) => params[k] ?? '')
}

/**
 * A política da clínica como variável do modelo (DEC-311(3)): uma linha só (a Meta não aceita
 * quebras numa variável), sem pontuação final (o modelo fecha a frase) e a caber no limite do
 * corpo. Vazia ou longa demais, sai a frase de reserva; nunca se corta a regra a meio.
 */
export function signalTemplatePolicy(policy: string, otherParams: Record<string, string>): string {
  const line = policy.replace(/\s+/g, ' ').trim().replace(/[.;:!\s]+$/u, '')
  if (!line) return SIGNAL_TEMPLATE_POLICY_FALLBACK
  const rendered = renderCatalogBody(WHATSAPP_PRE_APPROVED.cobrar_sinal!, {
    ...otherParams,
    politica_cancelamento: line,
  })
  return rendered.length <= TEMPLATE_BODY_MAX_CHARS ? line : SIGNAL_TEMPLATE_POLICY_FALLBACK
}

/** Factos já na forma do modelo: só o sinal ajusta a política ao limite do corpo. */
function preApprovedParams(
  purpose: OutboundPurpose,
  facts: Readonly<Record<string, string>>,
): Record<string, string> {
  if (purpose !== 'cobrar_sinal' || facts.politica_cancelamento == null) return { ...facts }
  const { politica_cancelamento: policy, ...rest } = facts
  return { ...rest, politica_cancelamento: signalTemplatePolicy(policy, rest) }
}

/** A forma de envio da Cloud API, igual à que o envio gravava antes da F2. */
export type WhatsappRenderedOutbound = {
  body?: string
  interactive?: SendOutboundInteractiveInput
  template?: SendOutboundTemplateInput
}

/**
 * Renderiza a intenção. Com a janela fechada e mensagem pré-aprovada para o propósito, sai o
 * modelo; senão a forma livre, e o envio recusa-a fora da janela como sempre recusou.
 */
export function renderWhatsappIntent(
  intent: OutboundIntent,
  ctx: { windowOpen: boolean },
  caps: ChannelCapabilities = WHATSAPP_CAPABILITIES,
): WhatsappRenderedOutbound {
  const actions = intent.actions ?? []
  if (actions.length > 0 && intent.link) {
    throw new ValidationError(
      'intent_actions_and_link',
      'Uma mensagem leva respostas de um toque ou um link, não os dois',
    )
  }
  const templateName = WHATSAPP_PRE_APPROVED[intent.purpose]
  if (!ctx.windowOpen && intent.preApproved && templateName) {
    const payloads = (intent.preApproved.actions ?? []).map((a) => a.id)
    return {
      template: {
        name: templateName,
        language: PRE_APPROVED_LANGUAGE,
        params: preApprovedParams(intent.purpose, intent.preApproved.facts),
        ...(payloads.length > 0 ? { quickReplyPayloads: payloads } : {}),
      },
    }
  }
  if (intent.link) {
    if (!caps.link) {
      // DEC-335 (4): sem botão de link, o link sai como texto com o URL.
      return { body: `${intent.text}\n${intent.link.url}` }
    }
    return {
      body: intent.text,
      interactive: { ctaUrl: { displayText: intent.link.label, url: intent.link.url } },
    }
  }
  if (actions.length === 0) return { body: intent.text }
  if (actions.length <= caps.maxActions) {
    return {
      body: intent.text,
      interactive: { buttons: actions.map((a) => ({ id: a.id, title: a.label })) },
    }
  }
  if (actions.length > caps.maxListRows) {
    throw new ValidationError(
      'intent_too_many_actions',
      `Até ${caps.maxListRows} respostas de um toque numa mensagem`,
    )
  }
  return {
    body: intent.text,
    interactive: {
      list: {
        button: WHATSAPP_LIST_BUTTON_LABEL,
        sections: [{ rows: actions.map((a) => ({ id: a.id, title: a.label })) }],
      },
    },
  }
}

/**
 * Põe no pedido de envio a forma renderizada da intenção. Recusa um pedido que traga a
 * intenção e também a forma (texto, modelo ou botões): são dois caminhos que não se juntam.
 */
export function applyWhatsappIntent<
  T extends {
    body?: string | null
    template?: SendOutboundTemplateInput | null
    interactive?: SendOutboundInteractiveInput | null
    intent?: OutboundIntent | null
  },
>(input: T, intent: OutboundIntent, ctx: { windowOpen: boolean }): T {
  if (input.body?.trim() || input.template || input.interactive) {
    throw new ValidationError(
      'send_intent_and_shape',
      'Envie a intenção ou a forma da mensagem, não as duas',
    )
  }
  const rendered = renderWhatsappIntent(intent, ctx)
  return {
    ...input,
    intent: null,
    body: rendered.body ?? null,
    template: rendered.template ?? null,
    interactive: rendered.interactive ?? null,
  }
}
