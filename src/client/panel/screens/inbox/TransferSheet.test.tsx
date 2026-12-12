import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi, TeamMemberLite } from '../../api'
import { TransferSheet } from './TransferSheet'

afterEach(cleanup)

function member(over: Partial<TeamMemberLite>): TeamMemberLite {
  return {
    clerkUserId: 'user_x',
    displayName: null,
    email: null,
    role: 'attendant',
    status: 'active',
    manageActions: { canRevoke: false, canInvite: false, canPromote: false, canDemote: false },
    ...over,
  } as TeamMemberLite
}

function renderSheet(members: TeamMemberLite[]) {
  const api = { getTeamMembers: vi.fn(async () => ({ members })) } as unknown as PanelApi
  const onPick = vi.fn()
  render(
    <TransferSheet
      open
      tenantId="clinic-demo-a"
      api={api}
      generation={1}
      viewerClerkUserId="user_viewer"
      currentAssigneeClerkUserId={null}
      busy={false}
      onClose={() => undefined}
      onPick={onPick}
    />,
  )
  return onPick
}

describe('TransferSheet — quem não tem nome aparece pelo e-mail (DEC-175)', () => {
  it('dois atendentes sem nome são distintos e nunca «Atendente»', async () => {
    renderSheet([
      member({ clerkUserId: 'user_a', email: 'bruno@belapele.example' }),
      member({ clerkUserId: 'user_b', email: 'carla@belapele.example' }),
      member({ clerkUserId: 'user_c', email: 'dora@belapele.example', role: 'owner' }),
      member({ clerkUserId: 'user_d', displayName: 'Ana Souza', email: 'ana@belapele.example' }),
    ])
    expect(await screen.findByRole('button', { name: 'bruno@belapele.example' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'carla@belapele.example' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'dora@belapele.example' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ana Souza' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^(Atendente|Responsável)( \d+)?$/ })).toBeNull()
  })

  it('ao escolher, envia o nome do cadastro ou null — nunca o e-mail nem o papel', async () => {
    const onPick = renderSheet([
      member({ clerkUserId: 'user_a', email: 'bruno@belapele.example' }),
      member({ clerkUserId: 'user_d', displayName: '  Ana Souza ', email: 'ana@belapele.example' }),
    ])
    fireEvent.click(await screen.findByRole('button', { name: 'bruno@belapele.example' }))
    expect(onPick).toHaveBeenLastCalledWith({ clerkUserId: 'user_a', displayName: null })
    fireEvent.click(screen.getByRole('button', { name: 'Ana Souza' }))
    expect(onPick).toHaveBeenLastCalledWith({ clerkUserId: 'user_d', displayName: 'Ana Souza' })
  })
})
