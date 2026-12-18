import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { panelHref, resolvePanelRoute, type PanelRoute } from '../../routes'
import { fichaAfterDeleteRoute, fichaBackRoute } from './fichaBack'

const t = 'tenant_x'

describe('«Voltar» da ficha leva para onde se veio', () => {
  it('pela folha da etapa volta à folha, venha a ficha da conversa ou do contato', () => {
    expect(
      fichaBackRoute({ tenantId: t, origin: 'conversas', conversationId: 'cv1', fromOpportunityId: 'op1' }),
    ).toEqual({ kind: 'area', area: 'acompanhamento', tenantId: t, section: 'detalhe', opportunityId: 'op1' })
  })

  it('sem etapa: a conversa, a lista de Conversas ou Clientes, como antes', () => {
    expect(fichaBackRoute({ tenantId: t, origin: 'conversas', conversationId: 'cv1' })).toEqual({
      kind: 'area',
      area: 'conversas',
      tenantId: t,
      section: 'thread',
      conversationId: 'cv1',
    })
    expect(fichaBackRoute({ tenantId: t, origin: 'conversas' })).toEqual({
      kind: 'area',
      area: 'conversas',
      tenantId: t,
      section: 'lista',
    })
    expect(fichaBackRoute({ tenantId: t, origin: 'clientes', conversationId: 'cv1' })).toEqual({
      kind: 'area',
      area: 'clientes',
      tenantId: t,
      section: 'lista',
    })
  })

  it('depois de excluir nunca volta à folha nem à conversa, que já não existem', () => {
    expect(
      fichaAfterDeleteRoute({ tenantId: t, origin: 'conversas', conversationId: 'cv1', fromOpportunityId: 'op1' }),
    ).toEqual({ kind: 'area', area: 'acompanhamento', tenantId: t, section: 'quadro' })
  })

  it('a origem sobrevive ao endereço (recarregar, partilhar, voltar do navegador)', () => {
    const routes: PanelRoute[] = [
      { kind: 'area', area: 'conversas', tenantId: t, section: 'contato', conversationId: 'cv1', fromOpportunityId: 'op 1' },
      { kind: 'area', area: 'conversas', tenantId: t, section: 'contato', contactId: 'ct1', fromOpportunityId: 'op1' },
    ]
    for (const route of routes) {
      const href = panelHref(route)
      const [path, search = ''] = href.split('?')
      expect(resolvePanelRoute(path!, search ? `?${search}` : '')).toMatchObject({
        fromOpportunityId: route.kind === 'area' && route.area === 'conversas' ? route.fromOpportunityId : undefined,
      })
    }
    // Sem etapa, o endereço não ganha nada.
    expect(
      panelHref({ kind: 'area', area: 'conversas', tenantId: t, section: 'contato', conversationId: 'cv1' }),
    ).toBe(`/c/${t}/conversas/cv1/contato`)
  })

  it('a ficha não calcula o «Voltar» por conta própria (um só destino, em fichaBack)', () => {
    const src = readFileSync(join(__dirname, 'InboxContact.tsx'), 'utf8')
    // Qualquer «Voltar» escrito à mão com a origem esquece a folha da etapa.
    expect(src).not.toMatch(/navigatePanel\(\s*origin\s*===/)
    expect(src.match(/aria-label="Voltar"[\s\S]{0,80}navigatePanel\(backRoute\)/)).not.toBeNull()
  })

  it('a folha da etapa abre a ficha com a origem', () => {
    const src = readFileSync(join(__dirname, '../acompanhamento/AcompanhamentoDetail.tsx'), 'utf8')
    const open = src.slice(src.indexOf('const openContact'))
    expect(open.slice(0, open.indexOf('})') + 2)).toMatch(/fromOpportunityId:\s*opportunityId/)
  })
})
