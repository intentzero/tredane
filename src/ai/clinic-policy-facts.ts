/**
 * Políticas da clínica como factos com o rótulo do que dizem (12/12/2026).
 *
 * O texto do sinal (Recebimento, DEC-180) junta três regras: como pagar o sinal, remarcar e
 * cancelar. Ia ao redator e à cliente inteiro sob «Cancelamento:», e qualquer pergunta que
 * tocasse uma delas (cartão, Pix, sinal, remarcar) trazia as três com esse título. As regras
 * gerais da clínica (Assistente, parte B da DEC-210) iam como «Remarcação:».
 *
 * Fonte única dos rótulos: o pedido ao redator (`exception-prompt.ts`), a resposta escrita
 * pelo código (`fact-reply.ts`) e a sugestão do painel (`prompt.ts`) leem daqui.
 */
import type { AiClinicContext } from './types'

/** DEC-288 (Paulo, 12/12/2026): o que se diz quando a clínica não pede sinal. */
export const NO_SIGNAL_FACT = 'Não pedimos sinal para marcar.'

export type ClinicPolicyFactKey = 'sinal' | 'remarcacao' | 'cancelamento' | 'regras'

export type ClinicPolicyFact = { key: ClinicPolicyFactKey; label: string; text: string }

export const CLINIC_POLICY_LABELS = {
  sinal: 'Sinal',
  sinalInteiro: 'Política do sinal',
  remarcacao: 'Remarcação',
  cancelamento: 'Cancelamento',
  regras: 'Regras gerais da clínica',
} as const

/**
 * Sinal gerado pelas regras → três factos (`sinal`, `remarcacao`, `cancelamento`). Texto próprio
 * da clínica («Outro…»), ou contexto antigo sem as partes → um só facto `sinal`, «Política do
 * sinal». Regras gerais → `regras`.
 */
export function clinicPolicyFacts(
  c: Pick<AiClinicContext, 'reschedulePolicy' | 'cancellationPolicy' | 'signalPolicy' | 'signalEnabled'>,
): ClinicPolicyFact[] {
  const out: ClinicPolicyFact[] = []
  const parts = c.signalPolicy
  if (parts) {
    const push = (key: ClinicPolicyFactKey, label: string, text: string) => {
      if (text.trim()) out.push({ key, label, text: text.trim() })
    }
    push('sinal', CLINIC_POLICY_LABELS.sinal, parts.booking)
    push('remarcacao', CLINIC_POLICY_LABELS.remarcacao, parts.reschedule)
    push('cancelamento', CLINIC_POLICY_LABELS.cancelamento, parts.cancel)
  } else if (c.cancellationPolicy?.trim()) {
    out.push({ key: 'sinal', label: CLINIC_POLICY_LABELS.sinalInteiro, text: c.cancellationPolicy.trim() })
  } else if (c.signalEnabled === false) {
    // DEC-288: com o sinal desligado, a falta do texto do sinal é um facto, não um «não sei».
    out.push({ key: 'sinal', label: CLINIC_POLICY_LABELS.sinal, text: NO_SIGNAL_FACT })
  }
  if (c.reschedulePolicy?.trim()) {
    out.push({ key: 'regras', label: CLINIC_POLICY_LABELS.regras, text: c.reschedulePolicy.trim() })
  }
  return out
}
