import { describe, expect, it } from 'vitest'
import { CLERK_USER_LIST_MAX, createClerkStaffProfileReader, type ClerkUserListClient } from './staff-profile'

const user = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  firstName: `Nome`,
  lastName: id,
  fullName: null,
  username: null,
  primaryEmailAddressId: 'e1',
  emailAddresses: [{ id: 'e1', emailAddress: `${id}@Exemplo.test` }],
  ...over,
})

function fakeClient(fail: (ids: string[]) => boolean = () => false) {
  const calls: string[][] = []
  const client: ClerkUserListClient = {
    users: {
      async getUserList({ userId }) {
        calls.push(userId)
        if (fail(userId)) throw new Error('clerk_down')
        // Simula uma conta apagada: «gone» nunca volta.
        return { data: userId.filter((id) => id !== 'gone').map((id) => user(id)) }
      },
    },
  }
  return { client, calls }
}

describe('createClerkStaffProfileReader (lote, DEC-247)', () => {
  it('uma chamada por até 100 ids, sem repetidos; nome e e-mail normalizado', async () => {
    const { client, calls } = fakeClient()
    const ids = Array.from({ length: CLERK_USER_LIST_MAX + 5 }, (_, i) => `u${i}`)
    const out = await createClerkStaffProfileReader(client).readStaffProfiles([...ids, 'u0', ''])
    expect(calls.map((c) => c.length)).toEqual([100, 5])
    expect(out.size).toBe(105)
    expect(out.get('u3')).toEqual({ displayName: 'Nome u3', email: 'u3@exemplo.test' })
  })

  it('quem o Clerk não devolve e os ids de um lote que falha ficam sem nome', async () => {
    const { client } = fakeClient((ids) => ids.includes('u100'))
    const ids = [...Array.from({ length: 101 }, (_, i) => `u${i}`), 'gone']
    const out = await createClerkStaffProfileReader(client).readStaffProfiles(ids)
    expect(out.get('u0')?.displayName).toBe('Nome u0')
    expect(out.get('u100')).toEqual({ displayName: null, email: null })
    expect(out.get('gone')).toEqual({ displayName: null, email: null })
  })

  it('lista vazia não chama o Clerk', async () => {
    const { client, calls } = fakeClient()
    expect((await createClerkStaffProfileReader(client).readStaffProfiles([])).size).toBe(0)
    expect(calls).toEqual([])
  })
})
