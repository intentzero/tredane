import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from 'react-aria-components'
import type { ClinicConfigReview, PanelApi } from '../../api'
import { navigatePanel } from '../../routes'
import { Banner } from '../../states/Banner'
import { ErrorState } from '../../states/StatusScreens'
import { ClinicSkeleton } from './ClinicSkeleton'
import { friendlyError } from '../../copy/errors'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
}

type ConferirFilter = 'todos' | 'corrigir' | 'prontos'

function formatNext(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(ms)
}

/**
 * Conferir configuração (M-52 / DEC-085): só leitura, serviço a serviço.
 * Motivo e próximo horário vêm do servidor.
 * DEC-112: aviso informativo de percurso sem saída na conversa (não bloqueia a IA).
 * DEC-272(d): coluna Estado, filtros, linhas a corrigir primeiro e, sem profissional,
 * a linha abre a ficha já em «Quem faz». Continua só de leitura (DEC-085).
 */
export function ConferirScreen({ tenantId, api, generation }: Props) {
  const [review, setReview] = useState<ClinicConfigReview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<ConferirFilter>('todos')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    void api
      .getClinicConfigReview(tenantId, {
        generation,
        expectGeneration: () => generation,
      })
      .then((body) => {
        if (!cancelled) setReview(body)
      })
      .catch((err) => {
        if (!cancelled) setError(friendlyError(err, 'Não foi possível conferir a configuração.'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [api, tenantId, generation])

  const goHub = () => navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'hub' })

  if (loading && !review) return <ClinicSkeleton shape="table" label="Carregando Conferir" />
  if (error && !review) {
    return (
      <ErrorState
        title="Não foi possível conferir"
        description={error}
        actionLabel="Voltar ao início"
        onAction={goHub}
      />
    )
  }
  if (!review) return null

  const blocked = review.services.filter((s) => !s.ready).length
  const ready = review.services.length - blocked
  // DEC-272(d): as linhas a corrigir vêm primeiro; a ordem do servidor mantém-se dentro de cada grupo.
  const ordered = [
    ...review.services.filter((s) => !s.ready),
    ...review.services.filter((s) => s.ready),
  ]
  const shown = ordered.filter((s) =>
    filter === 'todos' ? true : filter === 'corrigir' ? !s.ready : s.ready,
  )
  const filters: Array<{ id: ConferirFilter; label: string; count: number }> = [
    { id: 'todos', label: 'Todos', count: review.services.length },
    { id: 'corrigir', label: 'A corrigir', count: blocked },
    { id: 'prontos', label: 'Prontos', count: ready },
  ]

  return (
    <div className="clinic-stack">
      {review.services.length === 0 ? (
        <Banner tone="warn" title="Nenhum serviço ativo">
          <p>Cadastre um serviço para conferir quem faz, onde e quando.</p>
        </Banner>
      ) : (
        <div className="conferir-filters" role="group" aria-label="Mostrar serviços">
          {filters.map((f) => (
            <Button
              key={f.id}
              className="conferir-filter"
              data-tone={f.id === 'corrigir' && f.count > 0 ? 'warn' : undefined}
              aria-pressed={filter === f.id}
              onPress={() => setFilter(f.id)}
            >
              {f.label} · {f.count}
            </Button>
          ))}
        </div>
      )}
      {review.services.length > 0 ? (
        // DEC-175: tabela no desktop, linhas no celular; a linha inteira abre a ficha.
        <div className="conferir-table">
          <div className="conferir-table-head" aria-hidden="true">
            <span>Serviço</span>
            <span>Quem faz</span>
            <span>Onde</span>
            <span>Próximo horário</span>
            <span>Estado</span>
          </div>
          {shown.length === 0 ? (
            <p className="conferir-empty">
              {filter === 'corrigir' ? 'Nada a corrigir.' : 'Nenhum serviço pronto ainda.'}
            </p>
          ) : null}
          <ul className="conferir-rows">
            {shown.map((s) => {
              const resolveWho = !s.ready && s.fix.part === 'quem'
              // DEC-112: o aviso de conversa não repete o motivo que a linha já diz.
              const findings = (s.conversationPathFindings ?? []).filter(
                (f) => !(resolveWho && f.code === 'no_professional'),
              )
              return (
                <li
                  key={s.serviceId}
                  className="conferir-item"
                  data-ready={s.ready ? 'true' : 'false'}
                >
                  <Button
                    className="conferir-row"
                    aria-label={
                      resolveWho
                        ? `Resolver ${s.serviceName}: escolher quem faz`
                        : `Abrir ficha de ${s.serviceName}`
                    }
                    onPress={() =>
                      navigatePanel({
                        kind: 'area',
                        area: 'clinica',
                        tenantId,
                        section: s.fix.section,
                        entityId: s.fix.entityId,
                        ...(s.fix.section === 'servico' && s.fix.part ? { part: s.fix.part } : {}),
                      })
                    }
                  >
                    <strong className="conferir-cell conferir-name">{s.serviceName}</strong>
                    <span className="conferir-cell" data-label="Quem faz">
                      {s.who.length > 0 ? (
                        s.who.join(', ')
                      ) : (
                        <span className="conferir-missing">Ninguém</span>
                      )}
                    </span>
                    <span
                      className="conferir-cell"
                      data-label="Onde"
                      data-muted={s.whereLabel === 'Sem espaço definido' ? 'true' : undefined}
                    >
                      {s.whereLabel}
                    </span>
                    <span
                      className="conferir-cell"
                      data-label="Próximo horário"
                      data-muted={s.ready ? undefined : 'true'}
                    >
                      {s.ready && s.nextSlotStartsAt != null
                        ? formatNext(s.nextSlotStartsAt, review.timezone)
                        : '—'}
                    </span>
                    <span className="conferir-cell conferir-state" data-label="Estado">
                      <span className="conferir-pill" data-tone={s.ready ? 'ok' : 'warn'}>
                        {s.ready ? 'Pronto' : 'Não pode ser marcado'}
                      </span>
                      {!s.ready && s.blockReason ? (
                        <span className="conferir-reason">{s.blockReason}</span>
                      ) : null}
                      {resolveWho ? (
                        <span className="conferir-resolve" aria-hidden>
                          Resolver na ficha → Quem faz
                        </span>
                      ) : null}
                    </span>
                    <ChevronRight className="conferir-chevron" aria-hidden size={18} />
                  </Button>
                  {findings.length > 0 ? (
                    <div
                      className="conferir-conversation-lint"
                      data-conversation-lint="true"
                      role="status"
                    >
                      <strong>Este serviço não consegue ser marcado pela conversa</strong>
                      <ul>
                        {findings.map((f) => (
                          <li key={f.code}>{f.message}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
