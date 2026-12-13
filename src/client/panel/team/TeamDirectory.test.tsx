import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi, TeamMemberLite } from '../api'
import { assigneeLine, previewLine } from '../screens/inbox/format'
import { TeamDirectoryProvider, staffLabel, useStaffLabel } from './TeamDirectory'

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

const dir = new Map<string, TeamMemberLite>([
  ['user_bruno', member({ clerkUserId: 'user_bruno', email: 'bruno@belapele.example' })],
  ['user_ana', member({ clerkUserId: 'user_ana', displayName: 'Ana Souza', email: 'ana@belapele.example' })],
  ['user_vazio', member({ clerkUserId: 'user_vazio' })],
])

describe('staffLabel — o painel nomeia quem atende pela pessoa, não pelo nome do WhatsApp', () => {
  it.each([
    ['sem nome no cadastro: o e-mail, não «Equipe»', 'user_bruno', 'Equipe', 'bruno@belapele.example'],
    ['com nome: o nome inteiro do cadastro', 'user_ana', 'Ana', 'Ana Souza'],
    ['nem nome nem e-mail na lista: o nome guardado', 'user_vazio', 'Equipe', 'Equipe'],
    ['saiu da clínica: o nome guardado', 'user_saiu', 'Carla', 'Carla'],
    ['saiu e sem nome guardado: o texto de reserva', 'user_saiu', null, 'Outra pessoa'],
  ])('%s', (_case, id, stored, expected) => {
    expect(staffLabel(dir, id, stored, 'Outra pessoa')).toBe(expected)
  })

  it('sem diretório (a lista ainda não chegou): o nome guardado', () => {
    expect(staffLabel(null, 'user_bruno', 'Equipe', 'Outra pessoa')).toBe('Equipe')
  })
})

describe('linhas da conversa usam o diretório', () => {
  const conv = {
    assigneeClerkUserId: 'user_bruno',
    assigneeDisplayName: 'Equipe',
    lastMessagePreview: 'Olá, tudo bem?',
    lastMessageDirection: 'outbound',
    lastOutboundAuthorClerkUserId: 'user_bruno',
    lastOutboundAuthorDisplayName: 'Equipe',
  } as unknown as Parameters<typeof assigneeLine>[0]
  const label = (id: string | null | undefined, stored: string | null | undefined, fb: string) =>
    staffLabel(dir, id, stored, fb)

  it('quem atende e o autor da prévia aparecem pelo e-mail', () => {
    expect(assigneeLine(conv, 'user_viewer', label)).toBe('bruno@belapele.example')
    expect(previewLine(conv, 'user_viewer', label)).toContain('bruno@belapele.example: ')
  })

  it('você continua «Você» e a IA continua IA', () => {
    expect(assigneeLine(conv, 'user_bruno', label)).toBe('Você')
    expect(
      assigneeLine({ ...conv, assigneeClerkUserId: 'system:ai-autodraft', assigneeDisplayName: 'IA' }, null, label),
    ).toBe('IA')
  })
})

describe('TeamDirectoryProvider', () => {
  function Probe() {
    const staffName = useStaffLabel()
    return <p>{staffName('user_bruno', 'Equipe', 'Outra pessoa')}</p>
  }

  it('carrega a equipe da clínica e a tela mostra o e-mail de quem não tem nome', async () => {
    const api = {
      getTeamMembers: vi.fn(async () => ({ members: [...dir.values()] })),
    } as unknown as PanelApi
    render(
      <TeamDirectoryProvider tenantId="clinic-demo-a" api={api} generation={1}>
        <Probe />
      </TeamDirectoryProvider>,
    )
    expect(await screen.findByText('bruno@belapele.example')).toBeTruthy()
    expect(api.getTeamMembers).toHaveBeenCalledTimes(1)
  })

  it('se a lista falha, fica o nome guardado', async () => {
    const api = { getTeamMembers: vi.fn(async () => Promise.reject(new Error('403'))) } as unknown as PanelApi
    render(
      <TeamDirectoryProvider tenantId="clinic-demo-a" api={api} generation={1}>
        <Probe />
      </TeamDirectoryProvider>,
    )
    await vi.waitFor(() => expect(api.getTeamMembers).toHaveBeenCalled())
    expect(screen.getByText('Equipe')).toBeTruthy()
  })

  it('sem provider (tela isolada): o nome guardado', () => {
    render(<Probe />)
    expect(screen.getByText('Equipe')).toBeTruthy()
  })
})

/*
 * A classe fecha-se aqui: nenhuma tela do painel mostra `assigneeDisplayName` (o nome
 * guardado para o contato) sem passar por `staffName`/`label`. Escrevê-lo num pedido
 * (`assigneeDisplayName: …`) e o caso da IA em format.ts são permitidos.
 */
describe('nenhuma tela mostra o nome de quem atende sem o diretório', () => {
  const panelDir = join(__dirname, '..')
  function files(d: string): string[] {
    const out: string[] = []
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      if (statSync(p).isDirectory()) out.push(...files(p))
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
    }
    return out
  }

  it('cada leitura passa por staffName ou label', () => {
    const offenders: string[] = []
    for (const f of files(panelDir)) {
      const rel = relative(panelDir, f)
      if (rel === 'api.ts' || rel === join('team', 'TeamDirectory.tsx')) continue
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (!/assigneeDisplayName/.test(line)) return
          if (/assigneeDisplayName\s*:/.test(line)) return
          if (/staffName\(|label\(/.test(line)) return
          // Só a condição «há alguém?» (dados antigos com nome e sem id); o texto vem a seguir por staffName.
          if (/assigneeClerkUserId \|\| \S*assigneeDisplayName/.test(line)) return
          if (rel === join('screens', 'inbox', 'format.ts') && /AI_ASSIGNEE_ID/.test(line)) return
          offenders.push(`${rel}:${i + 1}: ${line.trim()}`)
        })
    }
    expect(offenders).toEqual([])
  })
})

/* Nomear uma pessoa da equipe tem uma regra só (memberLabel). Um «nome || e-mail» feito à
 * mão deu «Ações para Ainda sem nome no cadastro» no ⋮ da Equipe (12/12/2026). */
describe('ninguém monta o nome de um membro à mão', () => {
  it('«displayName || e-mail» só existe em memberLabel', () => {
    const panelDir = join(__dirname, '..')
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((name) => {
        const p = join(d, name)
        if (statSync(p).isDirectory()) return walk(p)
        return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : []
      })
    const offenders: string[] = []
    for (const f of walk(panelDir)) {
      const rel = relative(panelDir, f)
      if (rel === join('team', 'memberLabel.ts') || rel === join('team', 'TeamDirectory.tsx')) continue
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/displayName\?*\.?\s*trim\(\)\s*\|\|\s*\S*(email|memberEmail)/.test(line)) {
            offenders.push(`${rel}:${i + 1}: ${line.trim()}`)
          }
        })
    }
    expect(offenders).toEqual([])
  })
})
