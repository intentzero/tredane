// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type AppEnv, appEnvFrom, iconPaths, pwaHeadHtml, webManifest } from './appIcons'

const ENVS: AppEnv[] = ['production', 'staging', 'development']
const publicFile = (path: string) => new URL(`../../../public${path}`, import.meta.url)

describe('ícone do PWA por ambiente', () => {
  it('lê o ambiente do CLOUDFLARE_ENV do build', () => {
    expect(appEnvFrom('production')).toBe('production')
    expect(appEnvFrom('staging')).toBe('staging')
    expect(appEnvFrom(undefined)).toBe('development')
    expect(appEnvFrom('')).toBe('development')
  })

  it('produção e staging têm ícones diferentes', () => {
    expect(iconPaths('production').png512).not.toBe(iconPaths('staging').png512)
    expect(webManifest('production').short_name).toBe('Tredane')
    expect(webManifest('staging').short_name).toBe('Staging')
  })

  it.each(ENVS)('todo ficheiro que %s aponta existe em public/', (env) => {
    const paths = [...Object.values(iconPaths(env)), ...webManifest(env).icons.map((i) => i.src)]
    for (const path of paths) expect(existsSync(publicFile(path)), path).toBe(true)
  })

  it.each(ENVS)('%s: o id da app instalada não muda (start_url de antes)', (env) => {
    expect(webManifest(env).id).toBe('/entrar')
    expect(webManifest(env).start_url).toBe('/entrar')
  })

  it.each(ENVS)('%s: os <link> do cabeçalho apontam para os ícones do ambiente', (env) => {
    const head = pwaHeadHtml(env)
    const { appleTouch, png192, faviconSvg, faviconIco } = iconPaths(env)
    for (const path of [appleTouch, png192, faviconSvg, faviconIco]) expect(head).toContain(path)
    expect(head).toContain('rel="manifest"')
  })

  it('o index.html tem a marca que o build substitui', () => {
    const html = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8')
    expect(html).toContain('<!--pwa-head-->')
    expect(html).not.toMatch(/rel="(apple-touch-icon|manifest)"/)
  })

  it('o ícone de reserva das notificações existe', () => {
    const sw = readFileSync(publicFile('/sw.js'), 'utf8')
    const fallback = sw.match(/NOTIFICATION_ICON_FALLBACK = '([^']+)'/)?.[1]
    expect(fallback).toBe(iconPaths('production').png192)
  })
})
