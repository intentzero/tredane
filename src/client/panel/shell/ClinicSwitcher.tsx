import { Check, ChevronDown, ChevronsUpDown } from 'lucide-react'
import { useState } from 'react'
import {
  Button,
  Dialog,
  Heading,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Modal,
  ModalOverlay,
  Popover,
  Separator,
} from 'react-aria-components'
import type { TenantSummary } from '../api'
import { markPickingClinic } from '../auth/session'
import type { PanelArea } from '../routes'
import { areaRoute, homeRoute, navigatePanel } from '../routes'
import { useMediaQuery } from '../ui/useMediaQuery'

const SEE_ALL = '__todas__'

function roleLabel(role: TenantSummary['role']): string {
  return role === 'owner' ? 'Responsável' : 'Atendente'
}

/** Etiqueta das clínicas de teste (campo `test`, DEC-269): nunca se deduz do nome. */
function TestTag() {
  return <span className="panel-clinic-tag">Teste</span>
}

function clinicInitials(name: string): string {
  const parts = name.replace(/\([^)]*\)/g, '').trim().split(/\s+/).filter(Boolean)
  const significant = parts.filter((p) => p.length > 2)
  const pick = (significant.length >= 2 ? significant : parts).slice(0, 2)
  return pick.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
}

type Props = {
  /** Clínica ativa. */
  tenantId: string
  name: string
  /** Área aberta: a troca recarrega esta mesma área na clínica nova. */
  area: PanelArea
  tenants: TenantSummary[]
  /**
   * `nav`: cápsula de largura inteira no menu lateral do desktop (iniciais, nome em até duas linhas,
   * papel e setas). `inline`: texto com chevron, no cabeçalho do celular e do tablet.
   */
  variant?: 'inline' | 'nav'
  /** Papel na clínica ativa, por baixo do nome (só no `nav`). */
  roleLabel?: string
}

/**
 * Troca de clínica sem sair da tela (DEC-017: troca explícita; ao abrir a rota da clínica nova o
 * `selectTenant` revalida o membership e limpa cache e conexões da clínica anterior). Com uma só clínica não há escolha:
 * o nome é texto. Desktop: menu; celular: folha de baixo.
 */
export function ClinicSwitcher({ tenantId, name, area, tenants, variant = 'inline', roleLabel: role }: Props) {
  const phone = useMediaQuery('(max-width: 767.98px)')
  const [sheetOpen, setSheetOpen] = useState(false)
  const nav = variant === 'nav'
  const activeIsTest = tenants.find((t) => t.tenantId === tenantId)?.test === true

  // Conteúdo da cápsula do menu lateral: o nome inteiro fica no `title` quando corta em duas linhas.
  const navContent = (
    <>
      <span className="panel-clinic-switch-avatar" aria-hidden="true">
        {clinicInitials(name)}
      </span>
      <span className="panel-clinic-switch-copy">
        <span className="panel-clinic-switch-name" title={name}>
          {name}
        </span>
        {role || activeIsTest ? (
          <span className="panel-clinic-switch-meta">
            {role}
            {activeIsTest ? <TestTag /> : null}
          </span>
        ) : null}
      </span>
    </>
  )

  if (tenants.length < 2) {
    if (nav) return <div className="panel-clinic-current">{navContent}</div>
    return <span className="panel-subtitle">{name}</span>
  }

  const seeAll = () => {
    markPickingClinic()
    navigatePanel({ kind: 'clinicas' })
  }

  // A rota é a fonte de verdade da clínica ativa: o PanelRouter vê a rota nova, chama o
  // `selectTenant` (revalida o membership) e mostra a tela de estado se o acesso foi retirado.
  // Chamar `selectTenant` aqui, com a rota ainda na clínica antiga, faz o router desfazer a troca.
  const choose = (target: TenantSummary) => {
    if (target.tenantId === tenantId) return
    // A área «clinica» é só do responsável: na outra clínica pode não ser.
    // A profissional só tem a Agenda (DEC-204); quem não é responsável vai ao Início (DEC-240).
    if (target.role === 'professional') {
      navigatePanel(homeRoute(target.tenantId, target.role))
      return
    }
    const next: PanelArea = area === 'clinica' && target.role !== 'owner' ? 'inicio' : area
    navigatePanel(areaRoute(target.tenantId, next))
  }

  const label = `Clínica ativa: ${name}. Trocar de clínica.`

  const items = tenants.map((t) => {
    const current = t.tenantId === tenantId
    return { t, current }
  })

  if (phone) {
    return (
      <>
        <Button
          className="panel-clinic-switch"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          onPress={() => setSheetOpen(true)}
        >
          <span className="panel-clinic-switch-name">{name}</span>
          <ChevronDown aria-hidden="true" size={16} strokeWidth={2} />
        </Button>
        <ModalOverlay
          isOpen={sheetOpen}
          onOpenChange={setSheetOpen}
          className="panel-overlay panel-overlay--modal"
          isDismissable
        >
          <Modal>
            <Dialog
              className="panel-sheet"
              style={{ position: 'fixed', left: 0, right: 0, bottom: 0 }}
              aria-labelledby="clinic-sheet-title"
            >
              <span className="panel-sheet-handle" aria-hidden="true" />
              <Heading slot="title" id="clinic-sheet-title" className="thread-actions-title">
                Trocar de clínica
              </Heading>
              <div role="radiogroup" aria-label="As suas clínicas" className="clinic-sheet-list">
                {items.map(({ t, current }) => (
                  <button
                    key={t.tenantId}
                    className={`clinic-sheet-item${current ? ' clinic-sheet-item--current' : ''}`}
                    type="button"
                    role="radio"
                    aria-checked={current}
                    onClick={() => {
                      setSheetOpen(false)
                      choose(t)
                    }}
                  >
                    <span className="panel-clinic-avatar" aria-hidden="true">
                      {clinicInitials(t.name)}
                    </span>
                    <span className="panel-clinic-copy">
                      <span className="panel-clinic-name">{t.name}</span>
                      <span className="panel-clinic-meta">
                        {roleLabel(t.role)}
                        {current ? ' · atual' : ''}
                        {t.test ? <TestTag /> : null}
                      </span>
                    </span>
                    {current ? <Check aria-hidden="true" size={20} strokeWidth={2.5} /> : null}
                  </button>
                ))}
              </div>
              <Button
                className="panel-btn-ghost clinic-sheet-all"
                onPress={() => {
                  setSheetOpen(false)
                  seeAll()
                }}
              >
                Ver todas as clínicas
              </Button>
            </Dialog>
          </Modal>
        </ModalOverlay>
      </>
    )
  }

  return (
    <MenuTrigger>
      <Button className={`panel-clinic-switch${nav ? ' panel-clinic-switch--nav' : ''}`} aria-label={label}>
        {nav ? (
          <>
            {navContent}
            <ChevronsUpDown aria-hidden="true" size={16} strokeWidth={2} />
          </>
        ) : (
          <>
            <span className="panel-clinic-switch-name">{name}</span>
            <ChevronDown aria-hidden="true" size={16} strokeWidth={2} />
          </>
        )}
      </Button>
      <Popover className="panel-popover clinic-menu-popover" placement="bottom start">
        <Menu
          className="panel-menu clinic-menu"
          aria-label="Trocar de clínica"
          selectionMode="single"
          selectedKeys={[tenantId]}
          onAction={(key) => {
            if (key === SEE_ALL) {
              seeAll()
              return
            }
            const target = tenants.find((t) => t.tenantId === String(key))
            if (target) choose(target)
          }}
        >
          {items.map(({ t, current }) => (
            <MenuItem
              key={t.tenantId}
              id={t.tenantId}
              textValue={t.name}
              className="panel-menu-item clinic-menu-item"
            >
              <span className="panel-clinic-avatar" aria-hidden="true">
                {clinicInitials(t.name)}
              </span>
              <span className="panel-clinic-copy">
                <span className="panel-clinic-name">{t.name}</span>
                <span className="panel-clinic-meta">
                  {roleLabel(t.role)}
                  {t.test ? <TestTag /> : null}
                </span>
              </span>
              {current ? <Check aria-hidden="true" size={18} strokeWidth={2.5} /> : null}
            </MenuItem>
          ))}
          <Separator className="panel-menu-separator" />
          <MenuSection selectionMode="none">
            <MenuItem id={SEE_ALL} textValue="Ver todas as clínicas" className="panel-menu-item">
              Ver todas as clínicas
            </MenuItem>
          </MenuSection>
        </Menu>
      </Popover>
    </MenuTrigger>
  )
}
