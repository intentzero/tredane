import { describe, expect, it } from 'vitest'
import {
  areaNavLabel,
  areaTitle,
  fallbackPanelRoute,
  panelHref,
  resolvePanelRoute,
  resolveRootRedirect,
} from './routes'

describe('panel routes (#22)', () => {
  it('resolve painel entrar / cadastro / clinicas / aceite de convite / áreas', () => {
    expect(resolvePanelRoute('/entrar')).toEqual({ kind: 'entrar' })
    expect(resolvePanelRoute('/entrar/factor-one')).toEqual({ kind: 'entrar' })
    expect(resolvePanelRoute('/cadastro')).toEqual({ kind: 'cadastro' })
    expect(resolvePanelRoute('/cadastro/verify-email-address')).toEqual({
      kind: 'cadastro',
    })
    expect(panelHref({ kind: 'cadastro' })).toBe('/cadastro')
    expect(resolvePanelRoute('/clinicas')).toEqual({ kind: 'clinicas' })
    expect(resolvePanelRoute('/invite/accept')).toEqual({ kind: 'invite-accept' })
    expect(resolvePanelRoute('/invite/accept', '?token=secret')).toEqual({
      kind: 'invite-accept',
    })
    expect(panelHref({ kind: 'invite-accept' })).toBe('/invite/accept')
    // Token nunca entra no href tipado da rota.
    expect(panelHref({ kind: 'invite-accept' })).not.toMatch(/token/i)
    // Link do e-mail de suporte (#897): abre o pedido na Equipe da clínica certa.
    expect(resolvePanelRoute('/t/clinic-demo-a/support-requests/sar_1')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'equipe',
      entityId: 'sar_1',
    })
    expect(resolvePanelRoute('/t/clinic-demo-a/support-requests')).toBeNull()
    expect(resolvePanelRoute('/t/clinic-demo-a/outra/sar_1')).toBeNull()
    expect(resolvePanelRoute('/c/clinic-demo-a/conversas')).toEqual({
      kind: 'area',
      area: 'conversas',
      tenantId: 'clinic-demo-a',
      section: 'lista',
      conversationId: undefined,
      contactId: undefined,
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/acompanhamento')).toEqual({
      kind: 'area',
      area: 'acompanhamento',
      tenantId: 'clinic-demo-a',
      section: 'quadro',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/acompanhamento/opp_1')).toEqual({
      kind: 'area',
      area: 'acompanhamento',
      tenantId: 'clinic-demo-a',
      section: 'detalhe',
      opportunityId: 'opp_1',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/agenda')).toEqual({
      kind: 'area',
      area: 'agenda',
      tenantId: 'clinic-demo-a',
      section: 'dia',
      date: undefined,
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/agenda/agendar')).toEqual({
      kind: 'area',
      area: 'agenda',
      tenantId: 'clinic-demo-a',
      section: 'agendar',
      date: undefined,
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/agenda/semana')).toEqual({
      kind: 'area',
      area: 'agenda',
      tenantId: 'clinic-demo-a',
      section: 'semana',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/agenda/compromisso/apt_1')).toEqual({
      kind: 'area',
      area: 'agenda',
      tenantId: 'clinic-demo-a',
      section: 'compromisso',
      appointmentId: 'apt_1',
      date: undefined,
    })
    expect(
      resolvePanelRoute('/c/clinic-demo-a/agenda/compromisso/apt_1', '?date=2026-11-02'),
    ).toEqual({
      kind: 'area',
      area: 'agenda',
      tenantId: 'clinic-demo-a',
      section: 'compromisso',
      appointmentId: 'apt_1',
      date: '2026-11-02',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/agenda', '?date=2026-11-02')).toEqual({
      kind: 'area',
      area: 'agenda',
      tenantId: 'clinic-demo-a',
      section: 'dia',
      date: '2026-11-02',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/avisos')).toEqual({
      kind: 'area',
      area: 'avisos',
      tenantId: 'clinic-demo-a',
    })
    expect(resolvePanelRoute('/')).toBeNull()
    expect(resolvePanelRoute('/prova')).toBeNull()
  })

  it('href avisos PWA (#42)', () => {
    expect(
      panelHref({ kind: 'area', area: 'avisos', tenantId: 'clinic-demo-a' }),
    ).toBe('/c/clinic-demo-a/avisos')
  })

  it('href agenda / agendar / semana / compromisso (#35/#36)', () => {
    expect(
      panelHref({
        kind: 'area',
        area: 'agenda',
        tenantId: 'clinic-demo-a',
        section: 'dia',
      }),
    ).toBe('/c/clinic-demo-a/agenda')
    expect(
      panelHref({
        kind: 'area',
        area: 'agenda',
        tenantId: 'clinic-demo-a',
        section: 'dia',
        date: '2026-11-02',
      }),
    ).toBe('/c/clinic-demo-a/agenda?date=2026-11-02')
    expect(
      panelHref({
        kind: 'area',
        area: 'agenda',
        tenantId: 'clinic-demo-a',
        section: 'agendar',
      }),
    ).toBe('/c/clinic-demo-a/agenda/agendar')
    expect(
      panelHref({
        kind: 'area',
        area: 'agenda',
        tenantId: 'clinic-demo-a',
        section: 'semana',
      }),
    ).toBe('/c/clinic-demo-a/agenda/semana')
    expect(
      panelHref({
        kind: 'area',
        area: 'agenda',
        tenantId: 'clinic-demo-a',
        section: 'compromisso',
        appointmentId: 'apt_1',
      }),
    ).toBe('/c/clinic-demo-a/agenda/compromisso/apt_1')
    expect(
      panelHref({
        kind: 'area',
        area: 'agenda',
        tenantId: 'clinic-demo-a',
        section: 'compromisso',
        appointmentId: 'apt_1',
        date: '2026-11-02',
      }),
    ).toBe('/c/clinic-demo-a/agenda/compromisso/apt_1?date=2026-11-02')
  })

  it('o Agendar aberto a partir da Semana guarda a origem (`?from=semana`)', () => {
    expect(
      resolvePanelRoute('/c/clinic-demo-a/agenda/agendar', '?date=2026-12-18&time=10:00&from=semana'),
    ).toMatchObject({ section: 'agendar', date: '2026-12-18', time: '10:00', fromWeek: true })
    expect(
      panelHref({ kind: 'area', area: 'agenda', tenantId: 'clinic-demo-a', section: 'agendar', date: '2026-12-18', fromWeek: true }),
    ).toBe('/c/clinic-demo-a/agenda/agendar?date=2026-12-18&from=semana')
  })

  it('o compromisso aberto a partir da Semana guarda a origem (`?from=semana`) e volta à Semana', () => {
    expect(
      resolvePanelRoute('/c/clinic-demo-a/agenda/compromisso/apt_1', '?date=2026-11-02&from=semana'),
    ).toMatchObject({ section: 'compromisso', appointmentId: 'apt_1', date: '2026-11-02', fromWeek: true })
    expect(resolvePanelRoute('/c/clinic-demo-a/agenda/compromisso/apt_1', '?date=2026-11-02')).not.toHaveProperty('fromWeek', true)
    expect(
      panelHref({
        kind: 'area',
        area: 'agenda',
        tenantId: 'clinic-demo-a',
        section: 'compromisso',
        appointmentId: 'apt_1',
        date: '2026-11-02',
        fromWeek: true,
      }),
    ).toBe('/c/clinic-demo-a/agenda/compromisso/apt_1?date=2026-11-02&from=semana')
  })

  it('rótulo curto Acompanhar e título Acompanhamento (DEC-045)', () => {
    expect(areaNavLabel('acompanhamento')).toBe('Acompanhar')
    expect(areaTitle('acompanhamento')).toBe('Acompanhamento')
    expect(
      panelHref({
        kind: 'area',
        area: 'clinica',
        tenantId: 'clinic-demo-a',
        section: 'hub',
      }),
    ).toBe('/c/clinic-demo-a/clinica')
  })

  it('ficha do serviço em «Quem faz» com ?parte=quem (DEC-275(d))', () => {
    const route = {
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'servico',
      entityId: 'svc_1',
      part: 'quem',
    } as const
    expect(panelHref(route)).toBe('/c/clinic-demo-a/clinica/servicos/svc_1?parte=quem')
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/servicos/svc_1', '?parte=quem')).toEqual(
      route,
    )
    // Só vale na ficha do serviço; noutras telas o parâmetro é ignorado.
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/conferir', '?parte=quem')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'conferir',
      entityId: undefined,
    })
  })

  it('resolve Equipe (S1)', () => {
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/equipe')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'equipe',
    })
    expect(
      panelHref({
        kind: 'area',
        area: 'clinica',
        tenantId: 'clinic-demo-a',
        section: 'equipe',
      }),
    ).toBe('/c/clinic-demo-a/clinica/equipe')
  })

  it('resolve sub-rotas WhatsApp (#31)', () => {
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/whatsapp')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'whatsapp',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/whatsapp/trocar')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'whatsapp-trocar',
    })
    expect(
      panelHref({
        kind: 'area',
        area: 'clinica',
        tenantId: 'clinic-demo-a',
        section: 'whatsapp-desconectar',
      }),
    ).toBe('/c/clinic-demo-a/clinica/whatsapp/desconectar')
    for (const [path, section] of [
      ['assistente', 'assistente'],
      ['assistente/protecoes', 'assistente-protecoes'],
      ['conhecimento', 'conhecimento'],
    ] as const) {
      expect(resolvePanelRoute(`/c/clinic-demo-a/clinica/${path}`)).toEqual({
        kind: 'area',
        area: 'clinica',
        tenantId: 'clinic-demo-a',
        section,
      })
      expect(panelHref({ kind: 'area', area: 'clinica', tenantId: 'clinic-demo-a', section })).toBe(
        `/c/clinic-demo-a/clinica/${path}`,
      )
    }
    // Rota legada DEC-089: `/assistente/persona` cai no índice do assistente
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/assistente/persona')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'assistente',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/whatsapp/historico')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'whatsapp-historico',
    })
    expect(
      panelHref({
        kind: 'area',
        area: 'clinica',
        tenantId: 'clinic-demo-a',
        section: 'whatsapp-historico',
      }),
    ).toBe('/c/clinic-demo-a/clinica/whatsapp/historico')
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/whatsapp/dev-sync')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'whatsapp-dev-sync',
    })
    expect(
      panelHref({
        kind: 'area',
        area: 'clinica',
        tenantId: 'clinic-demo-a',
        section: 'whatsapp-dev-sync',
      }),
    ).toBe('/c/clinic-demo-a/clinica/whatsapp/dev-sync')
  })

  it('Clientes em «Concluídos» vai e volta pelo endereço (DEC-251)', () => {
    const route = {
      kind: 'area' as const,
      area: 'clientes' as const,
      tenantId: 'clinic-demo-a',
      section: 'lista' as const,
      filter: 'concluded' as const,
    }
    expect(panelHref(route)).toBe('/c/clinic-demo-a/clientes?filtro=concluidos')
    expect(resolvePanelRoute('/c/clinic-demo-a/clientes', '?filtro=concluidos')).toEqual(route)
    expect(resolvePanelRoute('/c/clinic-demo-a/clientes', '?filtro=outro')).toEqual({
      kind: 'area',
      area: 'clientes',
      tenantId: 'clinic-demo-a',
      section: 'lista',
    })
  })

  it('Conversas em «Minhas» vai e volta pelo endereço (DEC-271(a))', () => {
    const route = {
      kind: 'area' as const,
      area: 'conversas' as const,
      tenantId: 'clinic-demo-a',
      section: 'lista' as const,
      filter: 'mine' as const,
    }
    expect(panelHref(route)).toBe('/c/clinic-demo-a/conversas?filtro=minhas')
    expect(resolvePanelRoute('/c/clinic-demo-a/conversas', '?filtro=minhas')).toEqual(route)
    expect(resolvePanelRoute('/c/clinic-demo-a/conversas/c1', '?filtro=minhas')).toMatchObject({
      section: 'thread',
      conversationId: 'c1',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/conversas/c1', '?filtro=minhas')).not.toHaveProperty('filter')
  })

  it('resolve Clientes lista e ficha (Opção C)', () => {
    expect(resolvePanelRoute('/c/clinic-demo-a/clientes')).toEqual({
      kind: 'area',
      area: 'clientes',
      tenantId: 'clinic-demo-a',
      section: 'lista',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/clientes/ctc_1')).toEqual({
      kind: 'area',
      area: 'clientes',
      tenantId: 'clinic-demo-a',
      section: 'ficha',
      contactId: 'ctc_1',
    })
    expect(
      panelHref({
        kind: 'area',
        area: 'clientes',
        tenantId: 'clinic-demo-a',
        section: 'lista',
      }),
    ).toBe('/c/clinic-demo-a/clientes')
    expect(
      panelHref({
        kind: 'area',
        area: 'clientes',
        tenantId: 'clinic-demo-a',
        section: 'ficha',
        contactId: 'ctc_1',
      }),
    ).toBe('/c/clinic-demo-a/clientes/ctc_1')
    expect(areaTitle('clientes')).toBe('Clientes')
    expect(areaNavLabel('clientes')).toBe('Clientes')
  })

  it('resolve sub-rotas de conversas (#29)', () => {
    expect(resolvePanelRoute('/c/clinic-demo-a/conversas')).toEqual({
      kind: 'area',
      area: 'conversas',
      tenantId: 'clinic-demo-a',
      section: 'lista',
      conversationId: undefined,
      contactId: undefined,
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/conversas/cnv_1')).toEqual({
      kind: 'area',
      area: 'conversas',
      tenantId: 'clinic-demo-a',
      section: 'thread',
      conversationId: 'cnv_1',
      contactId: undefined,
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/conversas/cnv_1/contato')).toEqual({
      kind: 'area',
      area: 'conversas',
      tenantId: 'clinic-demo-a',
      section: 'contato',
      conversationId: 'cnv_1',
      contactId: undefined,
    })
    expect(
      panelHref({
        kind: 'area',
        area: 'conversas',
        tenantId: 'clinic-demo-a',
        section: 'thread',
        conversationId: 'cnv_1',
      }),
    ).toBe('/c/clinic-demo-a/conversas/cnv_1')
  })

  it('resolve sub-rotas de configuração da clínica (#28)', () => {
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'hub',
      entityId: undefined,
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/servicos/novo')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'servico',
      entityId: 'novo',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/recursos/profissional/pro_1')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'profissional',
      entityId: 'pro_1',
    })
    expect(resolvePanelRoute('/c/clinic-demo-a/clinica/horarios')).toEqual({
      kind: 'area',
      area: 'clinica',
      tenantId: 'clinic-demo-a',
      section: 'horarios',
      entityId: undefined,
    })
  })
})

describe('root redirect', () => {
  it('/ redireciona para /entrar; outras rotas não', () => {
    expect(resolveRootRedirect('/')).toBe('/entrar')
    expect(resolveRootRedirect('')).toBe('/entrar')
    expect(resolveRootRedirect('//')).toBe('/entrar')
    expect(resolveRootRedirect('/entrar')).toBeNull()
    expect(resolveRootRedirect('/clinicas')).toBeNull()
    expect(resolveRootRedirect('/prova')).toBeNull()
  })
})

describe('rota inválida: «Ir para o painel» volta à clínica do endereço', () => {
  it('endereço com clínica e área ou resto desconhecidos → Início dessa clínica', () => {
    for (const path of ['/c/tenant_a/nao-existe', '/c/tenant_a', '/t/tenant_a/outra']) {
      expect(resolvePanelRoute(path)).toBeNull()
      expect(fallbackPanelRoute(path, true)).toEqual({ kind: 'area', area: 'inicio', tenantId: 'tenant_a' })
    }
  })

  it('sem clínica no endereço → escolha da clínica; sem sessão → entrada', () => {
    expect(fallbackPanelRoute('/qualquer', true)).toEqual({ kind: 'clinicas' })
    expect(fallbackPanelRoute('/c/', true)).toEqual({ kind: 'clinicas' })
    expect(fallbackPanelRoute('/c/%E0%A4%A/x', true)).toEqual({ kind: 'clinicas' })
    expect(fallbackPanelRoute('/c/tenant_a/nao-existe', false)).toEqual({ kind: 'entrar' })
  })
})
