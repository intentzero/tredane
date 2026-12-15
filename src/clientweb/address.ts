/**
 * DEC-323 (4): a morada em texto da página do cliente sai do link do mapa da clínica
 * (`google_business_url`, DEC-211). Só lê o próprio endereço do link, sem pedidos à rede.
 *
 * Reconhece links do Google Maps com a morada no caminho (`/maps/place/<morada>/…`), na pesquisa
 * (`/maps/search/<morada>`) ou nos parâmetros `q`, `query` e `daddr`. Links curtos
 * (`maps.app.goo.gl`, `goo.gl/maps`, `g.page`), coordenadas soltas e qualquer outro sítio dão
 * `null`: a página mostra só «Como chegar», como antes.
 */

const MAX = 140

function clean(raw: string, decoded = false): string | null {
  let text = raw
  if (!decoded) {
    try {
      text = decodeURIComponent(raw.replace(/\+/g, ' '))
    } catch {
      return null
    }
  }
  text = text.replace(/\s+/g, ' ').trim()
  if (!text) return null
  // Coordenadas («-23.55,-46.63») ou um código Plus («8Q7X+2V») não são morada.
  if (/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(text)) return null
  if (/^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\b/i.test(text)) return null
  // Precisa de letras e de um número (rua e número) ou de uma vírgula (bairro, cidade).
  if (!/\p{L}/u.test(text) || !(/\d/.test(text) || text.includes(','))) return null
  if (/^(https?:|www\.)/i.test(text)) return null
  return text.length > MAX ? `${text.slice(0, MAX - 1).trimEnd()}…` : text
}

export function addressFromMapUrl(url: string | null | undefined): string | null {
  if (!url) return null
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.toLowerCase()
  const isGoogle = /(^|\.)google\.[a-z.]+$/.test(host)
  if (!isGoogle) return null
  if (!u.pathname.startsWith('/maps') && host !== 'maps.google.com' && !host.startsWith('maps.google.')) return null

  const path = u.pathname.split('/').filter(Boolean)
  for (const key of ['place', 'search', 'dir']) {
    const i = path.indexOf(key)
    const seg = i >= 0 ? path[i + 1] : undefined
    if (seg && !seg.startsWith('@') && !seg.startsWith('data=')) {
      const got = clean(seg)
      if (got) return got
    }
  }
  for (const key of ['q', 'query', 'daddr', 'destination']) {
    const v = u.searchParams.get(key)
    if (v) {
      const got = clean(v, true)
      if (got) return got
    }
  }
  return null
}
