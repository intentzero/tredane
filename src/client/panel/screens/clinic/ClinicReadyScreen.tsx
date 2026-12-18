import { ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from 'react-aria-components'
import type { ClinicConfigSnapshot, PanelApi } from '../../api'
import { navigatePanel, panelHref, type PanelRoute } from '../../routes'
import { Boneco } from '../../../ui/Boneco'
import { AiAssistCard } from './AiAssistCard'
import { clinicSetupSteps } from './setupSteps'
import { formatPhone } from './whatsapp/format'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  snap: ClinicConfigSnapshot
  /** Só a responsável liga a assistente (DEC-042). */
  isOwner: boolean
}

function go(route: PanelRoute) {
  return (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    navigatePanel(route)
  }
}

/**
 * Fecho da configuração (DEC-366): a clínica pronta para atender. Um teste de verdade (mandar
 * «oi» para o número da clínica e ver a conversa chegar), a escolha de ligar a assistente, que
 * vem desligada, e o que se pode fazer depois. Se ainda faltar um passo, diz qual.
 */
export function ClinicReadyScreen({ tenantId, api, generation, snap, isOwner }: Props) {
  const steps = clinicSetupSteps(snap)
  const missing = steps.find((s) => !s.ok)
  const [phone, setPhone] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let cancelled = false
    void api
      .getWhatsappConnection(tenantId, { generation, expectGeneration: () => generation })
      .then((c) => {
        if (!cancelled) setPhone(c.status === 'connected' ? c.displayPhone : null)
      })
      .catch(() => {
        if (!cancelled) setPhone(null)
      })
    return () => {
      cancelled = true
      if (copiedTimer.current) clearTimeout(copiedTimer.current)
    }
  }, [api, tenantId, generation])

  if (missing) {
    const route: PanelRoute = {
      kind: 'area',
      area: 'clinica',
      tenantId,
      section: missing.section,
      entityId: missing.entityId,
    }
    return (
      <section className="ready" aria-labelledby="ready-t">
        <h2 id="ready-t" className="setup-quick-title">
          Ainda falta um passo
        </h2>
        <p className="setup-quick-lede">
          {missing.label}: {missing.why}.
        </p>
        <a className="panel-btn panel-btn-primary" href={panelHref(route)} onClick={go(route)}>
          {missing.cta}
        </a>
      </section>
    )
  }

  async function copy() {
    if (!phone) return
    try {
      await navigator.clipboard.writeText(phone)
      setCopied(true)
      if (copiedTimer.current) clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const inbox: PanelRoute = { kind: 'area', area: 'conversas', tenantId, section: 'lista' }
  const home: PanelRoute = { kind: 'area', area: 'inicio', tenantId }
  const services: PanelRoute = { kind: 'area', area: 'clinica', tenantId, section: 'servicos' }
  const identity: PanelRoute = { kind: 'area', area: 'clinica', tenantId, section: 'identidade' }
  const hub: PanelRoute = { kind: 'area', area: 'clinica', tenantId, section: 'hub' }
  const serviceCount = snap.services.filter((s) => s.active).length

  return (
    <section className="ready" aria-labelledby="ready-t">
      <div className="ready-head">
        <Boneco gesto="festejar" size={64} className="ready-boneco" />
        <div>
          <h2 id="ready-t" className="setup-quick-title">
            Clínica pronta para atender
          </h2>
          <p className="ready-count">
            {steps.length} de {steps.length} passos prontos
          </p>
        </div>
      </div>

      <section className="ready-test" aria-labelledby="ready-test-t">
        <h3 id="ready-test-t" className="ready-eyebrow">
          Faça um teste agora
        </h3>
        <p className="ready-test-text">
          Do seu celular pessoal, mande «oi» para o número da clínica. A conversa aparece em
          Conversas.
        </p>
        {phone ? <p className="ready-phone">{formatPhone(phone)}</p> : null}
        <div className="ready-actions">
          {phone ? (
            <Button className="panel-btn panel-btn-primary" onPress={() => void copy()}>
              {copied ? 'Número copiado' : 'Copiar número'}
            </Button>
          ) : null}
          <a className="panel-btn panel-btn-secondary" href={panelHref(inbox)} onClick={go(inbox)}>
            Abrir Conversas
          </a>
        </div>
        <span className="panel-sr-only" role="status">
          {copied ? 'Número copiado' : ''}
        </span>
      </section>

      {isOwner ? (
        <AiAssistCard
          tenantId={tenantId}
          api={api}
          generation={generation}
          initialEnabled={snap.settings?.aiAssistEnabled === true}
        />
      ) : null}

      <nav className="ready-later" aria-labelledby="ready-later-t">
        <h3 id="ready-later-t" className="ready-eyebrow">
          Depois, se quiser
        </h3>
        <a className="ready-row" href={panelHref(services)} onClick={go(services)}>
          <span>
            <strong>Mais serviços</strong>
            <span>{serviceCount === 1 ? '1 cadastrado' : `${serviceCount} cadastrados`}</span>
          </span>
          <ChevronRight size={18} aria-hidden />
        </a>
        <a className="ready-row" href={panelHref(identity)} onClick={go(identity)}>
          <span>
            <strong>Logotipo e cor da página de agendar</strong>
            <span>Com a prévia de como a cliente vê</span>
          </span>
          <ChevronRight size={18} aria-hidden />
        </a>
        <a className="ready-row" href={panelHref(hub)} onClick={go(hub)}>
          <span>
            <strong>Sinal Pix e equipe</strong>
            <span>Tudo em Clínica, quando quiser</span>
          </span>
          <ChevronRight size={18} aria-hidden />
        </a>
      </nav>

      <a className="panel-btn panel-btn-secondary ready-home" href={panelHref(home)} onClick={go(home)}>
        Ir para o Início
      </a>
    </section>
  )
}
