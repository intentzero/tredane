import { NewPill } from './Novelties'
import { Ban, ChevronDown, Users } from 'lucide-react'
import { useState } from 'react'
import type { AgendaAppointmentItem, ScheduleHold } from '../../api'
import { BLOCK_REASON_LABELS } from '../clinic/format'
import { formatSlotTime } from './format'
import { AttendanceBar } from './AttendanceBar'
import { PresenceChip, presenceMark } from './presence'
import { PROFESSIONAL_TONES, shortName, type DayEntry } from './dayList'
import { AvatarMark } from '../../ui/AvatarMark'

export type AgendaProfessional = { id: string; name: string }

type Props = {
  entries: DayEntry[]
  holds: ScheduleHold[]
  professionals: AgendaProfessional[]
  timezone: string
  now: number
  onOpen: (id: string) => void
  onSchedule?: () => void
  /** DEC-231 (3): «+ Marcar» num bloco livre (profissional e início preenchidos). */
  onScheduleAt?: (startsAt: number, professionalId: string) => void
  onOpenHold: (hold: ScheduleHold) => void
  /** DEC-205: quem pode marcar chegada; se houver id, só nessa coluna. */
  attendanceForProfessionalId?: string | null
  canMarkAttendance?: boolean
  onSetAttendance?: (id: string, attendance: 'arrived' | 'no_show' | null) => void
  /** DEC-250: o Pix pendente da lista abre a conversa. */
  onOpenConversation?: (conversationId: string) => void
}

function toneOf(professionals: AgendaProfessional[], id: string): number {
  const i = professionals.findIndex((p) => p.id === id)
  return (i < 0 ? 0 : i) % PROFESSIONAL_TONES
}

function Mini({ pro, professionals }: { pro: { id: string; name: string }; professionals: AgendaProfessional[] }) {
  return (
    <span className={`agenda-mini agenda-tone-${toneOf(professionals, pro.id)}`} aria-hidden="true">
      <AvatarMark label={pro.name} />
    </span>
  )
}

function AptCard({
  item,
  professionals,
  timezone,
  onOpen,
  canMarkAttendance,
  onSetAttendance,
  now,
  chip = null,
}: {
  /** DEC-250: «Agora» no horário em curso e «Próxima · em 1 h 06» no seguinte (só hoje). */
  chip?: { kind: 'now' | 'next'; label: string } | null
  item: AgendaAppointmentItem
  professionals: AgendaProfessional[]
  timezone: string
  now: number
  onOpen: (id: string) => void
  canMarkAttendance?: boolean
  onSetAttendance?: (id: string, attendance: 'arrived' | 'no_show' | null) => void
}) {
  // DEC-165 (tela 12): duas linhas; a profissional pela cor da margem e pelas iniciais
  // (o nome continua para leitor de tela), a sala no fim da segunda linha.
  const tone = toneOf(professionals, item.professionalId)
  const attendanceLabel = item.attendance === 'arrived' ? 'Chegou' : item.attendance === 'no_show' ? 'Não veio' : null
  // DEC-234: a presença pedida pelo WhatsApp sai de cena quando a chegada já foi marcada.
  const presence =
    item.status === 'confirmed' && item.attendance == null
      ? presenceMark(item.presence, { startsAt: item.startsAt, timezone, now })
      : null
  return (
    <div className={`agenda-card-wrap agenda-card--tone-${tone}${chip?.kind === 'next' ? ' agenda-card-wrap--next' : ''}`}>
      <button type="button" className={`agenda-card agenda-card--tone-${tone}`} onClick={() => onOpen(item.id)}>
        <Mini pro={{ id: item.professionalId, name: item.professionalName }} professionals={professionals} />
        <span className="agenda-card-body">
          <span className="agenda-card-title">
            <span className="agenda-card-name">
              {item.contactLabel || 'Sem nome'}
              <NewPill id={item.id} />
              {attendanceLabel && !(canMarkAttendance && onSetAttendance) ? (
                <span className="agenda-attendance-badge"> · {attendanceLabel}</span>
              ) : null}
            </span>
            {chip ? <span className={`agenda-card-chip agenda-card-chip--${chip.kind}`}>{chip.label}</span> : null}
          </span>
          <span className="agenda-card-line">
            {item.serviceName} · até {formatSlotTime(item.endsAt, timezone)}
            {item.roomResourceName ? ` · ${item.roomResourceName}` : ''}
            {item.durationAdjusted ? ' · duração ajustada' : ''}
            {item.bookedByAi ? ' · Marcado pela IA' : ''}
            <span className="panel-sr-only"> · {item.professionalName}</span>
          </span>
          {presence ? <PresenceChip mark={presence} /> : null}
        </span>
      </button>
      {canMarkAttendance && onSetAttendance ? <AttendanceBar item={item} now={now} onSet={onSetAttendance} /> : null}
    </div>
  )
}

/** «2 h», «45 min», «5 h 20». */
export function durationLabel(ms: number): string {
  const min = Math.round(ms / 60_000)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m === 0 ? `${h} h` : `${h} h ${m}`
}

/** Lista cronológica do dia no celular (M-06 + sala compartilhada, DEC-059). */
export function AgendaDayList({
  entries,
  holds,
  professionals,
  timezone,
  now,
  onOpen,
  onSchedule,
  onScheduleAt,
  onOpenHold,
  attendanceForProfessionalId = null,
  canMarkAttendance = false,
  onSetAttendance,
  onOpenConversation,
}: Props) {
  const [showResolved, setShowResolved] = useState(false)
  // Só hoje: o que já passou e não pede nada recolhe numa linha (DEC-315): horários com presença
  // marcada e livres ou bloqueios que já acabaram. O que ainda pede presença fica à vista.
  const nowIdx = entries.findIndex((e) => e.kind === 'now')
  const folded =
    nowIdx < 0
      ? []
      : entries.filter(
          (e, i) =>
            i < nowIdx &&
            ((e.kind === 'apt' && e.item.status === 'confirmed' && e.item.attendance != null) ||
              ((e.kind === 'free' || e.kind === 'block') && e.endsAt <= now)),
        )
  const resolved = folded.filter((e): e is Extract<DayEntry, { kind: 'apt' }> => e.kind === 'apt')
  // DEC-250: só hoje (há linha «Agora»). Em curso = já começou e ainda não acabou;
  // próxima = a primeira marcação confirmada depois de agora.
  const nextApt =
    nowIdx < 0
      ? undefined
      : entries.find(
          (e, i): e is Extract<DayEntry, { kind: 'apt' }> =>
            i > nowIdx && e.kind === 'apt' && e.item.status === 'confirmed',
        )
  const chipOf = (item: AgendaAppointmentItem) => {
    if (nowIdx < 0 || item.status !== 'confirmed') return null
    if (item.startsAt <= now && item.endsAt > now) return { kind: 'now' as const, label: 'Agora' }
    if (nextApt?.item.id === item.id) {
      return { kind: 'next' as const, label: `Próxima · em ${durationLabel(item.startsAt - now)}` }
    }
    return null
  }
  const foldable = folded.length >= 2
  const collapse = foldable && !showResolved
  const foldedKeys = new Set(folded.map((e) => e.key))
  const visible = collapse ? entries.filter((e) => !foldedKeys.has(e.key)) : entries
  const arrivedN = resolved.filter((e) => e.item.attendance === 'arrived').length
  const noShowN = resolved.length - arrivedN
  const foldEnd = (e: DayEntry) => (e.kind === 'apt' ? e.item.endsAt : 'endsAt' in e ? e.endsAt : e.startsAt)
  const resolvedSummary = !foldable
    ? ''
    : `${formatSlotTime(folded[0]!.startsAt, timezone)}–${formatSlotTime(
        Math.max(...folded.map(foldEnd)),
        timezone,
      )} · ${
        resolved.length === 0
          ? 'já passou'
          : `${resolved.length} ${resolved.length === 1 ? 'anterior' : 'anteriores'}`
      }${arrivedN > 0 ? ` · ${arrivedN} ${arrivedN === 1 ? 'chegou' : 'chegaram'}` : ''}${
        noShowN > 0 ? `${arrivedN > 0 ? ',' : ' ·'} ${noShowN} não ${noShowN === 1 ? 'veio' : 'vieram'}` : ''
      }`
  return (
    <div className="agenda-list">
      {holds.length > 0 ? (
        <section className="agenda-holds" aria-label="Hora a definir">
          <h2 className="agenda-list-h">Hora a definir</h2>
          {holds.map((h) => (
            <button key={h.id} type="button" className="agenda-hold" onClick={() => onOpenHold(h)}>
              <span className="agenda-card-title">{h.contactName || 'Sem nome'}</span>
              <span className="agenda-card-line">
                {h.serviceName} · {formatSlotTime(h.windowStartsAt, timezone)}–
                {formatSlotTime(h.windowEndsAt, timezone)} · {h.durationMinutes} min
              </span>
              <span className="agenda-hold-cta">Definir horário</span>
            </button>
          ))}
        </section>
      ) : null}

      {/* Dia vazio: sem cartão «Livre» nem faixa «Agendar horário» — o FAB cobre (Paulo). Livres só com uma profissional (DEC-231). */}
      {entries.length === 0 ? null : (
        <ol className="agenda-rows" aria-label="Horários do dia">
          {foldable ? (
            <li className="agenda-row agenda-row--resolved">
              <button
                type="button"
                className="agenda-resolved"
                aria-expanded={!collapse}
                onClick={() => setShowResolved((v) => !v)}
              >
                <ChevronDown aria-hidden size={18} strokeWidth={2} className="agenda-resolved-chev" />
                <span>{resolvedSummary}</span>
              </button>
            </li>
          ) : null}
          {visible.map((e, i) => {
            // Horários que começam juntos partilham a hora (só a primeira linha a mostra).
            const prev = i > 0 ? visible[i - 1] : undefined
            const sameStart = e.kind === 'apt' && prev?.kind === 'apt' && prev.startsAt === e.startsAt
            if (e.kind === 'now') {
              return (
                <li key={e.key} className="agenda-row agenda-row--now" aria-label="Agora">
                  <span className="agenda-now-line" aria-hidden="true" />
                  <span className="agenda-now-label">Agora {formatSlotTime(now, timezone)}</span>
                </li>
              )
            }
            if (e.kind === 'free') {
              const span = `${formatSlotTime(e.startsAt, timezone)}–${formatSlotTime(e.endsAt, timezone)}`
              const dur = durationLabel(e.endsAt - e.startsAt)
              const pix = e.pendingPixAt != null ? `Pix pendente às ${formatSlotTime(e.pendingPixAt, timezone)}` : null
              return (
                <li key={e.key} className="agenda-row">
                  <span className="agenda-row-time agenda-row-time--free">{formatSlotTime(e.startsAt, timezone)}</span>
                  {onScheduleAt ? (
                    <button
                      type="button"
                      className="agenda-free"
                      aria-label={`Livre ${span}, ${dur}, ${e.professionalName}${pix ? `, ${pix}` : ''}. Marcar nesse horário`}
                      onClick={() => onScheduleAt(e.startsAt, e.professionalId)}
                    >
                      <span>
                        Livre {span} · {dur}
                        {pix ? <span className="agenda-free-pix">{pix}</span> : null}
                      </span>
                      <strong>+ Marcar</strong>
                    </button>
                  ) : (
                    <span className="agenda-free agenda-free--static">
                      Livre {span} · {dur}
                      {pix ? <span className="agenda-free-pix">{pix}</span> : null}
                    </span>
                  )}
                </li>
              )
            }
            if (e.kind === 'block') {
              const reason = BLOCK_REASON_LABELS[e.reason] ?? e.reason
              return (
                <li key={e.key} className="agenda-row">
                  <span className="agenda-row-time agenda-row-time--free">{formatSlotTime(e.startsAt, timezone)}</span>
                  <span className="agenda-blocked">
                    <Ban aria-hidden size={14} strokeWidth={2} />
                    <span>
                      <strong>Bloqueado</strong>
                      {reason ? ` · ${reason}` : ''} · até {formatSlotTime(e.endsAt, timezone)}
                    </span>
                  </span>
                </li>
              )
            }
            if (e.kind === 'end') {
              return (
                <li key={e.key} className="agenda-row agenda-row--end">
                  <span className="agenda-row-time agenda-row-time--free">{formatSlotTime(e.startsAt, timezone)}</span>
                  <span className="agenda-day-end">Fim do expediente</span>
                </li>
              )
            }
            if (e.kind === 'pix') {
              const p = e.pix
              const pro = professionals.find((x) => x.id === p.professionalId)
              const body = (
                <>
                  <span className="agenda-card-title">
                    <span className="agenda-card-name">{p.contactLabel}</span>
                    <span className="agenda-card-chip agenda-card-chip--pix">Aguarda Pix</span>
                  </span>
                  <span className="agenda-card-line">
                    até {formatSlotTime(p.endsAt, timezone)}
                    {pro ? ` · ${shortName(pro.name)}` : ''}
                  </span>
                  <span className="agenda-pix-note">
                    {p.expiresAt != null ? `Pix vence às ${formatSlotTime(p.expiresAt, timezone)} · ` : ''}
                    horário ainda não reservado
                  </span>
                </>
              )
              return (
                <li key={e.key} className="agenda-row">
                  <span className="agenda-row-time">{formatSlotTime(e.startsAt, timezone)}</span>
                  {p.conversationId && onOpenConversation ? (
                    <button
                      type="button"
                      className="agenda-pix"
                      aria-label={`${p.contactLabel}, aguarda Pix, ${formatSlotTime(e.startsAt, timezone)}. Abrir conversa`}
                      onClick={() => onOpenConversation(p.conversationId!)}
                    >
                      {body}
                    </button>
                  ) : (
                    <span className="agenda-pix">{body}</span>
                  )}
                </li>
              )
            }
            if (e.kind === 'apt') {
              return (
                <li key={e.key} className={`agenda-row${sameStart ? ' agenda-row--same' : ''}`}>
                  <span className={`agenda-row-time${sameStart ? ' agenda-row-time--same' : ''}`}>
                    {formatSlotTime(e.startsAt, timezone)}
                  </span>
                  <AptCard
                    item={e.item}
                    professionals={professionals}
                    timezone={timezone}
                    now={now}
                    chip={chipOf(e.item)}
                    onOpen={onOpen}
                    canMarkAttendance={
                      canMarkAttendance &&
                      (attendanceForProfessionalId == null || e.item.professionalId === attendanceForProfessionalId)
                    }
                    onSetAttendance={onSetAttendance}
                  />
                </li>
              )
            }
            const full = e.peak >= e.capacity
            return (
              <li key={e.key} className="agenda-row">
                <span className="agenda-row-time">{formatSlotTime(e.startsAt, timezone)}</span>
                <section
                  className={`agenda-room${full ? ' agenda-room--full' : ''}`}
                  aria-label={`${e.roomName}, ${formatSlotTime(e.startsAt, timezone)} às ${formatSlotTime(e.endsAt, timezone)}, ${e.peak} de ${e.capacity} lugares${full ? ', lotada' : ''}`}
                >
                  <div className="agenda-room-head">
                    <Users aria-hidden size={16} strokeWidth={2} />
                    <strong>
                      {e.roomName}
                      {full ? ' · lotada' : ''}
                    </strong>
                    <span
                      className="agenda-seats"
                      role="img"
                      aria-label={`${e.peak} de ${e.capacity} lugares ocupados`}
                    >
                      {Array.from({ length: Math.min(e.capacity, 8) }, (_, i) => (
                        <span key={i} className={`agenda-seat${i < e.peak ? ' agenda-seat--on' : ''}`} />
                      ))}
                    </span>
                    <span className="agenda-room-count">
                      {e.peak}/{e.capacity}
                    </span>
                  </div>
                  {e.items.map((it) => (
                    <button key={it.id} type="button" className="agenda-room-person" onClick={() => onOpen(it.id)}>
                      <strong>{it.contactLabel || 'Sem nome'}</strong>
                      <NewPill id={it.id} />
                      <span>
                        {it.serviceName} · {formatSlotTime(it.startsAt, timezone)} –{' '}
                        {formatSlotTime(it.endsAt, timezone)} · {shortName(it.professionalName)}
                      </span>
                    </button>
                  ))}
                  {!full && onSchedule ? (
                    <button type="button" className="agenda-room-free" onClick={onSchedule}>
                      <span>
                        {e.capacity - e.peak === 1 ? '1 lugar livre' : `${e.capacity - e.peak} lugares livres`}
                      </span>
                      <strong>Agendar</strong>
                    </button>
                  ) : null}
                </section>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
