import { Bell, BellOff, Check, LogOut, Monitor, Moon, SlidersHorizontal, Sun, User, UserRound } from 'lucide-react'
import { useState } from 'react'
import {
  Button,
  Header,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Popover,
  Separator,
} from 'react-aria-components'
import {
  readThemePreference,
  saveThemePreference,
  isThemePreference,
  type ThemePreference,
} from '../theme'

const THEME_OPTIONS: { id: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { id: 'system', label: 'Sistema', Icon: Monitor },
  { id: 'light', label: 'Claro', Icon: Sun },
  { id: 'dark', label: 'Escuro', Icon: Moon },
]

export type AccountMenuProps = {
  name?: string | null
  email?: string | null
  onSignOut: () => void
  /** Abre o perfil Clerk (só em AUTH_MODE=clerk). */
  onOpenProfile?: () => void
  /**
   * DEC-331: «Configurar a clínica», só para a responsável. No celular a Clínica não está na
   * barra e o Início já não tem o atalho no cabeçalho (como no canvas).
   */
  onOpenClinic?: () => void
  /**
   * DEC-338 (5): «Avisos» vive no menu da conta (sai o sino do cabeçalho). Sem esta função o
   * item não aparece (o menu lateral do desktop ainda tem o sino; Proposto mudá-lo também).
   */
  onOpenAvisos?: () => void
  /** DEC-338 (5), DEC-248(1): o push não chega a este aparelho; o avatar leva o ponto âmbar. */
  avisosOff?: boolean
  /** Posição do menu (cabeçalho: bottom end; rail desktop: top). */
  placement?: 'bottom end' | 'top' | 'top start' | 'top end'
}

/** Iniciais (até 2) do nome; senão do e-mail; vazio quando não há dados. */
export function accountInitials(name?: string | null, email?: string | null): string {
  const n = (name ?? '').trim()
  if (n) {
    const parts = n.split(/\s+/).filter(Boolean)
    const first = parts[0]?.[0] ?? ''
    const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : ''
    return (first + last).toUpperCase()
  }
  const e = (email ?? '').trim()
  return e ? e[0]!.toUpperCase() : ''
}

/** Avatar no cabeçalho / rail com menu da conta (perfil Clerk opcional + Sair). */
export function AccountMenu({
  name,
  email,
  onSignOut,
  onOpenProfile,
  onOpenClinic,
  onOpenAvisos,
  avisosOff = false,
  placement = 'bottom end',
}: AccountMenuProps) {
  const initials = accountInitials(name, email)
  const who = name?.trim() || email?.trim() || 'sua conta'
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference())
  return (
    <MenuTrigger>
      <Button
        className="panel-avatar-btn"
        aria-label={`Conta: ${who}.${avisosOff ? ' Avisos desligados neste aparelho.' : ''} Abrir menu.`}
      >
        <span className="panel-avatar" aria-hidden="true">
          {initials || <User size={20} strokeWidth={2} />}
        </span>
        {avisosOff ? <span className="panel-avatar-dot" aria-hidden="true" data-testid="avisos-dot" /> : null}
      </Button>
      <Popover className="panel-account-popover" placement={placement} offset={4}>
        <Menu
          className="panel-account-menu"
          aria-label="Menu da conta"
          onAction={(key) => {
            if (key === 'perfil') onOpenProfile?.()
            if (key === 'clinica') onOpenClinic?.()
            if (key === 'avisos') onOpenAvisos?.()
            if (key === 'sair') onSignOut()
          }}
        >
          <MenuSection>
            <Header className="panel-account-id">
              {name?.trim() ? <span className="panel-account-name">{name.trim()}</span> : null}
              {email?.trim() ? <span className="panel-account-email">{email.trim()}</span> : null}
              {!name?.trim() && !email?.trim() ? (
                <span className="panel-account-name">Sessão ativa</span>
              ) : null}
            </Header>
          </MenuSection>
          {onOpenProfile ? (
            <>
              <Separator className="panel-account-sep" />
              <MenuItem
                id="perfil"
                className="panel-account-item"
                textValue="Dados pessoais"
              >
                <UserRound aria-hidden="true" size={18} strokeWidth={2} />
                <span>Dados pessoais</span>
              </MenuItem>
            </>
          ) : null}
          {onOpenClinic ? (
            <>
              <Separator className="panel-account-sep" />
              <MenuItem id="clinica" className="panel-account-item" textValue="Configurar a clínica">
                <SlidersHorizontal aria-hidden="true" size={18} strokeWidth={2} />
                <span>Configurar a clínica</span>
              </MenuItem>
            </>
          ) : null}
          {onOpenAvisos ? (
            <>
              {onOpenClinic ? null : <Separator className="panel-account-sep" />}
              <MenuItem id="avisos" className="panel-account-item" textValue="Avisos">
                {avisosOff ? (
                  <BellOff aria-hidden="true" size={18} strokeWidth={2} />
                ) : (
                  <Bell aria-hidden="true" size={18} strokeWidth={2} />
                )}
                <span className="panel-account-item-label">Avisos</span>
                {avisosOff ? <span className="panel-account-item-dot" aria-hidden="true" /> : null}
              </MenuItem>
            </>
          ) : null}
          <Separator className="panel-account-sep" />
          <MenuSection
            aria-label="Aparência"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[theme]}
            onSelectionChange={(keys) => {
              const next = [...keys][0]
              if (isThemePreference(next)) {
                setTheme(next)
                saveThemePreference(next)
              }
            }}
          >
            <Header className="panel-account-section-title">Aparência</Header>
            {THEME_OPTIONS.map(({ id, label, Icon }) => (
              <MenuItem key={id} id={id} className="panel-account-item" textValue={label}>
                {({ isSelected }) => (
                  <>
                    <Icon aria-hidden="true" size={18} strokeWidth={2} />
                    <span className="panel-account-item-label">{label}</span>
                    {isSelected ? <Check aria-hidden="true" size={16} strokeWidth={2.5} /> : null}
                  </>
                )}
              </MenuItem>
            ))}
          </MenuSection>
          <Separator className="panel-account-sep" />
          <MenuItem id="sair" className="panel-account-item panel-account-item--danger" textValue="Sair">
            <LogOut aria-hidden="true" size={18} strokeWidth={2} />
            <span>Sair</span>
          </MenuItem>
        </Menu>
      </Popover>
    </MenuTrigger>
  )
}
