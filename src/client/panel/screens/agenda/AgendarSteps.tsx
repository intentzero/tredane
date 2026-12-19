/**
 * DEC-320 (Paulo, 14/12/2026) — peças do Agendar com uma pergunta por tela.
 * Só desenho: as regras (variantes, sinal, conflitos) ficam no `AgendarScreen` e no servidor.
 * Tudo o que pode crescer é lista com busca, nunca grade de cartões (3 ou 300 itens, a mesma tela).
 */
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, X, Zap } from 'lucide-react'
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react'
import { Input, SearchField } from 'react-aria-components'
import type { InboxDirectoryContact, PanelApi } from '../../api'
import { friendlyError } from '../../copy/errors'
import { InlineLoading } from '../../states/InlineLoading'
import { useContentEntry } from '../../../ui/stepMotion'
import { AvatarMark } from '../../ui/AvatarMark'
import { ContactAvatarMark } from '../../ui/ContactPhoto'
import { contactLabel, maskPhone } from '../inbox/format'
import { FICHA_ROWS, foldText, type FichaRow } from './agendarModel'
import { midSentence } from '../../../ui/midSentence'
import { EmptyState } from '../../states/StatusScreens'

type Fo = { generation: number; expectGeneration: () => number }

export const ROW_LABEL: Record<FichaRow, string> = {
  cliente: 'Cliente',
  servico: 'Serviço',
  quando: 'Quando',
  revisar: 'Revisar',
}

/** O que a linha pergunta enquanto não tem resposta. */
export const ROW_PROMPT: Record<FichaRow, string> = {
  cliente: 'Para quem é o horário?',
  servico: 'O que vai fazer',
  quando: 'Dia, hora e quem atende',
  revisar: 'Marcar agora ou enviar o link',
}

export type FichaRowView = {
  row: FichaRow
  /** Resposta já dada (nome, serviço, dia e hora). */
  value?: string | null
  detail?: string | null
  state: 'done' | 'current' | 'future'
  enabled: boolean
}

/** Barra de cima de cada pergunta: voltar (ou fechar no primeiro passo) e os quatro passos. */
/**
 * DEC-345 (C): no celular, o Agendar aberto da conversa recolhe numa barra por cima do
 * compositor sem perder o que já foi escolhido. Quem monta a folha dá a ação; o topo de
 * cada passo mostra «Recolher».
 */
export const AgendarMinimizeContext = createContext<(() => void) | null>(null)

export function StepTop({
  row,
  onBack,
  backLabel = 'Voltar',
  closeIcon = false,
}: {
  row: FichaRow | null
  onBack: () => void
  backLabel?: string
  closeIcon?: boolean
}) {
  const index = row ? FICHA_ROWS.indexOf(row) : -1
  const minimize = useContext(AgendarMinimizeContext)
  return (
    <div className="agd-top">
      <button type="button" className="agd-icon-btn" aria-label={backLabel} onClick={onBack}>
        {closeIcon ? <X aria-hidden size={22} strokeWidth={2} /> : <ChevronLeft aria-hidden size={22} strokeWidth={2} />}
      </button>
      {index >= 0 ? (
        <div className="agd-steps" role="img" aria-label={`Passo ${index + 1} de ${FICHA_ROWS.length}`}>
          {FICHA_ROWS.map((r, i) => (
            <span key={r} className="agd-steps-bar" data-on={i <= index || undefined} />
          ))}
          <span className="agd-steps-count" aria-hidden>
            {index + 1} de {FICHA_ROWS.length}
          </span>
        </div>
      ) : null}
      {minimize ? (
        <button type="button" className="agd-icon-btn agd-top-end" aria-label="Recolher Agendar e voltar à conversa" onClick={minimize}>
          <ChevronDown aria-hidden size={22} strokeWidth={2} />
        </button>
      ) : (
        <span className="agd-top-end" aria-hidden />
      )}
    </div>
  )
}

/** DEC-352: uma resposta já dada, em cima da pergunta seguinte; tocar leva de volta a ela. */
export type AnswerChip = {
  key: string
  /** O que se altera, para o leitor de tela («cliente», «serviço»). */
  what: string
  label: string
  onPress?: () => void
  /** Resposta que acabou de ser dada: entra com um pequeno salto. */
  fresh?: boolean
}

export function AnswerChips({ items }: { items: AnswerChip[] }) {
  return (
    <div className="agd-answers" role="group" aria-label="Respostas dadas">
      {items.map((a) =>
        a.onPress ? (
          <button
            key={a.key}
            type="button"
            className="agd-answer"
            data-fresh={a.fresh || undefined}
            aria-label={`Alterar ${a.what}: ${a.label}`}
            onClick={a.onPress}
          >
            <Check aria-hidden size={14} strokeWidth={2.6} />
            <span className="agd-answer-text">{a.label}</span>
          </button>
        ) : (
          <span key={a.key} className="agd-answer" data-fresh={a.fresh || undefined}>
            <Check aria-hidden size={14} strokeWidth={2.6} />
            <span className="agd-answer-text">{a.label}</span>
          </span>
        ),
      )}
    </div>
  )
}

/** Linha de uma pergunta já respondida no acordeão do desktop, com «Alterar». */
export function DoneLine({
  row,
  value,
  detail,
  onEdit,
}: {
  row: FichaRow
  value: string
  detail?: string | null
  onEdit?: () => void
}) {
  return (
    <div className="agd-done">
      <span className="agd-done-mark" aria-hidden>
        <Check size={16} strokeWidth={2.5} />
      </span>
      <span className="agd-done-text">
        <span className="agd-ficha-label">{ROW_LABEL[row]}</span>
        <span className="agd-done-value">{value}</span>
        {detail ? <span className="agd-ficha-detail">{detail}</span> : null}
      </span>
      {onEdit ? (
        <button type="button" className="agd-link agd-change" aria-label={`Alterar ${midSentence(ROW_LABEL[row])}`} onClick={onEdit}>
          Alterar
        </button>
      ) : null}
    </div>
  )
}

/** A cliente já conhecida, por cima da pergunta do serviço (DEC-320 (1)). */
export function ClientChip({
  name,
  onChange,
  photo,
}: {
  name: string
  onChange?: () => void
  /** DEC-349: a foto entra no avatar quando existe. */
  photo?: { api: PanelApi; tenantId: string; contactId: string; photoId?: string | null }
}) {
  return (
    <div className="agd-client-chip" role="group" aria-label="Cliente">
      <span className="agd-avatar" aria-hidden>
        {photo ? <ContactAvatarMark {...photo} label={name} /> : <AvatarMark label={name} />}
      </span>
      <span className="agd-client-chip-name">{name}</span>
      {onChange ? (
        <button type="button" className="agd-link agd-change" aria-label="Alterar cliente" onClick={onChange}>
          Alterar
        </button>
      ) : null}
    </div>
  )
}

/** Campo de busca branco com contorno (DEC-316 do canvas: nunca o afundado). */
export function SearchBox({
  label,
  placeholder,
  value,
  onChange,
  autoFocus,
}: {
  label: string
  placeholder: string
  value: string
  onChange: (v: string) => void
  autoFocus?: boolean
}) {
  return (
    <SearchField className="agd-search" aria-label={label} value={value} onChange={onChange} autoFocus={autoFocus}>
      <Search aria-hidden size={18} strokeWidth={2} className="agd-search-icon" />
      <Input className="agd-search-input" placeholder={placeholder} autoComplete="off" />
    </SearchField>
  )
}

export type ServiceRow = {
  id: string
  name: string
  meta: ReactNode
  side: string | null
  /** Há mais uma escolha a seguir (variantes). */
  more: boolean
}

function ServiceItem({ s, pressed, onPick }: { s: ServiceRow; pressed: boolean; onPick: (id: string) => void }) {
  return (
    <li>
      <button type="button" className="agd-item" aria-pressed={pressed} onClick={() => onPick(s.id)}>
        <span className="agd-item-text">
          <span className="agd-item-name">{s.name}</span>
          <span className="agd-item-meta">{s.meta}</span>
        </span>
        {s.side ? <span className="agd-item-side">{s.side}</span> : null}
        {s.more ? <ChevronRight aria-hidden size={18} strokeWidth={2} className="agd-item-chev" /> : null}
      </button>
    </li>
  )
}

/**
 * «Qual serviço?» — só busca e «Já fez antes» (DEC-320 (2)); sem filtros por categoria
 * (o cadastro não tem categoria).
 */
export function ServiceStep({
  all,
  doneBefore,
  value,
  onPick,
  filter,
}: {
  all: ServiceRow[]
  doneBefore: ServiceRow[]
  value: string
  onPick: (id: string) => void
  filter: (q: string) => ServiceRow[]
}) {
  const [q, setQ] = useState('')
  const list = q.trim() ? filter(q) : all
  const labelDone = useId()
  const labelAll = useId()
  return (
    <div className="agd-step-body">
      <SearchBox
        label="Buscar serviço"
        placeholder={`Buscar entre ${all.length} ${all.length === 1 ? 'serviço' : 'serviços'}`}
        value={q}
        onChange={setQ}
      />
      {!q.trim() && doneBefore.length > 0 ? (
        <section aria-labelledby={labelDone}>
          <h2 id={labelDone} className="agd-label">
            Já fez antes
          </h2>
          <ul className="agd-list">
            {doneBefore.map((s) => (
              <ServiceItem key={s.id} s={s} pressed={s.id === value} onPick={onPick} />
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby={labelAll}>
        <h2 id={labelAll} className="agd-label">
          {q.trim() ? 'Resultados' : 'Todos · A–Z'}
        </h2>
        {list.length === 0 ? (
          <p className="agd-note" role="status">
            Nenhum serviço com esse nome.
          </p>
        ) : (
          <ul className="agd-list">
            {list.map((s) => (
              <ServiceItem key={s.id} s={s} pressed={s.id === value} onPick={onPick} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function visitDate(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone }).format(new Date(ms))
}

/**
 * «Para quem é?» — lista com busca do diretório de Clientes (DEC-203).
 * Só um item da lista conta como cliente — o texto da busca não; não há criar cliente aqui.
 */
export function ClienteStep({
  api,
  tenantId,
  fo,
  value,
  onPick,
  timezone,
}: {
  api: PanelApi
  tenantId: string
  fo: Fo
  timezone: string
  value: string | null
  onPick: (contact: InboxDirectoryContact) => void
}) {
  const [q, setQ] = useState('')
  const [items, setItems] = useState<InboxDirectoryContact[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const labelId = useId()

  useEffect(() => {
    let cancelled = false
    const handle = window.setTimeout(
      () => {
        void (async () => {
          setLoading(true)
          try {
            const res = await api.listInboxContacts(tenantId, { q: q.trim() || undefined }, fo)
            if (cancelled) return
            setItems(res.contacts)
            setError(null)
          } catch (err) {
            if (!cancelled) {
              setItems(null)
              setError(friendlyError(err, 'Não foi possível carregar os clientes.'))
            }
          } finally {
            if (!cancelled) setLoading(false)
          }
        })()
      },
      q.trim() ? 200 : 0,
    )
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [q, api, tenantId, fo])

  // O diretório já filtra no servidor; a busca local só evita mostrar o que deixou de bater.
  const needle = foldText(q)
  // DEC-356: a lista entra quando chega, em vez de trocar de uma vez com «Carregando clientes…».
  const listEntry = useContentEntry(items !== null)
  const shown = (items ?? []).filter((c) => !needle || foldText(contactLabel(c)).includes(needle) || (c.waId ?? '').includes(needle))

  return (
    <div className="agd-step-body">
      <SearchBox label="Buscar cliente" placeholder="Buscar pelo nome ou telefone" value={q} onChange={setQ} autoFocus />
      {error ? (
        <p className="agd-note" role="alert">
          {error}
        </p>
      ) : null}
      {loading && !items ? <InlineLoading label="Carregando clientes…" /> : null}
      {items && shown.length === 0 ? (
        <EmptyState
          compact
          description={q.trim() ? 'Nenhum cliente com esse nome.' : 'Nenhum cliente ainda.'}
        />
      ) : null}
      {shown.length > 0 ? (
        <section aria-labelledby={labelId} data-content-entry={listEntry ? '' : undefined}>
          <h2 id={labelId} className="agd-label">
            {q.trim() ? 'Resultados' : 'Clientes'}
          </h2>
          <ul className="agd-list">
            {shown.map((c) => {
              const label = contactLabel(c)
              const bits = [
                c.displayName?.trim() ? maskPhone(c.waId) : null,
                c.lastVisit ? `Última vez: ${c.lastVisit.serviceName} · ${visitDate(c.lastVisit.startsAt, timezone)}` : null,
                c.blockedAt != null ? 'Bloqueada' : null,
              ].filter(Boolean)
              return (
                <li key={c.id}>
                  <button type="button" className="agd-item agd-item--person" aria-pressed={c.id === value} onClick={() => onPick(c)}>
                    <span className="agd-avatar" aria-hidden>
                      <ContactAvatarMark api={api} tenantId={tenantId} contactId={c.id} photoId={c.photoId} label={label} />
                    </span>
                    <span className="agd-item-text">
                      <span className="agd-item-name">{label}</span>
                      {bits.length > 0 ? <span className="agd-item-meta">{bits.join(' · ')}</span> : null}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

/** «Mais cedo livre» nos próximos 14 dias (DEC-320 (3)). */
export function EarliestFree({
  state,
  label,
  horizonDays,
  onUse,
}: {
  state: 'searching' | 'none' | 'found' | null
  label: string | null
  horizonDays: number
  onUse: () => void
}) {
  if (state === 'searching') return <InlineLoading label="Procurando o mais cedo livre…" />
  if (state === 'none') {
    return (
      <p className="agd-note" role="status">
        Nenhum horário livre nos próximos {horizonDays} dias.
      </p>
    )
  }
  if (state !== 'found' || !label) return null
  return (
    <button type="button" className="agd-earliest" onClick={onUse} aria-label={`Mais cedo livre: ${label}. Usar`}>
      <Zap aria-hidden size={20} strokeWidth={2} />
      <span className="agd-earliest-text">
        <strong>Mais cedo livre:</strong> {label}
      </span>
      <span className="agd-earliest-use" aria-hidden>
        Usar
      </span>
    </button>
  )
}
