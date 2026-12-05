import { ptBR } from '@clerk/localizations'

/**
 * Textos do Clerk no `/entrar` (M-09, TEL-08): pt-BR oficial com as frases do Tredane
 * nos passos de e-mail e de código.
 *
 * O rótulo do botão do passo de e-mail continua «Continuar»: `formButtonPrimary` é
 * global no Clerk (código, Dados pessoais) e não dá para trocar só neste passo.
 * O erro de e-mail desconhecido não afirma que a conta não existe (TEL-08).
 */
export const clerkLocalization = {
  ...ptBR,
  formFieldLabel__emailAddress: 'E-mail',
  formFieldInputPlaceholder__emailAddress: 'nome@clinica.com.br',
  signIn: {
    ...ptBR.signIn,
    start: {
      ...ptBR.signIn?.start,
      title: 'Entrar',
      subtitle:
        'Use o e-mail do seu convite. Você entra com um código de 6 dígitos, sem senha.',
    },
    emailCode: {
      ...ptBR.signIn?.emailCode,
      title: 'Confira seu e-mail',
      subtitle: 'Enviamos um código de 6 dígitos para',
      formTitle: 'Código de 6 dígitos',
      resendButton: 'Não chegou? Reenviar código',
    },
  },
  unstable__errors: {
    ...ptBR.unstable__errors,
    form_code_incorrect: 'Código incorreto. Confira o e-mail mais recente e digite de novo.',
    form_identifier_not_found:
      'Não foi possível entrar com este e-mail. Confira se é o do convite ou peça acesso ao responsável da sua clínica.',
    form_param_format_invalid__email_address:
      'Falta um pedaço do e-mail. Confira se está como no convite, por exemplo nome@clinica.com.br.',
  },
} satisfies typeof ptBR
