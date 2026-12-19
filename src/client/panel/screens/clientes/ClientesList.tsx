import { ListFilter, Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isUpcoming } from '../../upcoming'
import type { ClientesListFilter } from '../../routes'
import { Button, Input, SearchField } from 'react-aria-components'
import type { InboxDirectoryContact, PanelApi } from '../../api'
import { useClinicTimezone } from '../../clinicTimezone'
import { formatShortDate, formatWhenInSentence, zonedParts } from '../../format/dates'
import { navigatePanel } from '../../routes'
import { EmptyState, ErrorState } from '../../states/StatusScreens'
import { ListSkeleton } from '../../states/ListSkeleton'
import { Badge } from '../../states/Badge'
import { formatMoney } from '../../format/money'
import { friendlyError } from '../../copy/errors'
import { clientesListQuery, type ClientesLabelFilter } from '../../areaQueries'
import { PROFILE_LABEL_RULES, PROFILE_LABEL_TEXT } from '../../../../clinic/profile/label-rules'
import {
  avatarTone,
  contactLabel,
  maskPhone,
} from '../inbox/format'
import { ContactAvatarMark } from '../../ui/ContactPhoto'
import { useChannelName } from '../../tenant/TenantContext'
import { prefetchFicha } from '../inbox/fichaPrefetch'
import { ClientesFilterSheet } from './ClientesFilterSheet'

type Filter = 'all' | 'with_appointment' | 'blocked' | 'birthday_month' | ClientesListFilter | ClientesLabelFilter

const DAY_MS = 86_400_000

/**
 * DEC-281 (M-121): filtros por etiqueta, antes dos de estado. A etiqueta é a da ficha, calculada
 * no servidor; os nomes e os números vêm do mesmo módulo das regras.
 */
export const LABEL_FILTERS: { id: ClientesLabelFilter; label: string; summary: (n: number) => string }[] = [
  {
    id: 'frequente',
    label: PROFILE_LABEL_TEXT.frequente,
    summary: (n) =>
      `${n === 1 ? '1 cliente compareceu' : `${n} clientes compareceram`} ${PROFILE_LABEL_RULES.frequente.minAttended} vezes ou mais.`,
  },
  {
    id: 'falta',
    label: 'Falta',
    summary: (n) =>
      `${n === 1 ? '1 cliente faltou' : `${n} clientes faltaram`} a ${PROFILE_LABEL_RULES.falta.minCount} horários ou mais, ${PROFILE_LABEL_RULES.falta.minSharePct} % ou mais das vezes.`,
  },
  {
    id: 'sem_voltar',
    label: PROFILE_LABEL_TEXT.semVoltar,
    summary: (n) =>
      `${n === 1 ? '1 cliente não volta' : `${n} clientes não voltam`} há ${PROFILE_LABEL_RULES.semVoltar.minDays} dias ou mais e não ${n === 1 ? 'tem' : 'têm'} horário marcado.`,
  },
]

function isLabelFilter(f: Filter): f is ClientesLabelFilter {
  return LABEL_FILTERS.some((l) => l.id === f)
}

/** DEC-281 (M-121): «Compareceu N · última vez há N dias», ou o próximo horário. */
export function labelRowLine(c: InboxDirectoryContact, timeZone: string, nowMs: number = Date.now()): string {
  const attended = `Compareceu ${c.attended ?? 0}`
  if (c.nextVisit && isUpcoming(c.nextVisit.startsAt, nowMs)) {
    return `${attended} · próximo: ${formatWhenInSentence(c.nextVisit.startsAt, timeZone)}`
  }
  if (c.lastVisit) {
    const days = Math.max(0, Math.floor((nowMs - c.lastVisit.startsAt) / DAY_MS))
    return `${attended} · última vez ${days === 0 ? 'hoje' : days === 1 ? 'há 1 dia' : `há ${days} dias`}`
  }
  return attended
}

// DEC-357: sem a escolha «Todas»: nenhum filtro escolhido é a lista inteira, e escolher de novo o
// filtro escolhido volta a ela. O «Todas» é só a vista, no seletor de cima.
// DEC-386: os filtros vivem numa folha, em grupos; a ordem dos grupos é a ordem da folha.
export type ClientesFilterId = Exclude<Filter, 'all'>

export const FILTER_GROUPS: { title: string; filters: { id: ClientesFilterId; label: string }[] }[] = [
  { title: 'Etiquetas', filters: LABEL_FILTERS.map(({ id, label }) => ({ id, label })) },
  {
    title: 'Agenda e datas',
    filters: [
      { id: 'with_appointment', label: 'Com horário' },
      // DEC-349 (iv), Confirmado 16/12/2026: aniversário neste mês, no fuso da clínica; mostra todas e diz quem aceitou ofertas.
      { id: 'birthday_month', label: 'Aniversariantes do mês' },
    ],
  },
  {
    title: 'Situação',
    filters: [
      { id: 'blocked', label: 'Bloqueadas' },
      // DEC-251: quem tem algum ciclo concluído, também os que já saíram do quadro.
      { id: 'concluded', label: 'Concluídos' },
    ],
  },
]

const FILTERS = FILTER_GROUPS.flatMap((g) => g.filters)

/** DEC-349: «Aniversário hoje» ou «Aniversário 14/12», e se aceitou ofertas. Sem o ano. */
export function birthdayLine(
  birthday: { day: number; month: number },
  offersAccepted: boolean,
  todayDay: number,
): string {
  const when =
    birthday.day === todayDay
      ? 'Aniversário hoje'
      : `Aniversário ${String(birthday.day).padStart(2, '0')}/${String(birthday.month).padStart(2, '0')}`
  return `${when} · ${offersAccepted ? 'aceita ofertas' : 'sem ofertas'}`
}

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  activeContactId?: string
  /** Filtro pedido pelo endereço (`?filtro=concluidos`); a área fica montada entre navegações. */
  initialFilter?: ClientesListFilter
}

/**
 * DEC-165 (tela 14): a segunda linha diz o que vem a seguir — próximo horário, ou a
 * última visita, ou «Sem horários». O telefone fica na ficha.
 */
export function visitLine(
  c: InboxDirectoryContact,
  timeZone: string,
  nowMs: number = Date.now(),
): { text: string; next: boolean } {
  // «Próximo» só o que ainda não começou: a lista fica aberta e a resposta envelhece.
  if (c.nextVisit && isUpcoming(c.nextVisit.startsAt, nowMs)) {
    return {
      text: `Próximo: ${formatWhenInSentence(c.nextVisit.startsAt, timeZone)} · ${c.nextVisit.serviceName}`,
      next: true,
    }
  }
  if (c.lastVisit) {
    return {
      text: `Última visita ${formatShortDate(c.lastVisit.startsAt, timeZone)} · ${c.lastVisit.serviceName}`,
      next: false,
    }
  }
  return { text: 'Sem horários', next: false }
}

/**
 * Lista Clientes (fase 1, Opção C Confirmada): directório só leitura + busca.
 */
export function ClientesList({ tenantId, api, generation, activeContactId, initialFilter }: Props) {
  const channel = useChannelName()
  // Fuso da clínica activa (Agenda → Horários), como em Conversas/Agenda.
  const timeZone = useClinicTimezone(api, tenantId, generation)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>(initialFilter ?? 'all')
  // A área não remonta ao voltar a Clientes (#1124): um novo link com filtro aplica-o.
  useEffect(() => {
    if (initialFilter) setFilter(initialFilter)
  }, [initialFilter])
  const [items, setItems] = useState<InboxDirectoryContact[] | null>(null)
  // O filtro com que `items` foi pedido. Enquanto o pedido do filtro novo corre, a lista à vista é
  // a anterior: desenha-se com o formato do filtro dela, nunca com o do filtro escolhido agora
  // (senão uma linha de etiqueta lê campos que a lista anterior não tem: «Compareceu 0»).
  const [itemsFilter, setItemsFilter] = useState<Filter>(filter)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [sheetOpen, setSheetOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    const handle = window.setTimeout(() => {
      void (async () => {
        setLoading(true)
        setError(null)
        try {
          const res = await api.listInboxContacts(
            tenantId,
            clientesListQuery(filter, q),
            { generation, expectGeneration: () => generation },
          )
          if (!cancelled) {
            setItems(res.contacts)
            setItemsFilter(filter)
          }
        } catch (err) {
          if (!cancelled) {
            setError(friendlyError(err, 'Não foi possível carregar os clientes.'))
            setItems(null)
          }
        } finally {
          if (!cancelled) setLoading(false)
        }
      })()
    }, q.trim() ? 200 : 0)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [api, tenantId, generation, q, filter])

  if (loading && !items) {
    return <ListSkeleton label="Carregando clientes…" />
  }

  if (error && !items) {
    return (
      <ErrorState
        title="Não foi possível carregar os clientes"
        description={error}
        actionLabel="Tentar de novo"
        onAction={() => {
          setItems(null)
          setError(null)
          setLoading(true)
          void api
            .listInboxContacts(
              tenantId,
              clientesListQuery(filter, q),
              { generation, expectGeneration: () => generation },
            )
            .then((res) => {
              setItems(res.contacts)
              setItemsFilter(filter)
            })
            .catch((err) =>
              setError(friendlyError(err, 'Não foi possível carregar os clientes.')),
            )
            .finally(() => setLoading(false))
        }}
      />
    )
  }

  const list = items ?? []
  const activeFilter = FILTERS.find((f) => f.id === filter) ?? null
  const applyFilter = (next: Filter) => {
    setFilter(next)
    // O endereço acompanha «Concluídos», para o mesmo link voltar a aplicá-lo.
    const inUrl = initialFilter === 'concluded'
    if (!activeContactId && (next === 'concluded') !== inUrl) {
      navigatePanel(
        next === 'concluded'
          ? { kind: 'area', area: 'clientes', tenantId, section: 'lista', filter: 'concluded' }
          : { kind: 'area', area: 'clientes', tenantId, section: 'lista' },
        true,
      )
    }
  }
  const shown = itemsFilter
  const emptyAll = list.length === 0 && shown === 'all' && !q.trim()
  // DEC-349: o dia de hoje no fuso da clínica, para «Aniversário hoje».
  const todayDay = zonedParts(Date.now(), timeZone).day

  return (
    <div className="inbox-root clientes-list">
      <div className="clientes-search-row">
        <SearchField
          className="inbox-search"
          aria-label="Buscar nome ou telefone"
          value={q}
          onChange={setQ}
        >
          <Search aria-hidden size={18} strokeWidth={2} className="inbox-search-icon" />
          <Input
            className="inbox-search-input"
            placeholder="Buscar nome ou telefone"
            autoComplete="off"
            data-form-type="other"
            data-lpignore="true"
            data-1p-ignore
          />
        </SearchField>
        <Button
          className="clientes-filter-btn"
          aria-label={activeFilter ? `Filtrar clientes, filtro escolhido: ${activeFilter.label}` : 'Filtrar clientes'}
          aria-haspopup="dialog"
          data-active={activeFilter ? true : undefined}
          onPress={() => setSheetOpen(true)}
        >
          <ListFilter aria-hidden size={20} strokeWidth={2} />
        </Button>
      </div>

      {activeFilter ? (
        <div className="clientes-filter-active">
          <Button
            className="panel-chip"
            aria-pressed
            aria-label={`Tirar o filtro ${activeFilter.label}`}
            onPress={() => applyFilter('all')}
          >
            {activeFilter.label}
            <X aria-hidden size={16} strokeWidth={2.4} />
          </Button>
        </div>
      ) : null}

      <ClientesFilterSheet
        open={sheetOpen}
        groups={FILTER_GROUPS}
        value={filter === 'all' ? null : filter}
        onChange={(next) => applyFilter(next ?? 'all')}
        onClose={() => setSheetOpen(false)}
      />

      {isLabelFilter(shown) && list.length > 0 ? (
        <p className="clientes-filter-summary" role="status">
          {LABEL_FILTERS.find((l) => l.id === shown)!.summary(list.length)} Ordem: atendimento mais antigo
          primeiro.
        </p>
      ) : null}

      {list.length === 0 ? (
        <EmptyState
          title={
            emptyAll
              ? 'Nenhum cliente ainda'
              : shown === 'birthday_month' && !q.trim()
                ? 'Ninguém faz aniversário este mês'
                : isLabelFilter(shown) && !q.trim()
                  ? 'Ninguém com esta etiqueta'
                  : 'Nenhum cliente neste filtro'
          }
          description={
            emptyAll
              ? `Os clientes aparecem aqui quando chegam pelo ${channel} ou são marcados na agenda.`
              : shown === 'birthday_month' && !q.trim()
                ? 'O aniversário entra pela ficha do cliente ou em «Seus dados», na página da cliente.'
                : isLabelFilter(shown) && !q.trim()
                  ? 'As etiquetas saem das marcações com presença registrada na Agenda.'
                  : 'Tente outro filtro ou limpe a busca.'
          }
        />
      ) : (
        <ul className="inbox-list">
          {list.map((c) => {
            const label = contactLabel(c)
            const active = c.id === activeContactId
            const visit =
              isLabelFilter(shown)
                ? { text: labelRowLine(c, timeZone), next: false }
                : shown === 'birthday_month' && c.birthday
                ? { text: birthdayLine(c.birthday, c.offersAccepted === true, todayDay), next: false }
                : c.nextVisit !== undefined || c.lastVisit !== undefined
                  ? visitLine(c, timeZone)
                  : null
            return (
              <li key={c.id}>
                <button
                  type="button"
                  className={`inbox-row${active ? ' inbox-row--active' : ''}`}
                  aria-current={active ? 'true' : undefined}
                  onPointerDown={() =>
                    prefetchFicha({ api, tenantId, generation, contactId: c.id })
                  }
                  onClick={() =>
                    navigatePanel({
                      kind: 'area',
                      area: 'clientes',
                      tenantId,
                      section: 'ficha',
                      contactId: c.id,
                    })
                  }
                >
                  <span
                    className={`inbox-avatar inbox-avatar--${avatarTone(label)}`}
                    aria-hidden
                  >
                    <ContactAvatarMark api={api} tenantId={tenantId} contactId={c.id} photoId={c.photoId} label={label} />
                  </span>
                  <span className="inbox-row-main">
                    <span className="inbox-row-top">
                      <span className="inbox-row-name">{label}</span>
                      {c.blockedAt != null ? (
                        <Badge tone="wait">Bloqueada</Badge>
                      ) : null}
                      {isLabelFilter(shown) && c.spentCents != null ? (
                        <span className="clientes-row-spent">{formatMoney(c.spentCents)}</span>
                      ) : null}
                    </span>
                    {visit ? (
                      <span
                        className={`inbox-row-preview${visit.next ? ' clientes-row-next' : ''}`}
                      >
                        {visit.text}
                      </span>
                    ) : (
                      // API antiga sem visitas: mantém o telefone mascarado.
                      <span className="inbox-row-preview">{maskPhone(c.waId)}</span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
