import { Check } from 'lucide-react'
import { useLayoutEffect } from 'react'
import type { ClinicConfigSnapshot } from '../../api'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { CLINIC_SCOPE_ID, describeWeek, toWeekDraft, windowsOf } from './clinicHours'
import { joinNames } from './hubSummary'
import { clinicSetupSteps, type SetupStep, type SetupStepKey } from './setupSteps'

function go(route: PanelRoute) {
  return (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    navigatePanel(route)
  }
}

type Snap = Pick<ClinicConfigSnapshot, 'readiness' | 'weeklyWindows' | 'resources' | 'services'>

/** O que o passo feito já diz, numa etiqueta: o horário, os nomes, ou só o nome do passo. */
function doneValue(snap: Snap, step: SetupStep): string {
  const names = (kind: 'professional' | 'room' | 'equipment') =>
    (snap.resources ?? []).filter((r) => r.active && r.kind === kind).map((r) => r.name)
  switch (step.key) {
    case 'horario': {
      const text = describeWeek(toWeekDraft(windowsOf(snap as ClinicConfigSnapshot, CLINIC_SCOPE_ID)))
      return text || step.label
    }
    case 'profissionais': {
      const list = names('professional')
      return list.length > 0 ? joinNames(list) : step.label
    }
    case 'salas': {
      const list = [...names('room'), ...names('equipment')]
      return list.length > 0 ? joinNames(list) : step.label
    }
    case 'servicos': {
      const list = (snap.services ?? []).filter((s) => s.active).map((s) => s.name)
      return list.length > 0 ? joinNames(list) : step.label
    }
    default:
      return step.label
  }
}

/** Conta os topos montados: dois ao mesmo tempo (lista por trás e ficha) não se desligam um ao outro. */
let focusHolders = 0

/**
 * DEC-381: enquanto um passo da preparação está por fazer, a tela dele fica sem menus no
 * desktop. Quem decide é este topo, o mesmo que diz «Passo N de M»: as quatro telas ganham o
 * modo sem o repetirem, e ele acaba quando o passo fica feito ou a pessoa sai («Depois»).
 * O CSS vive em `panel.css` («PREPARAÇÃO SEM MENUS»).
 */
function useSetupFocus(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return
    const root = document.documentElement
    focusHolders += 1
    root.dataset.setupFocus = 'true'
    return () => {
      focusHolders -= 1
      if (focusHolders === 0) delete root.dataset.setupFocus
    }
  }, [active])
}

/**
 * DEC-368: o topo dos passos da configuração (telas do horário, de quem atende, do primeiro
 * serviço e do WhatsApp). Diz «Passo N de M», mostra a barra (feitos, este, por fazer) e o que
 * já ficou feito, com um toque para voltar a cada um; «Depois» leva ao Início. Some quando o
 * passo desta tela já está feito ou quando não falta nada.
 */
export function SetupTop({
  tenantId,
  snap,
  current,
}: {
  tenantId: string
  snap: Snap
  current: SetupStepKey
}) {
  const steps = clinicSetupSteps(snap)
  const index = steps.findIndex((s) => s.key === current)
  const active = index >= 0 && !steps[index]!.ok
  useSetupFocus(active)
  if (!active) return null
  const done = steps.filter((s) => s.ok)
  const home: PanelRoute = { kind: 'area', area: 'inicio', tenantId }
  // Um passo feito leva à sua lista, não a uma ficha nova.
  const routeOf = (s: SetupStep): PanelRoute => {
    const base = { kind: 'area', area: 'clinica', tenantId } as const
    if (s.key === 'profissionais') return { ...base, section: 'recursos', entityId: 'profissionais' }
    if (s.key === 'salas') return { ...base, section: 'recursos', entityId: 'salas' }
    if (s.key === 'servicos') return { ...base, section: 'servicos' }
    return { ...base, section: s.section, entityId: s.entityId }
  }
  return (
    <nav className="setup-top" aria-label="Configuração da clínica">
      <div className="setup-top-row">
        <p className="setup-top-count">
          Passo {index + 1} de {steps.length}
        </p>
        <a className="setup-top-later" href={panelHref(home)} onClick={go(home)}>
          Depois
        </a>
      </div>
      <div
        className="setup-top-bar"
        role="progressbar"
        aria-label="Passos prontos"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={done.length}
        aria-valuetext={`Passo ${index + 1} de ${steps.length}, ${done.length} ${done.length === 1 ? 'pronto' : 'prontos'}`}
        style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
      >
        {steps.map((s, i) => (
          <span key={s.key} data-state={s.ok ? 'done' : i === index ? 'current' : 'todo'} />
        ))}
      </div>
      {done.length > 0 ? (
        <ul className="setup-top-done">
          {done.map((s) => (
            <li key={s.key}>
              <a
                className="setup-top-chip"
                href={panelHref(routeOf(s))}
                onClick={go(routeOf(s))}
                aria-label={`${s.label}, pronto: ${doneValue(snap, s)}`}
              >
                <Check size={14} strokeWidth={3} aria-hidden />
                <span>{doneValue(snap, s)}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </nav>
  )
}
