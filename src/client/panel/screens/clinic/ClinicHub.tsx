import {
  CircleCheck,
  Clock,
  DoorOpen,
  ListChecks,
  MessageCircle,
  Palette,
  Sparkles,
  TriangleAlert,
  Users,
  Wallet,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from 'react-aria-components'
import type { ClinicConfigSnapshot } from '../../api'
import { navigatePanel, type ClinicaSection } from '../../routes'
import { Badge } from '../../states/Badge'
import { CLINIC_SCOPE_ID, describeWeek, toWeekDraft, windowsOf } from './clinicHours'
import {
  hourRange,
  joinNames,
  openLine,
  priceRangeLabel,
  servicesWithoutProfessional,
  weekHours,
  weekRows,
} from './hubSummary'
import { NavRow } from './NavRow'
import { clinicHoursOk, clinicSetupSteps, professionalsOk } from './setupSteps'
import { coverageNote, hoursCoverage } from './hoursCoverage'
import { Banner } from '../../states/Banner'

type Props = {
  tenantId: string
  snap: ClinicConfigSnapshot
  /** Só a responsável vê «Assistente» (DEC-042). */
  showAssistant?: boolean
  /** Owner: exportar/importar catálogo (serviços e profissionais). */
  catalogTransferCard?: ReactNode
  /** STAGING-ONLY (dono): reset dos dados operacionais. */
  stagingCard?: ReactNode
}

export function ClinicHub({
  tenantId,
  snap,
  showAssistant = true,
  catalogTransferCard,
  stagingCard,
}: Props) {
  const { readiness } = snap
  const go = (section: ClinicaSection) => () =>
    navigatePanel({ kind: 'area', area: 'clinica', tenantId, section })

  const servicesOk = readiness.counts.servicesActive > 0
  const hoursOk = clinicHoursOk(snap)
  const prosOk = professionalsOk(readiness)
  const roomsActive = readiness.counts.roomsActive
  const whatsappOk = !readiness.missing.includes('whatsapp')
  const roomsMissing = readiness.missing.includes('room_or_equipment')

  const goEntity = (section: ClinicaSection, entityId?: string) => () =>
    navigatePanel({
      kind: 'area',
      area: 'clinica',
      tenantId,
      section,
      entityId,
    })

  const steps = clinicSetupSteps(snap).map((step) => ({
    ...step,
    go: goEntity(step.section, step.entityId),
  }))
  const done = steps.filter((s) => s.ok).length
  const stepsLeft = steps.length - done
  const nextIndex = steps.findIndex((s) => !s.ok)
  const next = nextIndex >= 0 ? steps[nextIndex] : undefined

  const weekDraft = toWeekDraft(windowsOf(snap, CLINIC_SCOPE_ID))
  const services = readiness.counts.servicesActive
  const pros = readiness.counts.professionalsActive

  // DEC-163: com a clínica em uso, cada linha diz o valor atual, não a instrução.
  const activeNames = (kind: 'professional' | 'room' | 'equipment') =>
    (snap.resources ?? []).filter((r) => r.active && r.kind === kind).map((r) => r.name)
  const roomNames = [...activeNames('room'), ...activeNames('equipment')]
  const proNames = activeNames('professional')

  const roomsDetail =
    roomsActive === 0
      ? 'Nenhuma ainda · só se algum serviço precisar'
      : `${roomsActive} ${roomsActive === 1 ? 'sala ou equipamento' : 'salas e equipamentos'}`
  const prosDetail =
    pros === 0 ? 'Nenhuma cadastrada' : `${pros} ${pros === 1 ? 'profissional' : 'profissionais'}`
  const servicesDetail =
    services === 0
      ? 'Nenhum serviço cadastrado'
      : `${services} ${services === 1 ? 'serviço ativo' : 'serviços ativos'}`
  const inUse = stepsLeft <= 1
  const prosValue = proNames.length > 0 ? joinNames(proNames) : prosDetail
  const roomsValue = roomNames.length > 0 ? joinNames(roomNames) : roomsDetail

  const optionalRows = (
    <>
      {roomsMissing ? null : (
        <li>
          <NavRow
            icon={DoorOpen}
            title="Salas e equipamentos"
            detail={roomsDetail}
            state="neutral"
            onPress={goEntity('recursos', 'salas')}
          />
        </li>
      )}
      {showAssistant ? (
        <li>
          <NavRow
            icon={Sparkles}
            title="Assistente"
            detail={
              inUse
                ? snap.settings?.aiAssistEnabled
                  ? 'Atendimento automático ligado'
                  : 'Atendimento automático desligado'
                : 'Respostas e proteções'
            }
            state="neutral"
            onPress={go('assistente')}
          />
        </li>
      ) : null}
      <li>
        <NavRow
          icon={Wallet}
          title="Recebimento de sinais"
          detail={
            inUse ? 'Opcional · sinal por Pix' : 'Opcional · conta Pix, prazo e regras do sinal'
          }
          state="neutral"
          onPress={go('recebimento')}
        />
      </li>
      <li>
        <NavRow
          icon={Palette}
          title="Identidade da clínica"
          detail="Logotipo e cor da página de agendar"
          state="neutral"
          onPress={go('identidade')}
        />
      </li>
      <li>
        <NavRow
          icon={Users}
          title="Equipe"
          detail="Convidar atendentes"
          state="neutral"
          onPress={go('equipe')}
        />
      </li>
    </>
  )

  // DEC-275: os valores dos quadros vêm do snapshot já carregado, sem pedido novo.
  const unassigned = inUse ? servicesWithoutProfessional(snap) : []
  const inactiveServices = (snap.services ?? []).filter((sv) => !sv.active).length
  const priceLabel = priceRangeLabel(snap)
  const weekHoursTotal = weekHours(weekDraft)
  const range = hourRange(weekDraft)
  const ticks: number[] = []
  for (let t = range.start; t <= range.end; t += 180) ticks.push(t)
  const now = Date.now()
  // DEC-163: sem semana da clínica, o estado vem da cobertura; a consequência vai na nota.
  const coverage = coverageNote(hoursCoverage(snap))
  const openText = coverage ? coverage.status : openLine(snap, now)
  const closures = (snap.blocks ?? []).filter(
    (b) => b.resourceId === CLINIC_SCOPE_ID && b.endsAt > now,
  ).length

  return (
    <div className={`clinic-stack${stepsLeft === 0 ? ' clinic-stack--hub' : ''}`}>
      {!inUse && next ? (
        <>
          <section className="hub-next" aria-labelledby="hub-next-t">
            <div
              className="panel-progress"
              role="progressbar"
              aria-label="Etapas prontas"
              aria-valuemin={0}
              aria-valuemax={steps.length}
              aria-valuenow={done}
              aria-valuetext={`${done} de ${steps.length} etapas prontas`}
            >
              <i style={{ width: `${(done / steps.length) * 100}%` }} />
            </div>
            <p className="panel-progress-label">
              {stepsLeft === 1
                ? 'Falta 1 passo para atender'
                : `Faltam ${stepsLeft} passos para atender`}
              {' · '}
              {done} de {steps.length} etapas prontas · Próxima: {next.label}
            </p>
            <span className="hub-next-eyebrow">Agora · passo {nextIndex + 1}</span>
            <h2 id="hub-next-t" className="hub-next-title">
              {next.label}
            </h2>
            <p className="hub-next-why">{next.why}</p>
            <Button className="panel-btn-primary hub-next-cta" onPress={next.go}>
              {next.cta}
            </Button>
          </section>

          <h2 className="panel-legend">O caminho</h2>
          <ul className="clinic-nav-list">
            {/* DEC-367: «Salas» só entra no caminho quando algum serviço pede sala; os números seguem. */}
            {[
              { key: 'horario', icon: Clock, title: 'Horário da clínica', detail: 'Dias e horas de atendimento, feriados e fechamentos', ok: hoursOk, onPress: go('horarios') },
              ...(roomsMissing
                ? [{ key: 'salas', icon: DoorOpen, title: 'Salas e equipamentos', detail: roomsDetail, ok: false, onPress: goEntity('recursos', 'salas') }]
                : []),
              { key: 'profissionais', icon: Users, title: 'Profissionais', detail: prosDetail, ok: prosOk, onPress: goEntity('recursos', 'profissionais') },
              { key: 'servicos', icon: ListChecks, title: 'Serviços', detail: servicesDetail, ok: servicesOk, onPress: go('servicos') },
              { key: 'whatsapp', icon: MessageCircle, title: 'WhatsApp', detail: 'Número de WhatsApp da clínica', ok: whatsappOk, onPress: go('whatsapp') },
            ].map((row, i) => (
              <li key={row.key}>
                <NavRow
                  icon={row.icon}
                  title={`${i + 1} · ${row.title}`}
                  detail={row.detail}
                  state={row.ok ? 'ok' : 'todo'}
                  onPress={row.onPress}
                />
              </li>
            ))}
          </ul>

          <h2 className="panel-legend">Depois, se quiser</h2>
          <ul className="clinic-nav-list">{optionalRows}</ul>
        </>
      ) : (
        <>
          {stepsLeft === 1 && next ? (
            // DEC-163 (M-71): o passo que falta numa faixa de uma linha; o resto é o índice.
            <section className="hub-strip" aria-labelledby="hub-strip-t">
              <span className="hub-strip-text">
                <strong id="hub-strip-t">
                  {next.label === 'WhatsApp' ? 'Falta conectar o WhatsApp' : `Falta: ${next.label}`}
                </strong>
                <span>
                  {done} de {steps.length} passos prontos.
                  {next.label === 'WhatsApp' ? ' Sem ele, nenhuma conversa chega.' : ''}
                </span>
              </span>
              <Button className="panel-btn-primary hub-strip-cta" onPress={next.go}>
                {next.label === 'WhatsApp' ? 'Conectar' : next.cta}
              </Button>
            </section>
          ) : (
            // DEC-275(a): um só estado no topo; a regra de «Pronta» (REQ-052, AC-14) não muda.
            <section
              className="hub-status"
              data-tone={unassigned.length > 0 ? 'warn' : 'ok'}
              aria-labelledby="hub-status-t"
            >
              <span className="hub-status-icon" aria-hidden>
                {unassigned.length > 0 ? (
                  <TriangleAlert size={22} strokeWidth={2} />
                ) : (
                  <CircleCheck size={22} strokeWidth={2} />
                )}
              </span>
              <span className="hub-status-text">
                <strong id="hub-status-t">
                  {unassigned.length === 0
                    ? 'Pronta para atender'
                    : `Pronta para atender · ${unassigned.length === 1 ? '1 serviço' : `${unassigned.length} serviços`} por resolver`}
                </strong>
                <span>
                  {unassigned.length === 0 ? (
                    'Agenda e WhatsApp configurados.'
                  ) : unassigned.length === 1 ? (
                    <>
                      <b>{unassigned[0]!.name}</b> não pode ser marcado: ninguém faz este serviço.
                    </>
                  ) : (
                    <>
                      <b>{joinNames(unassigned.map((u) => u.name))}</b> não podem ser marcados:
                      ninguém faz estes serviços.
                    </>
                  )}
                </span>
              </span>
              {unassigned.length > 0 ? (
                <span className="hub-status-actions">
                  {unassigned.length === 1 ? (
                    <Button
                      className="panel-btn-primary"
                      onPress={() =>
                        navigatePanel({
                          kind: 'area',
                          area: 'clinica',
                          tenantId,
                          section: 'servico',
                          entityId: unassigned[0]!.id,
                          part: 'quem',
                        })
                      }
                    >
                      Escolher quem faz
                    </Button>
                  ) : null}
                  <Button
                    className={
                      unassigned.length === 1 ? 'panel-btn-secondary' : 'panel-btn-primary'
                    }
                    onPress={go('conferir')}
                  >
                    {unassigned.length === 1 ? 'Ver tudo em Conferir' : 'Resolver em Conferir'}
                  </Button>
                </span>
              ) : null}
            </section>
          )}

          {/* DEC-275(b): quadros com o valor atual de cada área, não atalhos do menu lateral. */}
          <div className="hub-tiles">
            <button
              type="button"
              className="hub-tile hub-tile--when"
              aria-label={`Quando atende: ${weekHoursTotal > 0 ? `${Math.round(weekHoursTotal)} horas por semana, ${describeWeek(weekDraft)}` : 'sem horário da clínica'}. ${openText}. Abrir o horário.`}
              onClick={go('horarios')}
            >
              <span className="hub-tile-head">
                <span className="hub-tile-title">Quando atende</span>
                <span className="hub-tile-meta">{openText}</span>
              </span>
              {weekHoursTotal > 0 ? (
                <>
                  <span className="hub-week-bars hub-week-bars--compact" aria-hidden>
                    {['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map((n, i) => {
                      const list = weekDraft[i + 1] ?? []
                      const hours = list.reduce((t, w) => t + (w.endMinute - w.startMinute) / 60, 0)
                      return (
                        <span key={i} className="hub-week-col">
                          <i
                            style={{
                              height: hours > 0 ? Math.max(6, Math.round((hours / 12) * 32)) : 4,
                            }}
                            data-open={hours > 0}
                          />
                          <b>{n}</b>
                        </span>
                      )
                    })}
                  </span>
                  <span className="hub-weekrows" aria-hidden>
                    {weekRows(weekDraft).map((row) => (
                      <span key={row.label} className="hub-weekrow">
                        <span className="hub-weekrow-label">{row.label}</span>
                        <span className="hub-weekrow-track">
                          {row.windows.map((w) => (
                            <i
                              key={`${w.startMinute}-${w.endMinute}`}
                              style={{
                                left: `${((w.startMinute - range.start) / (range.end - range.start)) * 100}%`,
                                width: `${((w.endMinute - w.startMinute) / (range.end - range.start)) * 100}%`,
                              }}
                            />
                          ))}
                        </span>
                      </span>
                    ))}
                    <span className="hub-weekrow hub-weekrow--ruler">
                      <span className="hub-weekrow-label" />
                      <span className="hub-weekrow-ticks">
                        {ticks.map((t) => (
                          <span key={t}>{String(t / 60).padStart(2, '0')}h</span>
                        ))}
                      </span>
                    </span>
                  </span>
                  <span className="hub-tile-value">{Math.round(weekHoursTotal)} h por semana</span>
                  <span className="hub-tile-note hub-tile-note--week">
                    {describeWeek(weekDraft)}
                    {closures > 0
                      ? ` · ${closures === 1 ? '1 folga marcada' : `${closures} folgas marcadas`}`
                      : ' · nenhuma folga marcada'}
                  </span>
                </>
              ) : (
                <span className="hub-tile-note">
                  {/* DEC-163: a mesma consequência da tela do Horário; o estado já está em cima. */}
                  {coverage?.detail}
                  {!hoursOk ? <Badge tone="wait">Falta</Badge> : null}
                </span>
              )}
            </button>

            <button
              type="button"
              className="hub-tile hub-tile--services"
              aria-label={`Serviços: ${servicesDetail}${inactiveServices > 0 ? `, ${inactiveServices} ${inactiveServices === 1 ? 'inativo' : 'inativos'}` : ''}${unassigned.length > 0 ? `, ${unassigned.length} sem profissional` : ''}. Abrir os serviços.`}
              onClick={go('servicos')}
            >
              <span className="hub-tile-title">Serviços</span>
              <span className="hub-tile-big">
                {services}
                <span>
                  {services === 1 ? 'ativo' : 'ativos'}
                  {inactiveServices > 0
                    ? ` · ${inactiveServices} ${inactiveServices === 1 ? 'inativo' : 'inativos'}`
                    : ''}
                </span>
              </span>
              {priceLabel ? <span className="hub-tile-note">{priceLabel}</span> : null}
              {services > 0 ? (
                <span className="hub-tile-pills">
                  {services - unassigned.length > 0 ? (
                    <span className="hub-pill" data-tone="ok">
                      {services - unassigned.length}{' '}
                      {services - unassigned.length === 1 ? 'pronto' : 'prontos'}
                    </span>
                  ) : null}
                  {unassigned.length > 0 ? (
                    <span className="hub-pill" data-tone="warn">
                      {unassigned.length} sem profissional
                    </span>
                  ) : null}
                </span>
              ) : (
                <Badge tone="wait">Falta</Badge>
              )}
            </button>

            <section className="hub-tile hub-tile--who" aria-labelledby="hub-who-t">
              <h2 id="hub-who-t" className="hub-tile-title">
                Quem e onde
              </h2>
              <Button className="hub-link" onPress={goEntity('recursos', 'profissionais')}>
                <span className="hub-link-label">Profissionais</span>
                <span className="hub-link-value">{prosValue}</span>
                {!prosOk ? <Badge tone="wait">Falta</Badge> : null}
              </Button>
              <Button className="hub-link" onPress={goEntity('recursos', 'salas')}>
                <span className="hub-link-label">Salas e equipamentos</span>
                <span className="hub-link-value">{roomsValue}</span>
              </Button>
            </section>

            <section className="hub-tile hub-tile--channels" aria-labelledby="hub-channels-t">
              <h2 id="hub-channels-t" className="hub-tile-title">
                Como fala com os clientes
              </h2>
              <div className="hub-links">
                <Button className="hub-link" onPress={go('whatsapp')}>
                  <span className="hub-link-state" data-tone={whatsappOk ? 'ok' : 'warn'}>
                    {whatsappOk ? 'Conectado' : 'Não conectado'}
                  </span>
                  <span className="hub-link-label">WhatsApp</span>
                </Button>
                {showAssistant ? (
                  <Button className="hub-link" onPress={go('assistente')}>
                    <span
                      className="hub-link-state"
                      data-tone={snap.settings?.aiAssistEnabled ? 'ok' : 'off'}
                    >
                      {snap.settings?.aiAssistEnabled ? 'Ligado' : 'Desligado'}
                    </span>
                    <span className="hub-link-label">Assistente</span>
                    <span className="hub-link-value">Atendimento automático</span>
                  </Button>
                ) : null}
                <Button className="hub-link" onPress={go('recebimento')}>
                  <span className="hub-link-state" data-tone="off">
                    Opcional
                  </span>
                  <span className="hub-link-label">Recebimento de sinais</span>
                  <span className="hub-link-value">Sinal por Pix</span>
                </Button>
                <Button className="hub-link" onPress={go('identidade')}>
                  <span className="hub-link-state" data-tone="off">
                    Opcional
                  </span>
                  <span className="hub-link-label">Identidade da clínica</span>
                  <span className="hub-link-value">Logotipo e cor da página de agendar</span>
                </Button>
                <Button className="hub-link" onPress={go('equipe')}>
                  <span className="hub-link-state" data-tone="off">
                    Acesso
                  </span>
                  <span className="hub-link-label">Equipe</span>
                  <span className="hub-link-value">Convidar atendentes</span>
                </Button>
              </div>
            </section>
          </div>
        </>
      )}

      {catalogTransferCard ? (
        <details className="hub-staging">
          <summary>Exportar e importar configuração</summary>
          {catalogTransferCard}
        </details>
      ) : null}

      {stagingCard ? (
        // DEC-163: ferramentas de staging recolhidas no fim, longe do uso diário.
        <details className="hub-staging">
          <summary>Staging: ferramentas de teste</summary>
          {stagingCard}
        </details>
      ) : null}

      <p className="clinic-footnote">
        Só o responsável pela clínica vê e altera esta área. Atendentes consultam serviços pela
        agenda, sem alterar as configurações.
      </p>
      {!readiness.schedulingAllowed ? (
        <Banner tone="warn" plain role="status">
          Marcações ainda não liberadas: configuração incompleta.
        </Banner>
      ) : null}
    </div>
  )
}
