import { describe, expect, it } from 'vitest'
import { panelHref, resolvePanelRoute, type PanelRoute } from '../routes'
import { BASE_DOCUMENT_TITLE, panelDocumentTitle, panelScreenTitle } from './documentTitle'

const T = 'tenant_ficticio'

/**
 * Todas as rotas que `routes.ts` sabe montar: cada área com cada secção. Os tipos das secções
 * vêm de `routes.ts`; uma secção nova que fique sem título faz este teste falhar
 * (`panelScreenTitle` cai em «Tredane» ou repete o nome da área onde não devia).
 */
const CLINICA = [
  'hub', 'conferir', 'servicos', 'servico', 'palavras', 'recursos', 'profissional', 'sala',
  'horarios', 'whatsapp', 'whatsapp-trocar', 'whatsapp-historico', 'whatsapp-desconectar',
  'whatsapp-dev-sync', 'recebimento', 'identidade', 'conhecimento', 'assistente',
  'assistente-protecoes', 'assistente-avaliacoes', 'equipe',
] as const satisfies ReadonlyArray<Extract<PanelRoute, { area: 'clinica' }>['section']>

const ROUTES: PanelRoute[] = [
  { kind: 'entrar' },
  { kind: 'cadastro' },
  { kind: 'clinicas' },
  { kind: 'invite-accept' },
  { kind: 'area', area: 'inicio', tenantId: T },
  { kind: 'area', area: 'avisos', tenantId: T },
  { kind: 'area', area: 'conversas', tenantId: T, section: 'lista' },
  { kind: 'area', area: 'conversas', tenantId: T, section: 'thread', conversationId: 'c1' },
  { kind: 'area', area: 'conversas', tenantId: T, section: 'contato', conversationId: 'c1', contactId: 'k1' },
  { kind: 'area', area: 'acompanhamento', tenantId: T, section: 'quadro' },
  { kind: 'area', area: 'acompanhamento', tenantId: T, section: 'detalhe', opportunityId: 'o1' },
  { kind: 'area', area: 'clientes', tenantId: T, section: 'lista' },
  { kind: 'area', area: 'clientes', tenantId: T, section: 'ficha', contactId: 'k1' },
  { kind: 'area', area: 'agenda', tenantId: T, section: 'dia' },
  { kind: 'area', area: 'agenda', tenantId: T, section: 'semana' },
  { kind: 'area', area: 'agenda', tenantId: T, section: 'agendar' },
  { kind: 'area', area: 'agenda', tenantId: T, section: 'agendar', rescheduleAppointmentId: 'a1' },
  { kind: 'area', area: 'agenda', tenantId: T, section: 'compromisso', appointmentId: 'a1' },
  ...CLINICA.map(
    (section): PanelRoute => ({
      kind: 'area',
      area: 'clinica',
      tenantId: T,
      section,
      entityId: section === 'recursos' ? 'salas' : ['servico', 'sala', 'profissional'].includes(section) ? 'x1' : undefined,
    }),
  ),
]

describe('título do separador por tela', () => {
  it.each(ROUTES.map((r) => [panelHref(r), r] as const))('%s tem título próprio', (_href, route) => {
    const screen = panelScreenTitle(route)
    expect(screen).not.toBe(BASE_DOCUMENT_TITLE)
    expect(screen.trim()).not.toBe('')
    const title = panelDocumentTitle(route, 'Clínica Bella Pele')
    expect(title.endsWith(' · Tredane')).toBe(true)
    expect(title).not.toMatch(/Atendimento inteligente/)
    if (route.kind === 'area') expect(title).toContain(' · Clínica Bella Pele · ')
    else expect(title).not.toContain('Clínica Bella Pele')
  })

  it('cada rota de área resolvida do endereço dá o mesmo título que a rota montada', () => {
    for (const route of ROUTES) {
      const href = panelHref(route)
      const [path, search] = href.split('?')
      const back = resolvePanelRoute(path!, search ? `?${search}` : '')
      expect(back && panelScreenTitle(back)).toBe(panelScreenTitle(route))
    }
  })

  it('áreas diferentes dão títulos diferentes', () => {
    const areas = ROUTES.filter((r) => r.kind === 'area' && 'section' in r ? ['lista', 'quadro', 'dia', 'hub'].includes(r.section) : r.kind === 'area')
    const titles = areas.map((r) => panelScreenTitle(r))
    expect(new Set(titles).size).toBe(titles.length)
  })

  it('exemplo da revisão: Conversas', () => {
    expect(
      panelDocumentTitle({ kind: 'area', area: 'conversas', tenantId: T, section: 'lista' }, 'Clínica Bella Pele'),
    ).toBe('Conversas · Clínica Bella Pele · Tredane')
    expect(
      panelDocumentTitle({ kind: 'area', area: 'clinica', tenantId: T, section: 'servicos' }, 'Clínica Bella Pele'),
    ).toBe('Serviços · Clínica · Clínica Bella Pele · Tredane')
  })

  it('DEC-156 (opção E): com gente à espera vale «(N) Precisa de alguém · Tredane»', () => {
    const route: PanelRoute = { kind: 'area', area: 'agenda', tenantId: T, section: 'dia' }
    expect(panelDocumentTitle(route, 'X', 1)).toBe('Precisa de alguém · Tredane')
    expect(panelDocumentTitle(route, 'X', 4)).toBe('(4) Precisa de alguém · Tredane')
  })

  it('sem rota (endereço inexistente) fica «Tredane»', () => {
    expect(panelDocumentTitle(null, null)).toBe('Tredane')
  })

  it('só o shell escreve document.title no painel', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs')
    const { join } = await import('node:path')
    const root = join(__dirname, '..')
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p, out)
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
      }
      return out
    }
    const writers = walk(root)
      .filter((f) => /document\.title\s*=[^=]/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(root.length + 1))
    expect(writers).toEqual(['shell/documentTitle.ts'])
  })
})
