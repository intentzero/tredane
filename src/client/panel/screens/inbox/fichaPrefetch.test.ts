import { describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { InboxContactDetail, PanelApi } from '../../api'
import {
  FICHA_PREFETCH_TTL_MS,
  fichaContactOf,
  forgetFicha,
  peekFicha,
  prefetchFicha,
  takeFicha,
} from './fichaPrefetch'

const detail = (id: string) => ({ contact: { id } }) as unknown as InboxContactDetail

function fakeApi(impl?: (contactId: string) => Promise<InboxContactDetail>) {
  const getInboxContact = vi.fn((_t: string, contactId: string) =>
    impl ? impl(contactId) : Promise.resolve(detail(contactId)),
  )
  return { api: { getInboxContact } as unknown as PanelApi, getInboxContact }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('DEC-359 (ii): a ficha pede os dados ao carregar, não depois de montar', () => {
  it('pede uma vez, serve a primeira pintura e entrega o pedido uma só vez', async () => {
    const { api, getInboxContact } = fakeApi()
    prefetchFicha({ api, tenantId: 't1', generation: 1, contactId: 'c1', conversationId: 'cv1' })
    prefetchFicha({ api, tenantId: 't1', generation: 1, contactId: 'c1' })
    expect(getInboxContact).toHaveBeenCalledTimes(1)
    await flush()
    expect(peekFicha(api, 't1', 1, 'c1')?.contact.id).toBe('c1')
    expect(fichaContactOf(api, 't1', 1, 'cv1')).toBe('c1')
    // Um efeito cancelado (modo estrito) não gasta o pedido: os dois recebem o mesmo.
    const first = takeFicha(api, 't1', 1, 'c1')
    expect(takeFicha(api, 't1', 1, 'c1')).toBe(first)
    expect(await first).toMatchObject({ contact: { id: 'c1' } })
    // Depois de uma leitura que chega ao fim, as releituras pedem sempre de novo.
    forgetFicha(api, 't1', 1, 'c1')
    expect(takeFicha(api, 't1', 1, 'c1')).toBeNull()
  })

  it('nunca serve outra clínica, outra geração nem outra sessão (DEC-017)', async () => {
    const { api } = fakeApi()
    const { api: other } = fakeApi()
    prefetchFicha({ api, tenantId: 't1', generation: 1, contactId: 'c1', conversationId: 'cv1' })
    await flush()
    expect(peekFicha(api, 't2', 1, 'c1')).toBeNull()
    expect(peekFicha(api, 't1', 2, 'c1')).toBeNull()
    expect(peekFicha(other, 't1', 1, 'c1')).toBeNull()
    expect(fichaContactOf(api, 't1', 2, 'cv1')).toBeNull()
  })

  it('passado o prazo, não serve nada', async () => {
    const { api } = fakeApi()
    const at = 1_000_000
    prefetchFicha({ api, tenantId: 't1', generation: 1, contactId: 'c1', conversationId: 'cv1' }, at)
    await flush()
    const late = at + FICHA_PREFETCH_TTL_MS + 1
    expect(peekFicha(api, 't1', 1, 'c1', late)).toBeNull()
    expect(fichaContactOf(api, 't1', 1, 'cv1', late)).toBeNull()
    expect(takeFicha(api, 't1', 1, 'c1', late)).toBeNull()
  })

  it('um pedido antecipado que falha não fica guardado', async () => {
    const { api } = fakeApi(() => Promise.reject(new Error('rede')))
    prefetchFicha({ api, tenantId: 't1', generation: 1, contactId: 'c1' })
    await flush()
    expect(takeFicha(api, 't1', 1, 'c1')).toBeNull()
  })
})

/** Cerca: quem abre a ficha (rota `contato` de Conversas ou `ficha` de Clientes) pede-a antes. */
describe('todo o painel abre a ficha por fichaPrefetch', () => {
  const root = join(__dirname, '../..')
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p)
    }
  }
  walk(root)
  const opensFicha = /section:\s*['"](contato|ficha)['"]/

  it('cada ficheiro que navega para a ficha chama prefetchFicha', () => {
    const missing = files
      .filter((f) => !f.endsWith('routes.ts'))
      .filter((f) => opensFicha.test(readFileSync(f, 'utf8')))
      .filter((f) => !/prefetchFicha\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f))
    expect(missing).toEqual([])
  })

  it('a cerca vê os sítios que hoje abrem a ficha', () => {
    const seen = files.filter((f) => opensFicha.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f))
    expect(seen).toEqual(
      expect.arrayContaining([
        'screens/inbox/InboxThread.tsx',
        'screens/acompanhamento/AcompanhamentoDetail.tsx',
        'screens/clientes/ClientesList.tsx',
        'screens/agenda/CompromissoScreen.tsx',
        'shell/PeopleSearch.tsx',
      ]),
    )
  })
})
