import { describe, expect, it } from 'vitest'
import { CLIENT_WEB_CTA_TEXT, openAgendaReplyButton } from '../../clientweb/offer'
import { augmentIntentWithHumanTeam, HUMAN_HANDOFF_BUTTON_ID, HUMAN_HANDOFF_BUTTON_TITLE } from '../ai/human-handoff'
import { locationMapOfferButtons, OPEN_MAP_CTA_TEXT } from '../ai/location-map-offer'
import { OUTBOUND_PURPOSES, outboundIntent, toActions, type OutboundIntent } from '../channel/intent'
import { POST_BOOKING_BUTTONS, priceFollowupInteractiveButtons } from '../followup/post-booking'
import { PRESENCE_BUTTONS } from '../followup/presence'
import { reviewFlagAckInteractiveButtons } from '../inbox/review-flag'
import { NOTICE_AGENDA_TITLE, NOTICE_TALK_TITLE } from '../scheduling/appointment-notice'
import { NOTICE_PURPOSES } from '../scheduling/appointment-notice-view'
import { ValidationError } from '../errors'
import {
  applyWhatsappIntent,
  renderWhatsappIntent,
  WHATSAPP_CAPABILITIES,
  WHATSAPP_PRE_APPROVED,
} from './render'
import { SYNTHETIC_WHATSAPP_TEMPLATES } from './templates'

/*
 * Intenção de saída e capacidades (ADR-0024 F2, DEC-335). O domínio diz o que quer dizer; o
 * adaptador WhatsApp decide a forma. Estes testes provam que a forma é a mesma que o envio
 * gravava antes da F2 e que os limites do canal valem para todas as respostas fixas.
 */

const open = { windowOpen: true }
const closed = { windowOpen: false }
const a = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id_${i}`, label: `Opção ${i}` }))

describe('renderizar no WhatsApp', () => {
  it('texto só, respostas até três como botões, link como cta_url', () => {
    expect(renderWhatsappIntent(outboundIntent('resposta', 'Olá'), open)).toEqual({ body: 'Olá' })
    expect(renderWhatsappIntent(outboundIntent('resposta', 'Olá', { actions: a(3) }), open)).toEqual({
      body: 'Olá',
      interactive: { buttons: a(3).map((x) => ({ id: x.id, title: x.label })) },
    })
    expect(
      renderWhatsappIntent(
        outboundIntent('encaminhar_agenda', 'Toque', { link: { label: 'Abrir agenda', url: 'https://x.test/c/t' } }),
        open,
      ),
    ).toEqual({
      body: 'Toque',
      interactive: { ctaUrl: { displayText: 'Abrir agenda', url: 'https://x.test/c/t' } },
    })
  })

  it('mais respostas do que botões viram lista; além da lista, recusa', () => {
    const out = renderWhatsappIntent(outboundIntent('resposta', 'Escolha', { actions: a(5) }), open)
    expect(out.interactive?.list?.sections[0]?.rows).toHaveLength(5)
    expect(() => renderWhatsappIntent(outboundIntent('resposta', 'x', { actions: a(11) }), open)).toThrow(
      ValidationError,
    )
  })

  it('respostas e link na mesma mensagem é recusado', () => {
    const intent: OutboundIntent = {
      purpose: 'resposta',
      text: 'x',
      actions: a(1),
      link: { label: 'Abrir agenda', url: 'https://x.test' },
    }
    expect(() => renderWhatsappIntent(intent, open)).toThrow(/link/)
  })

  it('sem botão de link no canal, o link sai como texto com o URL (DEC-335 (4))', () => {
    const out = renderWhatsappIntent(
      outboundIntent('resposta', 'Veja', { link: { label: 'Abrir mapa', url: 'https://m.test/x' } }),
      open,
      { ...WHATSAPP_CAPABILITIES, link: false },
    )
    expect(out).toEqual({ body: 'Veja\nhttps://m.test/x' })
  })

  it('fora da janela, o propósito escolhe a mensagem pré-aprovada e as respostas viram payloads', () => {
    const intent: OutboundIntent = {
      purpose: 'confirmar_presenca',
      text: 'texto livre',
      actions: a(2),
      preApproved: { facts: { nome_contato: 'Ana' }, actions: a(2) },
    }
    expect(renderWhatsappIntent(intent, closed)).toEqual({
      template: {
        name: 'tredane_confirmacao_presenca',
        language: 'pt_BR',
        params: { nome_contato: 'Ana' },
        quickReplyPayloads: ['id_0', 'id_1'],
      },
    })
    // Dentro da janela a mesma intenção é o texto com botões.
    expect(renderWhatsappIntent(intent, open).interactive?.buttons).toHaveLength(2)
  })

  it('fora da janela, sem mensagem pré-aprovada, sai a forma livre e o envio recusa-a como sempre', () => {
    expect(renderWhatsappIntent(outboundIntent('resposta', 'Olá'), closed)).toEqual({ body: 'Olá' })
  })

  it('a intenção não se junta à forma no mesmo pedido', () => {
    expect(() =>
      applyWhatsappIntent({ body: 'texto', intent: null }, outboundIntent('resposta', 'Olá'), open),
    ).toThrow(/intenção ou a forma/)
  })
})

describe('mensagens pré-aprovadas', () => {
  it('cada propósito com mensagem pré-aprovada tem o modelo no catálogo', () => {
    for (const [purpose, name] of Object.entries(WHATSAPP_PRE_APPROVED)) {
      expect(OUTBOUND_PURPOSES, purpose).toContain(purpose)
      expect(SYNTHETIC_WHATSAPP_TEMPLATES.some((t) => t.name === name), name).toBe(true)
    }
  })

  it('cada aviso sobre um horário tem a sua mensagem pré-aprovada', () => {
    for (const purpose of Object.values(NOTICE_PURPOSES)) {
      expect(WHATSAPP_PRE_APPROVED[purpose], purpose).toBeTruthy()
    }
  })
})

describe('capacidades: as respostas fixas cabem no canal (ADR-0024 §3.3)', () => {
  const caps = WHATSAPP_CAPABILITIES
  const fixedActions = [
    ...toActions([openAgendaReplyButton(), openAgendaReplyButton('svc_x')]),
    { id: HUMAN_HANDOFF_BUTTON_ID, label: HUMAN_HANDOFF_BUTTON_TITLE },
    ...toActions(Object.values(PRESENCE_BUTTONS).map((b) => ({ id: b.idSuffix, title: b.title }))),
    ...toActions(Object.values(POST_BOOKING_BUTTONS).map((b) => ({ id: b.idSuffix, title: b.title }))),
    ...toActions(priceFollowupInteractiveButtons()),
    ...toActions(reviewFlagAckInteractiveButtons('cnv_x')),
    ...toActions(locationMapOfferButtons(null as never, 't', null as never)),
    { id: 'notice:agenda', label: NOTICE_AGENDA_TITLE },
    { id: 'notice:talk', label: NOTICE_TALK_TITLE },
  ]

  it.each(fixedActions.map((x) => [x.label, x] as const))('«%s» cabe num botão', (_label, action) => {
    expect(action.label.length).toBeGreaterThan(0)
    expect(action.label.length).toBeLessThanOrEqual(caps.maxActionLabel)
  })

  it('os links fixos cabem no botão de link', () => {
    for (const label of [CLIENT_WEB_CTA_TEXT, OPEN_MAP_CTA_TEXT]) {
      expect(label.length, label).toBeLessThanOrEqual(caps.maxLinkLabel)
    }
  })

  it('cada conjunto fixo de respostas cabe nos botões, com Equipe quando o domínio a junta', () => {
    const sets = [
      toActions(priceFollowupInteractiveButtons()),
      toActions(reviewFlagAckInteractiveButtons('cnv_x')),
      toActions(locationMapOfferButtons(null as never, 't', null as never)),
    ]
    for (const actions of sets) {
      const augmented = augmentIntentWithHumanTeam(outboundIntent('resposta', 'x', { actions }), caps)
      expect(augmented.actions!.length).toBeLessThanOrEqual(caps.maxActions)
    }
  })
})

describe('«Falar com a equipe» sobre a intenção (DEC-216)', () => {
  const caps = WHATSAPP_CAPABILITIES
  it('junta Equipe quando há botão livre, nunca com link nem com Equipe ou Abrir agenda já presentes', () => {
    const one = augmentIntentWithHumanTeam(outboundIntent('resposta', 'x', { actions: a(1) }), caps)
    expect(one.actions!.map((x) => x.id)).toEqual(['id_0', HUMAN_HANDOFF_BUTTON_ID])
    const full = outboundIntent('resposta', 'x', { actions: a(3) })
    expect(augmentIntentWithHumanTeam(full, caps)).toBe(full)
    const link = outboundIntent('resposta', 'x', { link: { label: 'Abrir agenda', url: 'https://x' } })
    expect(augmentIntentWithHumanTeam(link, caps)).toBe(link)
    const agenda = outboundIntent('resposta', 'x', { actions: toActions([openAgendaReplyButton()]) })
    expect(augmentIntentWithHumanTeam(agenda, caps)).toBe(agenda)
    const none = outboundIntent('resposta', 'x')
    expect(augmentIntentWithHumanTeam(none, caps)).toBe(none)
  })

  it('numa lista junta Equipe como linha enquanto houver lugar', () => {
    const list = augmentIntentWithHumanTeam(outboundIntent('resposta', 'x', { actions: a(5) }), caps)
    expect(list.actions).toHaveLength(6)
    const fullList = outboundIntent('resposta', 'x', { actions: a(caps.maxListRows) })
    expect(augmentIntentWithHumanTeam(fullList, caps)).toBe(fullList)
  })
})
