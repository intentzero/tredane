import { useEffect, useState } from 'react'
import type { AdminWhatsappTemplate } from '../api'
import { Pill } from '../AdminUi'
import { formatReading, WHATSAPP_TEMPLATE_LABEL, whatsappTemplateReason, whatsappTemplateState } from '../format'
import { useAdminApi } from '../useAdminApi'

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; templates: AdminWhatsappTemplate[] }

/**
 * DEC-311: estado dos modelos de WhatsApp desta clínica na conta Meta e, quando não estão
 * aprovados, o motivo que a Meta deu (rejeição, pausa ou criação recusada). Lê o DO desta
 * clínica ao abrir; só estados e códigos, nenhuma mensagem.
 */
export function WhatsappTemplatesCard({ tenantId, reloadKey }: { tenantId: string; reloadKey: number }) {
  const api = useAdminApi()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoad((prev) => (prev.phase === 'ready' ? prev : { phase: 'loading' }))
    api
      .getTenantWhatsappTemplates(tenantId, { signal: controller.signal })
      .then((templates) => {
        if (!controller.signal.aborted) setLoad({ phase: 'ready', templates })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad((prev) => (prev.phase === 'ready' ? prev : { phase: 'error' }))
      })
    return () => controller.abort()
  }, [api, tenantId, attempt, reloadKey])

  const title = 'Modelos do WhatsApp'
  if (load.phase === 'loading') {
    return (
      <section className="admin-card" aria-label={title}>
        <h2 className="admin-card-title">{title}</h2>
        <p className="admin-muted" role="status">Lendo os modelos…</p>
      </section>
    )
  }
  if (load.phase === 'error') {
    return (
      <section className="admin-card" aria-label={title}>
        <h2 className="admin-card-title">{title}</h2>
        <p className="admin-muted">Não foi possível ler os modelos desta clínica.</p>
        <button type="button" className="admin-btn admin-btn--sm" onClick={() => setAttempt((n) => n + 1)}>
          Tentar de novo
        </button>
      </section>
    )
  }

  const { templates } = load
  const readAt = templates.reduce<number | null>((max, t) => (t.syncedAt !== null && (max === null || t.syncedAt > max) ? t.syncedAt : max), null)
  const problems = templates.filter((t) => whatsappTemplateReason(t) !== null).length

  return (
    <section className="admin-card" aria-labelledby="adm-wa-templates">
      <h2 id="adm-wa-templates" className="admin-card-title">{title}</h2>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Modelo</th>
              <th scope="col">Estado</th>
              <th scope="col">Motivo</th>
            </tr>
          </thead>
          <tbody>
            {templates.map((t) => {
              const state = whatsappTemplateState(t)
              const reason = whatsappTemplateReason(t)
              return (
                <tr key={`${t.name}:${t.language}`}>
                  <th scope="row">
                    {WHATSAPP_TEMPLATE_LABEL[t.name] ?? t.name}
                    <span className="admin-muted admin-block">{t.metaName ?? t.name}</span>
                  </th>
                  <td>
                    <Pill tone={state.tone}>{state.label}</Pill>
                  </td>
                  <td>
                    {reason ? (
                      <>
                        {reason.text}
                        <span className="admin-muted admin-block">{reason.code}</span>
                      </>
                    ) : (
                      <span className="admin-muted">—</span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <span className="admin-muted">
        {readAt === null ? 'Ainda sem leitura da conta Meta.' : `Leitura da conta Meta às ${formatReading(readAt)}.`}{' '}
        {problems > 0
          ? 'Um texto recusado corrige-se no catálogo com uma versão nova (nome_v2), criada no cron diário; a versão anterior aprovada continua a sair.'
          : 'Ligação, cron diário e webhook da Meta atualizam estes estados.'}
      </span>
    </section>
  )
}
