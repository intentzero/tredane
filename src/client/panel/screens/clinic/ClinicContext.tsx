import { useMemo } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button, Menu, MenuItem, MenuTrigger, Popover } from 'react-aria-components'
import type { ClinicConfigSnapshot } from '../../api'
import { navigatePanel, type ClinicaSection } from '../../routes'
import { CLINIC_SCOPE_ID, toWeekDraft, windowsOf } from './clinicHours'
import { weekHours } from './hubSummary'
import { pendingCounts } from './resourceRows'
import { clinicHoursOk } from './setupSteps'

type Props = {
  tenantId: string
  section: ClinicaSection
  entityId?: string
  /** Sem `snap` (a carregar) a navegação aparece sem os valores de cada área. */
  snap?: ClinicConfigSnapshot
}

export type ClinicAreaItem = Item

type Item = {
  id: string
  label: string
  go: ClinicaSection
  entity?: string
  /** Seções da rota que mantêm este item ativo. */
  sections: ClinicaSection[]
  /** DEC-275(c): o valor curto da área; âmbar só no que pede ação. */
  value?: { text: string; tone: 'warn' | 'ok' | 'plain' }
}

type Value = Item['value']

/**
 * DEC-275(c): o que cada área tem hoje, lido do snapshot já carregado (sem pedido novo).
 * Recebimento e Equipe não estão no snapshot: ficam sem valor.
 */
export function contextValues(snap: ClinicConfigSnapshot, now: number): Record<string, Value> {
  const { readiness } = snap
  const pending = pendingCounts(snap, now)
  // Snapshot sem prontidão (antigo ou parcial): só o que se pode afirmar.
  if (!readiness)
    return {
      conferir:
        pending.services > 0 ? { text: `${pending.services} a corrigir`, tone: 'warn' } : undefined,
    }
  const hours = weekHours(toWeekDraft(windowsOf(snap, CLINIC_SCOPE_ID)))
  const rooms = (snap.resources ?? []).filter(
    (r) => r.active && (r.kind === 'room' || r.kind === 'equipment'),
  ).length
  const plain = (text: string): Value => ({ text, tone: 'plain' })
  const warn = (text: string): Value => ({ text, tone: 'warn' })
  const ok = (text: string): Value => ({ text, tone: 'ok' })
  const out: Record<string, Value> = {
    conferir: pending.services > 0 ? warn(`${pending.services} a corrigir`) : undefined,
    horarios: !clinicHoursOk(snap)
      ? warn('Falta')
      : hours > 0
        ? plain(`${Math.round(hours)} h/sem`)
        : undefined,
    pro:
      pending.professionals > 0
        ? warn(`${pending.professionals} sem horário`)
        : readiness.counts.professionalsActive > 0
          ? plain(String(readiness.counts.professionalsActive))
          : warn('Falta'),
    salas: readiness.missing.includes('room_or_equipment')
      ? warn('Falta')
      : rooms > 0
        ? plain(String(rooms))
        : undefined,
    servicos:
      pending.services > 0
        ? warn(`${pending.services} sem profissional`)
        : readiness.counts.servicesActive > 0
          ? plain(String(readiness.counts.servicesActive))
          : warn('Falta'),
    whatsapp: readiness.missing.includes('whatsapp') ? warn('Não conectado') : ok('Conectado'),
    assistente: snap.settings?.aiAssistEnabled ? ok('Ligado') : plain('Desligado'),
  }
  return out
}

// DEC-372 (3): cada rótulo é o título da tela que abre (`pageMeta` em ClinicArea); o início é
// «Visão geral», sem título de grupo por cima.
export const CLINIC_AREAS: ReadonlyArray<{ title?: string; items: Item[] }> = [
  {
    items: [
      { id: 'hub', label: 'Visão geral', go: 'hub', sections: ['hub', 'pronta'] },
      {
        id: 'conferir',
        label: 'Conferir',
        go: 'conferir',
        sections: ['conferir'],
      },
    ],
  },
  {
    title: 'Agenda',
    items: [
      {
        id: 'horarios',
        label: 'Horário',
        go: 'horarios',
        sections: ['horarios'],
      },
      {
        id: 'pro',
        label: 'Profissionais',
        go: 'recursos',
        entity: 'profissionais',
        sections: ['recursos', 'profissional'],
      },
      {
        id: 'salas',
        label: 'Salas e equipamentos',
        go: 'recursos',
        entity: 'salas',
        sections: ['sala'],
      },
      {
        id: 'servicos',
        label: 'Serviços',
        go: 'servicos',
        sections: ['servicos', 'servico', 'palavras'],
      },
    ],
  },
  {
    title: 'Acesso e canais',
    items: [
      {
        id: 'whatsapp',
        label: 'WhatsApp',
        go: 'whatsapp',
        sections: ['whatsapp'],
      },
      {
        id: 'recebimento',
        label: 'Recebimento de sinais',
        go: 'recebimento',
        sections: ['recebimento'],
      },
      {
        id: 'identidade',
        label: 'Identidade da clínica',
        go: 'identidade',
        sections: ['identidade'],
      },
      {
        id: 'assistente',
        label: 'Assistente',
        go: 'assistente',
        sections: ['assistente', 'conhecimento', 'assistente-protecoes', 'assistente-avaliacoes'],
      },
      { id: 'equipe', label: 'Equipe', go: 'equipe', sections: ['equipe'] },
    ],
  },
]

/**
 * DEC-383: as áreas de uso raro, que na faixa do desktop ficam em «Mais». A área aberta fica
 * sempre à vista, mesmo quando é uma destas.
 */
export const CLINIC_MORE_IDS: ReadonlySet<string> = new Set(['conferir', 'recebimento', 'identidade', 'equipe'])

/**
 * Faixa de separadores da Clínica no desktop (≥ 1280 px; DEC-383, revê a coluna de 360 px do
 * #211): as áreas por cima do trabalho, agrupadas, e o valor curto de cada uma (DEC-275(c));
 * na faixa só aparece o valor que pede ação. Troca de área sem voltar ao início.
 */
export function ClinicContext({ tenantId, section, entityId, snap }: Props) {
  const values = useMemo(() => (snap ? contextValues(snap, Date.now()) : null), [snap])
  const isCurrent = (item: Item): boolean => {
    if (section === 'recursos') return item.id === (entityId === 'salas' ? 'salas' : 'pro')
    return item.sections.includes(section)
  }
  const open = (item: Item) =>
    navigatePanel({ kind: 'area', area: 'clinica', tenantId, section: item.go, entityId: item.entity })
  const shown = (item: Item) => !CLINIC_MORE_IDS.has(item.id) || isCurrent(item)
  const more = CLINIC_AREAS.flatMap((g) => g.items).filter((item) => !shown(item))
  const moreWarn = more.some((item) => values?.[item.id]?.tone === 'warn')
  const valueOf = (item: Item) =>
    values?.[item.id] ? (
      <span className="clinic-context-value" data-tone={values[item.id]!.tone}>
        {values[item.id]!.text}
      </span>
    ) : null
  return (
    <nav className="clinic-context" aria-label="Áreas da clínica">
      {CLINIC_AREAS.map((group) => {
        const items = group.items.filter(shown)
        if (items.length === 0) return null
        return (
          <div key={group.title ?? 'geral'} className="clinic-context-group">
            {group.title ? <h2 className="clinic-context-title">{group.title}</h2> : null}
            <ul className="clinic-context-list">
              {items.map((item) => (
                <li key={item.id}>
                  <Button
                    className="clinic-context-item"
                    aria-current={isCurrent(item) ? 'page' : undefined}
                    onPress={() => open(item)}
                  >
                    {item.label}
                    {values?.[item.id] ? ' ' : null}
                    {valueOf(item)}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {more.length > 0 ? (
        <div className="clinic-context-group clinic-context-group--more">
          <MenuTrigger>
            <Button className="clinic-context-item clinic-context-more">
              Mais
              {moreWarn ? <span className="clinic-context-more-dot" aria-label=", com algo a corrigir" /> : null}
              <ChevronDown aria-hidden size={16} strokeWidth={2} />
            </Button>
            <Popover className="clinic-context-popover" placement="bottom end" offset={6}>
              <Menu
                className="clinic-context-menu"
                aria-label="Mais áreas da clínica"
                onAction={(key) => {
                  const item = more.find((m) => m.id === key)
                  if (item) open(item)
                }}
              >
                {more.map((item) => (
                  <MenuItem key={item.id} id={item.id} className="clinic-context-menu-item" textValue={item.label}>
                    {item.label}
                    {values?.[item.id] ? ' ' : null}
                    {valueOf(item)}
                  </MenuItem>
                ))}
              </Menu>
            </Popover>
          </MenuTrigger>
        </div>
      ) : null}
    </nav>
  )
}
