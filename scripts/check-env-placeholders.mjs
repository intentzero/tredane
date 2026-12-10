#!/usr/bin/env node
/**
 * Impede deploy com IDs fictícios de staging/prod (critério #15).
 * Placeholders locais em development são permitidos; staging/prod exigem
 * UUIDs reais provisionados na conta Cloudflare.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** Vars obrigatórias em env.<staging|production>.vars (revisão de segurança A4). */
export const REQUIRED_VARS = ['CLERK_PUBLISHABLE_KEY', 'CLERK_AUTHORIZED_PARTIES']
/** Secrets obrigatórios sempre em staging/production (A1/A4). */
export const REQUIRED_SECRETS = ['CLERK_SECRET_KEY', 'ATTACHMENT_TOKEN_SECRET', 'TOKEN_ENCRYPTION_KEY']
/**
 * Secrets exigidos por valor de modo (C3/C4). Sem eles o runtime cai em silêncio no
 * simulado (AI_MODE: `isSyntheticFallback`) ou rebenta no envio (PUSH_MODE: `vapid_keys_required`);
 * o deploy recusa antes.
 */
export const MODE_SECRETS = {
  META_MODE: { live: ['META_APP_SECRET', 'META_VERIFY_TOKEN', 'META_TOKEN_SECRET'] },
  PIX_MODE: { live: ['PIX_TOKEN_SECRET'] },
  AI_MODE: {
    gateway: ['CF_ACCOUNT_ID', 'AI_GATEWAY_ID', 'AI_GATEWAY_TOKEN'],
    live: ['CF_ACCOUNT_ID', 'AI_GATEWAY_ID', 'AI_GATEWAY_TOKEN'],
  },
  PUSH_MODE: { live: ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'] },
}
/** Vars exigidas quando EMAIL_TRANSPORT=cloudflare (Email Sending; EMAIL_FROM é var, não secret). */
export const EMAIL_CLOUDFLARE_VARS = ['APP_BASE_URL', 'EMAIL_FROM']

const PLACEHOLDER_RE =
  /00000000-0000-4000-a000-0000000000(?:aa|ff)|UNPROVISIONED_[A-Z0-9_]+/g

const configPath = resolve(process.cwd(), 'wrangler.jsonc')
const raw = readFileSync(configPath, 'utf8')
const text = raw.replace(/^\s*\/\/.*$/gm, '')

const env = process.env.CLOUDFLARE_ENV ?? process.env.WRANGLER_ENV ?? ''
const target = process.argv[2] ?? env

if (!target || target === 'development' || target === 'dev' || target === 'local') {
  console.log('check-env-placeholders: alvo local/dev — OK (placeholders locais permitidos).')
  process.exit(0)
}

if (target !== 'staging' && target !== 'production') {
  console.error(`check-env-placeholders: ambiente desconhecido "${target}". Use staging|production|dev.`)
  process.exit(1)
}

// Isolar o bloco env.<target> para não misturar placeholders de outro ambiente.
const envKey = `"${target}"`
const envIdx = text.indexOf(envKey)
if (envIdx < 0) {
  console.error(`check-env-placeholders: bloco env.${target} não encontrado em wrangler.jsonc`)
  process.exit(1)
}
const afterKey = text.slice(envIdx)
const braceStart = afterKey.indexOf('{')
if (braceStart < 0) {
  console.error(`check-env-placeholders: bloco env.${target} malformado`)
  process.exit(1)
}
let depth = 0
let end = -1
for (let i = braceStart; i < afterKey.length; i += 1) {
  const ch = afterKey[i]
  if (ch === '{') depth += 1
  else if (ch === '}') {
    depth -= 1
    if (depth === 0) {
      end = i
      break
    }
  }
}
const block = end >= 0 ? afterKey.slice(braceStart, end + 1) : afterKey
const unique = [...new Set([...block.matchAll(PLACEHOLDER_RE)].map((m) => m[0]))]

const errors = []
if (unique.length > 0) {
  errors.push(
    'ainda há placeholders fictícios:\n' + unique.map((id) => `  - ${id}`).join('\n') +
      '\n  Provisionar recursos reais e atualizar wrangler.jsonc antes do deploy.',
  )
}

// Vars: extrair env.<target>.vars do bloco isolado.
let vars = {}
try {
  const parsed = JSON.parse(block.replace(/,(\s*[}\]])/g, '$1'))
  vars = parsed.vars ?? {}
} catch (err) {
  errors.push(`não foi possível interpretar env.${target}: ${String(err)}`)
}
const missingVars = REQUIRED_VARS.filter((k) => typeof vars[k] !== 'string' || !vars[k].trim())
if (missingVars.length > 0) {
  errors.push(`vars obrigatórias ausentes em env.${target}.vars: ${missingVars.join(', ')}`)
}
if (vars.AUTH_MODE && vars.AUTH_MODE !== 'clerk') {
  errors.push(`AUTH_MODE deve ser "clerk" em ${target} (atual: ${vars.AUTH_MODE})`)
}
if (typeof vars.CLERK_AUTHORIZED_PARTIES === 'string' && /localhost|127\.0\.0\.1/.test(vars.CLERK_AUTHORIZED_PARTIES)) {
  errors.push('CLERK_AUTHORIZED_PARTIES não pode conter localhost em staging/production')
}
if ((vars.EMAIL_TRANSPORT ?? '').trim().toLowerCase() === 'cloudflare') {
  const missingEmailVars = EMAIL_CLOUDFLARE_VARS.filter(
    (k) => typeof vars[k] !== 'string' || !vars[k].trim(),
  )
  if (missingEmailVars.length > 0) {
    errors.push(
      `EMAIL_TRANSPORT=cloudflare exige vars em env.${target}.vars: ${missingEmailVars.join(', ')}`,
    )
  }
  if (
    typeof vars.APP_BASE_URL === 'string'
    && /localhost|127\.0\.0\.1/.test(vars.APP_BASE_URL)
  ) {
    errors.push('APP_BASE_URL não pode ser localhost com EMAIL_TRANSPORT=cloudflare')
  }
  if (!/"send_email"\s*:/.test(block) || !/"name"\s*:\s*"EMAIL"/.test(block)) {
    errors.push(
      `EMAIL_TRANSPORT=cloudflare exige binding send_email nomeado EMAIL em env.${target}`,
    )
  }
}

// Secrets: nomes apenas (nunca valores). Fontes, por ordem:
//  1. CHECK_ENV_SECRET_NAMES — só testes (fixa a lista sem chamar o wrangler);
//  2. `wrangler secret list` — a fonte de verdade: os secrets que o Worker tem agora;
//  3. CHECK_ENV_SECRET_NAMES_FALLBACK — cópia manual (GitHub environment variable), só quando o
//     wrangler não consegue listar. 09/12/2026: a cópia não acompanhou o #1105 (AI_MODE e
//     PUSH_MODE passaram a exigir mais 5 secrets que o Worker já tinha) e bloqueou os deploys de
//     staging; por isso a cópia deixou de mandar quando a lista real existe.
const requiredSecrets = [...REQUIRED_SECRETS]
for (const [modeVar, byValue] of Object.entries(MODE_SECRETS)) {
  const value = typeof vars[modeVar] === 'string' ? vars[modeVar].trim().toLowerCase() : ''
  for (const name of byValue[value] ?? []) {
    if (!requiredSecrets.includes(name)) requiredSecrets.push(name)
  }
}
const nameList = (raw) => raw.split(',').map((s) => s.trim()).filter(Boolean)
let secretNames = null
let secretSource = ''
if (process.env.CHECK_ENV_SECRET_NAMES !== undefined) {
  secretNames = nameList(process.env.CHECK_ENV_SECRET_NAMES)
  secretSource = 'CHECK_ENV_SECRET_NAMES'
} else {
  const bin = resolve(process.cwd(), 'node_modules/.bin/wrangler')
  const r = spawnSync(bin, ['secret', 'list', '--env', target, '--format', 'json'], { encoding: 'utf8' })
  if (r.status === 0) {
    try {
      secretNames = JSON.parse(r.stdout).map((x) => x.name)
      secretSource = 'wrangler secret list'
    } catch {
      secretNames = null
    }
  }
  const fallback = (process.env.CHECK_ENV_SECRET_NAMES_FALLBACK ?? '').trim()
  if (!secretNames && fallback) {
    secretNames = nameList(fallback)
    secretSource = 'CHECK_ENV_SECRET_NAMES_FALLBACK (cópia manual; o wrangler não listou)'
    console.warn(`check-env-placeholders: wrangler secret list falhou em ${target}; a usar a cópia manual.`)
  }
  if (!secretNames) {
    errors.push(
      `não foi possível listar secrets do Worker em ${target} (wrangler secret list); ` +
        'defina CHECK_ENV_SECRET_NAMES ou autentique o wrangler',
    )
  }
}
if (secretNames) {
  const missingSecrets = requiredSecrets.filter((n) => !secretNames.includes(n))
  if (missingSecrets.length > 0) {
    errors.push(
      `secrets obrigatórios ausentes em ${target}: ${missingSecrets.join(', ')} (fonte: ${secretSource})`,
    )
  }
}

if (errors.length > 0) {
  console.error(
    `check-env-placeholders: recusado deploy para "${target}":\n` + errors.map((e) => `- ${e}`).join('\n'),
  )
  process.exit(1)
}

console.log(`check-env-placeholders: "${target}" sem placeholders, vars e secrets obrigatórios presentes — OK.`)
