import { readFileSync } from 'node:fs'
import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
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

export default defineConfig({
  plugins: [bootSplash(), react(), cloudflare()],
})
