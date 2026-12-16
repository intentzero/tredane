import { describe, expect, it } from 'vitest'
import {
  isLocationAsk,
  isLocationMapOfferReply,
  LOCATION_MAP_CTA_BODY,
  LOCATION_MAP_OFFER_BODIES,
  locationMapLink,
  locationMapOfferButtons,
  locationMapOfferChoices,
  OPEN_MAP_CTA_TEXT,
  OPEN_MAP_REPLY_BUTTON_ID,
  openMapReplyButton,
  parseOpenMapReplyButton,
  locationMapOfferBody,
} from './location-map-offer'
import { toActions } from '../channel/intent'
import type { Clock } from '../../db/clock'
import type { ClinicDb } from '../store'
import { HUMAN_HANDOFF_BUTTON_ID } from './human-handoff'

const db = {} as ClinicDb
const clock = { nowMs: () => 0 } as Clock

describe('oferta Abrir mapa (opção B)', () => {
  it('reconhece paráfrases de localização sem confundir expediente', () => {
    expect(isLocationAsk('Onde fica a clínica?')).toBe(true)
    expect(isLocationAsk('Onde atendem?')).toBe(true)
    expect(isLocationAsk('onde vocês ficam?')).toBe(true)
    expect(isLocationAsk('onde é a clínica?')).toBe(true)
    expect(isLocationAsk('como chegar?')).toBe(true)
    expect(isLocationAsk('qual o endereço?')).toBe(true)
    expect(isLocationAsk('vocês atendem domingo?')).toBe(false)
    expect(isLocationAsk('Até que horas vocês atendem?')).toBe(false)
    expect(isLocationAsk('quem atende?')).toBe(false)
    expect(isLocationAsk('está atendendo hoje?')).toBe(false)
  })

  it('detecta o corpo sem URL e rejeita o formato antigo com link', () => {
    for (const body of LOCATION_MAP_OFFER_BODIES) {
      expect(isLocationMapOfferReply(body)).toBe(true)
    }
    expect(isLocationMapOfferReply('Estamos aqui: https://maps.app.goo.gl/x')).toBe(false)
    expect(isLocationMapOfferReply('Funcionamos das 09:00 às 18:00.')).toBe(false)
  })

  it('corpo fixo da oferta de mapa não leva URL (DEC-239)', () => {
    const body = locationMapOfferBody('cnv_x', 'https://maps.app.goo.gl/clinica-demo')
    expect(body).not.toMatch(/https?:\/\//i)
    expect(LOCATION_MAP_OFFER_BODIES).toContain(body)
    expect(isLocationMapOfferReply(body)).toBe(true)
  })

  it('com URL https: 1.ª bolha só o link Abrir mapa (um toque)', () => {
    const link = 'https://maps.app.goo.gl/demo'
    expect(OPEN_MAP_CTA_TEXT.length).toBeLessThanOrEqual(20)
    const offer = locationMapOfferChoices(link, db, 't', clock)
    expect(offer).toEqual({ link: locationMapLink(link) })
    expect(offer.link).toEqual({ label: OPEN_MAP_CTA_TEXT, url: link })
    expect(offer.actions).toBeUndefined()
    expect(LOCATION_MAP_CTA_BODY).toMatch(/Abrir mapa/)
  })

  it('sem URL https: fallback reply Abrir mapa + Equipe (sem Abrir agenda reply)', () => {
    expect(openMapReplyButton()).toEqual({ id: OPEN_MAP_REPLY_BUTTON_ID, title: OPEN_MAP_CTA_TEXT })
    expect(parseOpenMapReplyButton(OPEN_MAP_REPLY_BUTTON_ID)).toBe(true)
    expect(parseOpenMapReplyButton('cw:abrir-agenda')).toBe(false)
    expect(locationMapOfferButtons(db, 't', clock)).toEqual([
      { id: OPEN_MAP_REPLY_BUTTON_ID, title: OPEN_MAP_CTA_TEXT },
      { id: HUMAN_HANDOFF_BUTTON_ID, title: 'Falar com a equipe' },
    ])
    expect(locationMapOfferButtons(db, 't', clock, { serviceId: 'svc_x' })).toEqual([
      { id: OPEN_MAP_REPLY_BUTTON_ID, title: OPEN_MAP_CTA_TEXT },
      { id: HUMAN_HANDOFF_BUTTON_ID, title: 'Falar com a equipe' },
    ])
    expect(locationMapOfferChoices('', db, 't', clock)).toEqual({
      actions: toActions(locationMapOfferButtons(db, 't', clock)),
    })
    expect(locationMapOfferChoices('http://maps.example/x', db, 't', clock, { serviceId: 'svc_x' })).toEqual({
      actions: toActions(locationMapOfferButtons(db, 't', clock, { serviceId: 'svc_x' })),
    })
  })
})
