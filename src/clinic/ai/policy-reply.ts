/**
 * DEC-210: resposta única «Remarcar e cancelar».
 * Parte A = texto do sinal (Recebimento, só com o sinal ligado) + parte B = regras gerais
 * da clínica (Assistente). A cliente recebe as duas juntas, A primeiro.
 * Revisão (Q3): B legado conflituoso continua a sair até a owner editar; novas gravações
 * conflituosas são barradas em `setClinicAiProfile` / painel (U1).
 */
import type { Clock } from '../../db/clock'
import type { ClinicDb } from '../store'
import { getPixSignalSettings, signalPolicyInForce } from '../pix/signal-settings'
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
 * DEC-288 (Paulo, 12/12/2026): com o sinal desligado na clínica, a cliente que pergunta pelo sinal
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
 * A resposta de `politica`: a parte do sinal (o texto em vigor com ele ligado, DEC-210; a frase da
 * DEC-288 com ele desligado) e as regras gerais. O redator recebe a mesma frase como facto `sinal`
 * (`clinicPolicyFacts`).
 */
export function cancellationPolicyReplyParts(db: ClinicDb, tenantId: string, clock: Clock): PolicyReplyParts {
  const settings = ensureClinicSettings(db, tenantId, clock)
  const on = getPixSignalSettings(db, tenantId, clock).enabled
  const a = on ? signalPolicyInForce(db, tenantId, clock) : NO_SIGNAL_SENTENCE
  const b = settings.reschedulePolicy.trim()
  return { text: joinPolicyParts(a, b), onlyNoSignal: !on && !b }
}

/**
 * ADR-0020 §5.20 (DEC-290): a etiqueta `sinal` responde só pelo sinal. Ligado, o texto em vigor
 * (DEC-210); desligado, a frase da DEC-288, sem alerta. `null` se ligado e sem texto para dizer.
 */
export function signalAnswer(db: ClinicDb, tenantId: string, clock: Clock): { text: string; off: boolean } | null {
  if (!getPixSignalSettings(db, tenantId, clock).enabled) return { text: NO_SIGNAL_SENTENCE, off: true }
  const text = signalPolicyInForce(db, tenantId, clock)
  return text ? { text, off: false } : null
}

/**
 * A etiqueta `politica` responde pelas regras de remarcar, cancelar e faltar. Com o sinal
 * desligado a frase «não pedimos sinal» não responde a essa pergunta e sai da resposta: ficam só
 * as regras gerais (vazio se não houver).
 */
export function rulesPolicyReply(db: ClinicDb, tenantId: string, clock: Clock): string {
  if (!getPixSignalSettings(db, tenantId, clock).enabled) return ensureClinicSettings(db, tenantId, clock).reschedulePolicy.trim()
  return cancellationPolicyReplyParts(db, tenantId, clock).text
}

export function buildCancellationPolicyReply(db: ClinicDb, tenantId: string, clock: Clock): string {
  return cancellationPolicyReplyParts(db, tenantId, clock).text
}
