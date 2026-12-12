/**
 * O que aconteceu com um compromisso, num só lugar.
 *
 * A falta tem duas formas gravadas: o cancelamento com motivo «não compareceu»
 * (DEC-092) e o comparecimento «não veio» do compromisso que continua confirmado
 * (DEC-205). Quem lê compromissos pergunta aqui se houve falta ou visita, em vez
 * de olhar só o `status`: «confirmado e já passou» não quer dizer que a pessoa veio.
 */
export const NO_SHOW_CHANGE_REASON = 'nao_compareceu'
export const NO_SHOW_ATTENDANCE = 'no_show'

export type AppointmentOutcomeFields = {
  changeReason?: string | null
  attendance?: string | null
}

/** A pessoa não veio, por qualquer das duas formas de registar. */
export function isMissedAppointment(a: AppointmentOutcomeFields | null | undefined): boolean {
  if (!a) return false
  return a.changeReason === NO_SHOW_CHANGE_REASON || a.attendance === NO_SHOW_ATTENDANCE
}

/**
 * Condição SQL de «visita que conta»: compromisso confirmado sem marca de falta.
 * O instante (já acabou, ainda vem) é de quem chama.
 */
export function visitedAppointmentSql(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('invalid_sql_alias')
  return `${alias}.status = 'confirmed' AND (${alias}.attendance IS NULL OR ${alias}.attendance <> '${NO_SHOW_ATTENDANCE}')`
}
