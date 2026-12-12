import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { PanelApi, TeamMemberLite } from '../api'
import { memberLabel } from './memberLabel'

/**
 * Como o painel nomeia quem atende (12/12/2026).
 *
 * A conversa guarda `assigneeDisplayName` para o contato: o primeiro nome ou «Equipe»,
 * nunca o e-mail, porque o aviso de troca de mãos vai ao WhatsApp (DEC-274). O painel
 * não deve mostrar esse nome: para quem ainda não tem nome no cadastro ficava «Equipe»
 * no cabeçalho, na lista e no painel do contato, enquanto a Equipe mostra o e-mail
 * (DEC-175). Aqui o painel resolve a pessoa pelo id contra a equipe da clínica ativa e
 * usa `memberLabel`; o nome guardado só serve quando a pessoa não está na lista (saiu
 * da clínica, a lista ainda não chegou, ou a tela corre sem diretório).
 */
type Directory = ReadonlyMap<string, TeamMemberLite>

const TeamDirectoryContext = createContext<Directory | null>(null)

export function TeamDirectoryProvider({
  tenantId,
  api,
  generation,
  children,
}: {
  tenantId: string
  api: PanelApi | null
  generation: number
  children: ReactNode
}) {
  const [directory, setDirectory] = useState<Directory | null>(null)

  useEffect(() => {
    setDirectory(null)
    if (!api) return
    let cancelled = false
    api
      .getTeamMembers(tenantId, { generation, expectGeneration: () => generation })
      .then((res) => {
        if (cancelled) return
        setDirectory(new Map(res.members.map((m) => [m.clerkUserId, m])))
      })
      // Sem lista (sem permissão, rede): fica o nome guardado, como antes.
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [api, tenantId, generation])

  return <TeamDirectoryContext.Provider value={directory}>{children}</TeamDirectoryContext.Provider>
}

/** Nome de uma pessoa da equipe no painel, a partir do id e do nome guardado. */
export function staffLabel(
  directory: Directory | null,
  clerkUserId: string | null | undefined,
  storedName: string | null | undefined,
  fallback: string,
): string {
  const stored = storedName?.trim() || null
  const member = clerkUserId ? directory?.get(clerkUserId) : undefined
  if (member && (member.displayName?.trim() || member.email?.trim())) return memberLabel(member)
  return stored ?? fallback
}

export type StaffLabel = (
  clerkUserId: string | null | undefined,
  storedName: string | null | undefined,
  fallback: string,
) => string

/** Sem `TeamDirectoryProvider` devolve o nome guardado (telas isoladas e testes). */
export function useStaffLabel(): StaffLabel {
  const directory = useContext(TeamDirectoryContext)
  return useCallback<StaffLabel>(
    (clerkUserId, storedName, fallback) => staffLabel(directory, clerkUserId, storedName, fallback),
    [directory],
  )
}
