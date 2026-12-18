import { Bell, Check, LogOut, Monitor, Moon, SlidersHorizontal, Sun, User, UserRound } from 'lucide-react'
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
  /** Posição do menu (cabeçalho: bottom end; rail desktop: top). */
  placement?: 'bottom end' | 'top' | 'top start' | 'top end'
  /**
   * DEC-338 (5): «Avisos» no menu da conta, no lugar do sino do cabeçalho. Com o push
   * desligado neste aparelho (`avisosOff`), o avatar e o item levam um ponto âmbar; o rótulo do item
   * dizer o estado é Proposto e não se faz.
   */
  onOpenAvisos?: () => void
  avisosOff?: boolean
  /**
   * DEC-375 (6): no fundo do menu lateral do desktop, o nome e o papel aparecem ao lado do avatar.
   * Sem `roleLabel` o botão é só o avatar (cabeçalho, celular).
   */
  roleLabel?: string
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
  placement = 'bottom end',
  onOpenAvisos,
  avisosOff = false,
  roleLabel,
}: AccountMenuProps) {
  const initials = accountInitials(name, email)
  const who = name?.trim() || email?.trim() || 'sua conta'
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference())
  return (
    <MenuTrigger>
      <Button
        className={roleLabel ? 'panel-avatar-btn panel-avatar-btn--labeled' : 'panel-avatar-btn'}
        aria-label={`Conta: ${who}${roleLabel ? `, ${roleLabel}` : ''}.${onOpenAvisos && avisosOff ? ' Avisos desligados neste aparelho.' : ''} Abrir menu.`}
      >
        <span className="panel-avatar" aria-hidden="true">
          {initials || <User size={20} strokeWidth={2} />}
        </span>
        {onOpenAvisos && avisosOff ? <span className="panel-avatar-dot" aria-hidden="true" /> : null}
        {roleLabel ? (
          <span className="panel-avatar-label" aria-hidden="true">
            {name?.trim() ? <strong>{name.trim()}</strong> : null}
            <span>{roleLabel}</span>
          </span>
        ) : null}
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
              <Separator className="panel-account-sep" />
              <MenuItem id="avisos" className="panel-account-item" textValue="Avisos">
                <Bell aria-hidden="true" size={18} strokeWidth={2} />
                <span>Avisos</span>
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
