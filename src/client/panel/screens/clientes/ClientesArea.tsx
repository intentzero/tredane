import { Users } from 'lucide-react'
import { useRef } from 'react'
import { useAuthSession } from '../../auth/AuthContext'
import { useTenant } from '../../tenant/TenantContext'
import { LoadingState } from '../../states/StatusScreens'
import type { ClientesListFilter, ClientesSection } from '../../routes'
import { useMediaQuery } from '../../ui/useMediaQuery'
import { MEDIA } from '../../ui/breakpoints'
import { InboxContactScreen } from '../inbox/InboxContact'
import { ClientesList } from './ClientesList'
import { ClientesViewSwitch } from './ClientesViewSwitch'
import { useDetailEntry } from '../../../ui/stepMotion'
import { useDetailDismiss } from '../../ui/DetailDrawer'
import { navigatePanel } from '../../routes'

type Props = {
  tenantId: string
  section: ClientesSection
  contactId?: string
  filter?: ClientesListFilter
}

/**
 * Área Clientes (Opção C Confirmada, Paulo 31/10/2026): lista + ficha partilhada com Contato.
 * Fase 1 = só leitura (dados, conversas, horários). Sem prontuário; Histórico e sexo pela DEC-281.
 * Desktop: chrome em `.panel-shell-header` (como Agenda); coluna da lista só busca/filtros/lista.
 */
export function ClientesArea({ tenantId, section, contactId, filter }: Props) {
  const { api, status } = useAuthSession()
  const { generation, active } = useTenant()
  const wide = useMediaQuery(MEDIA.desktop)
  // DEC-334: no celular Clientes tem «Em andamento · Todas» por cima da lista.
  const phone = useMediaQuery(MEDIA.phone)
  const isOwner = active.phase === 'ready' && active.context.role === 'owner'
  // DEC-324: no desktop, trocar de cliente faz a ficha esmaecer e subir 8 px.
  const fichaRef = useRef<HTMLElement | null>(null)
  useDetailEntry(fichaRef, wide && section === 'ficha' && contactId ? contactId : null)
  // DEC-372 (3): a ficha é a coluna ao lado da lista; Esc fecha-a e o foco volta à linha.
  useDetailDismiss(fichaRef, {
    isOpen: wide && section === 'ficha' && !!contactId,
    onClose: () => navigatePanel({ kind: 'area', area: 'clientes', tenantId, section: 'lista' }),
  })

  if (!api || status.phase !== 'ready') {
    return <LoadingState label="Preparando sessão…" />
  }

  if (wide) {
    return (
      <div className="clientes-2col">
        <section className="clientes-2col-list" aria-label="Lista de clientes">
          <ClientesList
            tenantId={tenantId}
            api={api}
            generation={generation}
            activeContactId={section === 'ficha' ? contactId : undefined}
            initialFilter={filter}
          />
        </section>
        <section ref={fichaRef} tabIndex={-1} className="clientes-2col-ficha" aria-label="Ficha">
          {section === 'ficha' && contactId ? (
            <InboxContactScreen
              tenantId={tenantId}
              contactId={contactId}
              api={api}
              generation={generation}
              isOwner={isOwner}
              origin="clientes"
            />
          ) : (
            <div className="clientes-empty-pane">
              <Users aria-hidden size={40} strokeWidth={1.6} />
              <h2>Escolha um cliente</h2>
              <p>
                A ficha mostra os mesmos dados do Contato da conversa — sem precisar de abrir a
                thread.
              </p>
            </div>
          )}
        </section>
      </div>
    )
  }

  if (section === 'ficha' && contactId) {
    return (
      <InboxContactScreen
        tenantId={tenantId}
        contactId={contactId}
        api={api}
        generation={generation}
        isOwner={isOwner}
        origin="clientes"
      />
    )
  }

  return (
    <div className="clientes-mobile">
      {phone ? <ClientesViewSwitch tenantId={tenantId} current="todas" /> : null}
      <ClientesList
        tenantId={tenantId}
        api={api}
        generation={generation}
        initialFilter={filter}
      />
    </div>
  )
}
