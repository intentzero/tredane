import { describe, expect, it } from 'vitest'
import type { ContactDirectoryItem, ContactSummary } from '../clinic/inbox/types'
import { directoryContactForRole, serializeDirectoryContact } from './serialize'

/**
 * O directório Clientes passa por `serializeDirectoryContact` antes de chegar ao painel: um campo
 * novo no item que não passe aqui some em silêncio. Cada campo próprio do item tem de chegar.
 */
describe('serializeDirectoryContact', () => {
  const base = {
    id: 'ct_1',
    tenantId: 't1',
    channel: 'whatsapp',
    address: '5511999990001',
    waId: '5511999990001',
    displayName: 'Bia Fictícia',
    createdAt: 1,
    blockedAt: null,
    blockedByDisplayName: null,
    blockedReason: null,
    photoId: null,
  } as unknown as ContactDirectoryItem

  it('leva próximo horário, última visita, aniversário, ofertas e comparecimentos (DEC-281)', () => {
    const own: Required<Omit<ContactDirectoryItem, keyof ContactSummary>> = {
      nextVisit: { startsAt: 2, serviceName: 'S' },
      lastVisit: { startsAt: 1, serviceName: 'S' },
      birthday: { day: 3, month: 7 },
      offersAccepted: true,
      attended: 6,
      spentCents: 45000,
    }
    const out = serializeDirectoryContact({ ...base, ...own }) as Record<string, unknown>
    for (const [key, value] of Object.entries(own)) expect(out[key], key).toEqual(value)
  })

  it('sem filtro por etiqueta, não inventa «attended»', () => {
    const out = serializeDirectoryContact({ ...base, nextVisit: null, lastVisit: null }) as Record<string, unknown>
    expect('attended' in out).toBe(false)
  })

  it('DEC-281 (M-121): o gasto da linha só sai para a responsável', () => {
    const item = { ...base, nextVisit: null, lastVisit: null, attended: 6, spentCents: 45000 }
    expect((directoryContactForRole(item, 'owner') as Record<string, unknown>).spentCents).toBe(45000)
    for (const role of ['staff', 'professional', 'reception', '']) {
      const out = directoryContactForRole(item, role) as Record<string, unknown>
      expect('spentCents' in out, role).toBe(false)
      expect(out.attended).toBe(6)
    }
  })
})
