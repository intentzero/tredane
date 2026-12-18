import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../ui/panel.css'
import { writeSynthUserId } from '../panel/auth/session'
import type { AdminWhatsappTemplate, AuditEvent, ClinicHealth, HealthOverview } from './api'
import { AdminApp } from './AdminApp'

const NOW = Date.now()
const MIN = 60_000

const counts = (over: Partial<NonNullable<ClinicHealth['counts']>> = {}): NonNullable<ClinicHealth['counts']> => ({
  pendingOutbox: 0,
  failedOutbox: 0,
  uncertainOutbound: 0,
  llmJobsOpen: 0,
  llmJobsFailed1h: 0,
  contactCount: 120,
  messageCount: 3400,
  appointmentCount: 58,
  attachmentCount: 9,
  schemaVersion: 41,
  schemaReady: true,
  ...over,
})

const clinic = (over: Partial<ClinicHealth> & Pick<ClinicHealth, 'tenantId' | 'name'>): ClinicHealth => ({
  tenantStatus: 'active',
  whatsapp: { status: 'connected' },
  situation: 'normal',
  stale: false,
  alerts: [],
  readAt: NOW - 3 * MIN,
  lastOkAt: NOW - 3 * MIN,
  counts: counts(),
  ...over,
})

function seed(): ClinicHealth[] {
  return [
    clinic({
      tenantId: 'lume',
      name: 'Espaço Lume',
      situation: 'critical',
      whatsapp: { status: 'error' },
      counts: counts({ failedOutbox: 7, pendingOutbox: 3 }),
    }),
    clinic({
      tenantId: 'vila',
      name: 'Studio Vila Nova',
      situation: 'attention',
      alerts: [{ kind: 'outbound.uncertain', severity: 'warning', reason: 'x', value: 5, threshold: 5 }],
      counts: counts({ uncertainOutbound: 5, llmJobsOpen: 1 }),
    }),
    clinic({ tenantId: 'aurora', name: 'Clínica Aurora', counts: counts({ llmJobsOpen: 2, llmJobsFailed1h: 4 }), situation: 'attention' }),
    clinic({ tenantId: 'jardim', name: 'Clínica Jardim Sul', situation: 'no_data', counts: null, readAt: null, lastOkAt: null }),
    clinic({ tenantId: 'bem', name: 'Bem Estar Centro', tenantStatus: 'suspended', situation: 'inactive', readAt: NOW - 120 * MIN }),
    clinic({ tenantId: 'pele', name: 'Pele Nova', situation: 'no_data', stale: true, counts: null, lastOkAt: null, readAt: NOW - 13 * MIN }),
  ]
}

type Server = {
  clinics: ClinicHealth[]
  summaryAt: number | null
  requests: Array<{ method: string; url: string }>
  overviewFails: number
  audit: AuditEvent[]
  refreshResult: ClinicHealth | { status: number; error: string } | null
  tenantsGate: Promise<void> | null
  /** DEC-311: modelos de WhatsApp de qualquer clínica; null = a leitura falha. */
  templates: AdminWhatsappTemplate[] | null
  /** «Sincronizar agora» (DEC-311): resultado da rota e modelos relidos depois. */
  syncResult: { result: unknown; templates: AdminWhatsappTemplate[] } | { status: number; error: string } | null
}

const template = (over: Partial<AdminWhatsappTemplate> & Pick<AdminWhatsappTemplate, 'name'>): AdminWhatsappTemplate => ({
  language: 'pt_BR',
  status: 'approved',
  source: 'meta',
  rejectedReason: null,
  createError: null,
  metaPresent: true,
  syncedAt: NOW - 30 * MIN,
  submitToMeta: true,
  version: 1,
  metaName: over.name,
  sendVersion: null,
  latestStatus: null,
  ...over,
})

function mount(clinics: ClinicHealth[], summaryAt: number | null = NOW - 3 * MIN): Server {
  const server: Server = { clinics, summaryAt, requests: [], overviewFails: 0, audit: [], refreshResult: null, tenantsGate: null, templates: [], syncResult: null }
  const j = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/api/auth/client-config')) return j({ authMode: 'synthetic', clerkPublishableKey: null })
      if (url.endsWith('/api/me')) return j({ kind: 'human', clerkUserId: 'u', sessionId: 's', isSuperadmin: true })
      server.requests.push({ method, url })
      if (url === '/api/platform/health') {
        if (server.overviewFails > 0) {
          server.overviewFails -= 1
          return j({ error: 'boom' }, 503)
        }
        const active = server.clinics.filter((c) => c.tenantStatus === 'active')
        const count = (s: string) => active.filter((c) => c.situation === s).length
        const overview: HealthOverview = {
          summaryAt: server.summaryAt,
          refreshIntervalMs: 600_000,
          totals: {
            activeClinics: active.length,
            critical: count('critical'),
            attention: count('attention'),
            normal: count('normal'),
            noData: count('no_data'),
            unreachable: active.filter((c) => c.stale).length,
            llmJobsOpen: active.reduce((n, c) => n + (c.counts?.llmJobsOpen ?? 0), 0),
          },
          clinics: server.clinics,
        }
        return j(overview)
      }
      if (url.startsWith('/api/platform/audit')) return j({ events: server.audit, nextCursor: null, clinicalAccess: false })
      if (url === '/api/platform/support' || url === '/api/platform/support?people=0') return j({ items: [], clinicalAccess: false })
      if (url === '/api/platform/tenant-owners') {
        return j({
          owners: {
            lume: [
              { clerkUserId: 'u_ana', displayName: 'Ana Souza', email: 'ana@exemplo.test' },
              { clerkUserId: 'u_bia', displayName: null, email: 'bia@exemplo.test' },
            ],
            vila: [{ clerkUserId: 'u_caio', displayName: null, email: null }],
          },
          clinicalAccess: false,
        })
      }
      if (url.startsWith('/api/platform/quality/metrics')) {
        return j({
          metrics: {
            bookingRate: { episodesWithIntent: 40, confirmed: 26, rate: 0.65 },
            falseConfirmations: { count: 1, ids: ['x'] },
            attendantCalls: { episodesWithRequest: 6, episodesTotal: 48, rate: 0.125 },
            abandonedConversations: { count: 3 },
            messagesToBook: { median: 7, samples: 26, baseline: 9 },
            misunderstandingsPerConversation: { mean: 0.4, totalTurns: 300, episodes: 48 },
            attendance: { aiBooked: 20, fulfilled: 15, fulfillmentRate: 0.75, note: '' },
            blindSpots: [],
          },
          clinicalAccess: false,
        })
      }
      if (url === '/api/platform/tenants') {
        if (server.tenantsGate) await server.tenantsGate
        return j({
          tenants: server.clinics.map((c, i) => ({
            id: c.tenantId,
            name: c.name,
            timezone: 'America/Sao_Paulo',
            status: c.tenantStatus,
            createdAt: 1,
            updatedAt: 1,
            suspendedAt: null,
            pendingDeletionAt: null,
            ownerCount: c.tenantId === 'jardim' ? 0 : 1,
            memberCount: i,
            whatsapp: c.whatsapp,
            lastInboundAt: c.tenantId === 'lume' ? NOW - 12 * MIN : null,
            lastAuditAt: c.tenantId === 'lume' || c.tenantId === 'vila' ? NOW - 3 * 24 * 60 * MIN : null,
          })),
        })
      }
      if (/^\/api\/platform\/tenants\/[^/]+\/whatsapp-templates\/sync$/.test(url) && method === 'POST') {
        const r = server.syncResult
        if (!r) return j({ error: 'boom' }, 503)
        if ('status' in r) return j({ error: r.error }, r.status)
        return j({ ...r, clinicalAccess: false })
      }
      if (/^\/api\/platform\/tenants\/[^/]+\/whatsapp-templates$/.test(url)) {
        return server.templates ? j({ templates: server.templates, clinicalAccess: false }) : j({ error: 'boom' }, 503)
      }
      const hm = /^\/api\/platform\/tenants\/([^/]+)\/health(\/refresh)?$/.exec(url)
      if (hm) {
        const id = decodeURIComponent(hm[1]!)
        const c = server.clinics.find((x) => x.tenantId === id)
        if (!c) return j({ error: 'tenant_not_found' }, 404)
        if (hm[2]) {
          const r = server.refreshResult
          if (r && 'status' in r) return j({ error: r.error }, r.status)
          if (r) Object.assign(c, r)
        }
        return j({ health: c, refreshIntervalMs: 600_000 })
      }
      const dm = /^\/api\/platform\/tenants\/([^/]+)$/.exec(url)
      if (dm) {
        const c = server.clinics.find((x) => x.tenantId === decodeURIComponent(dm[1]!))
        if (!c) return j({ error: 'tenant_not_found' }, 404)
        return j({
          tenant: { id: c.tenantId, name: c.name, timezone: 'America/Sao_Paulo', status: c.tenantStatus, createdAt: 1, updatedAt: 1, suspendedAt: null, pendingDeletionAt: null },
          members: [],
          owners: [],
          integration: {
            whatsapp: { status: c.whatsapp.status, note: `nota ${c.whatsapp.status}` },
            pix: { status: 'not_configured', note: 'x' },
          },
          deletionCommand: null,
          invitations: [],
          clinicalAccess: false,
        })
      }
      return j({ error: 'not_found' }, 404)
    }),
  )
  return server
}

async function open(path: string) {
  window.history.replaceState(null, '', path)
  return render(<AdminApp />)
}

async function checkA11y(container: HTMLElement) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

const rowOf = (table: HTMLElement, text: string) =>
  within(table).getAllByRole('row').find((r) => r.textContent?.includes(text))!

describe('Platform Admin — saúde (#833, DEC-193)', () => {
  beforeEach(() => {
    sessionStorage.clear()
    writeSynthUserId('user_synth_superadmin')
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  describe('PA-06 saúde global', () => {
    it('tabela com situação, WhatsApp e contagens; «—» onde não há dados', async () => {
      mount(seed())
      const { container } = await open('/admin/saude')
      const table = await screen.findByRole('table')
      const lume = rowOf(table, 'Espaço Lume')
      expect(within(lume).getByText('Crítico')).toBeTruthy()
      expect(within(lume).getByText('Erro')).toBeTruthy()
      expect(within(lume).getByText('v41')).toBeTruthy()
      expect(within(rowOf(table, 'Studio Vila Nova')).getByText('Atenção')).toBeTruthy()
      const jardim = rowOf(table, 'Clínica Jardim Sul')
      expect(within(jardim).getByText('Sem dados')).toBeTruthy()
      expect(within(jardim).getByText('nunca lida')).toBeTruthy()
      expect(within(jardim).getAllByText('—').length).toBeGreaterThanOrEqual(5)
      expect(within(rowOf(table, 'Pele Nova')).getByText('sem resposta')).toBeTruthy()
      const bem = rowOf(table, 'Bem Estar Centro')
      expect(within(bem).getByText('Inativa')).toBeTruthy()
      expect(within(bem).getByText('suspensa')).toBeTruthy()
      await checkA11y(container)
    })

    it('cartões somam crítico, atenção, jobs de IA e sem resposta só das clínicas ativas', async () => {
      mount(seed())
      await open('/admin/saude')
      await screen.findByRole('table')
      const stat = (label: string) => screen.getByText(label, { selector: '.admin-stat span' }).previousElementSibling!.textContent
      expect(stat('Crítico')).toBe('1')
      expect(stat('Atenção')).toBe('2')
      expect(stat('Jobs de IA na fila (todas)')).toBe('3')
      expect(stat('Clínicas sem resposta')).toBe('1')
    })

    it('o nome da clínica leva à aba Saúde dela', async () => {
      mount(seed())
      const user = userEvent.setup()
      await open('/admin/saude')
      const link = await screen.findByRole('link', { name: 'Espaço Lume' })
      expect(link.getAttribute('href')).toBe('/admin/clinicas/lume/saude')
      await user.click(link)
      expect(window.location.pathname).toBe('/admin/clinicas/lume/saude')
    })

    it('resumo parado há mais de 20 minutos avisa; resumo recente não; sem resumo diz que ainda não correu', async () => {
      mount(seed(), NOW - 45 * MIN)
      await open('/admin/saude')
      expect(await screen.findByText(/mais de 20 minutos/)).toBeTruthy()
      cleanup()
      mount(seed(), NOW - 2 * MIN)
      await open('/admin/saude')
      await screen.findByRole('table')
      expect(screen.queryByText(/mais de 20 minutos/)).toBeNull()
      cleanup()
      mount(seed().map((c) => ({ ...c, readAt: null, lastOkAt: null, counts: null, situation: 'no_data' as const })), null)
      await open('/admin/saude')
      expect(await screen.findByText(/ainda não correu/)).toBeTruthy()
    })

    it('sem clínicas mostra a frase vazia; erro permite tentar de novo', async () => {
      const server = mount([])
      await open('/admin/saude')
      expect(await screen.findByText('Ainda não há clínicas')).toBeTruthy()
      cleanup()
      const s2 = mount(seed())
      s2.overviewFails = 1
      const user = userEvent.setup()
      await open('/admin/saude')
      expect(await screen.findByText('Não foi possível carregar a saúde')).toBeTruthy()
      await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))
      expect(await screen.findByRole('table')).toBeTruthy()
      expect(server.requests.length).toBeGreaterThan(0)
    })

    it('«Recarregar» relê o resumo (só o D1, nunca uma leitura ao DO)', async () => {
      const server = mount(seed())
      const user = userEvent.setup()
      await open('/admin/saude')
      await screen.findByRole('table')
      const before = server.requests.filter((r) => r.url === '/api/platform/health').length
      await user.click(screen.getByRole('button', { name: 'Recarregar' }))
      await waitFor(() => expect(server.requests.filter((r) => r.url === '/api/platform/health').length).toBeGreaterThan(before))
      expect(server.requests.some((r) => r.url.endsWith('/health/refresh'))).toBe(false)
    })
  })

  describe('PA-01 visão geral', () => {
    it('fila «Precisa de ação» por gravidade, clínicas por estado com filtro e links', async () => {
      mount(seed())
      const user = userEvent.setup()
      const { container } = await open('/admin')
      const queue = (await screen.findByRole('heading', { name: 'Precisa de ação' })).closest('section')!
      const items = within(queue).getAllByRole('listitem')
      // Crítico primeiro; depois a clínica sem owner; depois as em atenção, por nome. Suspensa e sem resposta ficam fora.
      expect(items.map((i) => within(i).getAllByRole('link')[0]!.textContent)).toEqual([
        'Espaço Lume',
        'Clínica Jardim Sul',
        'Clínica Aurora',
        'Studio Vila Nova',
      ])
      expect(items[0]!.textContent).toContain('WhatsApp interrompido pela Meta')
      expect(items[1]!.textContent).toContain('Clínica sem owner ativa')
      expect(items[2]!.textContent).toContain('4 job(s) de IA falhado(s) na última hora')
      expect(items[3]!.textContent).toContain('Envios com estado incerto (5)')
      expect(within(queue).queryByText('Bem Estar Centro')).toBeNull()
      expect(within(queue).queryByText('Pele Nova')).toBeNull()
      expect(screen.getByText(/4 coisas pedem ação/)).toBeTruthy()

      // Filtro por tipo: só saúde.
      await user.click(within(queue).getByRole('button', { name: 'Saúde 3' }))
      expect(within(queue).getAllByRole('listitem')).toHaveLength(3)
      await user.click(within(queue).getByRole('button', { name: 'Suporte 0' }))
      expect(within(queue).getByText('Nada deste tipo pede ação agora.')).toBeTruthy()

      const states = (await screen.findByRole('heading', { name: 'Clínicas' })).closest('section')!
      const count = (label: string) => within(states).getByText(label).nextElementSibling!.textContent
      expect(count('Ativa')).toBe('4')
      expect(count('Em configuração')).toBe('1')
      expect(count('Suspensa')).toBe('1')
      expect(screen.getByText('Ainda não há atividade registrada.')).toBeTruthy()
      await checkA11y(container)

      await user.click(within(states).getByRole('link', { name: /Suspensa/ }))
      expect(window.location.pathname).toBe('/admin/clinicas')
      expect(window.location.search).toBe('?estado=suspended')
      expect(await screen.findByRole('button', { name: 'Suspensas 1', pressed: true })).toBeTruthy()
    })

    it('a ação de um item crítico leva à aba Saúde da clínica', async () => {
      mount(seed())
      const user = userEvent.setup()
      await open('/admin')
      await user.click(await screen.findByRole('link', { name: 'Ver saúde · Espaço Lume' }))
      expect(window.location.pathname).toBe('/admin/clinicas/lume/saude')
    })

    it('menu: contadores da mesma fila em Visão geral e Saúde; Qualidade IA com os números de 7 dias (DEC-247)', async () => {
      const server = mount(seed())
      await open('/admin')
      const nav = await screen.findByRole('navigation', { name: 'Platform Admin' })
      expect(await within(nav).findByRole('link', { name: 'Visão geral, 4 pedem ação' })).toBeTruthy()
      expect(within(nav).getByRole('link', { name: 'Saúde, 3 pedem ação' })).toBeTruthy()
      // Sem suporte em aberto, sem número; Clínicas nunca tem contador.
      expect(within(nav).getByRole('link', { name: 'Suporte' })).toBeTruthy()
      expect(within(nav).getByRole('link', { name: 'Clínicas' })).toBeTruthy()
      // O menu pede o suporte sem nomes (sem Clerk).
      expect(server.requests.some((r) => r.url === '/api/platform/support?people=0')).toBe(true)

      const quality = (await screen.findByRole('heading', { name: 'Qualidade IA' })).closest('section')!
      await waitFor(() => expect(within(quality).getByText('65 %')).toBeTruthy())
      expect(within(quality).getByText('48')).toBeTruthy()
      expect(within(quality).getByText('13 %')).toBeTruthy()
      expect(within(quality).getByRole('link', { name: 'Abrir Qualidade IA' }).getAttribute('href')).toBe('/admin/qualidade-ia')
      expect(server.requests.some((r) => r.url === '/api/platform/quality/metrics?sinceHours=168')).toBe(true)
    })

    it('sem nada a fazer diz isso em vez de uma lista vazia', async () => {
      mount([clinic({ tenantId: 'a', name: 'Só Normal' })])
      await open('/admin')
      expect(await screen.findByText(/Nada pede ação agora/)).toBeTruthy()
      expect(screen.queryByRole('table')).toBeNull()
    })
  })

  describe('saúde na lista (PA-02) e no detalhe (PA-04), revisto 09/12/2026', () => {
    it('a lista mostra a saúde, põe quem tem problemas primeiro e filtra «Com problemas»', async () => {
      mount(seed())
      const user = userEvent.setup()
      const { container } = await open('/admin/clinicas')
      const table = await screen.findByRole('table')
      await waitFor(() => expect(within(rowOf(table, 'Espaço Lume')).getByText('Crítico')).toBeTruthy())
      const names = () => within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('link')[0]!.textContent)
      expect(names().slice(0, 3)).toEqual(['Espaço Lume', 'Clínica Aurora', 'Studio Vila Nova'])
      expect(within(rowOf(table, 'Espaço Lume')).getByText('WhatsApp interrompido pela Meta')).toBeTruthy()
      expect(within(rowOf(table, 'Studio Vila Nova')).getByText('Atenção')).toBeTruthy()
      expect(screen.getByText(/3 com problemas de saúde/)).toBeTruthy()
      await checkA11y(container)

      await user.click(screen.getByRole('button', { name: 'Com problemas 3' }))
      expect(within(screen.getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(3)
      expect(window.location.search).toBe('?estado=problems')
    })

    it('«Última atividade»: o mais recente entre mensagem recebida e auditoria; «Sem atividade» sem nenhum (DEC-247)', async () => {
      mount(seed())
      await open('/admin/clinicas')
      const table = await screen.findByRole('table')
      expect(within(table).getByRole('columnheader', { name: 'Última atividade' })).toBeTruthy()
      const lume = rowOf(table, 'Espaço Lume')
      expect(within(lume).getByText('há 12 min')).toBeTruthy()
      expect(within(lume).getByText('mensagem recebida')).toBeTruthy()
      const vila = rowOf(table, 'Studio Vila Nova')
      expect(within(vila).getByText('há 3 dias')).toBeTruthy()
      expect(within(vila).getByText('evento na auditoria')).toBeTruthy()
      expect(within(rowOf(table, 'Clínica Aurora')).getByText('Sem atividade')).toBeTruthy()
    })

    it('nome da owner sob a clínica: nome, senão e-mail, senão id; «+N» com mais de uma (DEC-247)', async () => {
      mount(seed())
      await open('/admin/clinicas')
      const table = await screen.findByRole('table')
      expect(await within(rowOf(table, 'Espaço Lume')).findByText('Ana Souza +1')).toBeTruthy()
      expect(within(rowOf(table, 'Studio Vila Nova')).getByText('u_caio')).toBeTruthy()
      // Sem owner ativa (Jardim): nada sob o nome.
      expect(rowOf(table, 'Clínica Jardim Sul').querySelector('.admin-owner-line')).toBeNull()
    })

    it('a busca também encontra pelo id', async () => {
      mount(seed())
      const user = userEvent.setup()
      await open('/admin/clinicas')
      await user.type(await screen.findByRole('searchbox', { name: 'Buscar por nome ou id' }), 'vila')
      const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
      expect(rows).toHaveLength(1)
      expect(rows[0]!.textContent).toContain('Studio Vila Nova')
    })

    it('o detalhe mostra o alerta de saúde em todas as abas e um ponto na aba Saúde', async () => {
      mount(seed())
      const user = userEvent.setup()
      await open('/admin/clinicas/lume/membros')
      const alert = await screen.findByText(/WhatsApp interrompido pela Meta/)
      expect(alert.closest('[role="status"]')!.textContent).toContain('Crítico')
      expect(screen.getByText('Saúde: crítico')).toBeTruthy()
      const tabs = screen.getByRole('navigation', { name: 'Seções da clínica' })
      const tab = within(tabs).getByRole('link', { name: /Saúde/ })
      expect(within(tab).getByRole('img', { name: 'com alerta' })).toBeTruthy()
      await user.click(screen.getByRole('link', { name: 'Ver na aba Saúde' }))
      expect(window.location.pathname).toBe('/admin/clinicas/lume/saude')
      expect(screen.queryByRole('link', { name: 'Ver na aba Saúde' })).toBeNull()
    })

    it('clínica sem problemas não mostra alerta nem ponto', async () => {
      mount([clinic({ tenantId: 'a', name: 'Só Normal' })])
      await open('/admin/clinicas/a')
      expect(await screen.findByRole('heading', { level: 1, name: 'Só Normal' })).toBeTruthy()
      const tabs = screen.getByRole('navigation', { name: 'Seções da clínica' })
      await waitFor(() => expect(within(tabs).getByRole('link', { name: 'Saúde' })).toBeTruthy())
      expect(screen.queryByRole('img', { name: 'com alerta' })).toBeNull()
      expect(screen.queryByText('Ver na aba Saúde')).toBeNull()
    })
  })

  describe('ir para clínica (⌘K)', () => {
    it('Ctrl+K abre a busca; Enter abre a primeira clínica encontrada', async () => {
      mount(seed())
      const user = userEvent.setup()
      await open('/admin')
      await screen.findByRole('heading', { name: 'Precisa de ação' })
      await user.keyboard('{Control>}k{/Control}')
      const dialog = await screen.findByRole('dialog', { name: 'Ir para clínica' })
      const input = within(dialog).getByRole('searchbox', { name: 'Nome ou id da clínica' })
      await within(dialog).findByText('Espaço Lume')
      await user.type(input, 'aurora{Enter}')
      expect(window.location.pathname).toBe('/admin/clinicas/aurora')
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ir para clínica' })).toBeNull())
    })

    it('Enter carregado antes de a lista chegar abre a primeira clínica quando ela chega', async () => {
      const server = mount(seed())
      const user = userEvent.setup()
      await open('/admin')
      await screen.findByRole('heading', { name: 'Precisa de ação' })
      let release!: () => void
      server.tenantsGate = new Promise((r) => (release = r))
      await user.keyboard('{Control>}k{/Control}')
      const dialog = await screen.findByRole('dialog', { name: 'Ir para clínica' })
      expect(within(dialog).getByText('Carregando…')).toBeTruthy()
      await user.type(within(dialog).getByRole('searchbox', { name: 'Nome ou id da clínica' }), 'aurora{Enter}')
      expect(window.location.pathname).toBe('/admin')
      release()
      await waitFor(() => expect(window.location.pathname).toBe('/admin/clinicas/aurora'))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ir para clínica' })).toBeNull())
    })

    it('sem resultado diz isso', async () => {
      mount(seed())
      const user = userEvent.setup()
      await open('/admin')
      await user.click(await screen.findByRole('button', { name: /Ir para clínica/ }))
      const dialog = await screen.findByRole('dialog', { name: 'Ir para clínica' })
      await within(dialog).findByText('Espaço Lume')
      await user.type(within(dialog).getByRole('searchbox'), 'zzz')
      expect(within(dialog).getByText('Nenhuma clínica com esse nome ou id.')).toBeTruthy()
    })
  })

  describe('PA-09 aba Saúde da clínica', () => {
    it('alertas com valor e limiar, cartões Envios, WhatsApp, IA, Volume e Dados; sem telefone', async () => {
      mount(seed())
      const { container } = await open('/admin/clinicas/vila/saude')
      const alerts = await screen.findByRole('region', { name: 'Alertas desta clínica' })
      expect(within(alerts).getByText('Envios com estado incerto')).toBeTruthy()
      expect(within(alerts).getByText('≥ 5')).toBeTruthy()
      expect(screen.getByRole('region', { name: 'Envios' })).toBeTruthy()
      expect(screen.getByRole('region', { name: 'IA' }).textContent).toContain('1')
      expect(screen.getByText(/nota connected/)).toBeTruthy()
      expect(screen.getByText(/Sem número de telefone nesta tela/)).toBeTruthy()
      // Volume (Q-PA-04): só números, nenhum conteúdo.
      const volume = within(screen.getByRole('region', { name: 'Volume' }))
      expect(volume.getByText('Contatos').nextSibling?.textContent).toBe('120')
      expect(volume.getByText('Mensagens').nextSibling?.textContent).toBe('3400')
      expect(volume.getByText('Marcações').nextSibling?.textContent).toBe('58')
      expect(volume.getByText('Anexos').nextSibling?.textContent).toBe('9')
      expect(volume.getByText(/nenhum conteúdo é lido/)).toBeTruthy()
      await checkA11y(container)
    })

    it('modelos do WhatsApp: estado e motivo da Meta para rejeição, pausa e criação recusada (DEC-311)', async () => {
      const server = mount(seed())
      server.templates = [
        template({ name: 'tredane_confirmacao_presenca', status: 'rejected', rejectedReason: 'INVALID_FORMAT' }),
        template({ name: 'tredane_remarcar_horario', status: 'paused', rejectedReason: null }),
        template({
          name: 'tredane_horario_alterado',
          status: 'pending',
          metaPresent: false,
          createError: 'meta_template_create_http_400_2388024',
        }),
        template({ name: 'tredane_falar_sobre_horario', status: 'pending' }),
        template({ name: 'tredane_cancelamento_clinica' }),
        template({ name: 'tredane_retomada_contato', status: 'pending', metaPresent: false, submitToMeta: false }),
        template({
          name: 'tredane_confirmacao_horario',
          version: 2,
          metaName: 'tredane_confirmacao_horario_v2',
          sendVersion: 1,
          latestStatus: 'rejected',
          rejectedReason: 'PROMOTIONAL',
        }),
      ]
      const { container } = await open('/admin/clinicas/vila/saude')
      const card = within(await screen.findByRole('region', { name: 'Modelos do WhatsApp' }))
      await card.findByRole('table')
      const row = (label: RegExp) => within(card.getByRole('rowheader', { name: label }).closest('tr')!)
      expect(row(/Confirmação de presença/).getByText('Rejeitado')).toBeTruthy()
      expect(row(/Confirmação de presença/).getByText(/Formato inválido/)).toBeTruthy()
      expect(row(/Confirmação de presença/).getByText('INVALID_FORMAT')).toBeTruthy()
      expect(row(/precisamos remarcar/).getByText('Pausado')).toBeTruthy()
      expect(row(/precisamos remarcar/).getByText(/A Meta não deu motivo/)).toBeTruthy()
      expect(row(/o horário mudou/).getByText('Criação recusada')).toBeTruthy()
      expect(row(/o horário mudou/).getByText(/HTTP 400, código 2388024/)).toBeTruthy()
      expect(row(/precisamos falar/).getByText('Em análise na Meta')).toBeTruthy()
      expect(row(/a clínica cancelou/).getByText('Aprovado')).toBeTruthy()
      expect(row(/Retomada/).getByText('Fora da submissão')).toBeTruthy()
      // DEC-311: a v2 foi recusada e continua a sair a v1 aprovada.
      expect(row(/Confirmação de horário/).getByText('Aprovado (sai a v1)')).toBeTruthy()
      expect(row(/Confirmação de horário/).getByText('tredane_confirmacao_horario_v2')).toBeTruthy()
      expect(row(/Confirmação de horário/).getByText(/A v2 não sai: lido como promocional/)).toBeTruthy()
      expect(row(/Confirmação de horário/).getByText('PROMOTIONAL')).toBeTruthy()
      expect(card.getByText(/corrige-se no catálogo com uma versão nova/)).toBeTruthy()
      expect(server.requests.map((r) => r.url)).toContain('/api/platform/tenants/vila/whatsapp-templates')
      await checkA11y(container)
    })

    it('modelos do WhatsApp: falha na leitura deixa tentar de novo; sem WhatsApp ligado não há cartão', async () => {
      const server = mount(seed())
      server.templates = null
      const user = userEvent.setup()
      await open('/admin/clinicas/vila/saude')
      const card = within(await screen.findByRole('region', { name: 'Modelos do WhatsApp' }))
      expect(await card.findByText('Não foi possível ler os modelos desta clínica.')).toBeTruthy()
      server.templates = [template({ name: 'tredane_confirmacao_presenca' })]
      await user.click(card.getByRole('button', { name: 'Tentar de novo' }))
      expect(await card.findByText('Aprovado')).toBeTruthy()
      cleanup()

      // Espaço Lume tem o WhatsApp em erro (há conta); suspensa ou sem ligação não lê.
      mount(seed().map((c) => (c.tenantId === 'aurora' ? { ...c, whatsapp: { status: 'not_connected' as const } } : c)))
      await open('/admin/clinicas/aurora/saude')
      await screen.findByRole('region', { name: 'IA' })
      expect(screen.queryByRole('region', { name: 'Modelos do WhatsApp' })).toBeNull()
    })

    it('modelos do WhatsApp: «Sincronizar agora» corre a sincronização, mostra as contagens e os estados relidos', async () => {
      const server = mount(seed())
      server.templates = [template({ name: 'tredane_confirmacao_presenca', status: 'pending' })]
      server.syncResult = {
        result: { status: 'synced', templates: 7, created: 2, createFailed: 1 },
        templates: [template({ name: 'tredane_confirmacao_presenca' })],
      }
      const user = userEvent.setup()
      const { container } = await open('/admin/clinicas/vila/saude')
      const card = within(await screen.findByRole('region', { name: 'Modelos do WhatsApp' }))
      expect(await card.findByText('Em análise na Meta')).toBeTruthy()
      await user.click(card.getByRole('button', { name: 'Sincronizar agora' }))
      expect(await card.findByText('Sincronizado com a Meta: 7 modelos lidos, 2 criados, 1 com criação recusada.')).toBeTruthy()
      expect(card.getByText('Aprovado')).toBeTruthy()
      expect(server.requests.filter((r) => r.method === 'POST').map((r) => r.url)).toEqual([
        '/api/platform/tenants/vila/whatsapp-templates/sync',
      ])
      await checkA11y(container)

      server.syncResult = { result: { status: 'skipped', reason: 'synthetic' }, templates: [template({ name: 'tredane_confirmacao_presenca' })] }
      await user.click(card.getByRole('button', { name: 'Sincronizar agora' }))
      expect(await card.findByText(/modo sintético/)).toBeTruthy()

      server.syncResult = { status: 403, error: 'tenant_not_active' }
      await user.click(card.getByRole('button', { name: 'Sincronizar agora' }))
      expect(await card.findByRole('alert')).toBeTruthy()
      expect(card.getByText('Aprovado')).toBeTruthy()
    })

    it('«Atualizar» pede a leitura desta clínica e mostra o resultado', async () => {
      const server = mount(seed())
      server.refreshResult = clinic({ tenantId: 'aurora', name: 'Clínica Aurora', situation: 'normal', counts: counts({ llmJobsOpen: 9 }) })
      const user = userEvent.setup()
      await open('/admin/clinicas/aurora/saude')
      await screen.findByRole('region', { name: 'IA' })
      expect(within(screen.getByRole('region', { name: 'IA' })).getByText('4')).toBeTruthy()
      await user.click(screen.getByRole('button', { name: 'Atualizar' }))
      await waitFor(() => expect(within(screen.getByRole('region', { name: 'IA' })).getByText('9')).toBeTruthy())
      expect(server.requests.filter((r) => r.method === 'POST').map((r) => r.url)).toEqual([
        '/api/platform/tenants/aurora/health/refresh',
      ])
    })

    it('«Atualizar» com erro mostra a frase e mantém os números', async () => {
      const server = mount(seed())
      server.refreshResult = { status: 403, error: 'tenant_not_active' }
      const user = userEvent.setup()
      await open('/admin/clinicas/aurora/saude')
      await screen.findByRole('region', { name: 'IA' })
      await user.click(screen.getByRole('button', { name: 'Atualizar' }))
      expect(await screen.findByText('A clínica não está ativa: não há leituras novas.')).toBeTruthy()
      expect(within(screen.getByRole('region', { name: 'IA' })).getByText('4')).toBeTruthy()
    })

    it('clínica suspensa: sem «Atualizar», avisa que os números são da última leitura', async () => {
      mount(seed())
      await open('/admin/clinicas/bem/saude')
      expect(await screen.findByText(/não há leituras novas/)).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Atualizar' })).toBeNull()
      expect(screen.getByRole('region', { name: 'Envios' })).toBeTruthy()
    })

    it('Durable Object sem resposta: com leitura boa avisa e mantém os números; sem nenhuma, diz que não há leitura', async () => {
      mount([
        clinic({ tenantId: 'a', name: 'Com Histórico', stale: true, counts: counts({ pendingOutbox: 4 }) }),
        clinic({ tenantId: 'b', name: 'Sem Histórico', stale: true, situation: 'no_data', counts: null, lastOkAt: null }),
      ])
      await open('/admin/clinicas/a/saude')
      expect(await screen.findByText(/última leitura boa/)).toBeTruthy()
      expect(screen.getByRole('region', { name: 'Envios' })).toBeTruthy()
      cleanup()
      mount([clinic({ tenantId: 'b', name: 'Sem Histórico', stale: true, situation: 'no_data', counts: null, lastOkAt: null })])
      await open('/admin/clinicas/b/saude')
      expect(await screen.findByText(/ainda não há nenhuma leitura boa/)).toBeTruthy()
      expect(screen.getByText(/Sem números ainda/)).toBeTruthy()
      expect(screen.queryByRole('region', { name: 'Envios' })).toBeNull()
    })
  })
})
