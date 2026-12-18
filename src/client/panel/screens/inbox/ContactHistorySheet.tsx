/**
 * DEC-358 — folha «Horários e procedimentos» da ficha do contato (mocks M-137 e M-138).
 *
 * Horários: o próximo em destaque, os outros próximos e os anteriores agrupados por mês,
 * cada um com o estado (Confirmado, Compareceu, Faltou, Sem registro, Cancelado).
 * Procedimentos: o histórico da DEC-281 (etiquetas, presença, gasto, procedimentos).
 * A troca de aba entra só por CSS (`.ic-history-panel`), sem cascata linha a linha (DEC-315).
 */
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { splitByNow } from '../../upcoming'
import { Button, ToggleButton, ToggleButtonGroup } from 'react-aria-components'
import type { ContactAppointmentItem, ContactProfile } from '../../api'
import { navigatePanel } from '../../routes'
import { changeReasonLabel } from '../agenda/format'
import { ContactProfileSection } from './ContactProfileSection'
import { FichaSheet } from './FichaSheet'

type Tab = 'horarios' | 'procedimentos'

const PAST_PAGE = 10

type Status = { text: string; tone: 'ok' | 'miss' | 'quiet' | 'next' }

/** Estado de um horário na lista; os passados confirmados dizem a presença registada. */
export function appointmentStatus(a: ContactAppointmentItem, nowMs: number): Status {
  if (a.status === 'cancelled') return { text: 'Cancelado', tone: 'quiet' }
  if (a.startsAt > nowMs) return { text: 'Confirmado', tone: 'next' }
  if (a.attendance === 'arrived') return { text: 'Compareceu', tone: 'ok' }
  if (a.attendance === 'no_show') return { text: 'Faltou', tone: 'miss' }
  return { text: 'Sem registro', tone: 'quiet' }
}

/** Agrupa por mês civil, mais recente primeiro: «Dezembro», «Novembro de 2025». */
export function groupByMonth(
  items: ContactAppointmentItem[],
  nowMs: number,
): Array<{ key: string; label: string; items: ContactAppointmentItem[] }> {
  const thisYear = new Date(nowMs).getFullYear()
  const groups: Array<{ key: string; label: string; items: ContactAppointmentItem[] }> = []
  for (const a of items) {
    const d = new Date(a.startsAt)
    const key = `${d.getFullYear()}-${d.getMonth()}`
    let g = groups[groups.length - 1]
    if (!g || g.key !== key) {
      const month = d.toLocaleString('pt-BR', { month: 'long' })
      const label = month.charAt(0).toUpperCase() + month.slice(1)
      g = { key, label: d.getFullYear() === thisYear ? label : `${label} de ${d.getFullYear()}`, items: [] }
      groups.push(g)
    }
    g.items.push(a)
  }
  return groups
}

function dayMonth(ms: number): string {
  return new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit' })
}

function timeOf(ms: number): string {
  return new Date(ms).toLocaleString('pt-BR', { timeStyle: 'short' })
}

function openAppointment(tenantId: string, appointmentId: string) {
  navigatePanel({ kind: 'area', area: 'agenda', tenantId, section: 'compromisso', appointmentId })
}

function detailLine(a: ContactAppointmentItem): string {
  return [a.professionalName ? `Com ${a.professionalName}` : null, a.roomResourceName, changeReasonLabel(a.changeReason)]
    .filter(Boolean)
    .join(' · ')
}

export function ContactHistorySheet({
  isOpen,
  onClose,
  tenantId,
  label,
  upcoming: sentUpcoming,
  past: sentPast,
  profile,
  nowMs = Date.now(),
}: {
  isOpen: boolean
  onClose: () => void
  tenantId: string
  label: string
  upcoming: ContactAppointmentItem[]
  past: ContactAppointmentItem[]
  profile: ContactProfile | null | undefined
  nowMs?: number
}) {
  const [tab, setTab] = useState<Tab>('horarios')
  const [pastShown, setPastShown] = useState(PAST_PAGE)
  // «Próximo» só o que ainda não começou no relógio da tela; o resto vai para o passado.
  const { upcoming, past } = splitByNow(sentUpcoming, sentPast, nowMs)
  const next = upcoming[0] ?? null
  const laterUpcoming = upcoming.slice(1)
  const shownPast = past.slice(0, pastShown)
  const hiddenPast = past.length - shownPast.length

  return (
    <FichaSheet isOpen={isOpen} onClose={onClose} title="Horários e procedimentos" subtitle={label}>
      <ToggleButtonGroup
        className="panel-segmented ic-history-tabs"
        aria-label="Ver"
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[tab]}
        onSelectionChange={(keys) => {
          const k = [...keys][0]
          if (k === 'horarios' || k === 'procedimentos') setTab(k)
        }}
      >
        <ToggleButton id="horarios" className="panel-segmented-item">
          Horários
        </ToggleButton>
        <ToggleButton id="procedimentos" className="panel-segmented-item">
          Procedimentos
        </ToggleButton>
      </ToggleButtonGroup>

      {tab === 'horarios' ? (
        <div className="ic-history-panel" key="horarios">
          {next ? (
            <section className="ic-history-group" aria-labelledby="ic-hist-next">
              <h3 id="ic-hist-next" className="ic-history-h">
                Próximo
              </h3>
              <Button className="ic-history-next" onPress={() => openAppointment(tenantId, next.id)}>
                <span className="ic-history-next-day" aria-hidden="true">
                  <span>{new Date(next.startsAt).toLocaleString('pt-BR', { weekday: 'short' }).replace('.', '')}</span>
                  <strong>{new Date(next.startsAt).getDate()}</strong>
                </span>
                <span className="ic-history-next-body">
                  <strong>
                    {dayMonth(next.startsAt)}, {timeOf(next.startsAt)} · {next.serviceName}
                  </strong>
                  <span>{detailLine(next) || 'Confirmado'}</span>
                </span>
                <ChevronRight aria-hidden size={18} />
              </Button>
            </section>
          ) : null}

          {laterUpcoming.length > 0 ? (
            <AppointmentGroup title="Depois" items={laterUpcoming} tenantId={tenantId} nowMs={nowMs} />
          ) : null}

          {groupByMonth(shownPast, nowMs).map((g) => (
            <AppointmentGroup key={g.key} title={g.label} items={g.items} tenantId={tenantId} nowMs={nowMs} />
          ))}

          {hiddenPast > 0 ? (
            <Button className="panel-btn-secondary ic-history-more" onPress={() => setPastShown((n) => n + PAST_PAGE)}>
              Ver mais {Math.min(hiddenPast, PAST_PAGE)} {hiddenPast === 1 ? 'horário' : 'horários'}
            </Button>
          ) : null}

          {!next && past.length === 0 ? <p className="ic-profile-note">Ainda sem horários marcados.</p> : null}

          {profile && profile.unrecorded > 0 ? (
            <p className="ic-profile-note">
              {profile.unrecorded === 1
                ? '1 horário passado sem registro de presença não entra na conta.'
                : `${profile.unrecorded} horários passados sem registro de presença não entram na conta.`}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="ic-history-panel" key="procedimentos">
          {profile ? (
            <ContactProfileSection profile={profile} heading="Presença e procedimentos" />
          ) : (
            <p className="ic-profile-note">O histórico ainda não está disponível.</p>
          )}
        </div>
      )}
    </FichaSheet>
  )
}

function AppointmentGroup({
  title,
  items,
  tenantId,
  nowMs,
}: {
  title: string
  items: ContactAppointmentItem[]
  tenantId: string
  nowMs: number
}) {
  return (
    <section className="ic-history-group" aria-label={title}>
      <h3 className="ic-history-h">{title}</h3>
      <ul className="ic-history-list">
        {items.map((a) => {
          const st = appointmentStatus(a, nowMs)
          return (
            <li key={a.id}>
              <Button className="ic-history-row" onPress={() => openAppointment(tenantId, a.id)}>
                <span className="ic-history-row-day">{dayMonth(a.startsAt)}</span>
                <span className="ic-history-row-body">
                  <span>{a.serviceName}</span>
                  {detailLine(a) ? <span className="ic-history-row-sub">{detailLine(a)}</span> : null}
                </span>
                <span className="ic-history-status" data-tone={st.tone}>
                  {st.text}
                </span>
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
