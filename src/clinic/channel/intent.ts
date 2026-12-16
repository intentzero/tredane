/**
 * Intenção de saída (ADR-0024 §3.2, F2; DEC-335).
 *
 * O domínio diz o que quer dizer e para quê; não escolhe botões, listas nem a mensagem
 * pré-aprovada do provedor. O adaptador do canal decide a forma, a partir das capacidades
 * que declara (§3.3). A lista de propósitos e a forma das capacidades são **Propostas**
 * (fecham-se no PR da F2).
 */

/**
 * Para que serve a mensagem. Lista fechada: o adaptador usa-a para escolher a mensagem
 * pré-aprovada quando a conversa não está aberta (a F3 formaliza essa pergunta em `podeFalar`).
 */
export const OUTBOUND_PURPOSES = [
  /** Resposta do atendimento automático ou da equipe. */
  'resposta',
  /** «Abrir agenda»: encaminha para a página da cliente (DEC-202). */
  'encaminhar_agenda',
  /** Proposta versionada com as suas escolhas. */
  'proposta',
  /** Seguimento depois de marcar ou de um silêncio (DEC-086). */
  'seguimento',
  /** Assumir, transferir, devolver (DEC-274) e pedidos de equipe. */
  'troca_de_maos',
  /** Pergunta de presença (DEC-234). */
  'confirmar_presenca',
  /** Avisos sobre um horário (DEC-304), um por tipo. */
  'aviso_remarcar',
  'aviso_falar',
  'aviso_cancelado',
  'aviso_alterado',
  /** Cobrança e lembrete do sinal (DEC-047). */
  'cobrar_sinal',
] as const

export type OutboundPurpose = (typeof OUTBOUND_PURPOSES)[number]

export function isOutboundPurpose(value: unknown): value is OutboundPurpose {
  return typeof value === 'string' && (OUTBOUND_PURPOSES as readonly string[]).includes(value)
}

/** Uma resposta que a pessoa pode escolher com um toque. O `id` volta como resposta. */
export type OutboundAction = {
  readonly id: string
  readonly label: string
}

/** Um endereço que a pessoa abre (página da cliente, mapa). */
export type OutboundLink = {
  readonly label: string
  readonly url: string
}

/**
 * O que dizer quando a conversa não está aberta: só os factos nomeados e as respostas, pela
 * ordem. O adaptador escolhe pelo propósito a mensagem pré-aprovada e preenche-a.
 */
export type OutboundPreApproved = {
  readonly facts: Readonly<Record<string, string>>
  readonly actions?: readonly OutboundAction[]
}

export type OutboundIntent = {
  readonly purpose: OutboundPurpose
  /** Texto já escrito (DEC-104). Vazio só quando a mensagem é apenas a pré-aprovada. */
  readonly text: string
  /** Respostas de um toque. Não se juntam a `link` na mesma mensagem. */
  readonly actions?: readonly OutboundAction[]
  readonly link?: OutboundLink | null
  /** Mensagem pré-aprovada do propósito, quando a conversa não está aberta. */
  readonly preApproved?: OutboundPreApproved | null
}

/** Intenção com texto e, se houver, as respostas ou o link. */
export function outboundIntent(
  purpose: OutboundPurpose,
  text: string,
  extra: { actions?: readonly OutboundAction[] | null; link?: OutboundLink | null } = {},
): OutboundIntent {
  const actions = extra.actions && extra.actions.length > 0 ? extra.actions : undefined
  return {
    purpose,
    text,
    ...(actions ? { actions } : {}),
    ...(extra.link ? { link: extra.link } : {}),
  }
}

/** As escolhas de uma mensagem: respostas de um toque ou um link (nunca os dois). */
export type OutboundChoices = {
  readonly actions?: readonly OutboundAction[]
  readonly link?: OutboundLink | null
}

/** Rótulos fixos do domínio (`{ id, title }`) como respostas de um toque. */
export function toActions(
  buttons: ReadonlyArray<{ readonly id: string; readonly title: string }> | null | undefined,
): OutboundAction[] {
  return (buttons ?? []).map((b) => ({ id: b.id, label: b.title }))
}

/** Intenção a partir de texto e escolhas; sem escolhas, só o texto. */
export function intentWithChoices(
  purpose: OutboundPurpose,
  text: string,
  choices: OutboundChoices | null | undefined,
): OutboundIntent {
  return outboundIntent(purpose, text, { actions: choices?.actions, link: choices?.link })
}
