import { PanelApiError } from '../api'

/**
 * Tradução de erros da API para frases que a recepcionista entende.
 * A tela nunca mostra `err.message`: o código original fica só em
 * «Detalhes para o suporte» (`errorDetail`).
 */

const GENERIC = 'Não deu para concluir agora. Tente de novo.'
const NETWORK = 'Sem conexão com a internet. Verifique o Wi-Fi ou os dados móveis e tente de novo.'
const CHECK_DATA = 'Confira os dados e tente de novo.'
const OUR_SIDE = 'Algo deu errado do nosso lado. Tente de novo em instantes.'
const SUPPORT_WHATSAPP =
  'A conexão com o WhatsApp ainda não está configurada. Fale com o suporte do Tredane.'
const CONFLICT = 'Outra pessoa acabou de mudar isso. Atualize a tela e tente de novo.'
/** 403 com código que o painel não conhece: recusa, mas sem inventar a razão (não é «só o responsável»). */
const DENIED = 'Não foi possível fazer isso com o seu acesso. Atualize a tela e tente de novo.'
/** O servidor não conseguiu verificar o acesso (falha passageira, ex. durante um deploy): nada foi recusado. */
const ACCESS_UNCHECKED = 'Não deu para confirmar o seu acesso agora. Tente de novo em instantes.'

const BY_CODE: Record<string, string> = {
  // pedidos de suporte do Tredane (#897, DEC-030)
  support_request_not_pending: 'Outra pessoa responsável já decidiu este pedido. A primeira decisão vale.',
  support_request_expired: 'O prazo de 24 h deste pedido acabou. O Tredane precisa de fazer um novo pedido.',
  support_request_not_found: 'Este pedido já não existe.',
  // sessão e acesso
  unauthenticated: 'Sua sessão terminou. Entre de novo para continuar.',
  session_expired: 'Sua sessão terminou. Entre de novo para continuar.',
  tenant_access_denied: 'Você não tem mais acesso a esta clínica. Fale com o responsável.',
  permission_denied: 'Só o responsável pela clínica pode fazer isso.',
  forbidden: 'Só o responsável pela clínica pode fazer isso.',
  forged_role_rejected: 'Só o responsável pela clínica pode fazer isso.',
  authority_unavailable: ACCESS_UNCHECKED,
  authority_verification_failed: ACCESS_UNCHECKED,
  clinical_access_denied: 'Você não tem acesso a esta informação.',
  tenant_not_active: 'Esta clínica está pausada no Tredane. Fale com o suporte.',
  network: NETWORK,
  unknown: GENERIC,

  // DEC-304: avisos sobre um horário
  notice_too_soon: 'Este aviso já saiu nas últimas 24 horas. Espere a resposta antes de insistir.',
  notice_not_applicable: 'Este horário já passou ou foi cancelado: não há o que avisar.',
  notice_no_conversation: 'Este horário não tem conversa com o cliente.',
  contact_stopped: 'O cliente pediu para não receber mensagens automáticas.',

  // dados
  invalid_body: CHECK_DATA,
  invalid_json: CHECK_DATA,
  validation_error: CHECK_DATA,
  not_found: 'Não encontramos isso. Pode ter sido removido.',
  conflict: CONFLICT,
  invalid_state: 'Isso não pode ser feito agora. Atualize a tela e tente de novo.',
  zone_name_taken: 'Já existe uma variante com o mesmo nome, gênero, duração e preço.',
  // DEC-149 — mudança varias → uma
  variant_selection_combos_active:
    'Desative os combos deste serviço antes de mudar para uma variante por atendimento.',
  variant_selection_uma: 'Este procedimento aceita só uma variante por visita.',
  invalid_variant_selection: 'Escolha uma opção por atendimento ou várias.',
  // DEC-110 / #421 — sinónimos (fallback se a API não mandar a frase)
  synonym_collision:
    'Esse sinónimo já identifica outro serviço ou variante. Escolha outro nome.',
  duplicate_synonym: 'Esse sinónimo já está na lista.',
  invalid_synonym_length: 'Cada sinónimo tem entre 2 e 40 caracteres.',
  synonym_list_too_long: 'No máximo 8 sinónimos.',
  invalid_synonyms: 'Os sinónimos devem ser uma lista de textos.',

  // DEC-210 — regras gerais vs Recebimento (frase completa vem do painel via heurística local)
  reschedule_policy_conflicts_with_signal:
    'Este texto fala de prazos ou regras do sinal. Tire ou reescreva o que não for atraso e falta.',
  invalid_google_business_url: 'Link da localização inválido. Use um link https:// curto do Google Maps.',

  // agenda e sinal
  slot_occupied: 'Esse horário acabou de ser ocupado. Escolha outro.',
  appointment_conflict: 'Esse horário acabou de ser ocupado. Escolha outro.',
  room_at_capacity: 'Esse horário nesta sala já está cheio.',
  professional_other_room: 'A profissional já está noutra sala nesse horário.',
  room_sex_mismatch: 'Nesse horário a sala está só para um dos públicos.',
  invalid_room_requirement: 'Escolha uma ou mais salas, ou Sem espaço definido.',
  room_requirement_mismatch: 'Essa sala não serve para este serviço.',
  room_required: 'Este serviço não tem sala ativa para marcar.',
  payment_after_expiry: 'O Pix chegou depois do prazo do sinal.',

  // WhatsApp
  meta_live_missing_credentials: SUPPORT_WHATSAPP,
  webhook_unconfigured: SUPPORT_WHATSAPP,
  not_available_in_live: SUPPORT_WHATSAPP,
  credential_missing: SUPPORT_WHATSAPP,
  no_active_binding: 'Não há WhatsApp conectado nesta clínica.',
  phone_in_use: 'Este número já está conectado a outra clínica no Tredane.',
  connect_rejected_phone_in_use: 'Este número já está conectado a outra clínica no Tredane.',
  tenant_already_connected: 'Esta clínica já tem um número de WhatsApp conectado.',
  account_without_phone:
    'Essa conta do Facebook não tem número de WhatsApp. Escolha ou crie um número e tente de novo.',
  code_invalid: 'A autorização do Facebook expirou. Tente conectar de novo.',
  unknown_or_released_phone: 'Esse número não está mais conectado a esta clínica.',
  // motivos da interrupção vindos da Meta (InterruptCode em src/whatsapp/account-events.ts)
  meta_partner_removed:
    'O acesso do Tredane ao WhatsApp da clínica foi retirado na conta da Meta. Toque em Reconectar WhatsApp para voltar a atender por aqui.',
  meta_app_uninstalled:
    'A permissão do Tredane foi retirada na conta da Meta. Toque em Reconectar WhatsApp para voltar a atender por aqui.',
  meta_account_offboarded:
    'O número foi registrado de novo no WhatsApp ou passou para outro aparelho. Toque em Reconectar WhatsApp para voltar a atender por aqui.',
  meta_account_deleted:
    'A conta do WhatsApp da clínica foi excluída na Meta. Para voltar, conecte um número de novo.',
  meta_account_disabled:
    'A Meta desativou a conta do WhatsApp da clínica por não seguir as regras dela. Veja o aviso na conta da Meta antes de reconectar.',

  // Equipe / convites
  email_required: 'Informe o e-mail da pessoa.',
  invitation_already_pending: 'Já existe um convite pendente para este e-mail.',
  invitation_not_found: 'Não encontramos este convite. Pode ter sido cancelado.',
  invitation_not_pending: 'Este convite já não está pendente.',
  invitation_expired: 'Este convite expirou. Peça um novo ao responsável da clínica.',
  invitation_token_invalid:
    'Este convite não é mais válido. Pode ter sido cancelado, usado ou substituído por um reenvio.',
  invitation_email_mismatch:
    'Este convite é para outro e-mail. Entre com o e-mail que recebeu o convite.',
  invitation_email_unverified:
    'Confirme o e-mail da sua conta antes de aceitar o convite.',
  invitation_email_missing: 'Sua conta não tem e-mail. Use a conta do convite.',
  invitation_accept_conflict: 'Outra pessoa acabou de usar este convite. Atualize e tente de novo.',
  token_required: 'Abra o convite pelo link do e-mail.',
  invitation_resend_cooldown: 'Aguarde alguns minutos antes de reenviar.',
  invitation_resend_quota: 'Limite de 5 reenvios em 24 horas atingido. Tente amanhã.',
  invitation_cancel_conflict: 'Outra pessoa acabou de mudar este convite. Atualize a tela.',
  cannot_revoke_owner:
    'Não foi possível remover este responsável. Confira se não é o único da clínica.',
  cannot_revoke_self: 'Você não pode remover o próprio acesso.',
  last_owner_protected:
    'A clínica precisa de pelo menos um responsável. Indique outra pessoa antes de remover ou despromover.',
  not_an_attendant: 'Só atendentes podem ser promovidos a responsável.',
  not_an_owner: 'Só responsáveis podem ser despromovidos a atendente.',
  owner_promote_conflict: 'Outra pessoa acabou de mudar este membro. Atualize a tela.',
  owner_demote_conflict: 'Outra pessoa acabou de mudar este membro. Atualize a tela.',
  invalid_invitation_role: 'Escolha Atendente ou Responsável para o convite.',
  membership_not_found: 'Essa pessoa já não faz parte desta clínica.',
  membership_revoke_conflict: 'Outra pessoa acabou de mudar este membro. Atualize a tela.',
  membership_role_conflict:
    'Essa pessoa já tem outro papel nesta clínica. Use promover ou despromover na lista.',
  membership_required: 'Convide a pessoa na Equipe antes de ligar a ficha.',
  professional_email_taken: 'Este e-mail já está ligado a outra profissional.',
  professional_user_taken: 'Esta pessoa já está ligada a outra ficha de profissional.',
}

function byStatus(status: number): string | null {
  if (status === 401) return BY_CODE.unauthenticated!
  if (status === 403) return DENIED
  if (status === 404) return BY_CODE.not_found!
  if (status === 409) return CONFLICT
  if (status === 400 || status === 422) return CHECK_DATA
  if (status === 429) return 'Muitas tentativas seguidas. Espere um instante e tente de novo.'
  if (status >= 500) return OUR_SIDE
  return null
}

/** Mensagens já escritas em frase (têm espaço) passam; códigos viram texto. */
function isSentence(text: string): boolean {
  return /\s/.test(text) && !/^[a-z0-9_]+$/.test(text)
}

export function friendlyError(err: unknown, fallback: string = GENERIC): string {
  if (err instanceof PanelApiError) {
    // fetch() sem rede vira PanelApiError(0, 'network', «Failed to fetch»): a mensagem tem espaço e
    // passaria como frase, então a falta de rede é tratada antes.
    if (err.status === 0 && err.code === 'network') return NETWORK
    if (isSentence(err.message)) return err.message
    const byCode = BY_CODE[err.message] ?? (err.code === 'unknown' ? undefined : BY_CODE[err.code])
    return byCode ?? byStatus(err.status) ?? fallback
  }
  // fetch() sem rede lança TypeError («Failed to fetch», «Load failed»).
  if (err instanceof TypeError) return NETWORK
  return fallback
}

/** Código técnico da API (sem status). Para ramificar UI — nunca mostrar cru. */
export function errorCode(err: unknown): string {
  if (err instanceof PanelApiError) {
    return /^[a-z0-9_]+$/.test(err.message) ? err.message : err.code
  }
  return 'unknown'
}

/** Código técnico para «Detalhes para o suporte». Nunca vai no texto principal. */
export function errorDetail(err: unknown): string | null {
  if (err instanceof PanelApiError) {
    const code = errorCode(err)
    return err.status > 0 ? `${code} · HTTP ${err.status}` : code
  }
  if (err instanceof Error && err.message) return err.message
  return null
}

/**
 * Código técnico vindo de dados (ex.: motivo da interrupção do WhatsApp) →
 * texto de recepcionista. Texto livre sem código reconhecido é devolvido
 * apenas se já for uma frase.
 */
export function friendlyReason(reason: string | null | undefined): string | null {
  if (!reason) return null
  if (BY_CODE[reason]) return BY_CODE[reason]
  const status = reason.match(/^meta_http_(\d{3})/)
  if (status) return 'A Meta recusou o envio. Fale com o suporte do Tredane se isso se repetir.'
  // Código sem frase (inclui eventos crus da Meta gravados antes, ex. «PARTNER_REMOVED»): nunca cru.
  if (/^[A-Za-z0-9_]+$/.test(reason)) return null
  return reason
}
