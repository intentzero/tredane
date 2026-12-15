/**
 * DEC-332 — cartão «Mensagens em <mês>» (M-126 a M-128): estados, frases e o que não mostra.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi, WhatsappMonthUsage } from '../../../api'
import { monthUsageView } from './monthUsageModel'
import { WhatsappMonthCard, WhatsappMonthCardView } from './WhatsappMonthCard'

afterEach(cleanup)

const base: WhatsappMonthUsage = {
  month: '2026-12',
  today: '2026-12-15',
  replies: 320,
  templates: 45,
  freeServiceMessages: 1000,
  paymentBlocked: false,
  undeliveredReplies: 0,
}

describe('monthUsageView', () => {
  it('tranquilo abaixo de 800, perto a partir de 800, passou acima de 1.000', () => {
    expect(monthUsageView({ ...base, replies: 799 }).state).toBe('calm')
    expect(monthUsageView({ ...base, replies: 800 }).state).toBe('near')
    expect(monthUsageView({ ...base, replies: 1000 }).state).toBe('near')
    expect(monthUsageView({ ...base, replies: 1001 }).state).toBe('over')
  })

  it('conta o que falta e o que passou, e a barra marca as 1.000', () => {
    const near = monthUsageView({ ...base, replies: 870 })
    expect(near.remaining).toBe(130)
    expect(near.freePct).toBe(87)
    const over = monthUsageView({ ...base, replies: 1240 })
    expect(over.above).toBe(240)
    expect(over.remaining).toBe(0)
    expect(over.freePct).toBe(81)
  })

  it('nome do mês e dia em que volta a zero, com a virada do ano', () => {
    expect(monthUsageView(base)).toMatchObject({ monthName: 'dezembro', resetsOn: '1 de janeiro' })
    expect(monthUsageView({ ...base, month: '2027-03' })).toMatchObject({
      monthName: 'março',
      resetsOn: '1 de abril',
    })
  })
})

describe('WhatsappMonthCardView', () => {
  it('mês tranquilo (M-126): número, sem faixa, avisos à parte e sem valor em reais', () => {
    const { container } = render(<WhatsappMonthCardView view={monthUsageView(base)} />)
    expect(screen.getByRole('heading', { name: 'Mensagens em dezembro' })).toBeTruthy()
    expect(screen.getByText('respostas de 1.000 sem custo')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('45 avisos automáticos')).toBeTruthy()
    expect(screen.getByText(/Volta a zero em 1 de janeiro/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /Ver gastos no WhatsApp Manager/ }).getAttribute('target')).toBe('_blank')
    expect(container.textContent).not.toMatch(/R\$/)
  })

  it('perto das 1.000 (M-127): faixa com o que falta', () => {
    render(<WhatsappMonthCardView view={monthUsageView({ ...base, replies: 870 })} />)
    expect(screen.getByRole('status').textContent).toMatch(/Faltam 130 respostas sem custo este mês/)
  })

  it('passou das 1.000 (M-128): faixa com as cobradas', () => {
    render(<WhatsappMonthCardView view={monthUsageView({ ...base, replies: 1240 })} />)
    expect(screen.getByText('respostas · 240 acima das 1.000')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/As 240 respostas acima das 1.000 são cobradas/)
  })
})

describe('sem cartão (M-129, DEC-332 (viii))', () => {
  const blocked = { ...base, replies: 1000, templates: 88, paymentBlocked: true, undeliveredReplies: 38 }

  it('vale mais do que os outros estados', () => {
    expect(monthUsageView(blocked).state).toBe('blocked')
    expect(monthUsageView({ ...blocked, replies: 870 }).state).toBe('blocked')
  })

  it('faixa rosé com as respostas que não chegaram e o cartão como ação principal', () => {
    render(<WhatsappMonthCardView view={monthUsageView(blocked)} />)
    expect(screen.getByText('respostas sem custo usadas')).toBeTruthy()
    const band = screen.getByRole('status')
    expect(band.textContent).toMatch(/As respostas pararam de chegar às clientes/)
    expect(band.textContent).toMatch(/38 respostas não chegaram; nas Conversas aparecem como «Não enviada»\./)
    const cta = screen.getByRole('link', { name: /Cadastrar cartão no WhatsApp Manager/ })
    expect(cta.getAttribute('href')).toBe('https://business.facebook.com/wa/manage/')
    expect(screen.queryByRole('link', { name: /Ver gastos/ })).toBeNull()
    expect(screen.getByText(/Com o cartão, a entrega volta logo/)).toBeTruthy()
    expect(screen.getByText(/Sem cartão, também não são entregues/)).toBeTruthy()
  })

  it('no singular e sem a frase das Conversas quando não há respostas recusadas', () => {
    const { unmount } = render(<WhatsappMonthCardView view={monthUsageView({ ...blocked, undeliveredReplies: 1 })} />)
    expect(screen.getByRole('status').textContent).toMatch(/1 resposta não chegou; nas Conversas aparece como «Não enviada»\./)
    unmount()
    render(<WhatsappMonthCardView view={monthUsageView({ ...blocked, replies: 400, undeliveredReplies: 0 })} />)
    expect(screen.getByRole('status').textContent).not.toMatch(/Não enviada/)
    expect(screen.getByText('respostas de 1.000 sem custo')).toBeTruthy()
  })
})

describe('WhatsappMonthCard', () => {
  it('lê a contagem da clínica e mostra o cartão', async () => {
    const getWhatsappMonthUsage = vi.fn().mockResolvedValue(base)
    const api = { getWhatsappMonthUsage } as unknown as PanelApi
    render(<WhatsappMonthCard api={api} tenantId="t1" generation={1} />)
    await waitFor(() => expect(screen.getByText('320')).toBeTruthy())
    expect(getWhatsappMonthUsage).toHaveBeenCalledWith('t1', expect.objectContaining({ generation: 1 }))
  })

  it('se a leitura falha, diz numa linha e não esconde o resto da tela', async () => {
    const api = { getWhatsappMonthUsage: vi.fn().mockRejectedValue(new Error('x')) } as unknown as PanelApi
    render(<WhatsappMonthCard api={api} tenantId="t1" generation={1} />)
    await waitFor(() => expect(screen.getByText('Não foi possível carregar as mensagens do mês.')).toBeTruthy())
  })
})
