// @vitest-environment jsdom
/**
 * DEC-156 A+E — faixa no shell + título do separador.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../../api'
import { NeedsPersonAlerts } from './NeedsPersonAlerts'
import { resetNeedsPersonCounts, useNeedsPersonCount } from './needsPersonCount'
import { usePanelDocumentTitle } from '../../shell/documentTitle'

/** O título do separador escreve-se no shell (`usePanelDocumentTitle`), com a contagem publicada. */
function CountProbe({ tenantId }: { tenantId: string }) {
  usePanelDocumentTitle({ kind: 'area', area: 'inicio', tenantId }, 'Clínica Demo')
  return <output data-testid="np-count">{useNeedsPersonCount(tenantId)}</output>
}

vi.mock('../../pwa', () => ({
  isPushSupported: () => false,
  subscribePush: async () => undefined,
}))

function makeApi(opts: {
  needsPerson: number
  firstId?: string | null
}): PanelApi {
  return {
    listInboxConversations: async () => ({
      conversations:
        opts.needsPerson > 0 && opts.firstId
          ? [
              {
                id: opts.firstId,
                tenantId: 't',
                contactId: 'ct_1',
                status: 'open',
                assigneeClerkUserId: null,
                assigneeDisplayName: null,
                assignmentVersion: 1,
                lastMessageAt: 1,
                lastMessagePreview: 'Oi',
                lastMessageDirection: 'inbound',
                unreadCount: 0,
                createdAt: 1,
                updatedAt: 1,
                contact: {
                  id: 'ct_1',
                  displayName: 'Paulo',
                  waId: '5511900000000',
                },
              },
            ]
          : [],
      counts: {
        all: 1,
        new: 0,
        mine: 0,
        unassigned: 1,
        closed: 0,
        unread: 0,
        needsPerson: opts.needsPerson,
      },
    }),
  } as unknown as PanelApi
}

afterEach(() => {
  cleanup()
  resetNeedsPersonCounts()
  document.title = 'Tredane | Atendimento inteligente'
})

beforeEach(() => {
  document.title = 'Tredane | Atendimento inteligente'
})

describe('NeedsPersonAlerts — título do separador e selo da aba (DEC-156 E, DEC-306)', () => {
  it('altera o título, publica a contagem e não mostra faixa com needsPerson > 0', async () => {
    render(
      <>
        <NeedsPersonAlerts
          tenantId="t"
          api={makeApi({ needsPerson: 1, firstId: 'cnv_1' })}
          generation={1}
        />
        <CountProbe tenantId="t" />
      </>,
    )
    await waitFor(() => {
      expect(document.title).toBe('Precisa de alguém · Tredane')
      expect(screen.getByTestId('np-count').textContent).toBe('1')
    })
    // DEC-306: a faixa amarela do shell saiu de todas as áreas.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/precisa de alguém\. Assuma/i)).toBeNull()
  })

  it('usa contagem no título quando N > 1', async () => {
    render(
      <>
        <NeedsPersonAlerts
          tenantId="t"
          api={makeApi({ needsPerson: 3, firstId: 'cnv_1' })}
          generation={1}
        />
        <CountProbe tenantId="t" />
      </>,
    )
    await waitFor(() => {
      expect(document.title).toBe('(3) Precisa de alguém · Tredane')
      expect(screen.getByTestId('np-count').textContent).toBe('3')
    })
  })

  it('sem ninguém à espera, o título volta a ser o da tela', async () => {
    const api = makeApi({ needsPerson: 0 })
    render(
      <>
        <NeedsPersonAlerts tenantId="t" api={api} generation={1} />
        <CountProbe tenantId="t" />
      </>,
    )
    await waitFor(() =>
      expect(document.title).toBe('Início · Clínica Demo · Tredane'),
    )
    expect(screen.getByTestId('np-count').textContent).toBe('0')
  })
})
