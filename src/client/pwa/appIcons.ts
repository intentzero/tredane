/**
 * Ícone e manifesto do PWA por ambiente (Paulo, 18/12/2026; ver docs/product/decisions.md).
 *
 * Produção: fundo violeta-escuro. Staging e desenvolvimento: fundo âmbar, para saber de relance
 * qual dos dois está aberto quando ambos estão instalados. O build escolhe pelo `CLOUDFLARE_ENV`
 * (`npm run deploy -- <env>` constrói com ele) e o `vite.config.ts` escreve os `<link>` e o
 * `manifest.webmanifest` daqui.
 *
 * Os ficheiros saem de `docs/design/tools/build_app_icons.py` e levam a versão no nome: o
 * navegador só volta a buscar o ícone de uma app instalada quando o endereço muda. Ao mudar o
 * desenho, sobe-se `ICON_VERSION` aqui e no gerador.
 */

export type AppEnv = 'production' | 'staging' | 'development'

export const ICON_VERSION = 'v2'

export function appEnvFrom(cloudflareEnv: string | undefined): AppEnv {
  if (cloudflareEnv === 'production') return 'production'
  if (cloudflareEnv === 'staging') return 'staging'
  return 'development'
}

/** Prefixo dos ficheiros em `public/icons/`. Desenvolvimento usa o âmbar de staging. */
function iconSet(env: AppEnv): 'producao' | 'staging' {
  return env === 'production' ? 'producao' : 'staging'
}

export function iconPaths(env: AppEnv) {
  const set = iconSet(env)
  const at = (name: string) => `/icons/${set}-${name}.${ICON_VERSION}`
  return {
    appleTouch: `${at('180')}.png`,
    png192: `${at('192')}.png`,
    png512: `${at('512')}.png`,
    faviconSvg: `${at('favicon')}.svg`,
    faviconIco: `${at('favicon')}.ico`,
  }
}

const SHORT_NAME: Record<AppEnv, string> = {
  production: 'Tredane',
  staging: 'Staging',
  development: 'Dev',
}

/** Nome que aparece por baixo do ícone (ecrã inicial, lista de apps, alternador). */
export function appShortName(env: AppEnv): string {
  return SHORT_NAME[env]
}

export function webManifest(env: AppEnv) {
  const icons = iconPaths(env)
  return {
    // Sem `id`, o navegador usa o `start_url`; fixá-lo mantém a app já instalada como a mesma.
    id: '/entrar',
    name: env === 'production' ? 'Tredane' : `Tredane ${SHORT_NAME[env]}`,
    short_name: SHORT_NAME[env],
    description: 'Atendimento inteligente para clínicas de estética',
    lang: 'pt-BR',
    dir: 'ltr',
    start_url: '/entrar',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#FFFFFF',
    theme_color: '#FFFFFF',
    icons: [
      { src: icons.png192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: icons.png512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: icons.png512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}

/** Marca no `index.html` substituída pelos `<link>` do ambiente. */
export const PWA_HEAD_MARK = '<!--pwa-head-->'

export function pwaHeadHtml(env: AppEnv): string {
  const icons = iconPaths(env)
  return [
    `<meta name="apple-mobile-web-app-title" content="${appShortName(env)}" />`,
    '<link rel="manifest" href="/manifest.webmanifest" />',
    `<link rel="apple-touch-icon" href="${icons.appleTouch}" />`,
    `<link rel="icon" href="${icons.faviconIco}" sizes="32x32" />`,
    `<link rel="icon" href="${icons.faviconSvg}" type="image/svg+xml" />`,
    `<link rel="icon" type="image/png" sizes="192x192" href="${icons.png192}" />`,
  ].join('\n    ')
}
