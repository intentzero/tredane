import { Check } from 'lucide-react'
import {
  Button,
  Dialog,
  Header,
  Heading,
  ListBox,
  ListBoxItem,
  ListBoxSection,
  Modal,
  ModalOverlay,
} from 'react-aria-components'

type Props<K extends string> = {
  open: boolean
  groups: ReadonlyArray<{ title: string; filters: ReadonlyArray<{ id: K; label: string }> }>
  value: K | null
  /** `null`: sem filtro, a lista inteira. */
  onChange: (next: K | null) => void
  onClose: () => void
}

/**
 * DEC-386: os filtros de Clientes numa folha, em grupos. Escolha única: escolher aplica e fecha;
 * escolher de novo o filtro escolhido, ou «Limpar», volta à lista inteira (DEC-357).
 */
export function ClientesFilterSheet<K extends string>({ open, groups, value, onChange, onClose }: Props<K>) {
  return (
    <ModalOverlay
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      isDismissable
      className="panel-overlay panel-choice-overlay"
    >
      <Modal className="panel-choice-modal">
        <Dialog
          className="panel-sheet panel-choice-sheet clientes-filter-sheet"
          // Sete filtros e três títulos: a folha alta mostra todos sem rolar no celular.
          data-size="tall"
          aria-labelledby="clientes-filter-title"
        >
          <span className="panel-sheet-handle" aria-hidden="true" />
          <div className="clientes-filter-sheet-head">
            <Heading slot="title" id="clientes-filter-title" className="panel-title panel-choice-title">
              Filtrar clientes
            </Heading>
            {value ? (
              <Button
                className="panel-btn-ghost"
                onPress={() => {
                  onChange(null)
                  onClose()
                }}
              >
                Limpar
              </Button>
            ) : null}
          </div>
          <ListBox
            aria-labelledby="clientes-filter-title"
            className="panel-choice-list"
            selectionMode="single"
            selectedKeys={value ? [value] : []}
            onSelectionChange={(keys) => {
              if (keys === 'all') return
              const next = [...keys][0]
              onChange(next == null ? null : (String(next) as K))
              onClose()
            }}
          >
            {groups.map((g) => (
              <ListBoxSection key={g.title} className="clientes-filter-group">
                <Header className="clientes-filter-group-title">{g.title}</Header>
                {g.filters.map((f) => (
                  <ListBoxItem key={f.id} id={f.id} className="panel-choice-item" textValue={f.label}>
                    {({ isSelected }) => (
                      <>
                        <span className="panel-choice-item-text">{f.label}</span>
                        {isSelected ? <Check aria-hidden size={18} strokeWidth={2.4} /> : null}
                      </>
                    )}
                  </ListBoxItem>
                ))}
              </ListBoxSection>
            ))}
          </ListBox>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
