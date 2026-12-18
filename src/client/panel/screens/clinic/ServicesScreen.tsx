import { useMediaQuery } from '../../ui/useMediaQuery'
import { MEDIA } from '../../ui/breakpoints'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, Input, Label, NumberField, Radio, RadioGroup, SearchField, TextArea, TextField } from 'react-aria-components'
import { Check, ChevronRight, MessageSquareText, Minus, Search, TriangleAlert } from 'lucide-react'
import {
  suggestVariantKindPlural,
  variantKindLabels,
} from '../../../../clinic/catalog/variant-kind'
import { deriveComboGender, suggestComboName } from '../../../../clinic/catalog/combo'
import { ComboCatalog, type ComboDraft } from './ComboCatalog'
import { VariantCatalog, type ZoneDraft } from './VariantCatalog'
import { Badge } from '../../states/Badge'
import { ClinicCheck } from './ClinicCheck'
import { ClinicListHeader } from './ClinicListHeader'
import { serviceRow } from './resourceRows'
import { PanelSelect } from '../../ui/PanelSelect'
import type {
  ClinicConfigSnapshot,
  ClinicService,
  PanelApi,
  ServiceUpsertBody,
  ServiceZoneInput,
} from '../../api'
import { PanelApiError } from '../../api'
import { setLeaveGuard } from '../../leaveGuard'
import { navigatePanel, type ClinicaFichaPart } from '../../routes'
import {
  bufferOptions,
  formatPriceAmount,
  formatPriceCents,
  parsePriceToCents,
} from './format'
import { MoneyField } from './MoneyField'
import { ServiceQuickStart } from './ServiceQuickStart'
import { ServiceRoomChoice } from './ServiceRoomChoice'
import { afterServiceSaved, setupNextLabel, setupTarget } from './setupSteps'
import { friendlyError } from '../../copy/errors'
import { useClinicPanelCloseGuard } from './ClinicPanel'
import { DeleteServiceDialog } from './ResourceLifecycleDialogs'
import { DraftSaveBar } from './DraftSaveBar'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { fromWeekDraft, toWeekDraft, type WeekDraft } from './clinicHours'
import { WeekEditor } from './WeekEditor'
import { RuleRow } from './RuleRow'
import { SynonymsField } from './SynonymsField'
import { suggestedPopularSynonyms } from '../../../../clinic/catalog/popular-synonyms'
import {
  claimedElsewhere,
  firstSynonymCollision,
  groupSynonyms,
  groupZones,
  serviceClaims,
} from './variantGroups'
import { SetupTop } from './SetupTop'

/** Preço que o sinal percentual enxerga: a linha, ou a soma das variantes em uso. */
function signalBaseCents(withVariants: boolean, price: string, zones: ZoneDraft[]): number | null {
  if (!withVariants) {
    const cents = parsePriceToCents(price)
    return cents != null && cents > 0 ? cents : null
  }
  const active = zones.filter((z) => z.active)
  if (active.length === 0) return null
  let sum = 0
  for (const zone of active) {
    const cents = parsePriceToCents(zone.price)
    if (cents == null) return null
    sum += cents
  }
  return sum > 0 ? sum : null
}

type ServiceDraftKeyInput = {
  name: string
  duration: number
  buffer: number
  audiencia: string
  price: string
  variantKind: string
  variantKindPlural: string
  variantSelection: 'uma' | 'varias'
  withVariants: boolean
  zones: ZoneDraft[]
  combos: ComboDraft[]
  synonyms: string[]
  explanation: string
  active: boolean
  requiresSignal: boolean
  signalKind: string
  signalFixed: string
  signalPercent: string
  proIds: string[]
  space: string
  roomIds: string[]
  equipmentId: string | null
  hoursDraft: WeekDraft
}

/** Compara o rascunho da ficha com o que estava gravado ao abrir. */
function serviceDraftKey(input: ServiceDraftKeyInput): string {
  return JSON.stringify({
    name: input.name,
    duration: input.duration,
    buffer: input.buffer,
    audiencia: input.audiencia,
    price: input.price,
    variantKind: input.variantKind,
    variantKindPlural: input.variantKindPlural,
    variantSelection: input.variantSelection,
    withVariants: input.withVariants,
    zones: input.zones.map((z) => ({
      id: z.id ?? null,
      name: z.name,
      durationMinutes: z.durationMinutes,
      price: z.price,
      audience: z.audience,
      active: z.active,
      synonyms: z.synonyms,
      explanation: z.explanation,
      explanationAudience: z.explanationAudience,
    })),
    combos: input.combos.map((c) => ({
      id: c.id ?? null,
      name: c.name,
      price: c.price,
      zoneKeys: c.zoneKeys,
      active: c.active,
      gender: c.gender,
    })),
    synonyms: input.synonyms,
    explanation: input.explanation,
    active: input.active,
    requiresSignal: input.requiresSignal,
    signalKind: input.signalKind,
    signalFixed: input.signalFixed,
    signalPercent: input.signalPercent,
    proIds: [...input.proIds].sort(),
    space: input.space,
    roomIds: [...input.roomIds].sort(),
    equipmentId: input.equipmentId,
    hoursDraft: input.hoursDraft,
  })
}

type ListProps = {
  tenantId: string
  snap: ClinicConfigSnapshot
  /** Só a responsável: palavras não reconhecidas → sinónimo (DEC-141). */
  suggestions?: ReactNode
}

export function ServicesList({ tenantId, snap, suggestions }: ListProps) {
  const [showInactive, setShowInactive] = useState(false)
  const [query, setQuery] = useState('')
  const inactiveCount = snap.services.filter((s) => !s.active).length
  const activeCount = snap.services.length - inactiveCount
  const wide = useMediaQuery(MEDIA.desktop)
  // DEC-163: com muitos serviços, buscar pelo nome é mais rápido que rolar (DEC-372 (3): no desktop,
  // na linha da ação, por cima da lista).
  const showSearch = snap.services.length > 5
  const searchField = (
    <SearchField
      className="inbox-search clinic-search"
      aria-label="Buscar serviço"
      value={query}
      onChange={setQuery}
    >
      <Search aria-hidden size={18} strokeWidth={2} className="inbox-search-icon" />
      <Input
        className="inbox-search-input"
        placeholder={wide ? `Buscar entre ${snap.services.length} serviços` : 'Buscar serviço'}
        autoComplete="off"
      />
    </SearchField>
  )
  const needle = query.trim().toLocaleLowerCase('pt-BR')
  const items = (showInactive ? snap.services : snap.services.filter((s) => s.active)).filter(
    (s) => !needle || s.name.toLocaleLowerCase('pt-BR').includes(needle),
  )
  return (
    <div className="clinic-stack">
      <div className="clinic-toolbar clinic-desktop-hide">
        <Button
          className="panel-btn panel-btn-ghost"
          onPress={() =>
            navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'hub' })
          }
        >
          Voltar
        </Button>
      </div>
      <ClinicListHeader
        count={`${activeCount} ${activeCount === 1 ? 'serviço ativo' : 'serviços ativos'}`}
        state={`${activeCount} ${activeCount === 1 ? 'ativo' : 'ativos'}`}
        switchLabel={`Mostrar inativos${inactiveCount > 0 ? ` (${inactiveCount})` : ''}`}
        showInactive={showInactive}
        onShowInactive={setShowInactive}
        addLabel="Adicionar serviço"
        search={showSearch ? searchField : undefined}
        onAdd={() =>
          navigatePanel({
            kind: 'area',
            area: 'clinica',
            tenantId,
            section: 'servico',
            entityId: 'novo',
          })
        }
      />
      <ul className="clinic-nav-list clinic-words-link">
        <li>
      <Button
        className="clinic-nav-row"
        onPress={() => navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'palavras' })}
      >
        <MessageSquareText aria-hidden size={18} />
        <span className="clinic-nav-copy">
          <strong>O que a IA reconhece</strong>
          <span>Os nomes do catálogo e as palavras que o cliente pode usar</span>
        </span>
        <ChevronRight aria-hidden size={18} />
      </Button>
        </li>
      </ul>
      {showSearch && !wide ? searchField : null}
      <ul className="clinic-nav-list clinic-service-list">
        {items.map((svc) => {
          const row = serviceRow(snap, svc)
          return (
            <li key={svc.id}>
              <Button
                className="clinic-nav-row"
                onPress={() =>
                  navigatePanel({
                    kind: 'area',
                    area: 'clinica',
                    tenantId,
                    section: 'servico',
                    entityId: svc.id,
                  })
                }
              >
                <span className="clinic-nav-copy">
                  <strong>{svc.name}</strong>
                  <span>{row.summary}</span>
                </span>
                <span className="clinic-service-meta">
                  <b className="clinic-service-price">{row.price}</b>
                  {!svc.active ? <Badge tone="closed">Inativo</Badge> : null}
                  {svc.active && row.warning ? <Badge tone="wait">{row.warning}</Badge> : null}
                </span>
                <ChevronRight aria-hidden size={18} />
              </Button>
            </li>
          )
        })}
        {items.length === 0 ? (
          <li className="clinic-empty">
            {needle
              ? 'Nenhum serviço com esse nome.'
              : inactiveCount > 0 && !showInactive
              ? 'Nenhum serviço ativo. Ligue «Mostrar inativos» para ver o histórico.'
              : 'Nenhum serviço cadastrado ainda.'}
          </li>
        ) : null}
      </ul>
      {/* DEC-176: as sugestões chegam num segundo pedido; no fim, não empurram a lista. */}
      {suggestions ?? null}
    </div>
  )
}

type FormProps = {
  tenantId: string
  entityId: string
  snap: ClinicConfigSnapshot
  api: PanelApi
  generation: number
  onSaved: () => Promise<void>
  /** DEC-275(d): abre a ficha já em «Quem faz» (vindo de «Resolver na ficha»). */
  focusPart?: ClinicaFichaPart
}

/**
 * DEC-377 (3): «Descartar» na barra fixa volta a ficha ao que estava salvo. A ficha tem o rascunho
 * em muitos estados; montá-la de novo é a forma de os repor todos juntos.
 */
export function ServiceForm(props: FormProps) {
  const [resetKey, setResetKey] = useState(0)
  return <ServiceFormBody key={resetKey} {...props} onDiscard={() => setResetKey((k) => k + 1)} />
}

function ServiceFormBody({
  tenantId,
  entityId,
  snap,
  api,
  generation,
  onSaved,
  focusPart,
  onDiscard,
}: FormProps & { onDiscard: () => void }) {
  const existing = entityId === 'novo' ? null : snap.services.find((s) => s.id === entityId)
  // Paulo (TRE-89): inativas não entram no picker «Quem faz» nem na seleção editável.
  // Ao abrir a ficha, ids inativos saem do rascunho; gravar limpa a ligação no serviço.
  // Salas mantêm o padrão distinto: inativa já ligada continua no chip «Onde acontece».
  const professionals = snap.resources.filter((r) => r.kind === 'professional' && r.active)
  const rooms = snap.resources.filter((r) => r.kind === 'room')
  // DEC-275(d): «Resolver na ficha → Quem faz» leva o foco à parte que falta, uma vez ao abrir.
  const whoRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (focusPart !== 'quem') return
    const section = whoRef.current
    if (!section) return
    section.scrollIntoView?.({ block: 'start' })
    const target =
      section.querySelector<HTMLElement>('.block-form-chip') ??
      section.querySelector<HTMLElement>('#svc-who')
    target?.focus({ preventScroll: true })
  }, [focusPart])
  const equipment = snap.resources.filter((r) => r.kind === 'equipment' && r.active)

  const [name, setName] = useState(existing?.name ?? '')
  const [duration, setDuration] = useState(existing?.durationMinutes ?? 60)
  const [buffer, setBuffer] = useState(existing?.bufferMinutes ?? 15)
  const [audiencia, setAudiencia] = useState<'feminino' | 'masculino' | 'qualquer'>(
    existing?.audiencia === 'feminino' || existing?.audiencia === 'masculino'
      ? existing.audiencia
      : 'qualquer',
  )
  const [price, setPrice] = useState(
    existing?.priceCents != null ? formatPriceAmount(existing.priceCents) : '',
  )
  const [variantKind, setVariantKind] = useState(existing?.variantKind ?? '')
  const [variantKindPlural, setVariantKindPlural] = useState(
    existing?.variantKindPlural ?? (existing?.variantKind ? suggestVariantKindPlural(existing.variantKind) : ''),
  )
  const [variantSelection, setVariantSelection] = useState<'uma' | 'varias'>(
    existing?.variantSelection === 'uma' ? 'uma' : 'varias',
  )
  const [pluralTouched, setPluralTouched] = useState(Boolean(existing?.variantKindPlural))
  const [zones, setZones] = useState<ZoneDraft[]>(() =>
    (existing?.zones ?? []).map((z) => ({
      key: z.id,
      id: z.id,
      name: z.name,
      durationMinutes: z.durationMinutes,
      price: z.priceCents != null ? formatPriceAmount(z.priceCents) : '',
      audience: z.audience === 'feminino' || z.audience === 'masculino' ? z.audience : 'ambos',
      active: z.active,
      synonyms: z.synonyms ?? [],
      explanation: z.clientExplanation ?? '',
      explanationAudience: z.clientExplanationAudience ?? '',
    })),
  )
  const [synonyms, setSynonyms] = useState<string[]>(() => existing?.synonyms ?? [])
  const [combos, setCombos] = useState<ComboDraft[]>(() =>
    (existing?.combos ?? []).map((c) => {
      const members = (existing?.zones ?? []).filter((z) => c.zoneIds.includes(z.id))
      return {
        key: c.id,
        id: c.id,
        name: c.name,
        price: formatPriceAmount(c.priceCents),
        zoneKeys: c.zoneIds,
        active: c.active,
        gender: deriveComboGender(members),
      }
    }),
  )
  const [withVariants, setWithVariants] = useState((existing?.zones?.length ?? 0) > 0)
  const [explanation, setExplanation] = useState(existing?.clientExplanation ?? '')
  const [active, setActive] = useState(existing?.active ?? true)
  // DEC-180: sinal é global em Recebimento — só leitura do espelho do serviço.
  const requiresSignal = existing?.requiresSignal ?? false
  const signalKind: 'fixed' | 'percent' =
    existing?.signalKind === 'percent' ? 'percent' : 'fixed'
  const signalFixed =
    existing?.signalFixedCents != null ? formatPriceCents(existing.signalFixedCents) : ''
  const signalPercent =
    existing?.signalPercent != null ? String(existing.signalPercent) : '30'
  // Serviço novo: todas as profissionais ativas fazem, até a dona desmarcar.
  // Serviço existente: só ids ainda ativos (inativas somem do UI e do próximo save).
  const [proIds, setProIds] = useState<string[]>(() => {
    const activeIds = new Set(professionals.map((p) => p.id))
    if (!existing) return [...activeIds]
    return existing.professionalIds.filter((id) => activeIds.has(id))
  })
  const [space, setSpace] = useState<'unset' | 'none' | 'rooms'>(
    !existing ? 'unset' : existing.roomRequirement.mode === 'rooms' ? 'rooms' : 'none',
  )
  const [roomIds, setRoomIds] = useState<string[]>(
    existing?.roomRequirement.mode === 'rooms' ? existing.roomRequirement.resourceIds : [],
  )
  const [equipmentId, setEquipmentId] = useState<string | null>(
    existing?.equipmentResourceId ?? null,
  )
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  // Primeiro serviço da clínica: só nome, duração e preço; o resto com um padrão à vista.
  const firstService = !existing && snap.services.length === 0
  const [fullForm, setFullForm] = useState(false)
  const quick = firstService && !fullForm
  const [continueAfterSave, setContinueAfterSave] = useState(false)
  const quickRooms = rooms
    .filter((r) => r.active)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  // DEC-364 (ii): sem salas, o primeiro serviço fica «Sem sala definida»; com salas, pergunta-se.
  const quickAsksRooms = quickRooms.length > 0
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [hoursDraft, setHoursDraft] = useState<WeekDraft>(() =>
    toWeekDraft(
      (existing?.weeklyWindows ?? []).map((w, i) => ({
        id: `sw${i}`,
        resourceId: '',
        dayOfWeek: w.dayOfWeek,
        startMinute: w.startMinute,
        endMinute: w.endMinute,
      })),
    ),
  )
  const draftKey = serviceDraftKey({
    name,
    duration,
    buffer,
    audiencia,
    price,
    variantKind,
    variantKindPlural,
    variantSelection,
    withVariants,
    zones,
    combos,
    synonyms,
    explanation,
    active,
    requiresSignal,
    signalKind,
    signalFixed,
    signalPercent,
    proIds,
    space,
    roomIds,
    equipmentId,
    hoursDraft,
  })
  // «Sujo» é o rascunho diferente da última versão guardada. Guardar, apagar ou sair sem salvar
  // movem essa base (`markClean`); um booleano posto à mão seria reposto no render seguinte e o
  // guarda de saída voltaria a ver a ficha suja (o «Salvar e continuar» ficava parado).
  const baselineKey = useRef(draftKey)
  const draftKeyRef = useRef(draftKey)
  draftKeyRef.current = draftKey
  const dirty = draftKey !== baselineKey.current
  const isDirtyNow = () => draftKeyRef.current !== baselineKey.current
  const markClean = () => {
    baselineKey.current = draftKeyRef.current
  }
  // Ligação a profissional inativa: o rascunho já a tirou ao abrir; só salvar a limpa no serviço.
  const unlinksInactive =
    existing != null && existing.professionalIds.some((id) => !professionals.some((p) => p.id === id))
  const pendingLeave = useRef<(() => void) | null>(null)
  const [unsavedOpen, setUnsavedOpen] = useState(false)

  useEffect(() => {
    setLeaveGuard({
      isDirty: isDirtyNow,
      ask: (proceed) => {
        pendingLeave.current = proceed
        setUnsavedOpen(true)
      },
    })
    return () => {
      pendingLeave.current = null
      setLeaveGuard(null)
    }
  }, [])

  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const panelCloseGuard = useMemo(
    () => ({
      isDirty: () => false,
      save: async () => {},
      prompt: 'delegate' as const,
    }),
    [],
  )
  useClinicPanelCloseGuard(panelCloseGuard)

  function stayOnForm() {
    pendingLeave.current = null
    setUnsavedOpen(false)
  }

  function leaveWithoutSaving() {
    const proceed = pendingLeave.current
    pendingLeave.current = null
    setUnsavedOpen(false)
    markClean()
    proceed?.()
  }

  async function confirmDelete() {
    if (!existing) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await api.deleteService(tenantId, existing.id, {
        generation,
        expectGeneration: () => generation,
      })
      setDeleteOpen(false)
      await onSaved()
      markClean()
      navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'servicos' })
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      setDeleteError(friendlyError(err, 'Não foi possível excluir. Tente de novo.'))
    } finally {
      setDeleting(false)
    }
  }

  // Alinha o checklist com o que o save aceita: preço opcional na linha, mas
  // obrigatório quando o sinal percentual precisa de base (DEC-047).
  // Conta profissionais ativas ligadas (mesma regra do selo «Sem profissional»
  // em resourceRows e do Conferir no servidor). A lista já exclui inativas.
  const activeProCount = professionals.filter((p) => proIds.includes(p.id)).length
  const signalBase = signalBaseCents(withVariants, price, zones)
  const missingPrice = withVariants
    ? zones.filter((z) => z.active && parsePriceToCents(z.price) == null).length
    : 0
  const linePriceMissing = !withVariants && parsePriceToCents(price) == null
  const durationMissing = !withVariants && (!Number.isInteger(duration) || duration < 1)
  const priceRequiredForPercent =
    requiresSignal && signalKind === 'percent' && signalBase == null
  const readiness: {
    text: string
    state: 'ok' | 'warn' | 'opt'
    fix?: { label: string; run: () => void }
  }[] = [
    activeProCount > 0
      ? {
          state: 'ok',
          text: `${activeProCount} ${activeProCount === 1 ? 'profissional' : 'profissionais'}`,
        }
      : {
          state: 'warn',
          text:
            proIds.length > 0
              ? 'Nenhuma profissional ativa: ninguém recebe este serviço.'
              : 'Nenhuma profissional escolhida: ninguém recebe este serviço.',
        },
    space === 'unset' || (space === 'rooms' && roomIds.length === 0)
      ? { state: 'warn', text: 'Falta dizer onde acontece.' }
      : space === 'none'
        ? { state: 'ok', text: 'Não ocupa sala.' }
        : { state: 'ok', text: `${roomIds.length} ${roomIds.length === 1 ? 'sala' : 'salas'}` },
    withVariants && zones.filter((z) => z.active).length === 0
      ? { state: 'warn', text: 'Nenhuma opção ativa: não há marcação nova.' }
      : missingPrice > 0
        ? {
            state: 'warn',
            text: `${missingPrice} ${missingPrice === 1 ? 'opção sem preço' : 'opções sem preço'}: visitas com elas não têm total.`,
          }
        : durationMissing
          ? { state: 'warn', text: 'Falta a duração.' }
          : priceRequiredForPercent
            ? { state: 'warn', text: 'Falta o preço para o sinal percentual.' }
            : linePriceMissing
              ? { state: 'opt', text: 'Preço em aberto (opcional).' }
              : { state: 'ok', text: 'Preço e duração definidos.' },
  ]

  const kindLabels = variantKindLabels({ variantKind, variantKindPlural }, 'Opção')
  const activeGroups = groupZones(zones.filter((z) => z.active))
  const agendaLine = (() => {
    const pause = buffer > 0 ? ` + ${buffer} min de intervalo` : ''
    if (!withVariants) {
      return `Ocupa ${duration + buffer} min: ${duration} de atendimento${buffer > 0 ? ` + ${buffer} de intervalo` : ''}`
    }
    const lowerS = kindLabels.singular.toLocaleLowerCase('pt-BR')
    const lowerP = kindLabels.plural.toLocaleLowerCase('pt-BR')
    const minutesOf = (i: number) => activeGroups[i]?.members.find((m) => m.active)?.durationMinutes ?? 0
    if (variantSelection === 'uma') {
      const ex = activeGroups[0]
      return `Ocupa o tempo da ${lowerS} escolhida${pause}${
        ex ? `. Ex.: ${ex.name} = ${minutesOf(0) + buffer} min` : ''
      }`
    }
    const [a, b] = activeGroups
    return `Ocupa a soma das ${lowerP} escolhidas${pause}, uma vez${
      a && b ? `. Ex.: ${a.name} + ${b.name} = ${minutesOf(0) + minutesOf(1) + buffer} min` : ''
    }`
  })()
  const hasFemale = zones.some((z) => z.active && z.audience === 'feminino')
  const hasMale = zones.some((z) => z.active && z.audience === 'masculino')
  const audienceConflict =
    withVariants && ((audiencia === 'masculino' && hasFemale) || (audiencia === 'feminino' && hasMale))
  const conflictCount = zones.filter(
    (z) => z.active && z.audience === (audiencia === 'masculino' ? 'feminino' : 'masculino'),
  ).length
  // DEC-176 — a mesma palavra num só sítio: avisa antes do servidor recusar.
  const selfId = existing?.id ?? 'novo'
  const otherClaims = useMemo(
    () => snap.services.filter((s) => s.id !== selfId).flatMap((s) => serviceClaims(s)),
    [snap.services, selfId],
  )
  const allClaims = [
    ...otherClaims,
    ...serviceClaims({ id: selfId, name, synonyms, zones: withVariants ? zones : [] }),
  ]
  const serviceTakenBy = (word: string) => claimedElsewhere(word, `${selfId}:`, allClaims)
  const groupTakenBy = (groupKey: string, word: string) =>
    claimedElsewhere(word, `${selfId}:${groupKey}`, allClaims)
  const [spaceError, setSpaceError] = useState<string | null>(null)
  const [openRule, setOpenRule] = useState<
    null | 'intervalo' | 'horas' | 'explicacao' | 'equipamento'
  >(null)
  const roomNames = roomIds
    .map((id) => rooms.find((r) => r.id === id)?.name)
    .filter((name): name is string => Boolean(name))
    .sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const signalLabel = !requiresSignal
    ? 'Sem sinal'
    : signalKind === 'percent'
      ? `${signalPercent}% do preço`
      : signalFixed.trim()
        ? `Fixo ${signalFixed}`
        : 'Valor fixo'
  const hoursOpenCount = Object.values(hoursDraft).filter((d) => (d?.length ?? 0) > 0).length
  const hoursLabel =
    hoursOpenCount === 0 ? 'Qualquer dia com profissional livre' : `${hoursOpenCount} dia(s) com janela`
  const toggleRule = (
    id: 'intervalo' | 'horas' | 'explicacao' | 'equipamento',
  ) => setOpenRule((cur) => (cur === id ? null : id))

  useEffect(() => {
    if (!continueAfterSave || !snap.services.some((s) => s.active)) return
    // Para onde ir decide-o o snapshot que o servidor devolveu, não a previsão do rótulo.
    const step = setupTarget(snap, 'servicos')
    navigatePanel(
      step
        ? { kind: 'area', area: 'clinica', tenantId, ...step }
        : { kind: 'area', area: 'clinica', tenantId, section: 'servicos' },
    )
  }, [continueAfterSave, snap, tenantId])

  // `where` fixa o espaço sem o pôr no estado; `continueSetup` diz que se veio do passo rápido e
  // se segue para o passo que falta. São coisas à parte: o passo rápido com salas não dá `where`.
  async function save(opts?: {
    where?: { space: 'none' | 'rooms'; roomIds: string[] }
    continueSetup?: boolean
  }) {
    const where = opts?.where
    setFormError(null)
    setSpaceError(null)
    const space_ = where?.space ?? space
    const roomIds_ = where?.roomIds ?? roomIds
    if (space_ === 'unset' || (space_ === 'rooms' && roomIds_.length === 0)) {
      setSpaceError('Escolha uma ou mais salas, ou Sem espaço definido. O que você digitou continua aqui.')
      return
    }
    setSaving(true)
    // Com variantes o preço da linha fica escondido; a marcação usa a soma das variantes.
    const priceCents = withVariants ? null : parsePriceToCents(price)
    const body: ServiceUpsertBody = {
      name,
      durationMinutes: duration,
      bufferMinutes: buffer,
      audiencia,
      priceCents,
      clientExplanation: explanation.trim() || null,
      active,
      professionalIds: proIds,
      roomRequirement:
        space_ === 'none' ? { mode: 'none' } : { mode: 'rooms', resourceIds: roomIds_ },
      equipmentResourceId: equipmentId,
      // DEC-180: sinal é global em Recebimento — preserva o espelho do serviço.
      requiresSignal: existing?.requiresSignal ?? false,
      signalKind: existing?.signalKind ?? null,
      signalFixedCents: existing?.signalFixedCents ?? null,
      signalPercent: existing?.signalPercent ?? null,
      weeklyWindows: fromWeekDraft(hoursDraft),
      variantKind: (withVariants ? zones : []).length > 0 ? variantKind.trim() || null : null,
      variantKindPlural: (withVariants ? zones : []).length > 0 ? variantKindPlural.trim() || null : null,
      variantSelection: withVariants ? variantSelection : 'varias',
      synonyms,
    }
    const draftZones = withVariants ? zones : []
    if (withVariants && draftZones.length === 0) {
      setFormError('Adicione ao menos uma opção. O que você digitou continua aqui.')
      setSaving(false)
      return
    }
    if (draftZones.length > 0 && (!variantKind.trim() || !variantKindPlural.trim())) {
      setFormError('Diga como se chama uma opção e várias. O que você digitou continua aqui.')
      setSaving(false)
      return
    }
    if (draftZones.some((z) => !z.name.trim())) {
      setFormError('Dê um nome a cada opção. O que você digitou continua aqui.')
      setSaving(false)
      return
    }
    // Mesma regra que assertSynonymsNoCollision — bloquear antes do PUT zones.
    const serviceClash = firstSynonymCollision(synonyms, `${selfId}:`, allClaims)
    if (serviceClash) {
      setFormError(
        `«${serviceClash.word}» já está em ${serviceClash.other}. Deixe a palavra em um lugar só. O que você digitou continua aqui.`,
      )
      setSaving(false)
      return
    }
    for (const group of groupZones(draftZones)) {
      const clash = firstSynonymCollision(
        groupSynonyms(group),
        `${selfId}:${group.key}`,
        allClaims,
      )
      if (clash) {
        setFormError(
          `«${clash.word}» em «${group.name}» já está em ${clash.other}. Deixe a palavra em um lugar só. O que você digitou continua aqui.`,
        )
        setSaving(false)
        return
      }
    }
    const hadZones = (existing?.zones?.length ?? 0) > 0
    const zoneBody: ServiceZoneInput[] = draftZones.map((z) => ({
      id: z.id,
      name: z.name.trim(),
      durationMinutes: z.durationMinutes,
      priceCents: z.price.trim() ? parsePriceToCents(z.price) : null,
      audience: z.audience,
      active: z.active,
      synonyms: z.synonyms,
      clientExplanation: z.explanation.trim() || null,
      clientExplanationAudience: z.explanationAudience.trim() || null,
    }))
    const zoneKeys = new Set(draftZones.map((z) => z.key))
    const draftCombos = withVariants
      ? combos.map((c) => {
          const kept = c.zoneKeys.filter((key) => zoneKeys.has(key))
          const zoneNames = kept
            .map((key) => draftZones.find((z) => z.key === key)?.name)
            .filter((n): n is string => Boolean(n?.trim()))
          const name = c.name.trim() || suggestComboName(zoneNames)
          return { ...c, zoneKeys: kept, name }
        })
      : []
    const small = draftCombos.find((c) => c.zoneKeys.length < 2)
    if (small) {
      setFormError(
        `O combo «${small.name.trim() || 'sem nome'}» precisa de pelo menos 2 opções. Complete ou remova. O que você digitou continua aqui.`,
      )
      setSaving(false)
      return
    }
    if (draftCombos.some((c) => !c.name.trim() || (parsePriceToCents(c.price) ?? 0) <= 0)) {
      setFormError('Defina o preço de cada combo (o nome vazio usa as zonas). O que você digitou continua aqui.')
      setSaving(false)
      return
    }
    const hadCombos = (existing?.combos?.length ?? 0) > 0
    try {
      // Limpar o tipo com variantes ainda gravadas deixa o cadastro inconsistente.
      if (zoneBody.length === 0 && hadZones && existing) {
        await api.replaceServiceZones(tenantId, existing.id, [], {
          generation,
          expectGeneration: () => generation,
        })
      }
      const saved = await api.upsertService(tenantId, body, {
        serviceId: existing?.id,
        generation,
        expectGeneration: () => generation,
      })
      let zonesSaved: ClinicService | null = null
      if (zoneBody.length > 0) {
        try {
          zonesSaved = await api.replaceServiceZones(tenantId, saved.id, zoneBody, {
            generation,
            expectGeneration: () => generation,
          })
        } catch (zoneErr) {
          if (!hadZones) {
            await api
              .upsertService(
                tenantId,
                {
                  ...body,
                  variantKind: null,
                  variantKindPlural: null,
                  priceCents: existing?.priceCents ?? null,
                },
                {
                  serviceId: saved.id,
                  generation,
                  expectGeneration: () => generation,
                },
              )
              .catch(() => {})
          }
          throw zoneErr
        }
      }
      if (zoneBody.length > 0 && (draftCombos.length > 0 || hadCombos)) {
        const idByName = new Map(
          (zonesSaved?.zones ?? []).map((z) => [z.name.trim().toLocaleLowerCase('pt-BR'), z.id]),
        )
        const idOfKey = (key: string): string | null => {
          const draft = draftZones.find((z) => z.key === key)
          if (!draft) return null
          return draft.id ?? idByName.get(draft.name.trim().toLocaleLowerCase('pt-BR')) ?? null
        }
        await api.replaceServiceCombos(
          tenantId,
          saved.id,
          draftCombos.map((c) => ({
            id: c.id,
            name: c.name.trim(),
            priceCents: parsePriceToCents(c.price) ?? 0,
            zoneIds: c.zoneKeys.map(idOfKey).filter((id): id is string => id != null),
            active: c.active,
          })),
          { generation, expectGeneration: () => generation },
        )
      }
      await onSaved()
      markClean()
      // Do primeiro serviço segue-se para o passo que falta, quando o snapshot já o tiver.
      if (opts?.continueSetup) setContinueAfterSave(true)
      else navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'servicos' })
    } catch (err) {
      if (err instanceof PanelApiError && err.message === 'stale_tenant_response') return
      // Falha não apaga o formulário (critério #28).
      setFormError(
        `${friendlyError(err, 'Não foi possível salvar.')} O que você digitou continua aqui.`,
      )
    } finally {
      setSaving(false)
    }
  }

  const serviceCount = snap.services.length
  // O guarda de saída pergunta pela mesma folha nas duas vistas (passo rápido e ficha completa).
  const unsavedDialog = (
    <UnsavedChangesDialog
      open={unsavedOpen}
      onContinue={stayOnForm}
      onDiscard={leaveWithoutSaving}
      continueLabel="Continuar editando"
      discardLabel="Sair sem salvar"
      message="Se sair agora, as alterações deste serviço não ficam salvas."
    />
  )

  if (quick || continueAfterSave) {
    const nextLabel = setupNextLabel(afterServiceSaved(snap), 'servicos', snap)
    return (
      <div className="clinic-stack clinic-form">
        <header className="clinic-page-head clinic-desktop-hide">
          <Button
            className="panel-icon-btn"
            aria-label="Voltar"
            onPress={() => navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'servicos' })}
          >
            ‹
          </Button>
          <div className="clinic-page-head-copy">
            <h1 className="panel-title">Serviços</h1>
            <span className="panel-subtitle">Clínica</span>
          </div>
        </header>
        <SetupTop tenantId={tenantId} snap={snap} current="servicos" />
        <ServiceQuickStart
          name={name}
          onName={setName}
          duration={duration}
          onDuration={setDuration}
          price={price}
          onPrice={setPrice}
          who={professionals.length > 0 ? professionals.map((p) => p.name).join(', ') : 'Ninguém ainda'}
          where="Sem sala definida"
          whereChoice={
            quickAsksRooms ? (
              <ServiceRoomChoice
                rooms={quickRooms}
                space={space}
                roomIds={roomIds}
                onChange={(nextSpace, nextIds) => {
                  setSpaceError(null)
                  setSpace(nextSpace)
                  setRoomIds(nextIds)
                }}
              />
            ) : undefined
          }
          whereError={spaceError}
          buffer={buffer}
          saving={saving || continueAfterSave}
          error={formError}
          nextLabel={nextLabel}
          onSave={() =>
            void save({
              continueSetup: true,
              where: quickAsksRooms ? undefined : { space: 'none', roomIds: [] },
            })
          }
          onMore={() => {
            // A ficha completa abre com o que já se escolheu aqui; sem salas, «Sem espaço definido».
            if (!quickAsksRooms) {
              setSpace('none')
              setRoomIds([])
            }
            setFullForm(true)
          }}
        />
        {unsavedDialog}
      </div>
    )
  }

  return (
    <div className="clinic-form clinic-form--dock">
      <div className="clinic-form-scroll">
      <header className="clinic-page-head clinic-desktop-hide">
        <Button
          className="panel-icon-btn"
          aria-label="Voltar"
          onPress={() =>
            navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: 'servicos' })
          }
        >
          ‹
        </Button>
        <div className="clinic-page-head-copy">
          <h1 className="panel-title">{existing ? 'Editar serviço' : 'Novo serviço'}</h1>
          <span className="panel-subtitle">
            Serviços · {serviceCount} {serviceCount === 1 ? 'cadastrado' : 'cadastrados'}
          </span>
        </div>
      </header>
      <TextField className="clinic-field">
        <Label>Nome no catálogo</Label>
        <Input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
      </TextField>
      <SynonymsField
        label="Também chamam de"
        value={synonyms}
        onChange={setSynonyms}
        placeholder="Outra palavra para este serviço"
        hint={`Palavras que o cliente pode escrever. A IA percebe o pedido; a resposta usa sempre «${
          name.trim() || 'o nome do catálogo'
        }».`}
        takenBy={serviceTakenBy}
        suggestions={suggestedPopularSynonyms(name, synonyms)}
      />
      <ClinicCheck className="clinic-check clinic-check-card" isSelected={active} onChange={setActive}>
        Serviço ativo
      </ClinicCheck>
      <section className="clinic-stack" aria-labelledby="svc-price">
        <h2 id="svc-price" className="clinic-section-title">
          Como o cliente escolhe
        </h2>
        <RadioGroup
          className="vc-seg svc-mode"
          aria-label="Como o cliente escolhe"
          orientation="horizontal"
          value={withVariants ? variantSelection : 'unica'}
          onChange={(v) => {
            if (v === 'unica') {
              setWithVariants(false)
            } else {
              setWithVariants(true)
              setVariantSelection(v === 'uma' ? 'uma' : 'varias')
            }
          }}
        >
          <Radio value="unica" className="vc-seg-item">
            Só um
          </Radio>
          <Radio value="uma" className="vc-seg-item">
            Uma opção
          </Radio>
          <Radio value="varias" className="vc-seg-item">
            Várias juntas
          </Radio>
        </RadioGroup>
        <p className="clinic-footnote svc-mode-note">
          {!withVariants
            ? 'Sempre o mesmo preço e a mesma duração.'
            : variantSelection === 'uma'
              ? 'O cliente escolhe uma opção por visita. Ex.: tipo de massagem.'
              : 'O cliente junta opções na mesma visita. Preço e tempo somam. Ex.: zonas de depilação.'}
        </p>
        <div className="svc-who-for">
          <RadioGroup
            className="svc-aud"
            orientation="horizontal"
            value={audiencia}
            onChange={(v) => {
              if (v === 'feminino' || v === 'masculino' || v === 'qualquer') setAudiencia(v)
            }}
          >
            <Label className="vc-label">Para quem</Label>
            <div className="vc-seg">
              <Radio value="qualquer" className="vc-seg-item">
                Qualquer
              </Radio>
              <Radio value="feminino" className="vc-seg-item">
                Feminino
              </Radio>
              <Radio value="masculino" className="vc-seg-item">
                Masculino
              </Radio>
            </div>
          </RadioGroup>
          {audienceConflict ? (
            <div className="svc-conflict" role="status">
              <TriangleAlert aria-hidden size={16} />
              <span>
                {kindLabels.count(conflictCount)}{' '}
                {conflictCount === 1 ? 'é' : 'são'} só para{' '}
                {audiencia === 'masculino' ? 'feminino' : 'masculino'}, e o serviço está em «
                {audiencia === 'masculino' ? 'Masculino' : 'Feminino'}». O serviço não esconde{' '}
                {conflictCount === 1 ? 'essa opção' : 'essas opções'}.
              </span>
              <Button className="svc-conflict-fix" onPress={() => setAudiencia('qualquer')}>
                Usar «Qualquer»
              </Button>
            </div>
          ) : (
            <p className="clinic-footnote">
              Descreve o serviço, não a pessoa. Um nome como «Bronzeamento feminino» não preenche este
              campo.
            </p>
          )}
        </div>
        {withVariants ? (
          <>
          <VariantCatalog
            singular={variantKind}
            plural={variantKindPlural}
            pluralTouched={pluralTouched}
            onSingular={(value) => {
              setVariantKind(value)
              if (!pluralTouched) setVariantKindPlural(suggestVariantKindPlural(value))
            }}
            onPlural={(value) => {
              setVariantKindPlural(value)
              setPluralTouched(true)
            }}
            zones={zones}
            onZones={(update) => setZones(update)}
            seed={{ durationMinutes: duration, price }}
            selection={variantSelection}
            takenBy={groupTakenBy}
          />
          {variantSelection === 'varias' ? (
            <ComboCatalog
              singular={variantKind}
              plural={variantKindPlural}
              zones={zones}
              combos={combos}
              onCombos={(update) => setCombos(update)}
            />
          ) : combos.some((c) => c.active) ? (
            // DEC-149 — combos ficam ocultos em `uma`; avisar antes do Salvar.
            <p className="clinic-form-error" role="status">
              Este serviço ainda tem combo ativo. Volte a «Várias juntas», desative ou remova os
              combos, e só depois salve «Uma opção».
            </p>
          ) : null}
          </>
        ) : (
          <>
            <div className="clinic-field-row">
              <NumberField
                className="clinic-field"
                minValue={1}
                maxValue={24 * 60}
                step={1}
                formatOptions={{ maximumFractionDigits: 0 }}
                value={duration}
                onChange={(value) => {
                  if (Number.isInteger(value) && value >= 1 && value <= 24 * 60) setDuration(value)
                }}
              >
                <Label>Duração (min)</Label>
                <Input />
              </NumberField>
              <MoneyField
                label="Preço (opcional)"
                value={price}
                onChange={setPrice}
              />
            </div>
            <p className="clinic-footnote">
              Sem preço, a IA não informa valor: sugere que a equipe vai confirmar.
            </p>
            {zones.length > 0 ? (
              <p className="clinic-hint-box">
                As opções já cadastradas ficam salvas, mas não valem enquanto o serviço for «Só
                um». Ao salvar, elas só saem se nunca entraram numa visita.
              </p>
            ) : null}
          </>
        )}
      </section>
      <section className="clinic-section" aria-labelledby="svc-who" ref={whoRef}>
        <h2 id="svc-who" className="clinic-section-title" tabIndex={-1}>
          Quem faz
        </h2>
        <div className="block-form-chips" role="group" aria-label="Quem faz este serviço">
          {professionals.map((p) => (
            <button
              key={p.id}
              type="button"
              className="block-form-chip"
              aria-pressed={proIds.includes(p.id)}
              onClick={() =>
                setProIds((prev) =>
                  prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id],
                )
              }
            >
              {p.name}
            </button>
          ))}
        </div>
        {professionals.length === 0 ? (
          <p className="clinic-footnote">Cadastre profissionais primeiro; dá para voltar depois.</p>
        ) : null}
      </section>

      <section className="clinic-section" aria-labelledby="svc-where">
        <h2 id="svc-where" className="clinic-section-title">
          Onde acontece <span className="clinic-required">obrigatório</span>
        </h2>
        <ServiceRoomChoice
          rooms={rooms}
          space={space}
          roomIds={roomIds}
          onChange={(nextSpace, nextIds) => {
            setSpaceError(null)
            setSpace(nextSpace)
            setRoomIds(nextIds)
          }}
        />
        <p className="clinic-footnote">
          A marcação nova ocupa a primeira sala livre desta lista, por ordem de nome. Sem espaço
          definido não ocupa sala.
        </p>
        {spaceError ? (
          <p className="clinic-form-error" role="alert">
            {spaceError}
          </p>
        ) : null}
      </section>

      <p className="clinic-hint-box" role="status" aria-label="Como fica na agenda">
        <strong>Como fica na agenda.</strong> {agendaLine}. Bloqueia a profissional
        {space === 'none'
          ? ' e não ocupa sala.'
          : roomNames.length > 0
            ? ` e uma sala livre de: ${roomNames.join(', ')}.`
            : '.'}
      </p>

      <section aria-labelledby="svc-ready-t" className="clinic-stack">
        <h2 id="svc-ready-t" className="svc-ready-title">
          Pronto para atender
        </h2>
        <ul className="svc-ready">
          {readiness.map((item) => (
            <li key={item.text} data-state={item.state}>
              {item.state === 'ok' ? (
                <Check aria-hidden size={16} />
              ) : item.state === 'warn' ? (
                <TriangleAlert aria-hidden size={16} />
              ) : (
                <Minus aria-hidden size={16} />
              )}
              <span>
                {item.text}
                {item.fix ? (
                  <button type="button" className="svc-ready-fix" onClick={item.fix.run}>
                    {item.fix.label}
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <div className="rule-list" role="list">
        <RuleRow
          label="Intervalo"
          value={buffer === 0 ? 'Nenhum' : `${buffer} min`}
          onPress={() => toggleRule('intervalo')}
        >
          {openRule === 'intervalo' ? (
            <PanelSelect
              className="clinic-field"
              label="Intervalo depois"
              value={String(buffer)}
              onChange={(v) => setBuffer(Number(v))}
              options={bufferOptions().map((m) => ({
                id: String(m),
                label: m === 0 ? 'Nenhum' : `${m} min`,
              }))}
            />
          ) : null}
        </RuleRow>
        {/* DEC-180: valor/exigência do sinal passam a ser globais em Recebimento.
            A UI por serviço some; o servidor ainda espelha requires_signal ao salvar Recebimento. */}
        {requiresSignal ? (
          <p className="clinic-footnote" role="note">
            Sinal ativo nesta clínica ({signalLabel}). Valor e política: Clínica → Recebimento.
          </p>
        ) : null}
        <RuleRow
          label="Dias e horas"
          value={hoursLabel}
          onPress={() => toggleRule('horas')}
        >
          {openRule === 'horas' ? (
            <>
              <WeekEditor
                label="Quando este serviço pode ser prestado"
                value={hoursDraft}
                onChange={setHoursDraft}
              />
              <p className="clinic-footnote">
                Com todos os dias fechados, o serviço pode ser agendado em qualquer horário em que a
                profissional (e a sala, se houver) estiverem disponíveis.
              </p>
            </>
          ) : null}
        </RuleRow>
        <RuleRow
          label="Explicação para a IA"
          value={explanation.trim() ? 'Escrita' : 'Opcional, sem texto'}
          onPress={() => toggleRule('explicacao')}
        >
          {openRule === 'explicacao' ? (
            <>
              <TextField className="clinic-field">
                <Label>Explicação para clientes (opcional)</Label>
                <TextArea
                  value={explanation}
                  onChange={(e) => setExplanation(e.target.value)}
                  rows={4}
                />
              </TextField>
              <p className="clinic-footnote">
                A IA usa só este texto para explicar o serviço. Não escreva promessas de resultado.
              </p>
            </>
          ) : null}
        </RuleRow>
        {equipment.length > 0 ? (
          <RuleRow
            label="Equipamento"
            value={
              equipmentId
                ? (equipment.find((e) => e.id === equipmentId)?.name ?? 'Escolhido')
                : 'Nenhum'
            }
            onPress={() => toggleRule('equipamento')}
          >
            {openRule === 'equipamento' ? (
              <PanelSelect
                className="clinic-field"
                label="Equipamento (opcional)"
                value={equipmentId ?? ''}
                onChange={(id) => setEquipmentId(id || null)}
                options={[
                  { id: '', label: 'Nenhum' },
                  ...equipment.map((r) => ({ id: r.id, label: r.name })),
                ]}
              />
            ) : null}
          </RuleRow>
        ) : null}
      </div>

      {formError ? (
        <p className="clinic-form-error" role="alert">
          {formError}
        </p>
      ) : null}
      {existing ? (
        <section className="clinic-stack" aria-label="Excluir serviço">
          {existing.deletable === true ? (
            <Button
              className="panel-btn-danger"
              isDisabled={saving || deleting}
              onPress={() => {
                setDeleteError(null)
                setDeleteOpen(true)
              }}
            >
              Excluir serviço
            </Button>
          ) : (
            <p className="clinic-footnote">
              Este serviço já tem marcações (ou Pix/proposta ligada), por isso não pode ser
              excluído. Basta desativá-lo: sai de novas marcações e o histórico fica.
            </p>
          )}
        </section>
      ) : null}
      {/* DEC-377 (3): o «Salvar» da ficha vive na barra fixa, só com mudanças por salvar. */}
      <DraftSaveBar
        count={dirty || unlinksInactive ? 1 : 0}
        message={<strong>Alterações por salvar</strong>}
        saving={saving}
        canSave={Boolean(name.trim())}
        saveLabel="Salvar serviço"
        onDiscard={() => {
          markClean()
          onDiscard()
        }}
        onSave={() => void save()}
      />
      </div>
      {existing ? (
        <DeleteServiceDialog
          open={deleteOpen}
          serviceName={existing.name}
          busy={deleting}
          error={deleteError}
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
      {unsavedDialog}
    </div>
  )
}
