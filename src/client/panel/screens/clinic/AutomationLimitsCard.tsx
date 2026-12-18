import { useEffect, useState } from 'react'
import { ClinicSkeletonLines } from './ClinicSkeleton'
import { Button, Input, Label, TextField } from 'react-aria-components'
import { PanelApiError, type AbuseLimitsDto, type PanelApi } from '../../api'
import { friendlyError } from '../../copy/errors'
import { Banner } from '../../states/Banner'
import { Switch } from '../../../ui/Switch'
import { DraftSaveBar } from './DraftSaveBar'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
}

type LimitField = {
  key: keyof AbuseLimitsDto['limits']
  label: string
  hint: string
}

// DEC-212/214: só os limites com efeito: conversa e agenda online. Os de «marcação automática»
const FIELDS: LimitField[] = [
  {
    key: 'windowHours',
    label: 'Janela (horas)',
    hint: 'Período em que os limites contam.',
  },
  {
    key: 'autoDraftsPerContact',
    label: 'Respostas automáticas por cliente',
    hint: 'Na janela.',
  },
  {
    key: 'proposalsPerContact',
    label: 'Marcações e mudanças por cliente',
    hint: 'Pela agenda online, na janela.',
  },
  {
    key: 'futureAppointmentsPerContact',
    label: 'Marcações à frente por cliente',
    hint: 'Antes de marcar mais uma pela agenda online. Remarcar não conta.',
  },
  {
    key: 'pendingPixPerContact',
    label: 'Sinais Pix por pagar por cliente',
    hint: 'Cobranças à espera de pagamento. Só conta serviços com sinal.',
  },
  {
    key: 'proposalsPerClinic',
    label: 'Marcações e mudanças na clínica',
    hint: 'Total da clínica na janela.',
  },
]

/**
 * Limites de proteção das automações — só a responsável (DEC-042).
 * Pausar não cancela horários já marcados nem bloqueia a equipe no painel.
 */
export function AutomationLimitsCard({ tenantId, api, generation }: Props) {
  const [view, setView] = useState<AbuseLimitsDto | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [limits, setLimits] = useState<AbuseLimitsDto['limits'] | null>(null)
  const [showNumbers, setShowNumbers] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const next = await api.getClinicAbuseLimits(tenantId, {
        generation,
        expectGeneration: () => generation,
      })
      if (!next?.limits || !next.caps || !next.platformCeilings) {
        setError('Não foi possível carregar os limites.')
        setView(null)
        return
      }
      setView(next)
      setEnabled(next.enabled)
      setLimits({ ...next.limits })
    } catch (err) {
      if (err instanceof PanelApiError && err.status === 403) {
        setError(null)
        setView(null)
      } else if (err instanceof PanelApiError && err.message === 'stale_tenant_response') {
        return
      } else {
        setError(friendlyError(err, 'Não foi possível carregar os limites.'))
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [tenantId, generation, api])

  async function save(patch: {
    enabled?: boolean
    limits?: Partial<AbuseLimitsDto['limits']>
    resetToDefaults?: boolean
  }) {
    setBusy(true)
    setNote(null)
    setError(null)
    try {
      const next = await api.patchClinicAbuseLimits(
        tenantId,
        {
          enabled: patch.enabled,
          resetToDefaults: patch.resetToDefaults,
          ...(patch.limits ?? {}),
        },
        { generation, expectGeneration: () => generation },
      )
      setView(next)
      setEnabled(next.enabled)
      // O interruptor grava na hora e não leva o rascunho dos números: ele continua na barra.
      if (patch.limits || patch.resetToDefaults) setLimits({ ...next.limits })
      setNote(
        patch.resetToDefaults
          ? 'Números restaurados aos padrões confirmados.'
          : 'Limites salvos.',
      )
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setError(friendlyError(err, 'Não foi possível salvar. Tente de novo.'))
    } finally {
      setBusy(false)
    }
  }

  if (loading && !view) {
    return (
      <section className="panel-card" aria-labelledby="abuse-limits-t">
        <h2 id="abuse-limits-t" className="panel-title-md">
          Limitar excessos
        </h2>
        <ClinicSkeletonLines label="Carregando limites" lines={4} />
      </section>
    )
  }

  if (!view || !limits || !view.caps || !view.platformCeilings) {
    return null
  }

  const saved = view.limits
  const changes = FIELDS.filter((f) => limits[f.key] !== saved[f.key]).length

  const ceiling = (key: keyof AbuseLimitsDto['limits']) =>
    Math.min(view.caps[key] ?? 1, view.platformCeilings[key] ?? 1)

  return (
    <>
      <section className="panel-card" aria-labelledby="abuse-limits-t">
        <h2 id="abuse-limits-t" className="panel-title-md">
          Limitar excessos
        </h2>
        <p className="panel-muted-sm">
          Trava quem tenta conversar ou marcar em excesso. Não afeta o que a equipe faz à mão nem
          desmarca nada.
        </p>

        <Switch
          className="panel-switch-row"
          trackAt="end"
          isSelected={enabled}
          isDisabled={busy}
          onChange={(next) => {
            setEnabled(next)
            void save({ enabled: next })
          }}
          aria-label="Limitar excessos"
        >
          <span>
            <span className="panel-switch-label">Limitar excessos</span>
            <span className="panel-muted-sm">
              Recomendado ligado. Desligado, a clínica fica sem teto próprio (a plataforma mantém o seu).
            </span>
          </span>
        </Switch>

        <Button
          className="panel-btn-ghost"
          aria-expanded={showNumbers}
          aria-controls="abuse-numbers"
          onPress={() => setShowNumbers((v) => !v)}
        >
          {showNumbers ? 'Ocultar os números' : `Personalizar os ${FIELDS.length} limites`}
        </Button>

        {showNumbers ? (
          <div id="abuse-numbers">
        <div className="clinic-stack" style={{ gap: 12, marginTop: 12 }}>
          {FIELDS.map((f) => (
            <TextField key={f.key} className="clinic-field">
              <Label>{f.label}</Label>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={ceiling(f.key)}
                value={String(limits[f.key])}
                disabled={busy}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  setLimits((prev) => (prev ? { ...prev, [f.key]: n } : prev))
                }}
                aria-describedby={`abuse-hint-${f.key}`}
              />
              <p id={`abuse-hint-${f.key}`} className="panel-muted-sm">
                {f.hint} Máximo: {ceiling(f.key)}.
              </p>
            </TextField>
          ))}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          <Button
            className="panel-btn panel-btn-secondary"
            isDisabled={busy}
            onPress={() => void save({ resetToDefaults: true })}
          >
            Restaurar padrões
          </Button>
        </div>

          </div>
        ) : null}

        {note ? (
          <p className="clinic-footnote" role="status">
            {note}
          </p>
        ) : null}
        {error ? (
          <Banner tone="error" plain>
            {error}
          </Banner>
        ) : null}
      </section>
      {/* DEC-377 (Paulo, 18/12/2026; revê a DEC-183 só no lugar do «Salvar»): os números salvam
          pela barra fixa, que só aparece com mudanças; «Descartar» volta aos salvos. */}
      <DraftSaveBar
        count={changes}
        saving={busy}
        saveLabel="Salvar números"
        onDiscard={() => setLimits({ ...saved })}
        onSave={() => void save({ limits })}
      />
    </>
  )
}
