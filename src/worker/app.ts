import { createContactPhotoRoutes, type ContactPhotoRouteOptions } from '../contact-photo/routes'
import { WHATSAPP_CHANNEL_ID } from '../clinic/whatsapp/channel-id'
import { createClinicBrandRoutes, type ClinicBrandRouteOptions } from '../clinic-brand/routes'
import { createClientWebRoutes, type ClientWebRouteOptions } from '../clientweb/routes'
import { createPreferenceRoutes } from '../preferences/routes'
import { createClientWebShellRoutes, type ClientWebShellOptions } from '../clientweb/shell'
import { createClinicResetRoutes, type ClinicResetRouteOptions } from '../clinic-reset/routes'
import { stripInternalHeaders } from '../realtime/protocol'
import { createDemoSeedRoutes } from '../ops/demo-seed'
import { createLabMcpRoutes } from '../lab/routes'
import { isDeployedEnv, isHarnessPath } from '../security/env-gate'
import { Hono } from 'hono'
import { workerCaller } from '../clinic'
import {
  buildAuthServices,
  createAuthRoutes,
  createAuthServicesMiddleware,
  resolveAuthMode,
  type AuthDepsFactory,
  type AuthEnv,
  type AuthServices,
} from '../auth'
import {
  createRealtimeRoutes,
  type ClinicAccessInvalidator,
  type RealtimeRouteOptions,
} from '../realtime'
import {
  createPlatformRoutes,
  type PlatformRouteOptions,
} from '../platform'
import {
  createTeamRoutes,
  type TeamRouteOptions,
} from '../team'
import {
  createSupportRoutes,
  type SupportRouteOptions,
} from '../support'
import {
  createClinicConfigRoutes,
  type ClinicConfigRouteOptions,
} from '../clinic-config'
import {
  createSchedulingRoutes,
  type SchedulingRouteOptions,
} from '../scheduling'
import type { SchedulingGateway } from '../scheduling'
import {
  createInboxRoutes,
  type InboxRouteOptions,
} from '../inbox'
import {
  createPipelineRoutes,
  type PipelineRouteOptions,
} from '../pipeline'
import {
  createWhatsappRoutes,
  createWhatsappWebhookRoutes,
  type WhatsappRouteOptions,
  type WhatsappWebhookRouteOptions,
} from '../whatsapp'
import {
  createAttachmentRoutes,
  type AttachmentRouteOptions,
} from '../attachments'
import {
  createPixAccountRoutes,
  type PixAccountRouteOptions,
} from '../pix-account'
import {
  createPixWebhookRoutes,
  type PixWebhookRouteOptions,
} from '../pix/webhook-routes'
import {
  createPushRoutes,
  type PushRouteOptions,
} from '../push'
import {
  createRetentionRoutes,
  type RetentionRouteOptions,
} from '../retention'
import {
  createOpsRoutes,
  type OpsRouteOptions,
} from '../ops'
import { createReviewCentralMcpRoutes } from '../mcp/review-central'
import type { Clock } from '../db/clock'
import type { EmailTransport } from '../email'
import type { AdminDb } from '../db/admin/store'
import type { AsyncAdminDb } from '../db/admin/async-store'
import type { ClinicEventPublisher } from '../realtime'
import type { WorkerBindings } from './bindings'
import type { ClinicConfigGateway } from '../clinic-config'
import type { InboxGateway } from '../inbox'
import type { PipelineGateway } from '../pipeline'
import { createHomeRoutes, type HomeGateway } from '../home'

import { clinicDurableObjectName } from '../clinic/demo/do-name'
export type { WorkerBindings } from './bindings'

type AppEnv = {
  Bindings: WorkerBindings
  Variables: AuthEnv['Variables']
}

export type CreateAppOptions = {
  /** Injeta serviços de auth (testes). Por omissão usa buildAuthServices(env). */
  authServicesFactory?: (env: WorkerBindings) => AuthServices
  /** Invalidator D1→DO (testes de falha de notificação). */
  invalidatorFactory?: (env: WorkerBindings) => ClinicAccessInvalidator
  /** Emissor de bilhetes WS (testes sem DO). */
  wsTicketIssuerFactory?: RealtimeRouteOptions['ticketIssuerFactory']
  /** AdminDb sync para revoke / equipe em testes unitários. */
  syncAdminDbFactory?: (env: WorkerBindings) => AdminDb | null
  /** Base assíncrona do ciclo de sessões de suporte (#853); testes injetam `asyncFromSync`. */
  supportAsyncDbFactory?: (env: WorkerBindings) => AsyncAdminDb | null
  /** Relógio injetável (limites temporais de convite). */
  clockFactory?: () => Clock
  /** Transporte de e-mail (simulado por omissão em testes). */
  emailFactory?: (env: WorkerBindings) => EmailTransport
  appBaseUrlFactory?: (env: WorkerBindings) => string
  /** Fan-out de eventos de suporte (#26). */
  eventPublisherFactory?: (env: WorkerBindings) => ClinicEventPublisher
  /** Gateway de config da clínica (#28) — DO em produção; memória nos testes. */
  clinicConfigGatewayFactory?: (
    env: WorkerBindings,
    tenantId: string,
  ) => ClinicConfigGateway | Promise<ClinicConfigGateway>
  /** Gateway de disponibilidade (#35). */
  schedulingGatewayFactory?: (
    env: WorkerBindings,
    tenantId: string,
  ) => SchedulingGateway | Promise<SchedulingGateway>
  /** Gateway da caixa de entrada (#29). */
  inboxGatewayFactory?: (
    env: WorkerBindings,
    tenantId: string,
  ) => InboxGateway | Promise<InboxGateway>
  /** Gateway do Acompanhamento (#30). */
  pipelineGatewayFactory?: (
    env: WorkerBindings,
    tenantId: string,
  ) => PipelineGateway | Promise<PipelineGateway>
  /** Gateway do Início (TEL-14 / DEC-240). */
  homeGatewayFactory?: (
    env: WorkerBindings,
    tenantId: string,
  ) => HomeGateway | Promise<HomeGateway>
  /** Serviço WhatsApp (#31) — testes injectam AdminDb + sync em memória. */
  whatsappServiceFactory?: WhatsappRouteOptions['serviceFactory']
  /** Testes: SQLite da clínica em memória (lastInboundAt / templates no GET). */
  whatsappClinicDbFactory?: WhatsappRouteOptions['clinicDbFactory']
  /** Testes: dependências da rota staging-only dev/sync-existing-binding. */
  whatsappDevSync?: Pick<WhatsappRouteOptions, 'devSyncStoreFactory' | 'devSyncChannelSyncFactory'>
  /** Webhooks Meta (#32) — AdminDb sync + fila injectável nos testes. */
  whatsappWebhook?: WhatsappWebhookRouteOptions
  /** Anexos R2 (#34). */
  attachments?: AttachmentRouteOptions
  /** DEC-340: identidade da clínica (acento e logotipo). */
  clinicBrand?: ClinicBrandRouteOptions
  /** DEC-349: foto do contato (R2 privado). */
  contactPhoto?: ContactPhotoRouteOptions
  /** Conta Pix / sinais (#37). */
  pixAccount?: PixAccountRouteOptions
  /** Webhooks Pix/Woovi (#39). */
  pixWebhook?: PixWebhookRouteOptions
  /** IA assistiva (#41). */
  /** PWA / Web Push (#42). */
  push?: PushRouteOptions
  /** Retenção / exclusão (#43). */
  retention?: RetentionRouteOptions
  /** Observabilidade / operação piloto (#44). */
  ops?: OpsRouteOptions
  /** Testes: substitui a sincronização dos modelos com a Meta (DEC-311, «Sincronizar agora»). */
  templateSyncFactory?: PlatformRouteOptions['templateSyncFactory']
  /** STAGING-ONLY: reset dos dados operacionais da clínica. */
  clinicReset?: ClinicResetRouteOptions
  /** Testes: injeta D1, relógio e leitura de estado da página web da cliente. */
  clientWeb?: ClientWebRouteOptions
  /** Testes: injeta os assets da casca `/c/*`. */
  clientWebShell?: ClientWebShellOptions
}

export function createApp(opts: CreateAppOptions = {}) {
  const app = new Hono<AppEnv>()
  const factory: AuthDepsFactory = (env) => {
    if (opts.authServicesFactory) {
      return opts.authServicesFactory(env as WorkerBindings)
    }
    return buildAuthServices(env)
  }

  // Harness/teste: inexistente fora de development (C2/A3/B3). Antes de qualquer outra rota.
  app.use('/api/*', async (c, next) => {
    if (isDeployedEnv(c.env) && isHarnessPath(new URL(c.req.url).pathname)) {
      return c.json({ error: 'not_found' }, 404)
    }
    await next()
  })

  app.use('/api/me/*', createAuthServicesMiddleware(factory))
  app.use('/api/me', createAuthServicesMiddleware(factory))
  app.use('/api/tenants/*', createAuthServicesMiddleware(factory))
  app.use('/api/push/*', createAuthServicesMiddleware(factory))
  app.use('/api/push', createAuthServicesMiddleware(factory))
  app.use('/api/platform/*', createAuthServicesMiddleware(factory))
  app.use('/api/support/*', createAuthServicesMiddleware(factory))
  app.use('/api/support', createAuthServicesMiddleware(factory))
  app.use('/api/invitations/*', createAuthServicesMiddleware(factory))
  app.use('/api/invitations', createAuthServicesMiddleware(factory))
  app.use('/api/f6/*', createAuthServicesMiddleware(factory))
  app.use('/api/mcp/*', createAuthServicesMiddleware(factory))

  // DEC-159 — MCP cross-tenant de amostras de revisão (D1 central; OAuth + Bearer superadmin).
  app.route(
    '/',
    createReviewCentralMcpRoutes({
      authServicesFactory: factory,
      syncAdminDbFactory: opts.syncAdminDbFactory,
      clockFactory: opts.clockFactory,
    }),
  )

  app.route('/', createAuthRoutes())

  const realtimeOpts: RealtimeRouteOptions = {
    invalidatorFactory: opts.invalidatorFactory,
    ticketIssuerFactory: opts.wsTicketIssuerFactory,
    syncAdminDbFactory: opts.syncAdminDbFactory,
  }
  app.route('/', createRealtimeRoutes(realtimeOpts))

  const platformOpts: PlatformRouteOptions = {
    invalidatorFactory: opts.invalidatorFactory,
    syncAdminDbFactory: opts.syncAdminDbFactory,
    clockFactory: opts.clockFactory,
    emailFactory: opts.emailFactory,
    appBaseUrlFactory: opts.appBaseUrlFactory,
    // Saúde (#833): mesmo stub injetável das rotas de ops.
    clinicStubFactory: opts.ops?.clinicStubFactory,
    templateSyncFactory: opts.templateSyncFactory,
  }
  app.route('/', createPlatformRoutes(platformOpts))

  const teamOpts: TeamRouteOptions = {
    syncAdminDbFactory: opts.syncAdminDbFactory,
    clockFactory: opts.clockFactory,
    emailFactory: opts.emailFactory,
    appBaseUrlFactory: opts.appBaseUrlFactory,
    eventPublisherFactory: opts.eventPublisherFactory,
  }
  app.route('/', createTeamRoutes(teamOpts))

  const supportOpts: SupportRouteOptions = {
    syncAdminDbFactory: opts.syncAdminDbFactory,
    asyncAdminDbFactory: opts.supportAsyncDbFactory,
    clockFactory: opts.clockFactory,
    emailFactory: opts.emailFactory,
    appBaseUrlFactory: opts.appBaseUrlFactory,
    eventPublisherFactory: opts.eventPublisherFactory,
  }
  app.route('/', createSupportRoutes(supportOpts))

  const configOpts: ClinicConfigRouteOptions = {
    gatewayFactory: opts.clinicConfigGatewayFactory,
  }
  app.route('/', createClinicConfigRoutes(configOpts))
  app.route('/', createClinicResetRoutes(opts.clinicReset ?? {}))

  const schedulingOpts: SchedulingRouteOptions = {
    gatewayFactory: opts.schedulingGatewayFactory,
  }
  app.route('/', createSchedulingRoutes(schedulingOpts))

  const inboxOpts: InboxRouteOptions = {
    gatewayFactory: opts.inboxGatewayFactory,
    syncAdminDbFactory: opts.syncAdminDbFactory,
  }
  app.route('/', createInboxRoutes(inboxOpts))

  const pipelineOpts: PipelineRouteOptions = {
    gatewayFactory: opts.pipelineGatewayFactory,
  }
  app.route('/', createPipelineRoutes(pipelineOpts))
  app.route('/', createHomeRoutes({ gatewayFactory: opts.homeGatewayFactory }))

  const whatsappOpts: WhatsappRouteOptions = {
    syncAdminDbFactory: opts.syncAdminDbFactory,
    clockFactory: opts.clockFactory,
    serviceFactory: opts.whatsappServiceFactory,
    clinicDbFactory: opts.whatsappClinicDbFactory,
    ...opts.whatsappDevSync,
  }
  app.route('/', createWhatsappRoutes(whatsappOpts))

  // Webhooks públicos (#32) — sem middleware Clerk.
  const webhookOpts: WhatsappWebhookRouteOptions = {
    syncAdminDbFactory:
      opts.whatsappWebhook?.syncAdminDbFactory ??
      (opts.syncAdminDbFactory
        ? (env) => opts.syncAdminDbFactory!(env as WorkerBindings)
        : undefined),
    clockFactory: opts.whatsappWebhook?.clockFactory ?? opts.clockFactory,
    queueFactory: opts.whatsappWebhook?.queueFactory,
    logFactory: opts.whatsappWebhook?.logFactory,
  }
  app.route('/', createWhatsappWebhookRoutes(webhookOpts))

  // Página web da cliente (DEC-196, DEC-202) — sem Clerk; faz parte do aplicativo, sem interruptor.
  app.route('/', createClientWebRoutes(opts.clientWeb ?? {}))
  app.route('/', createClientWebShellRoutes(opts.clientWebShell ?? {}))

  // Webhooks Pix (#39) — sem middleware Clerk.
  const pixWebhookOpts: PixWebhookRouteOptions = {
    syncAdminDbFactory:
      opts.pixWebhook?.syncAdminDbFactory ??
      (opts.syncAdminDbFactory
        ? (env) => opts.syncAdminDbFactory!(env as WorkerBindings)
        : undefined),
    clockFactory: opts.pixWebhook?.clockFactory ?? opts.clockFactory,
    queueFactory: opts.pixWebhook?.queueFactory,
    publicKeyPemsFactory: opts.pixWebhook?.publicKeyPemsFactory,
    fetchImplFactory: opts.pixWebhook?.fetchImplFactory,
    baseUrlFactory: opts.pixWebhook?.baseUrlFactory,
    logFactory: opts.pixWebhook?.logFactory,
  }
  app.route('/', createPixWebhookRoutes(pixWebhookOpts))

  app.route('/', createAttachmentRoutes(opts.attachments ?? {}))
  app.route('/', createContactPhotoRoutes({ gatewayFactory: opts.inboxGatewayFactory, ...opts.contactPhoto }))

  const pixOpts: PixAccountRouteOptions = {
    gatewayFactory: opts.pixAccount?.gatewayFactory,
    connectDepsFactory: opts.pixAccount?.connectDepsFactory,
  }
  app.route('/', createPixAccountRoutes(pixOpts))


  const pushOpts: PushRouteOptions = {
    syncAdminDbFactory:
      opts.push?.syncAdminDbFactory ?? opts.syncAdminDbFactory,
    clockFactory: opts.push?.clockFactory ?? opts.clockFactory,
  }
  app.route('/', createPushRoutes(pushOpts))

  // DEC-340: identidade da clínica — acento (só na página da cliente) e logotipo.
  app.route(
    '/',
    createClinicBrandRoutes({
      syncAdminDbFactory: opts.syncAdminDbFactory,
      clockFactory: opts.clockFactory,
      ...opts.clinicBrand,
    }),
  )

  // DEC-264: preferências da pessoa nesta clínica (vista da Agenda).
  app.route(
    '/',
    createPreferenceRoutes({
      syncAdminDbFactory: opts.push?.syncAdminDbFactory ?? opts.syncAdminDbFactory,
      clockFactory: opts.clockFactory,
    }),
  )

  const retentionOpts: RetentionRouteOptions = {
    syncAdminDbFactory:
      opts.retention?.syncAdminDbFactory ?? opts.syncAdminDbFactory,
    clockFactory: opts.retention?.clockFactory ?? opts.clockFactory,
    clinicStubFactory: opts.retention?.clinicStubFactory,
    attachmentsBucketFactory: opts.retention?.attachmentsBucketFactory,
  }
  app.route('/', createRetentionRoutes(retentionOpts))

  const opsOpts: OpsRouteOptions = {
    syncAdminDbFactory:
      opts.ops?.syncAdminDbFactory ?? opts.syncAdminDbFactory,
    clinicStubFactory: opts.ops?.clinicStubFactory,
    attachmentsBucketFactory:
      opts.ops?.attachmentsBucketFactory ??
      opts.retention?.attachmentsBucketFactory,
  }
  app.route('/', createOpsRoutes(opsOpts))
  app.route('/', createDemoSeedRoutes())
  app.route('/', createLabMcpRoutes())

  function clinicStub(env: WorkerBindings, tenantId: string) {
    const id = env.CLINIC.idFromName(clinicDurableObjectName(tenantId))
    return env.CLINIC.get(id)
  }

  // Endpoint técnico público: jamais devolver detalhes de tenant, segredos ou dados pessoais.
  app.get('/api/health', (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json({
      status: 'ok',
      service: 'tredane',
      phase: 'f1',
      environment: c.env?.ENVIRONMENT ?? 'development',
      /** Workers Observability ligado em wrangler.jsonc (#44). */
      observability: true,
    })
  })

  /**
   * Bootstrap do cliente (#22): modo de auth e chave pública Clerk.
   * Sem secret key; publishable key é pública por desenho.
   */
  app.get('/api/auth/client-config', (c) => {
    c.header('Cache-Control', 'no-store')
    const mode = resolveAuthMode({
      ENVIRONMENT: c.env?.ENVIRONMENT,
      AUTH_MODE: c.env?.AUTH_MODE,
      CLERK_SECRET_KEY: c.env?.CLERK_SECRET_KEY,
      CLERK_PUBLISHABLE_KEY: c.env?.CLERK_PUBLISHABLE_KEY,
    })
    return c.json({
      authMode: mode,
      clerkPublishableKey:
        mode === 'clerk' ? (c.env?.CLERK_PUBLISHABLE_KEY ?? null) : null,
    })
  })

  /**
   * Harness: prova roteamento ao DO da clínica. Não é API de produto.
   * Autorização Clerk de produto está em /api/tenants/*; aqui só tenants sintéticos.
   */
  app.get('/api/f0/clinic/:tenantId/ping', async (c) => {
    const tenantId = c.req.param('tenantId')
    if (!tenantId.startsWith('clinic-demo-')) {
      return c.json({ error: 'synthetic_tenants_only' }, 400)
    }
    const result = await clinicStub(c.env, tenantId).ping(tenantId)
    return c.json(result)
  })

  app.get('/api/f0/clinic/:tenantId/ws', async (c) => {
    const tenantId = c.req.param('tenantId')
    if (!tenantId.startsWith('clinic-demo-')) {
      return c.json({ error: 'synthetic_tenants_only' }, 400)
    }
    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
      return c.json({ error: 'websocket_upgrade_required' }, 426)
    }
    // Nunca repassar headers internos x-tredane-* do cliente (spoof de identidade WS).
    return clinicStub(c.env, tenantId).fetch(
      new Request(c.req.raw.url, { method: 'GET', headers: stripInternalHeaders(c.req.raw.headers) }),
    )
  })

  /**
   * Harness F1 (#20): ingestão + outbox no DO. Sem UI de painel.
   */
  app.post('/api/f1/clinic/:tenantId/ingest', async (c) => {
    const tenantId = c.req.param('tenantId')
    if (!tenantId.startsWith('clinic-demo-')) {
      return c.json({ error: 'synthetic_tenants_only' }, 400)
    }
    const body = await c.req.json<{
      providerEventKey: string
      waId: string
      displayName?: string
      body: string
      drain?: boolean
      fanout?: boolean
    }>()
    if (!body?.providerEventKey || !body?.waId || typeof body.body !== 'string') {
      return c.json({ error: 'invalid_body' }, 400)
    }
    try {
      const result = await clinicStub(c.env, tenantId).ingestMessage(
        workerCaller(tenantId, 'harness'),
        {
          providerEventKey: body.providerEventKey,
          channel: WHATSAPP_CHANNEL_ID,
          address: body.waId,
          displayName: body.displayName,
          body: body.body,
        },
        { drain: body.drain, fanout: body.fanout },
      )
      return c.json(result)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'ingest_failed'
      const status = message.includes('Tenant') || message.includes('tenant') ? 403 : 400
      return c.json({ error: message }, status)
    }
  })

  app.post('/api/f1/clinic/:tenantId/drain', async (c) => {
    const tenantId = c.req.param('tenantId')
    if (!tenantId.startsWith('clinic-demo-')) {
      return c.json({ error: 'synthetic_tenants_only' }, 400)
    }
    try {
      const result = await clinicStub(c.env, tenantId).drainOutbox(workerCaller(tenantId))
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'drain_failed' }, 400)
    }
  })

  app.get('/api/f1/clinic/:tenantId/status', async (c) => {
    const tenantId = c.req.param('tenantId')
    if (!tenantId.startsWith('clinic-demo-')) {
      return c.json({ error: 'synthetic_tenants_only' }, 400)
    }
    try {
      const result = await clinicStub(c.env, tenantId).getStatus(workerCaller(tenantId))
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'status_failed' }, 400)
    }
  })

  /** Prova de tenant forjado: RPC com caller.tenantId ≠ rota → recusa no DO. */
  app.post('/api/f1/clinic/:tenantId/ingest-forged', async (c) => {
    const tenantId = c.req.param('tenantId')
    if (!tenantId.startsWith('clinic-demo-')) {
      return c.json({ error: 'synthetic_tenants_only' }, 400)
    }
    const forged = c.req.query('forged') ?? 'clinic-demo-b'
    try {
      await clinicStub(c.env, tenantId).ingestMessage(
        workerCaller(forged, 'attacker'),
        {
          providerEventKey: `forged:${Date.now()}`,
          channel: WHATSAPP_CHANNEL_ID,
          address: '5511000000099',
          body: 'should-fail',
        },
        { drain: false },
      )
      return c.json({ error: 'expected_rejection' }, 500)
    } catch (err) {
      return c.json(
        {
          rejected: true,
          error: err instanceof Error ? err.message : 'rejected',
        },
        403,
      )
    }
  })

  /** Harness: força authority override no DO (testes de cache positivo / unavailable). */
  app.post('/api/f1/clinic/:tenantId/authority-override', async (c) => {
    const tenantId = c.req.param('tenantId')
    if (!tenantId.startsWith('clinic-demo-')) {
      return c.json({ error: 'synthetic_tenants_only' }, 400)
    }
    const body = await c.req.json<{
      grants?: Record<string, 'owner' | 'attendant' | 'deny' | 'unavailable'>
      clear?: boolean
    }>()
    const stub = clinicStub(c.env, tenantId)
    if (body.clear) {
      await stub.clearAuthorityOverrideForTests()
      return c.json({ ok: true, cleared: true })
    }
    await stub.setAuthorityOverrideForTests(body.grants ?? {})
    return c.json({ ok: true })
  })

  app.post('/api/f1/clinic/:tenantId/revalidate-sockets', async (c) => {
    const tenantId = c.req.param('tenantId')
    if (!tenantId.startsWith('clinic-demo-')) {
      return c.json({ error: 'synthetic_tenants_only' }, 400)
    }
    const result = await clinicStub(c.env, tenantId).revalidateOpenSockets(
      workerCaller(tenantId),
    )
    return c.json(result)
  })

  /** Harness #472: emite `booking_frame.updated` (save/clear) e faz fan-out WS. */
  app.post('/api/f1/clinic/:tenantId/booking-frame', async (c) => {
    const tenantId = c.req.param('tenantId')
    if (!tenantId.startsWith('clinic-demo-')) {
      return c.json({ error: 'synthetic_tenants_only' }, 400)
    }
    const body = await c.req.json<{
      conversationId?: string
      action?: 'save' | 'clear'
      serviceId?: string
    }>()
    if (!body?.conversationId || (body.action !== 'save' && body.action !== 'clear')) {
      return c.json({ error: 'invalid_body' }, 400)
    }
    try {
      const result = await clinicStub(c.env, tenantId).harnessBookingFrameUpdated(
        workerCaller(tenantId, 'harness'),
        {
          conversationId: body.conversationId,
          action: body.action,
          serviceId: body.serviceId,
        },
      )
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'booking_frame_failed' }, 400)
    }
  })

  app.notFound((c) => c.json({ error: 'not_found' }, 404))
  return app
}

/** App default do Worker — auth via buildAuthServices (Clerk ou synthetic em development). */
export const app = createApp()
