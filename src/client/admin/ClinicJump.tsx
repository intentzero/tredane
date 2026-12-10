import { Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import type { AdminTenantRow } from './api'
import { STATE_LABEL, foldText, tenantDisplayState } from './format'
import { clinicaHref, navigateAdmin } from './routes'
import { useAdminApi } from './useAdminApi'

const MAX = 8

/**
 * «Ir para clínica» (⌘K / Ctrl+K): busca por nome ou id e abre o detalhe. Lê a mesma lista da tela
 * Clínicas (`GET /api/platform/tenants`), só metadados (DEC-018).
 */
export function ClinicJump({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const api = useAdminApi()
  const [rows, setRows] = useState<AdminTenantRow[] | 'error' | null>(null)
  const [query, setQuery] = useState('')
  // Enter carregado antes de a lista chegar: abre a primeira clínica assim que ela chegar.
  const [pendingEnter, setPendingEnter] = useState(false)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setPendingEnter(false)
    const controller = new AbortController()
    api
      .listTenants({ signal: controller.signal })
      .then((r) => {
        if (!controller.signal.aborted) setRows(r)
      })
      .catch(() => {
        if (!controller.signal.aborted) setRows('error')
      })
    return () => controller.abort()
  }, [api, open])

  const matches = useMemo(() => {
    if (!Array.isArray(rows)) return []
    const needle = foldText(query)
    return rows
      .filter((r) => !needle || foldText(r.name).includes(needle) || r.id.toLowerCase().includes(needle))
      .slice(0, MAX)
  }, [rows, query])

  const pick = (row: AdminTenantRow) => {
    setPendingEnter(false)
    onOpenChange(false)
    navigateAdmin(clinicaHref(row.id))
  }

  useEffect(() => {
    if (!pendingEnter || rows === null) return
    setPendingEnter(false)
    if (matches[0]) pick(matches[0])
  }, [pendingEnter, rows])

  return (
    <ModalOverlay className="admin-overlay" isOpen={open} onOpenChange={onOpenChange} isDismissable>
      <Modal className="admin-modal admin-modal--top">
        <Dialog className="admin-dialog admin-jump" aria-labelledby="adm-jump-title">
          <Heading slot="title" id="adm-jump-title" className="admin-visually-hidden">
            Ir para clínica
          </Heading>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (rows === null) setPendingEnter(true)
              else if (matches[0]) pick(matches[0])
            }}
          >
            <label className="admin-jump-field">
              <Search aria-hidden="true" size={18} strokeWidth={2} />
              <span className="admin-visually-hidden">Nome ou id da clínica</span>
              <input
                type="search"
                autoFocus
                placeholder="Nome ou id da clínica"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </form>
          {rows === null ? (
            <p className="admin-muted">Carregando…</p>
          ) : rows === 'error' ? (
            <p className="admin-muted">Não foi possível carregar as clínicas.</p>
          ) : matches.length === 0 ? (
            <p className="admin-muted">Nenhuma clínica com esse nome ou id.</p>
          ) : (
            <ul className="admin-jump-list" aria-label="Clínicas encontradas">
              {matches.map((r) => (
                <li key={r.id}>
                  <a
                    href={clinicaHref(r.id)}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                      e.preventDefault()
                      pick(r)
                    }}
                  >
                    <span>{r.name}</span>
                    <span className="admin-muted">{STATE_LABEL[tenantDisplayState(r)]}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
          <p className="admin-muted admin-jump-hint">Enter abre a primeira · Esc fecha</p>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

/** Atalho global ⌘K / Ctrl+K enquanto a Platform Admin está aberta. */
export function useJumpShortcut(setOpen: (open: boolean) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])
}
