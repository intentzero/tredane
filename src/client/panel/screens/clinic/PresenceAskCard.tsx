import { useEffect, useState } from 'react'
import { PanelApiError, type ClinicPresenceSettings, type PanelApi } from '../../api'
import { friendlyError } from '../../copy/errors'
import { useChannelName } from '../../tenant/TenantContext'
import { Banner } from '../../states/Banner'
import { DraftSaveBar } from './DraftSaveBar'

const OPTIONS = [
  { minutes: 720, label: '12 h' },
  { minutes: 1440, label: '24 h' },
  { minutes: 2880, label: '48 h' },
] as const

function hoursLabel(minutes: number): string {
  const h = Math.round(minutes / 60)
  return `${h} h`
}

/**
 * DEC-234 / REQ-121: «Perguntar presença pelo WhatsApp». Só a responsável liga e escolhe quanto
 * tempo o cliente tem para responder; o prazo de cancelar vem do sinal (ou 24 h).
 *
 * DEC-377 (3), Paulo 19/12/2026: o tempo para responder é rascunho e grava pela barra fixa
 * («1 alteração · Descartar · Salvar»); só o interruptor grava ao tocar.
 */
export function PresenceAskCard({
  tenantId,
  api,
  generation,
}: {
  tenantId: string
  api: PanelApi
  generation: number
}) {
  const channel = useChannelName()
  const [settings, setSettings] = useState<ClinicPresenceSettings | null>(null)
  const [busy, setBusy] = useState(false)
  /** Tempo escolhido e ainda não salvo; `null` = igual ao salvo. */
  const [draftMinutes, setDraftMinutes] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void api
      .getClinicPresence(tenantId, { generation, expectGeneration: () => generation })
      .then((v) => {
        if (!cancelled) setSettings(v)
      })
      .catch((err) => {
        if (cancelled || (err instanceof PanelApiError && err.message === 'stale_tenant_response')) return
        setError(friendlyError(err, 'Não foi possível carregar a confirmação de presença.'))
      })
    return () => {
      cancelled = true
    }
  }, [tenantId, generation, api])

  async function save(body: { enabled?: boolean; responseMinutes?: number }): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      const v = await api.patchClinicPresence(tenantId, body, {
        generation,
        expectGeneration: () => generation,
      })
      setSettings(v)
      return true
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return false
      setError(friendlyError(err, 'Não foi possível salvar. Tente de novo.'))
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!settings && !error) return null

  const responseMinutes =
    draftMinutes != null && settings && draftMinutes !== settings.responseMinutes
      ? draftMinutes
      : (settings?.responseMinutes ?? 0)
  const dirty = settings != null && responseMinutes !== settings.responseMinutes
  const totalMinutes = settings ? settings.cancelWindowMinutes + responseMinutes : 0

  async function saveDraft() {
    if (!dirty) return
    if (await save({ responseMinutes })) setDraftMinutes(null)
  }

  return (
    <section className="panel-card" aria-labelledby="presence-ask-t">
      {settings ? (
        <>
          <label className="panel-switch-row">
            <span>
              <span id="presence-ask-t" className="panel-switch-label">
                Perguntar presença pelo {channel}
              </span>
              <span className="panel-muted-sm">
                Antes do prazo de cancelar, o cliente recebe uma pergunta com dois botões: confirmar
                ou abrir a agenda para remarcar ou cancelar.
              </span>
            </span>
            <input
              type="checkbox"
              className="panel-checkbox"
              checked={settings.enabled}
              disabled={busy}
              onChange={(e) => void save({ enabled: e.target.checked })}
              aria-label={`Perguntar presença pelo ${channel}`}
            />
          </label>
          {settings.enabled ? (
            <div className="presence-settings-body">
              <p className="panel-muted-sm">
                Prazo de cancelar: {hoursLabel(settings.cancelWindowMinutes)} antes do horário
                {settings.cancelWindowSource === 'signal'
                  ? ' (vem do sinal, em Recebimento).'
                  : ' (padrão; muda quando o sinal com crédito estiver ligado).'}
              </p>
              <fieldset className="presence-settings-options" disabled={busy}>
                <legend>Tempo que o cliente tem para responder</legend>
                {OPTIONS.map((o) => (
                  <label key={o.minutes} className="presence-settings-option">
                    <input
                      type="radio"
                      name="presence-response"
                      checked={responseMinutes === o.minutes}
                      onChange={() => setDraftMinutes(o.minutes)}
                    />
                    {o.label}
                  </label>
                ))}
              </fieldset>
              {settings.templateApproved !== true ? (
                <Banner tone="warn" plain role="note">
                  A pergunta ainda espera a aprovação da Meta. Até lá, nenhuma sai.
                </Banner>
              ) : null}
              <p className="panel-muted-sm">
                A pergunta sai {hoursLabel(totalMinutes)} antes do horário, sempre entre 8h e 20h.
                Quem marcou há pouco não recebe a pergunta. Se ela não responder, o horário continua
                marcado e a agenda mostra «Sem resposta».
              </p>
            </div>
          ) : null}
        </>
      ) : null}
      {error ? (
        <Banner tone="error" plain>
          {error}
        </Banner>
      ) : null}
      {settings?.enabled ? (
        <DraftSaveBar
          count={dirty ? 1 : 0}
          message={
            <>
              <strong>1 alteração</strong> · a pergunta passa a sair {hoursLabel(totalMinutes)} antes
              do horário
            </>
          }
          saving={busy}
          onDiscard={() => setDraftMinutes(null)}
          onSave={() => void saveDraft()}
        />
      ) : null}
    </section>
  )
}
