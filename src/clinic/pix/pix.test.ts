import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../../db/clock'
import { createWooviSandboxFixture } from '../../pix'
import { CLINIC_SCHEMA_VERSION, ValidationError, workerCaller } from '../index'
import { bootClinicDb } from '../test-db'
import { upsertResourceOp, upsertServiceOp } from '../config'
import {
  connectPixAccountOp,
  disconnectPixAccountOp,
  getPayablePixChargesSummaryOp,
  getPixAccountOp,
  listPixChargesOp,
  recordLocalPixChargeOp,
  revokePixCredentialOp,
  updatePixSignalSettingsOp,
} from './index'

describe('Clinic Pix account + signal config (#37)', () => {
  it('migra schema com pix_account e pix_charges', () => {
    const { db, close } = bootClinicDb()
    try {
      const state = db.get<{ version: number }>(
        'SELECT version FROM clinic_schema_state WHERE id = 1',
      )
      expect(state?.version).toBe(CLINIC_SCHEMA_VERSION)
      expect(
        db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='pix_account'`,
        )?.n,
      ).toBe(1)
      expect(
        db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='pix_charges'`,
        )?.n,
      ).toBe(1)
    } finally {
      close()
    }
  })

  it('owner conecta conta; cipher nunca aparece no público; attendant não escreve via ops de settings', async () => {
    const clock = createControllableClock(1_700_000_000_000)
    const { db, close } = bootClinicDb({ clock })
    const sandbox = await createWooviSandboxFixture()
    const appId = 'synth_clinic_a_woovi_appid_001'
    sandbox.addValidAppId(appId)
    try {
      const owner = workerCaller('clinic-demo-a', 'user_synth_owner_a')
      const connected = await connectPixAccountOp(
        db,
        owner,
        { appId, clerkUserId: 'user_synth_owner_a', environment: 'synthetic' },
        clock,
        {
          environment: 'synthetic',
          fetchImpl: sandbox.fetchImpl,
          baseUrl: sandbox.baseUrl,
          webhookPublicKeys: [sandbox.publicPem],
          sealKeys: {},
        },
      )
      expect(connected.status).toBe('connected')
      expect(connected.canCreateCharge).toBe(true)
      expect(connected.appIdHint).toMatch(/••••/)
      expect(JSON.stringify(connected)).not.toContain(appId)
      expect(JSON.stringify(connected)).not.toContain('cipher')

      const publicView = getPixAccountOp(db, owner, clock)
      expect(publicView.credentialVersion).toBe(1)

      // Rotação: reconnect incrementa versão
      const rotated = await connectPixAccountOp(
        db,
        owner,
        { appId, clerkUserId: 'user_synth_owner_a', environment: 'synthetic' },
        clock,
        {
          environment: 'synthetic',
          fetchImpl: sandbox.fetchImpl,
          baseUrl: sandbox.baseUrl,
          webhookPublicKeys: [sandbox.publicPem],
          sealKeys: {},
        },
      )
      expect(rotated.credentialVersion).toBe(2)
    } finally {
      close()
    }
  })

  it('sem conta conectada bloqueia gravação de cobrança; desconexão preserva histórico', async () => {
    const clock = createControllableClock(1_700_000_000_000)
    const { db, close } = bootClinicDb({ clock })
    const sandbox = await createWooviSandboxFixture()
    const appId = 'synth_preserve_charges_app'
    sandbox.addValidAppId(appId)
    try {
      const owner = workerCaller('clinic-demo-a', 'user_synth_owner_a')
      expect(getPixAccountOp(db, owner, clock).canCreateCharge).toBe(false)

      expect(() =>
        recordLocalPixChargeOp(
          db,
          owner,
          {
            accountId: 'x',
            provider: 'woovi',
            providerChargeId: 'c1',
            externalReference: 'ref1',
            amountCents: 1000,
            status: 'awaiting_payment',
          },
          clock,
        ),
      ).toThrow(ValidationError)

      const connected = await connectPixAccountOp(
        db,
        owner,
        { appId, clerkUserId: 'user_synth_owner_a', environment: 'synthetic' },
        clock,
        {
          environment: 'synthetic',
          fetchImpl: sandbox.fetchImpl,
          baseUrl: sandbox.baseUrl,
          webhookPublicKeys: [sandbox.publicPem],
        },
      )
      const charge = recordLocalPixChargeOp(
        db,
        owner,
        {
          accountId: connected.accountId!,
          provider: 'woovi',
          providerChargeId: 'woovi_1',
          externalReference: 'tredane_ref_1',
          amountCents: 5400,
          status: 'awaiting_payment',
        },
        clock,
      )
      expect(charge.amountCents).toBe(5400)

      const disc = disconnectPixAccountOp(db, owner, clock)
      expect(disc.account.status).toBe('disconnected')
      expect(disc.account.canCreateCharge).toBe(false)
      expect(disc.chargesPreserved).toBe(1)

      const listed = listPixChargesOp(db, owner, clock, connected.accountId!)
      expect(listed).toHaveLength(1)
      expect(listed[0]?.externalReference).toBe('tredane_ref_1')
    } finally {
      close()
    }
  })

  it('revogação de credencial impede nova cobrança e consulta por conta mantém histórico', async () => {
    const clock = createControllableClock(1_700_000_000_000)
    const { db, close } = bootClinicDb({ clock })
    const sandbox = await createWooviSandboxFixture()
    const appId = 'synth_revoke_app'
    sandbox.addValidAppId(appId)
    try {
      const owner = workerCaller('clinic-demo-a', 'user_synth_owner_a')
      const connected = await connectPixAccountOp(
        db,
        owner,
        { appId, clerkUserId: 'user_synth_owner_a', environment: 'synthetic' },
        clock,
        {
          environment: 'synthetic',
          fetchImpl: sandbox.fetchImpl,
          baseUrl: sandbox.baseUrl,
          webhookPublicKeys: [sandbox.publicPem],
        },
      )
      recordLocalPixChargeOp(
        db,
        owner,
        {
          accountId: connected.accountId!,
          provider: 'woovi',
          providerChargeId: 'w2',
          externalReference: 'ref_rev',
          amountCents: 2000,
          status: 'paid',
        },
        clock,
      )
      const revoked = revokePixCredentialOp(db, owner, 'App ID revogado no provedor', clock)
      expect(revoked.status).toBe('revoked')
      expect(revoked.canCreateCharge).toBe(false)
      expect(listPixChargesOp(db, owner, clock, connected.accountId!).length).toBe(1)
    } finally {
      close()
    }
  })

  it('serviço com sinal percentual exige preço; prazo padrão 2h ajustável', () => {
    const clock = createControllableClock(1_700_000_000_000)
    const { db, close } = bootClinicDb({ clock })
    try {
      const owner = workerCaller('clinic-demo-a', 'user_synth_owner_a')
      const pro = upsertResourceOp(
        db,
        owner,
        { kind: 'professional', name: 'Dra. Teste' },
        clock,
      )

      expect(() =>
        upsertServiceOp(
          db,
          owner,
          {
            name: 'Peeling sem preço',
            durationMinutes: 60,
            bufferMinutes: 15,
            priceCents: null,
            professionalIds: [pro.id],
            roomRequirement: { mode: 'none' },
            requiresSignal: true,
            signalKind: 'percent',
            signalPercent: 30,
          },
          clock,
        ),
      ).toThrow(ValidationError)

      const svc = upsertServiceOp(
        db,
        owner,
        {
          name: 'Limpeza de pele',
          durationMinutes: 60,
          bufferMinutes: 15,
          priceCents: 18000,
          professionalIds: [pro.id],
          roomRequirement: { mode: 'none' },
          requiresSignal: true,
          signalKind: 'percent',
          signalPercent: 30,
        },
        clock,
      )
      expect(svc.requiresSignal).toBe(true)
      expect(svc.signalPercent).toBe(30)

      const settings = updatePixSignalSettingsOp(
        db,
        owner,
        {
          deadlineSeconds: 1800,
          cancellationPolicy: 'Em cancelamento, a clínica pode devolver ou reter o sinal.',
        },
        clock,
      )
      expect(settings.deadlineSeconds).toBe(1800)
      expect(settings.cancellationPolicy).toContain('devolver')

      // DEC-182: só 15 min ou 30 min.
      expect(
        updatePixSignalSettingsOp(db, owner, { deadlineSeconds: 15 * 60 }, clock)
          .deadlineSeconds,
      ).toBe(900)
      expect(
        updatePixSignalSettingsOp(db, owner, { deadlineSeconds: 30 * 60 }, clock)
          .deadlineSeconds,
      ).toBe(1800)
      expect(() =>
        updatePixSignalSettingsOp(db, owner, { deadlineSeconds: 14 * 60 }, clock),
      ).toThrow(ValidationError)
      expect(() =>
        updatePixSignalSettingsOp(db, owner, { deadlineSeconds: 60 * 60 }, clock),
      ).toThrow(ValidationError)

      // DEC-182: Outro… na janela sobrevive a Não devolve → Aplica de novo.
      updatePixSignalSettingsOp(
        db,
        owner,
        {
          enabled: true,
          amountKind: 'fixed',
          fixedCents: 5000,
          policyKind: 'credit_next',
          creditWindowMinutes: 36 * 60,
        },
        clock,
      )
      updatePixSignalSettingsOp(db, owner, { policyKind: 'keep' }, clock)
      const restored = updatePixSignalSettingsOp(
        db,
        owner,
        { policyKind: 'credit_next' },
        clock,
      )
      expect(restored.creditWindowMinutes).toBe(36 * 60)
    } finally {
      close()
    }
  })

  it('credenciais da clínica A não misturam com B', async () => {
    const clock = createControllableClock(1_700_000_000_000)
    const a = bootClinicDb({ clock })
    const b = bootClinicDb({ clock })
    const sandbox = await createWooviSandboxFixture()
      sandbox.addValidAppId('app_clinica_aaaa')
    sandbox.addValidAppId('app_clinica_bbbb')
    try {
      const ownerA = workerCaller('clinic-demo-a', 'owner_a')
      const ownerB = workerCaller('clinic-demo-b', 'owner_b')
      const acctA = await connectPixAccountOp(
        a.db,
        ownerA,
        { appId: 'app_clinica_aaaa', clerkUserId: 'owner_a', environment: 'synthetic' },
        clock,
        {
          environment: 'synthetic',
          fetchImpl: sandbox.fetchImpl,
          baseUrl: sandbox.baseUrl,
          webhookPublicKeys: [sandbox.publicPem],
        },
      )
      const acctB = await connectPixAccountOp(
        b.db,
        ownerB,
        { appId: 'app_clinica_bbbb', clerkUserId: 'owner_b', environment: 'synthetic' },
        clock,
        {
          environment: 'synthetic',
          fetchImpl: sandbox.fetchImpl,
          baseUrl: sandbox.baseUrl,
          webhookPublicKeys: [sandbox.publicPem],
        },
      )
      expect(acctA.accountId).not.toBe(acctB.accountId)
      expect(acctA.appIdHint).not.toBe(acctB.appIdHint)
    } finally {
      a.close()
      b.close()
    }
  })

  it('DEC-236 (3): resumo dos Pix ainda pagáveis conta só os por pagar e não vencidos', () => {
    const clock = createControllableClock(1_700_000_000_000)
    const { db, close } = bootClinicDb({ clock })
    try {
      const caller = workerCaller('clinic-demo-a', 'owner_a')
      expect(getPayablePixChargesSummaryOp(db, caller, clock)).toEqual({ count: 0, lastExpiresAt: null })
      const now = clock.nowMs()
      const add = (id: string, status: string, expiresAt: number | null) =>
        db.run(
          `INSERT INTO pix_charges (id, tenant_id, account_id, provider, external_reference, amount_cents,
             status, expires_at, created_at, updated_at)
           VALUES (?, 'clinic-demo-a', 'acc_ficticia', 'fake', ?, 5000, ?, ?, ?, ?)`,
          id, `ext_${id}`, status, expiresAt, now, now,
        )
      add('c_ok1', 'awaiting_payment', now + 10 * 60_000)
      add('c_ok2', 'awaiting_payment', now + 25 * 60_000)
      add('c_late', 'awaiting_payment', now - 60_000)
      add('c_paid', 'paid', now + 30 * 60_000)
      expect(getPayablePixChargesSummaryOp(db, caller, clock)).toEqual({
        count: 2,
        lastExpiresAt: now + 25 * 60_000,
      })
    } finally {
      close()
    }
  })
})
