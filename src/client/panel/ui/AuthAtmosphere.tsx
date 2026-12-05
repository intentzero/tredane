import { BrandHorizontal } from './Brand'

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
 * Tela cheia enquanto o painel arranca (autenticação, clínica, convite): a marca fica no mesmo
 * lugar da tela de entrada e só a frase muda, para não saltar entre «Preparando…» e «Abrindo…».
 */
export function AppLoading({ label }: { label: string }) {
  return (
    <div className="panel-auth panel-auth--loading" lang="pt-BR">
      <AuthAtmosphere />
      <div className="panel-auth-stack">
        <div className="panel-auth-hero">
          <div className="panel-auth-brand panel-auth-brand--breathe">
            <BrandHorizontal height={48} />
          </div>
        </div>
        <div className="panel-auth-loading" role="status" aria-live="polite" aria-busy="true">
          <span className="panel-auth-progress" aria-hidden="true">
            <span className="panel-auth-progress-bar" />
          </span>
          <p className="panel-auth-loading-label">{label}</p>
        </div>
      </div>
    </div>
  )
}
