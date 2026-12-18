import type { ReactNode } from 'react'
import { Button } from 'react-aria-components'

type Props = {
  count: number
  /** Frase curta do efeito noutras fichas (DEC-105). */
  effect?: string | null
  /**
   * Texto inteiro da barra, quando a tela já tem a sua frase (ex.: «Terça e quarta, ainda não
   * salvo.»). Sem ele, a barra diz «N alterações» e o `effect`.
   */
  message?: ReactNode
  /** Nome da região para o leitor de tela. */
  regionLabel?: string
  saving?: boolean
  /** Falso enquanto o rascunho não pode ser salvo (campo obrigatório vazio, valor inválido). */
  canSave?: boolean
  onDiscard: () => void
  onSave: () => void
  saveLabel?: string
}

/**
 * Barra fixa «N alterações · Descartar · Salvar» (DEC-105; padrão do horário da clínica).
 * DEC-377 (3): é o único lugar do «Salvar» de uma tela de configuração com rascunho; só aparece
 * com mudanças por salvar. Folhas e formulários curtos mantêm o botão no rodapé da folha.
 */
export function DraftSaveBar({
  count,
  effect,
  message,
  regionLabel = 'Alterações por salvar',
  saving,
  canSave = true,
  onDiscard,
  onSave,
  saveLabel = 'Salvar',
}: Props) {
  if (count <= 0) return null
  const label = count === 1 ? '1 alteração' : `${count} alterações`
  return (
    <>
      <div className="hours-savebar" role="region" aria-label={regionLabel}>
        <p>
          {message ?? (
            <>
              <strong>{label}</strong>
              {effect ? ` · ${effect}` : null}
            </>
          )}
        </p>
        <div className="clinic-footer-actions">
          <Button className="panel-btn panel-btn-ghost" isDisabled={saving} onPress={onDiscard}>
            Descartar
          </Button>
          <Button
            className="panel-btn panel-btn-primary"
            isDisabled={saving || !canSave}
            onPress={onSave}
          >
            {saving ? 'Salvando…' : saveLabel}
          </Button>
        </div>
      </div>
      {/* Folga para o conteúdo acima do sticky rolar limpo até ao fim. */}
      <div className="panel-sticky-clearance" aria-hidden="true" />
    </>
  )
}
