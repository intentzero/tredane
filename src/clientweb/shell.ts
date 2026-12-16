/**
 * Casca da página da cliente (`/c` e `/c/<token>`), servida pelo Worker em vez do asset estático
 * (ADR-0018 §7a): o URL leva o token do link, por isso a resposta não pode ir para cache nem
 * deixar o endereço no Referer. Devolve o `index.html` da SPA com os cabeçalhos de privacidade.
 *
 * A página faz parte do aplicativo (DEC-202, revisão 18/11/2026): não há interruptor de ambiente.
 */
import { Hono } from 'hono'
import type { ClinicAccent } from '../clinic-brand/accents'
import { hashToken } from '../db/tokens'
import type { WorkerBindings } from '../worker/bindings'
import { CLIENT_WEB_LINK_PREFIX } from './links'
import { loadActiveTenantPage } from './routes'

type AppEnv = { Bindings: WorkerBindings }

export type ShellClinic = { name: string; logoUrl: string | null; accent: ClinicAccent }

export type ClientWebShellOptions = {
  /** Testes: substitui o binding ASSETS. */
  assetsFetch?: (request: Request) => Promise<Response>
  /** Testes: substitui a leitura do D1 (clínica do link, sem o consumir). */
  clinicForToken?: (env: WorkerBindings, token: string) => Promise<ShellClinic | null>
}

/**
 * DEC-340: a clínica do link, para a prévia no WhatsApp (`og:image`) e o título da aba. Abrir o
 * link não o consome (só a troca, `POST /api/c/exchange`), por isso esta leitura não muda nada.
 */
async function defaultClinicForToken(env: WorkerBindings, token: string): Promise<ShellClinic | null> {
  if (!env.DB || !token.startsWith(CLIENT_WEB_LINK_PREFIX) || token.length > 200) return null
  try {
    const row = await env.DB.prepare('SELECT tenant_id FROM client_web_links WHERE token_hash = ?')
      .bind(await hashToken(token))
      .first<{ tenant_id: string }>()
    return row ? await loadActiveTenantPage(env.DB, row.tenant_id) : null
  } catch {
    return null
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
}

/**
 * DEC-340: a casca de um link conhecido leva a marca da clínica e nenhuma do Tredane (ponto (iii)):
 * título da aba com o nome, `og:title` e `og:image` (logotipo) para a prévia do link, e o acento
 * em `data-accent` antes da primeira pintura (só a página da cliente o lê).
 */
export function brandShellHtml(html: string, clinic: ShellClinic, origin: string): string {
  const name = escapeHtml(clinic.name)
  const metas = [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${name}" />`,
    `<meta property="og:site_name" content="${name}" />`,
    clinic.logoUrl ? `<meta property="og:image" content="${escapeHtml(origin + clinic.logoUrl)}" />` : '',
  ].filter(Boolean)
  let out = html.replace(/<title>[^<]*<\/title>/, `<title>${name}</title>`)
  out = out.replace(/(<meta name="description" content=")[^"]*(")/, `$1Agendar na ${name}$2`)
  out = out.replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]*(")/, `$1${name}$2`)
  out = out.replace('</head>', `    ${metas.join('\n    ')}\n  </head>`)
  out = out.replace(/<html([^>]*)>/, `<html$1 data-accent="${clinic.accent}">`)
  return out
}


/** Cabeçalhos de privacidade da casca (mesmos das rotas `/api/c/*`). */
export function applyShellHeaders(headers: Headers): void {
  headers.set('Cache-Control', 'no-store')
  headers.set('Referrer-Policy', 'no-referrer')
  headers.set('X-Robots-Tag', 'noindex')
  headers.set('X-Frame-Options', 'DENY')
  headers.set('Content-Security-Policy', "frame-ancestors 'none'")
}

export function createClientWebShellRoutes(opts: ClientWebShellOptions = {}) {
  const app = new Hono<AppEnv>()
  const serve = async (c: { env: WorkerBindings; req: { url: string }; json: (b: unknown, s?: number) => Response }) => {
    const fetchAsset = opts.assetsFetch ?? (c.env.ASSETS ? (r: Request) => c.env.ASSETS!.fetch(r) : null)
    if (!fetchAsset) return c.json({ error: 'assets_unavailable' }, 503)
    // A raiz do site serve o index.html da SPA (o caminho `/index.html` redirecionaria).
    const res = await fetchAsset(new Request(new URL('/', c.req.url).toString()))
    const headers = new Headers(res.headers)
    applyShellHeaders(headers)
    headers.delete('Location')
    const url = new URL(c.req.url)
    const token = /^\/c\/([^/]+)\/?$/.exec(url.pathname)?.[1]
    if (res.ok && token) {
      const clinic = await (opts.clinicForToken ?? defaultClinicForToken)(c.env, decodeURIComponent(token))
      if (clinic) {
        const html = brandShellHtml(await res.text(), clinic, url.origin)
        headers.delete('Content-Length')
        headers.delete('ETag')
        return new Response(html, { status: 200, headers })
      }
    }
    return new Response(res.body, { status: res.ok ? 200 : res.status, headers })
  }
  app.get('/c', (c) => serve(c))
  app.get('/c/*', (c) => serve(c))
  return app
}
