/**
 * DEC-210: resposta única «Remarcar e cancelar».
 * Parte A = texto do sinal (Recebimento, só com o sinal ligado) + parte B = regras gerais
 * da clínica (Assistente). A cliente recebe as duas juntas, A primeiro.
 * Revisão (Q3): B legado conflituoso continua a sair até a owner editar; novas gravações
 * conflituosas são barradas em `setClinicAiProfile` / painel (U1).
 */
import type { Clock } from '../../db/clock'
import type { ClinicDb } from '../store'
import { effectiveSignalCancellationPolicy } from '../pix/signal-settings'
import { NO_SIGNAL_FACT } from '../../ai'
import { ensureClinicSettings } from '../config/settings'
import { joinPolicyParts } from './policy-join'

export {
  GENERAL_POLICY_MAX_CHARS,
  POLICY_JOIN_PHRASE,
  POLICY_OVERFLOW_PHRASE,
  POLICY_REPLY_MAX_CHARS,
} from './policy-join'

/**
 * DEC-285 (Paulo, 12/12/2026): com o sinal desligado na clínica, a cliente que pergunta pelo sinal
 * ouve que não se pede sinal. O interruptor é um facto do cadastro, por isso não há alerta.
 */
export const NO_SIGNAL_SENTENCE = NO_SIGNAL_FACT

export type PolicyReplyParts = {
  /** Texto à cliente, ou vazio sem nada para dizer. */
  text: string
  /** Só a frase «sem sinal» e nenhuma regra geral: o resto da pergunta fica para a equipe. */
  onlyNoSignal: boolean
}

/**
 * A resposta de `politica`: a parte do sinal (o texto com ele ligado, DEC-210; a frase da DEC-285
 * com ele desligado) e as regras gerais. O contexto do redator não leva a frase «sem sinal»: o
 * facto `cancelamento` responderia a uma pergunta de cancelar com o sinal (ADR-0020 §5.20).
 */
export function cancellationPolicyReplyParts(db: ClinicDb, tenantId: string, clock: Clock): PolicyReplyParts {
  const settings = ensureClinicSettings(db, tenantId, clock)
  const on =
    (db.get<{ signal_enabled: number | null }>(
      `SELECT signal_enabled FROM clinic_settings WHERE id = 1 AND tenant_id = ?`,
      tenantId,
    )?.signal_enabled ?? 0) === 1
  const a = on ? effectiveSignalCancellationPolicy(db, tenantId, clock).trim() : NO_SIGNAL_SENTENCE
  const b = settings.reschedulePolicy.trim()
  return { text: joinPolicyParts(a, b), onlyNoSignal: !on && !b }
}

export function buildCancellationPolicyReply(db: ClinicDb, tenantId: string, clock: Clock): string {
  return cancellationPolicyReplyParts(db, tenantId, clock).text
}
