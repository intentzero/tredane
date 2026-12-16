/**
 * O nome do canal WhatsApp nos endereços do contato e nas conversas (ADR-0024 §3.5, F4).
 * A migração 0098 deu este canal a todos os contatos e conversas que já existiam.
 */
export const WHATSAPP_CHANNEL_ID = 'whatsapp'

/**
 * O nome do canal que a equipe lê no painel (ADR-0024 §3.6, F5; DEC-335 (5)): «pelo WhatsApp»,
 * «Também atende no WhatsApp». O painel recebe-o pelo contexto da clínica e não o escreve.
 */
export const WHATSAPP_CHANNEL_NAME = 'WhatsApp'
