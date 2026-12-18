import { readFileSync } from 'node:fs'
import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { appEnvFrom, PWA_HEAD_MARK, pwaHeadHtml, webManifest } from './src/client/pwa/appIcons'
import { BOOT_SPLASH_MARK, bootSplashHtml } from './src/client/ui/bootSplashHtml'

/** DEC-316: a abertura pintada no `index.html`, antes do JavaScript (ver `bootSplashHtml.ts`). */
function bootSplash(): Plugin {
  return {
    name: 'tredane-boot-splash',
    transformIndexHtml(html) {
      if (!html.includes(BOOT_SPLASH_MARK)) return html
      const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
      return html.replace(
        BOOT_SPLASH_MARK,
        bootSplashHtml({
          bonecoCss: read('./src/client/ui/boneco.css'),
          wordmarkSvg: read('./docs/design/brand/svg/tredane-nome-cor.svg'),
        }),
      )
    },
  }
}

/**
 * Ícone e manifesto do ambiente (produção violeta, staging âmbar): o deploy constrói com
 * `CLOUDFLARE_ENV`, e os `<link>` e o `manifest.webmanifest` saem de `appIcons.ts`.
 */
function pwaByEnvironment(): Plugin {
  const env = appEnvFrom(process.env.CLOUDFLARE_ENV)
  const manifest = `${JSON.stringify(webManifest(env), null, 2)}\n`
  return {
    name: 'tredane-pwa-by-environment',
    transformIndexHtml(html) {
      return html.replace(PWA_HEAD_MARK, pwaHeadHtml(env))
    },
    configureServer(server) {
      server.middlewares.use('/manifest.webmanifest', (_req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json')
        res.end(manifest)
      })
    },
    applyToEnvironment(environment) {
      return environment.name === 'client'
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest })
    },
  }
}

export default defineConfig({
  plugins: [bootSplash(), pwaByEnvironment(), react(), cloudflare()],
})
