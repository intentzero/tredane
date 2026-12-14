import { useOpeningHold } from '../../ui/opening'

/**
 * Fundo das telas de entrada e de abertura (TEL-08 / M-09): quatro manchas de cor da marca
 * que derivam devagar sobre uma trama de pontos. Só decoração; parado com
 * `prefers-reduced-motion`. As cores vêm dos tokens, por isso o tema escuro funciona sem cópia.
 */
export function AuthAtmosphere() {
  return (
    <div className="panel-auth-atmosphere" aria-hidden="true">
      <span className="panel-auth-orb panel-auth-orb--violet" />
      <span className="panel-auth-orb panel-auth-orb--lavender" />
      <span className="panel-auth-orb panel-auth-orb--lime" />
      <span className="panel-auth-orb panel-auth-orb--teal" />
      <span className="panel-auth-dots" />
    </div>
  )
}

/**
 * Um passo do arranque ainda espera (autenticação, clínica, convite, área). DEC-316: não desenha
 * a sua própria tela — segura a abertura única (`ui/opening.tsx`), que fica por cima com o mesmo
 * boneco e a mesma frase do princípio ao fim. O texto continua para o leitor de tela.
 */
export function AppLoading({ label }: { label: string }) {
  useOpeningHold()
  return (
    <div className="panel-auth panel-auth--loading" lang="pt-BR">
      <p className="panel-sr-only" role="status" aria-live="polite" aria-busy="true">
        {label}
      </p>
    </div>
  )
}
