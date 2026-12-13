import { UserRound } from 'lucide-react'
import { avatarInitials } from '../../ui/avatarInitials'

/** Conteúdo do avatar: as iniciais ou, sem letras no rótulo (telefone), o ícone de pessoa. */
export function AvatarMark({ label }: { label: string | null | undefined }) {
  const text = avatarInitials(label)
  if (text) return <>{text}</>
  return <UserRound aria-hidden="true" size="1.15em" strokeWidth={2} />
}
