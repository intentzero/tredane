import { describe, expect, it } from 'vitest'
import { MercadoPagoPixAdapter } from './adapter'
import { createMercadoPagoSandboxFixture } from './sandbox'

const TENANT = 'clinic-demo-a'
const ACCOUNT = 'pix_acct_a'

function setup(overrides: Partial<ConstructorParameters<typeof MercadoPagoPixAdapter>[0]> = {}) {
  const sandbox = createMercadoPagoSandboxFixture()
  const adapter = new MercadoPagoPixAdapter({
    accessToken: 'synth_mp_token_valid',
    tenantId: TENANT,
    accountId: ACCOUNT,
    webhookSecret: sandbox.webhookSecret,
    payerEmail: 'cliente.ficticia@example.test',
    baseUrl: sandbox.baseUrl,
    fetchImpl: sandbox.fetchImpl,
    ...overrides,
  })
  return { sandbox, adapter }
}

function chargeInput(extra: Record<string, unknown> = {}) {
  return {
    tenantId: TENANT,
    accountId: ACCOUNT,
    amountCents: 5490,
    expiresInSeconds: 30 * 60,
    idempotencyKey: 'idem_mp_1',
    externalReference: 'tredane_chg_mp_1',
    ...extra,
  }
}

describe('MercadoPagoPixAdapter + fixture (DEC-230)', () => {
  it('verifica credencial, cria, consulta e cancela cobrança', async () => {
    const { adapter, sandbox } = setup()

    expect((await adapter.verifyCredentials()).ok).toBe(true)

    const created = await adapter.createCharge(chargeInput())
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.value.amountCents).toBe(5490)
    expect(created.value.status).toBe('awaiting_payment')
    expect(created.value.pixCopyPaste).toContain('SANDBOXMP')
    expect(created.value.externalReference).toBe('tredane_chg_mp_1')
    expect(created.value.tenantId).toBe(TENANT)

    const stored = sandbox.getPayment(created.value.providerChargeId)
    expect(stored?.transaction_amount).toBe(54.9)
    const seconds =
      (Date.parse(created.value.expiresAt) - Date.parse(created.value.createdAt)) / 1000
    // 30 min pedidos + 60 s de folga para não cair abaixo do mínimo do provedor.
    expect(Math.round(seconds)).toBe(30 * 60 + 60)

    const got = await adapter.getCharge(created.value.providerChargeId)
    expect(got.ok && got.value.status).toBe('awaiting_payment')

    const cancelled = await adapter.cancelCharge(created.value.providerChargeId)
    expect(cancelled.ok).toBe(true)
    if (!cancelled.ok) return
    expect(cancelled.value.status).toBe('cancelled')
    expect(cancelled.value.cancelledAt).toBeTruthy()
  })

  it('recusa prazo de 15 minutos antes de chamar o provedor', async () => {
    const { adapter, sandbox } = setup()
    const created = await adapter.createCharge(chargeInput({ expiresInSeconds: 15 * 60 }))
    expect(created.ok).toBe(false)
    if (created.ok) return
    expect(created.code).toBe('invalid_state')
    expect(sandbox.paymentCount()).toBe(0)
  })

  it('repetir a criação com a mesma chave não cria segunda cobrança', async () => {
    const { adapter, sandbox } = setup()
    const first = await adapter.createCharge(chargeInput())
    const second = await adapter.createCharge(chargeInput())
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(second.value.providerChargeId).toBe(first.value.providerChargeId)
    expect(sandbox.paymentCount()).toBe(1)
  })

  it('rejeita token inválido ou revogado e tenant/conta errados', async () => {
    const { adapter, sandbox } = setup()
    const bad = setup({
      accessToken: 'unknown_token',
      baseUrl: sandbox.baseUrl,
      fetchImpl: sandbox.fetchImpl,
    }).adapter
    const verify = await bad.verifyCredentials()
    expect(verify.ok).toBe(false)
    if (verify.ok) return
    expect(verify.code).toBe('invalid_signature')

    const wrongTenant = await adapter.createCharge(chargeInput({ tenantId: 'clinic-demo-b' }))
    expect(!wrongTenant.ok && wrongTenant.code).toBe('tenant_mismatch')
    const wrongAccount = await adapter.createCharge(chargeInput({ accountId: 'pix_acct_b' }))
    expect(!wrongAccount.ok && wrongAccount.code).toBe('account_mismatch')

    sandbox.revokeAccessToken('synth_mp_token_valid')
    const afterRevoke = await adapter.createCharge(chargeInput())
    expect(!afterRevoke.ok && afterRevoke.code).toBe('invalid_signature')
  })

  it('webhook pago: valida assinatura, consulta o pagamento e não repete o evento', async () => {
    const { adapter, sandbox } = setup()
    const created = await adapter.createCharge(chargeInput())
    if (!created.ok) throw new Error('cobrança não criada')
    const id = created.value.providerChargeId

    const envelope = await sandbox.simulatePayment(id)
    const event = await adapter.validateWebhookEvent(envelope)
    expect(event.ok).toBe(true)
    if (!event.ok) return
    expect(event.value.type).toBe('charge.paid')
    expect(event.value.providerChargeId).toBe(id)
    expect(event.value.amountCents).toBe(5490)
    expect(event.value.tenantId).toBe(TENANT)
    expect(event.value.accountId).toBe(ACCOUNT)
    expect(event.value.chargeStatus).toBe('paid')

    const again = await adapter.validateWebhookEvent(await sandbox.notify(id))
    expect(!again.ok && again.code).toBe('duplicate_event')
  })

  it('webhook de expiração vira charge.expired', async () => {
    const { adapter, sandbox } = setup()
    const created = await adapter.createCharge(chargeInput())
    if (!created.ok) throw new Error('cobrança não criada')
    const event = await adapter.validateWebhookEvent(
      await sandbox.simulateExpiration(created.value.providerChargeId),
    )
    expect(event.ok && event.value.type).toBe('charge.expired')
    expect(event.ok && event.value.chargeStatus).toBe('expired')
  })

  it('webhook com assinatura errada, sem cabeçalho ou com id trocado é recusado', async () => {
    const { adapter, sandbox } = setup()
    const created = await adapter.createCharge(chargeInput())
    if (!created.ok) throw new Error('cobrança não criada')
    const envelope = await sandbox.simulatePayment(created.value.providerChargeId)

    const noHeader = await adapter.validateWebhookEvent({ body: envelope.body, headers: {} })
    expect(!noHeader.ok && noHeader.code).toBe('invalid_signature')

    const tampered = await adapter.validateWebhookEvent({
      headers: envelope.headers,
      body: envelope.body.replace(created.value.providerChargeId, '9000000999'),
    })
    expect(!tampered.ok && tampered.code).toBe('invalid_signature')

    const otherSecret = setup({
      webhookSecret: 'outro_segredo',
      baseUrl: sandbox.baseUrl,
      fetchImpl: sandbox.fetchImpl,
    }).adapter
    const wrong = await otherSecret.validateWebhookEvent(envelope)
    expect(!wrong.ok && wrong.code).toBe('invalid_signature')
  })

  it('webhook de pagamento de outra clínica é recusado', async () => {
    const { adapter, sandbox } = setup()
    const created = await adapter.createCharge(chargeInput())
    if (!created.ok) throw new Error('cobrança não criada')
    const envelope = await sandbox.simulatePayment(created.value.providerChargeId)

    // Mesma conta Mercado Pago, outro tenant no Tredane.
    const otherClinic = setup({
      tenantId: 'clinic-demo-b',
      baseUrl: sandbox.baseUrl,
      fetchImpl: sandbox.fetchImpl,
    }).adapter
    const event = await otherClinic.validateWebhookEvent(envelope)
    expect(!event.ok && event.code).toBe('tenant_mismatch')

    // Outra conta Mercado Pago não enxerga o pagamento.
    sandbox.addValidAccessToken('synth_mp_token_other')
    const otherAccount = setup({
      accessToken: 'synth_mp_token_other',
      baseUrl: sandbox.baseUrl,
      fetchImpl: sandbox.fetchImpl,
    }).adapter
    const hidden = await otherAccount.validateWebhookEvent(
      await sandbox.notify(created.value.providerChargeId),
    )
    expect(!hidden.ok && hidden.code).toBe('not_found')
  })

  it('estorno: pede, consulta e avisa por webhook', async () => {
    const { adapter, sandbox } = setup()
    const created = await adapter.createCharge(chargeInput())
    if (!created.ok) throw new Error('cobrança não criada')
    const id = created.value.providerChargeId
    await sandbox.simulatePayment(id)

    const refund = await adapter.requestRefund({
      providerChargeId: id,
      tenantId: TENANT,
      accountId: ACCOUNT,
      amountCents: 5490,
      idempotencyKey: 'idem_refund_1',
    })
    expect(refund.ok).toBe(true)
    if (!refund.ok) return
    expect(refund.value.status).toBe('succeeded')
    expect(refund.value.amountCents).toBe(5490)

    const got = await adapter.getRefund(refund.value.providerRefundId)
    expect(got.ok && got.value.status).toBe('succeeded')

    const event = await adapter.validateWebhookEvent(await sandbox.notify(id))
    expect(event.ok && event.value.type).toBe('refund.updated')
    expect(event.ok && event.value.refund?.providerRefundId).toBe(
      refund.value.providerRefundId,
    )
  })

  it('estorno em contingência fica «requested»; cobrança não paga não estorna', async () => {
    const sandbox = createMercadoPagoSandboxFixture({ refundStatus: 'in_process' })
    const adapter = new MercadoPagoPixAdapter({
      accessToken: 'synth_mp_token_valid',
      tenantId: TENANT,
      accountId: ACCOUNT,
      webhookSecret: sandbox.webhookSecret,
      payerEmail: 'cliente.ficticia@example.test',
      baseUrl: sandbox.baseUrl,
      fetchImpl: sandbox.fetchImpl,
    })
    const created = await adapter.createCharge(chargeInput())
    if (!created.ok) throw new Error('cobrança não criada')
    const refundInput = {
      providerChargeId: created.value.providerChargeId,
      tenantId: TENANT,
      accountId: ACCOUNT,
      amountCents: 5490,
      idempotencyKey: 'idem_refund_2',
    }

    const early = await adapter.requestRefund(refundInput)
    expect(!early.ok && early.code).toBe('refund_failed')

    await sandbox.simulatePayment(created.value.providerChargeId)
    const pending = await adapter.requestRefund(refundInput)
    expect(pending.ok && pending.value.status).toBe('requested')
  })

  it('falha de rede na criação devolve resultado incerto', async () => {
    const { adapter } = setup({
      fetchImpl: (async () => {
        throw new Error('network down')
      }) as typeof fetch,
    })
    const created = await adapter.createCharge(chargeInput())
    expect(created.ok).toBe(false)
    if (created.ok) return
    expect(created.code).toBe('uncertain')
    expect(created.uncertain).toBe(true)
  })
})
