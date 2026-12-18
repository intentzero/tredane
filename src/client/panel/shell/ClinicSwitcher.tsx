import { ArrowRight, Check, ChevronDown, ChevronsUpDown, LayoutGrid, Search } from 'lucide-react'
import { useState } from 'react'
import {
  Autocomplete,
  Button,
  Dialog,
  Header,
  Heading,
  Input,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Modal,
  ModalOverlay,
  Popover,
  SearchField,
  Separator,
  useFilter,
} from 'react-aria-components'
import type { TenantSummary } from '../api'
import { markPickingClinic } from '../auth/session'
import type { PanelArea } from '../routes'
import { areaRoute, homeRoute, navigatePanel } from '../routes'
import { useMediaQuery } from '../ui/useMediaQuery'
import { MEDIA } from '../ui/breakpoints'
import { clinicInitials, clinicTone } from './clinicTone'

const SEE_ALL = '__todas__'
/** A partir de quantas clínicas o menu do desktop ganha o campo de busca. */
export const CLINIC_SEARCH_FROM = 6

function roleLabel(role: TenantSummary['role']): string {
  if (role === 'owner') return 'Responsável'
  if (role === 'professional') return 'Profissional'
  return 'Atendente'
}

/**
 * Iniciais num quadrado com a cor da clínica (sai do id, nunca do nome). Com logotipo (DEC-340), o
 * logotipo no mesmo lugar, num selo claro nos dois temas; o painel continua violeta (sem acento).
 */
function ClinicInitials({
  tenantId,
  name,
  size,
  logoUrl,
}: {
  tenantId: string
  name: string
  size?: 'lg'
  logoUrl?: string | null
}) {
  const [failed, setFailed] = useState(false)
  const cls = `clinic-initials${size === 'lg' ? ' clinic-initials--lg' : ''}`
  if (logoUrl && !failed) {
    return (
      <span className={`${cls} clinic-initials--logo`} data-theme="light" aria-hidden="true">
        <img src={logoUrl} alt="" decoding="async" onError={() => setFailed(true)} />
      </span>
    )
  }
  return (
    <span className={cls} data-tone={clinicTone(tenantId)} aria-hidden="true">
      {clinicInitials(name)}
    </span>
  )
}

/** Papel e, nas clínicas de teste (campo `test`, DEC-269), «· Teste»: nunca se deduz do nome. */
function ClinicMeta({ role, test, className }: { role?: string; test?: boolean; className: string }) {
  if (!role && !test) return null
  return (
    <span className={className}>
      {role}
      {role && test ? <span aria-hidden="true"> · </span> : null}
      {test ? <span className="panel-clinic-tag">Teste</span> : null}
    </span>
  )
}

type Props = {
  /** Clínica ativa. */
  tenantId: string
  name: string
  /** Área aberta: a troca recarrega esta mesma área na clínica nova. */
  area: PanelArea
  tenants: TenantSummary[]
  /**
   * `nav`: linha de largura inteira no menu lateral do desktop (iniciais, nome inteiro em várias linhas,
   * papel e setas). `inline`: no tablet, texto com chevron; no celular, cápsula com as iniciais (DEC-308).
   */
  variant?: 'inline' | 'nav'
  /** Papel na clínica ativa, por baixo do nome (só no `nav`). */
  roleLabel?: string
}

/**
 * Troca de clínica sem sair da tela (DEC-017: troca explícita; ao abrir a rota da clínica nova o
 * `selectTenant` revalida o membership e limpa cache e conexões da clínica anterior). Com uma só clínica não há escolha:
 * o nome é texto. Desktop: menu (com busca a partir de seis clínicas); celular: folha de baixo.
 */
export function ClinicSwitcher({ tenantId, name, area, tenants, variant = 'inline', roleLabel: role }: Props) {
  const phone = useMediaQuery(MEDIA.phone)
  const [sheetOpen, setSheetOpen] = useState(false)
  const { contains } = useFilter({ sensitivity: 'base' })
  const nav = variant === 'nav'
  const activeIsTest = tenants.find((t) => t.tenantId === tenantId)?.test === true
  const activeLogo = tenants.find((t) => t.tenantId === tenantId)?.logoUrl ?? null

  // Conteúdo da linha do menu lateral: o nome nunca se corta, quebra em quantas linhas precisar.
  const navContent = (
    <>
      <ClinicInitials tenantId={tenantId} name={name} logoUrl={activeLogo} />
      <span className="panel-clinic-switch-copy">
        <span className="panel-clinic-switch-name">{name}</span>
        <ClinicMeta role={role} test={activeIsTest} className="panel-clinic-switch-meta" />
      </span>
    </>
  )

  if (tenants.length < 2) {
    if (nav) return <div className="panel-clinic-current">{navContent}</div>
    // DEC-308: no celular a clínica é uma cápsula na linha das ações, mesmo sem troca.
    if (phone) {
      return (
        <span className="panel-clinic-pill">
          <ClinicInitials tenantId={tenantId} name={name} logoUrl={activeLogo} />
          <span className="panel-clinic-switch-name">{name}</span>
        </span>
      )
    }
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

  const row = (t: TenantSummary, current: boolean, size?: 'lg') => (
    <>
      <ClinicInitials tenantId={t.tenantId} name={t.name} size={size} logoUrl={t.logoUrl} />
      <span className="clinic-pick-copy">
        <span className="clinic-pick-name">{t.name}</span>
        <ClinicMeta role={roleLabel(t.role)} test={t.test} className="clinic-pick-meta" />
      </span>
      {current ? (
        <Check className="clinic-pick-check" aria-hidden="true" size={size === 'lg' ? 22 : 20} strokeWidth={2.5} />
      ) : (
        <span aria-hidden="true" />
      )}
    </>
  )

  const seeAllContent = (
    <>
      <LayoutGrid aria-hidden="true" size={20} strokeWidth={2} />
      <span className="clinic-see-all-label">Ver todas as clínicas</span>
      <ArrowRight aria-hidden="true" size={18} strokeWidth={2} />
    </>
  )

  if (phone) {
    return (
      <>
        {/* DEC-308: cápsula com as iniciais na linha das ações; recolhida, ficam só as iniciais. */}
        <Button
          className="panel-clinic-switch panel-clinic-pill"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          onPress={() => setSheetOpen(true)}
        >
          <ClinicInitials tenantId={tenantId} name={name} logoUrl={activeLogo} />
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
              className="panel-sheet clinic-sheet-dialog"
              style={{ position: 'fixed', left: 0, right: 0, bottom: 0 }}
              aria-labelledby="clinic-sheet-title"
            >
              <span className="panel-sheet-handle" aria-hidden="true" />
              <Heading slot="title" id="clinic-sheet-title" className="thread-actions-title">
                Trocar de clínica
              </Heading>
              <div role="radiogroup" aria-label="Suas clínicas" className="clinic-sheet-list">
                {tenants.map((t) => {
                  const current = t.tenantId === tenantId
                  return (
                    <button
                      key={t.tenantId}
                      className={`clinic-pick clinic-pick--sheet${current ? ' clinic-pick--current' : ''}`}
                      type="button"
                      role="radio"
                      aria-checked={current}
                      onClick={() => {
                        setSheetOpen(false)
                        choose(t)
                      }}
                    >
                      {row(t, current, 'lg')}
                    </button>
                  )
                })}
              </div>
              <Separator className="clinic-menu-separator" />
              <Button
                className="clinic-see-all clinic-see-all--sheet"
                onPress={() => {
                  setSheetOpen(false)
                  seeAll()
                }}
              >
                {seeAllContent}
              </Button>
            </Dialog>
          </Modal>
        </ModalOverlay>
      </>
    )
  }

  const searchable = tenants.length >= CLINIC_SEARCH_FROM

  const menu = (
    <Menu
      className="clinic-menu"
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
      <MenuSection className="clinic-menu-section">
        <Header className="clinic-menu-header">
          {searchable ? `Suas clínicas · ${tenants.length}` : 'Suas clínicas'}
        </Header>
        {tenants.map((t) => (
          <MenuItem key={t.tenantId} id={t.tenantId} textValue={t.name} className="clinic-pick">
            {row(t, t.tenantId === tenantId)}
          </MenuItem>
        ))}
      </MenuSection>
      <Separator className="clinic-menu-separator" />
      <MenuSection selectionMode="none">
        <MenuItem id={SEE_ALL} textValue="Ver todas as clínicas" className="clinic-see-all">
          {seeAllContent}
        </MenuItem>
      </MenuSection>
    </Menu>
  )

  return (
    <MenuTrigger>
      <Button className={`panel-clinic-switch${nav ? ' panel-clinic-switch--nav' : ''}`} aria-label={label}>
        {nav ? (
          <>
            {navContent}
            <ChevronsUpDown aria-hidden="true" size={18} strokeWidth={2} />
          </>
        ) : (
          <>
            <span className="panel-clinic-switch-name">{name}</span>
            <ChevronDown aria-hidden="true" size={16} strokeWidth={2} />
          </>
        )}
      </Button>
      <Popover className="clinic-menu-popover" placement="bottom start" offset={8}>
        {searchable ? (
          <Dialog className="clinic-menu-dialog" aria-label="Trocar de clínica">
            <Autocomplete
              // «Ver todas as clínicas» fica sempre: a busca filtra só as clínicas.
              filter={(text, input, node) => node.key === SEE_ALL || contains(text, input)}
            >
              <SearchField className="clinic-menu-search" aria-label="Buscar clínica" autoFocus>
                <Search aria-hidden="true" size={18} strokeWidth={2} />
                <Input placeholder="Buscar clínica" />
              </SearchField>
              {menu}
            </Autocomplete>
          </Dialog>
        ) : (
          menu
        )}
      </Popover>
    </MenuTrigger>
  )
}
