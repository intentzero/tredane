import { useEffect, useState } from 'react'
import { Button, Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import type { PanelApi, TeamMemberLite } from '../../api'
import { friendlyError } from '../../copy/errors'
import { InlineLoading } from '../../states/InlineLoading'
import { memberLabel } from '../../team/memberLabel'
import { Banner } from '../../states/Banner'

type Props = {
  open: boolean
  tenantId: string
  api: PanelApi
  generation: number
  /** Quem está logado: nunca aparece na lista. */
  viewerClerkUserId: string
  /** Responsável atual (marcado como «já atende»). */
  currentAssigneeClerkUserId: string | null
  busy: boolean
  onClose: () => void
  /** `displayName` é o nome do cadastro ou null; o servidor resolve o nome que o contato vê. */
  onPick: (member: { clerkUserId: string; displayName: string | null }) => void
}

/** Transferir a conversa para outro membro ativo da clínica ativa (TEL-02). */
export function TransferSheet(p: Props) {
  const [members, setMembers] = useState<TeamMemberLite[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!p.open) return
    let cancelled = false
    setMembers(null)
    setError(null)
    p.api
      .getTeamMembers(p.tenantId, { generation: p.generation, expectGeneration: () => p.generation })
      .then((res) => {
        if (!cancelled) setMembers(res.members)
      })
      .catch((err) => {
        if (!cancelled) setError(friendlyError(err, 'Não foi possível carregar a equipe.'))
      })
    return () => {
      cancelled = true
    }
  }, [p.open, p.api, p.tenantId, p.generation])

  const options = (members ?? []).filter(
    (m) => m.status === 'active' && m.clerkUserId !== p.viewerClerkUserId,
  )
  // Nome do cadastro e, sem nome, o e-mail (DEC-102, DEC-175): o mesmo que na Equipe.
  const labelled = options.map((m) => ({ ...m, label: memberLabel(m) }))

  return (
    <ModalOverlay
      isOpen={p.open}
      onOpenChange={(next) => {
        if (!next && !p.busy) p.onClose()
      }}
      className="panel-overlay panel-overlay--modal"
      isDismissable={!p.busy}
    >
      <Modal>
        <Dialog
          className="panel-sheet"
          style={{ position: 'fixed', left: 0, right: 0, bottom: 0 }}
          aria-labelledby="transfer-title"
        >
          <span className="panel-sheet-handle" aria-hidden="true" />
          <Heading slot="title" id="transfer-title" className="thread-actions-title">
            Transferir para
          </Heading>
          {error ? (
            <Banner tone="error" inline>
              <p>{error}</p>
            </Banner>
          ) : members === null ? (
            <InlineLoading label="Carregando equipe…" />
          ) : labelled.length === 0 ? (
            <p className="panel-subtitle">Não há outra pessoa ativa nesta clínica.</p>
          ) : (
            labelled.map((m) => (
              <Button
                key={m.clerkUserId}
                className="thread-actions-item"
                isDisabled={p.busy}
                onPress={() =>
                  p.onPick({ clerkUserId: m.clerkUserId, displayName: m.displayName?.trim() || null })
                }
              >
                {m.label}
                {m.clerkUserId === p.currentAssigneeClerkUserId ? (
                  <span className="thread-actions-hint"> · já atende</span>
                ) : null}
              </Button>
            ))
          )}
          <Button className="panel-btn-secondary thread-actions-cancel" isDisabled={p.busy} onPress={p.onClose}>
            Cancelar
          </Button>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
