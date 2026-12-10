/** Erro de serviço do canal WhatsApp (código estável + frase ao responsável). */
export class WhatsappServiceError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'WhatsappServiceError'
    this.code = code
    this.status = status
  }
}
