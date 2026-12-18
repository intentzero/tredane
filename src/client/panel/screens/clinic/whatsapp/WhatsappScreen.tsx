/**
 * TEL-09 WhatsApp — M-19 / M-23 / M-24 / M-25 / M-26 (#31 / DEC-009 / REQ-051).
 * Embedded Signup: synthetic (fixtures) em META_MODE≠live; live = FB SDK v4.
 */
import { Check, ChevronLeft, History, Repeat, Smartphone, Unplug, UserRound } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Button, Input, Label, TextField } from 'react-aria-components'
import type { PanelApi, WhatsappConnection, WhatsappSignupPurpose } from '../../../api'
import { PanelApiError } from '../../../api'
import { navigatePanel } from '../../../routes'
import { ErrorState } from '../../../states/StatusScreens'
import { ClinicSkeleton } from '../ClinicSkeleton'
import { TestOnly } from '../../../states/TestOnly'
import { useTenant } from '../../../tenant/TenantContext'
import {
  connectedByLabel,
  formatPhone,
  formatWhen,
  historyLabel,
} from './format'
import {
  EmbeddedSignupError,
  type EmbeddedSignupErrorKind,
  launchWhatsAppEmbeddedSignup,
} from './embeddedSignup'

/** Frases fixas por kind — copy.guard proíbe passar err.message cru à UI. */
function embeddedSignupUserMessage(kind: EmbeddedSignupErrorKind): string {
  switch (kind) {
    case 'cancelled':
      return 'A conexão não terminou. Se parou por falta de Facebook ou porque o número já usa WhatsApp, veja «O número já usa WhatsApp no celular?» acima. Pode tentar de novo quando quiser.'
    case 'missing_phone':
      return 'Essa conta do Facebook não tem número de WhatsApp. Escolha ou crie um número e tente de novo.'
    case 'missing_code':
      return 'Para concluir, finalize no Facebook com o botão de concluir (não feche só a janela).'
    case 'config':
      return 'A conexão com o WhatsApp ainda não está configurada. Fale com o suporte do Tredane.'
    case 'sdk':
      return 'Não foi possível conectar pelo Facebook. Atualize a página e tente de novo.'
    case 'reported':
      return 'A Meta reportou um erro na conexão. Tente de novo ou fale com o suporte.'
  }
}
import { useWhatsapp } from './useWhatsapp'
import { WhatsappMonthCard } from './WhatsappMonthCard'
import { isStagingHostname, WhatsappDevSyncAction } from './WhatsappDevSyncAction'
import { friendlyError, friendlyReason } from '../../../copy/errors'
import { Banner } from '../../../states/Banner'
import { NavRow } from '../NavRow'

type Props = {
  tenantId: string
  api: PanelApi
  generation: number
  mode: 'main' | 'trocar' | 'desconectar' | 'historico'
  clinicName: string
  /** Papel na clínica ativa; o botão de staging dev-sync só aparece ao dono. */
  isOwner?: boolean
  /** A agenda já está configurada (serviço, profissional, horário e sala): a equipe já marca. */
  agendaReady?: boolean
  /** DEC-368: o topo dos passos da configuração, quando a clínica ainda se configura. */
  setupTop?: ReactNode
}

async function runEmbeddedSignup(
  api: PanelApi,
  tenantId: string,
  purpose: WhatsappSignupPurpose,
  generation: number,
  fixture?: {
    phoneNumberId: string
    wabaId: string
    displayPhone: string
    displayName?: string
  },
): Promise<WhatsappConnection> {
  const session = await api.startWhatsappSession(tenantId, purpose, {
    generation,
    expectGeneration: () => generation,
  })

  if (session.metaMode === 'live') {
    if (!session.metaAppId || !session.metaConfigId) {
      throw new PanelApiError(
        501,
        'unknown',
        'A conexão com o WhatsApp ainda não está configurada. Fale com o suporte do Tredane.',
      )
    }
    let launched
    try {
      launched = await launchWhatsAppEmbeddedSignup({
        appId: session.metaAppId,
        configId: session.metaConfigId,
        graphApiVersion: session.graphApiVersion,
      })
    } catch (err) {
      if (err instanceof EmbeddedSignupError) {
        throw new PanelApiError(400, 'unknown', embeddedSignupUserMessage(err.kind))
      }
      throw err
    }
    return api.completeWhatsappSignup(
      tenantId,
      {
        state: session.state,
        code: launched.code,
        phoneNumberId: launched.phoneNumberId,
        wabaId: launched.wabaId,
        displayPhone: launched.displayPhone,
        displayName: launched.displayName,
      },
      { generation, expectGeneration: () => generation },
    )
  }

  // Synthetic: diálogo de fixture (substitui popup Meta em dev/teste).
  const phoneNumberId =
    fixture?.phoneNumberId
    ?? `pnid_synth_${tenantId.replace(/[^a-z0-9]/gi, '').slice(-8)}_${Date.now().toString(36)}`
  const wabaId = fixture?.wabaId ?? `waba_synth_${phoneNumberId}`
  const displayPhone =
    fixture?.displayPhone ?? `+5511${String(Date.now()).slice(-8)}`

  return api.completeWhatsappSignup(
    tenantId,
    {
      state: session.state,
      code: 'synth_code_valid',
      phoneNumberId,
      wabaId,
      displayPhone,
      displayName: fixture?.displayName ?? 'WhatsApp da clínica (teste)',
    },
    { generation, expectGeneration: () => generation },
  )
}

export function WhatsappScreen({
  tenantId,
  api,
  generation,
  mode,
  clinicName,
  isOwner = false,
  agendaReady = false,
  setupTop = null,
}: Props) {
  const { conn, error, detail, loading, reload, setConn } = useWhatsapp(
    api,
    tenantId,
    generation,
  )
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirmName, setConfirmName] = useState('')
  const [replaceAck, setReplaceAck] = useState(false)
  const [viewerId, setViewerId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void api
      .getMe({ generation, expectGeneration: () => generation })
      .then((me) => {
        if (!cancelled) setViewerId(me.clerkUserId)
      })
      .catch(() => {
        if (!cancelled) setViewerId(null)
      })
    return () => {
      cancelled = true
    }
  }, [api, generation])

  // STAGING-ONLY (dono): mesma ação da tela /clinica/whatsapp/dev-sync.
  const devSync =
    isOwner && isStagingHostname() ? (
      // DEC-175: ferramentas só de staging ficam recolhidas, no fim.
      <details className="hub-staging whatsapp-dev-sync-section">
        <summary>
          Ferramentas de staging <span className="clinic-staging-tag">Staging</span>
        </summary>
        <p className="clinic-footnote">Só existe no staging. Usa o número de teste da Meta nesta clínica.</p>
        <WhatsappDevSyncAction
          tenantId={tenantId}
          api={api}
          generation={generation}
          hideWhenNotFound
          className="panel-btn-secondary"
          onSuccess={() => void reload()}
        />
      </details>
    ) : null

  if (loading && !conn) {
    return <ClinicSkeleton shape="connection" label="Carregando WhatsApp" />
  }
  if (error && !conn) {
    return (
      <ErrorState
        title="Não foi possível carregar o WhatsApp"
        description={error}
        detail={detail}
        actionLabel="Tentar de novo"
        onAction={() => void reload()}
      />
    )
  }
  if (!conn) return <ClinicSkeleton shape="connection" label="Carregando WhatsApp" />

  async function onConnect(purpose: WhatsappSignupPurpose) {
    setBusy(true)
    setActionError(null)
    try {
      const next = await runEmbeddedSignup(api, tenantId, purpose, generation)
      setConn(next)
      // DEC-366: o primeiro número, com a agenda já pronta, fecha a configuração.
      navigatePanel({
        kind: 'area',
        area: 'clinica',
        tenantId,
        section: purpose === 'connect' && agendaReady ? 'pronta' : 'whatsapp',
      })
    } catch (err) {
      setActionError(
        friendlyError(err, 'Não foi possível conectar o WhatsApp. Tente de novo.'),
      )
    } finally {
      setBusy(false)
    }
  }

  async function onDisconnect() {
    setBusy(true)
    setActionError(null)
    try {
      const next = await api.disconnectWhatsapp(tenantId, confirmName, {
        generation,
        expectGeneration: () => generation,
      })
      setConn(next)
      navigatePanel({
        kind: 'area',
        area: 'clinica',
        tenantId,
        section: 'whatsapp',
      })
    } catch (err) {
      setActionError(
        friendlyError(err, 'Não foi possível desconectar o WhatsApp. Tente de novo.'),
      )
    } finally {
      setBusy(false)
    }
  }

  async function onSimulateInterrupt() {
    setBusy(true)
    setActionError(null)
    try {
      const next = await api.interruptWhatsappDev(
        tenantId,
        'Autorização removida ou expirada (simulado)',
        { generation, expectGeneration: () => generation },
      )
      setConn(next)
    } catch (err) {
      setActionError(friendlyError(err, 'Não deu para concluir agora. Tente de novo.'))
    } finally {
      setBusy(false)
    }
  }

  function goTo(section: 'whatsapp' | 'whatsapp-trocar' | 'whatsapp-historico' | 'whatsapp-desconectar') {
    navigatePanel({ kind: 'area', area: 'clinica', tenantId, section })
  }

  if (mode === 'historico') {
    return (
      <div className="clinic-stack whatsapp-stack">
        <header className="clinic-toolbar">
          <Button className="panel-btn-ghost" onPress={() => goTo('whatsapp')}>
            <ChevronLeft aria-hidden size={20} strokeWidth={2} />
            WhatsApp
          </Button>
        </header>
        <h2 className="whatsapp-subhead">Histórico da conexão</h2>
        <HistoryList items={conn.history} limit={50} />
      </div>
    )
  }

  if (mode === 'desconectar') {
    return (
      <div className="clinic-stack whatsapp-stack">
        <header className="clinic-toolbar">
          <Button
            className="panel-btn-ghost"
            onPress={() =>
              navigatePanel({
                kind: 'area',
                area: 'clinica',
                tenantId,
                section: 'whatsapp',
              })
            }
          >
            <ChevronLeft aria-hidden size={20} strokeWidth={2} />
            WhatsApp
          </Button>
        </header>
        <Banner tone="warn" title="Desconectar WhatsApp">
          <p>
            A clínica deixa de receber e enviar mensagens. Conversas, contatos e
            agenda continuam salvos. Para voltar a atender, é preciso conectar de novo.
          </p>
        </Banner>
        <TextField className="clinic-field">
          <Label>Digite o nome da clínica para confirmar</Label>
          <Input
            autoComplete="off"
            autoCapitalize="words"
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            aria-label="Nome da clínica"
          />
        </TextField>
        {actionError ? (
          <p className="clinic-footnote clinic-footnote-warn" role="alert">
            {actionError}
          </p>
        ) : null}
        <div className="clinic-actions">
          <Button
            className="panel-btn-primary"
            isDisabled={busy || confirmName.trim() !== clinicName.trim()}
            onPress={() => void onDisconnect()}
          >
            Desconectar
          </Button>
          <Button
            className="panel-btn-ghost"
            onPress={() =>
              navigatePanel({
                kind: 'area',
                area: 'clinica',
                tenantId,
                section: 'whatsapp',
              })
            }
          >
            Cancelar
          </Button>
        </div>
      </div>
    )
  }

  if (mode === 'trocar') {
    return (
      <div className="clinic-stack whatsapp-stack">
        <header className="clinic-toolbar">
          <Button
            className="panel-btn-ghost"
            onPress={() =>
              navigatePanel({
                kind: 'area',
                area: 'clinica',
                tenantId,
                section: 'whatsapp',
              })
            }
          >
            <ChevronLeft aria-hidden size={20} strokeWidth={2} />
            WhatsApp
          </Button>
        </header>
        <Banner tone="info" title="Trocar número">
          <ul className="whatsapp-bullets">
            <li>Conversas, contatos e agenda ficam nesta clínica.</li>
            <li>O número atual para de receber mensagens no Tredane.</li>
            <li>Os clientes precisam escrever para o número novo.</li>
            <li>Os modelos de mensagem precisam ser aprovados de novo.</li>
          </ul>
        </Banner>
        <label className="clinic-check">
          <input
            type="checkbox"
            checked={replaceAck}
            onChange={(e) => setReplaceAck(e.target.checked)}
          />
          <span>Entendi o que muda ao trocar o número</span>
        </label>
        {actionError ? (
          <p className="clinic-footnote clinic-footnote-warn" role="alert">
            {actionError}
          </p>
        ) : null}
        <Button
          className="panel-btn-primary"
          isDisabled={busy || !replaceAck}
          onPress={() => void onConnect('replace')}
        >
          Continuar no Facebook
        </Button>
      </div>
    )
  }

  // main: disconnected / connected / interrupted
  if (conn.status === 'disconnected') {
    // DEC-365: o que ter à mão antes de começar, os passos e o botão sempre à vista, que diz
    // «Conectando…» enquanto a janela da Meta está aberta.
    return (
      <div className="clinic-stack whatsapp-stack wa-connect">
        {setupTop}
        {agendaReady ? (
          <p className="wa-connect-ready">
            <Check size={16} aria-hidden />A agenda já aceita marcações feitas pela equipe.
          </p>
        ) : null}
        <div className="wa-connect-head">
          <h2 className="setup-quick-title">Conecte o WhatsApp da clínica</h2>
          <p className="setup-quick-lede">
            É por este número que os clientes falam com a clínica. Sem ele, nenhuma conversa chega.
          </p>
        </div>
        <section className="wa-connect-have" aria-labelledby="wa-have-t">
          <h3 id="wa-have-t" className="wa-connect-eyebrow">
            Tenha à mão
          </h3>
          <div className="wa-connect-item">
            <UserRound size={22} aria-hidden />
            <div>
              <strong>Sua conta do Facebook</strong>
              <span>
                Só administra o número: os clientes não veem nada dela e o Tredane não vê a sua
                senha. Se a clínica ainda não tem conta empresarial na Meta, ela é criada neste passo.
              </span>
            </div>
          </div>
          <div className="wa-connect-item">
            <Smartphone size={22} aria-hidden />
            <div>
              <strong>O aparelho com o número da clínica</strong>
              <span>Chega um código por SMS ou ligação.</span>
            </div>
          </div>
        </section>
        <ol className="wa-connect-steps">
          <li>Entre com o seu Facebook</li>
          <li>Escolha o número da clínica ou cadastre um</li>
          <li>Digite o código e volte para cá</li>
        </ol>
        <details className="clinic-details">
          <summary>O número já usa WhatsApp no celular?</summary>
          <ul className="whatsapp-bullets">
            <li>
              No app WhatsApp Business: antes de conectar, apague a conta de
              WhatsApp desse número no app. Depois de conectado, ele deixa de
              funcionar no app e as conversas passam a ser feitas aqui.
            </li>
            <li>
              No WhatsApp comum: antes, passe o número para o app WhatsApp Business
              ou apague a conta de WhatsApp desse número.
            </li>
            <li>
              Não tem Facebook? Crie uma conta só para isto, ou peça a alguém de
              confiança da clínica para conectar.
            </li>
          </ul>
        </details>
        {conn.metaMode === 'synthetic' ? (
          <TestOnly note="Esta conexão é simulada e não usa um número real." />
        ) : null}
        {devSync}
        <div className="wa-connect-bar">
          {actionError ? (
            <p className="clinic-footnote clinic-footnote-warn" role="alert">
              {actionError}
            </p>
          ) : null}
          <Button
            className="panel-btn panel-btn-primary"
            isDisabled={busy}
            onPress={() => void onConnect('connect')}
          >
            {busy ? 'Conectando…' : 'Conectar WhatsApp'}
          </Button>
          <p className="wa-connect-hint" aria-live="polite">
            {busy
              ? 'Termine na janela da Meta. Se a fechar antes do fim, o botão volta.'
              : 'Abre uma janela da Meta. Você volta para cá no fim.'}
          </p>
        </div>
        <div className="panel-sticky-clearance" aria-hidden="true" />
      </div>
    )
  }

  if (conn.status === 'interrupted') {
    return (
      <div className="clinic-stack whatsapp-stack">
        <Banner tone="error" title="O WhatsApp parou de funcionar">
          <p>
            {conn.interruptedAt
              ? `Desde ${formatWhen(conn.interruptedAt)}, as mensagens não estão chegando nem saindo.`
              : 'As mensagens não estão chegando nem saindo.'}
            {friendlyReason(conn.interruptReason)
              ? ` ${friendlyReason(conn.interruptReason)}`
              : ''}
          </p>
          <p>
            Enquanto estiver desconectado, as respostas ficam como “Não enviada”. O
            histórico continua salvo. Ao reconectar, nada é reenviado sozinho.
          </p>
          {conn.interruptReason ? (
            <details className="clinic-details">
              <summary>Detalhes para o suporte</summary>
              <code>{conn.interruptReason}</code>
            </details>
          ) : null}
        </Banner>
        {actionError ? (
          <p className="clinic-footnote clinic-footnote-warn" role="alert">
            {actionError}
          </p>
        ) : null}
        <Button
          className="panel-btn-primary"
          isDisabled={busy}
          onPress={() => void onConnect('reconnect')}
        >
          Reconectar WhatsApp
        </Button>
        {devSync}
        <ul className="clinic-nav-list">
          <li>
            <NavRow
              icon={History}
              title="Histórico da conexão"
              detail={historyCount(conn.history.length)}
              onPress={() => goTo('whatsapp-historico')}
            />
          </li>
        </ul>
      </div>
    )
  }

  // connected
  return (
    <div className="clinic-stack whatsapp-stack">
      {/* M-23: cartão de estado com nome da clínica e lista de dados (não prosa numa faixa). */}
      <section aria-labelledby="wa-st" className="panel-card clinic-card whatsapp-status-card">
        <div className="whatsapp-status-head">
          <span className="whatsapp-status-pill">
            <Check aria-hidden size={14} strokeWidth={2.6} />
            Conectado
          </span>
          <h2 id="wa-st" className="panel-title-md">
            {conn.displayName || clinicName}
          </h2>
        </div>
        <dl className="whatsapp-facts">
          <dt>Número</dt>
          <dd>{formatPhone(conn.displayPhone)}</dd>
          {conn.displayName ? (
            <>
              <dt>Nome exibido</dt>
              <dd>{conn.displayName}</dd>
            </>
          ) : null}
          <dt>Conectado em</dt>
          <dd>
            {formatWhen(conn.connectedAt)}, {connectedByLabel(conn.connectedByClerkUserId, viewerId)}
          </dd>
          <dt>Última mensagem</dt>
          <dd>{conn.lastInboundAt ? `recebida ${formatWhen(conn.lastInboundAt)}` : 'nenhuma ainda'}</dd>
        </dl>
      </section>

      {/* DEC-332: mensagens do mês, só para a responsável. */}
      {isOwner ? <WhatsappMonthCard api={api} tenantId={tenantId} generation={generation} /> : null}

      {/* DEC-208: cartão «Modelos de mensagem» retirado do MVP (sem envio de templates). */}

      <p className="whatsapp-secure-note">
        Os dados de acesso à conta da Meta ficam guardados com segurança e não aparecem aqui.
      </p>

      <h2 className="panel-legend whatsapp-manage-label">Gerenciar</h2>
      <ul className="clinic-nav-list">
        <li>
          <NavRow
            icon={Repeat}
            title="Trocar número"
            detail="Usar outro número na clínica"
            onPress={() => goTo('whatsapp-trocar')}
          />
        </li>
        <li>
          <NavRow
            icon={History}
            title="Histórico da conexão"
            detail={historyCount(conn.history.length)}
            onPress={() => goTo('whatsapp-historico')}
          />
        </li>
        <li>
          <NavRow
            icon={Unplug}
            title="Desconectar WhatsApp"
            detail="Para de receber e enviar mensagens"
            state="danger"
            onPress={() => goTo('whatsapp-desconectar')}
          />
        </li>
      </ul>

      {conn.metaMode === 'synthetic' ? (
        <TestOnly note="Simula a queda do WhatsApp para ver como a tela fica.">
          <Button
            className="panel-btn-secondary"
            isDisabled={busy}
            onPress={() => void onSimulateInterrupt()}
          >
            Simular queda do WhatsApp
          </Button>
        </TestOnly>
      ) : null}

      {actionError ? (
        <p className="clinic-footnote clinic-footnote-warn" role="alert">
          {actionError}
        </p>
      ) : null}

      {devSync}
    </div>
  )
}

function historyCount(n: number): string {
  if (n === 0) return 'Nenhum registro ainda'
  return n === 1 ? '1 registro' : `${n} registros`
}

function HistoryList({
  items,
  limit = 8,
}: {
  items: WhatsappConnection['history']
  limit?: number
}) {
  if (items.length === 0) {
    return <p className="clinic-footnote">Ainda não há registros nesta conexão.</p>
  }
  return (
    <ul className="whatsapp-history">
      {items.slice(0, limit).map((h) => (
        <li key={h.id}>
          <strong>{historyLabel(h.action)}</strong>
          <span>{formatWhen(h.occurredAt)}</span>
        </li>
      ))}
    </ul>
  )
}

/** Banner global M-24 — visível a todos os membros. */
export function WhatsappInterruptBanner({
  tenantId,
  conn,
  isOwner,
}: {
  tenantId: string
  conn: WhatsappConnection | null
  isOwner: boolean
}) {
  const { active } = useTenant()
  if (!conn || conn.status !== 'interrupted') return null
  if (active.phase !== 'ready' || active.context.tenantId !== tenantId) return null

  return (
    <div className="whatsapp-global-banner" role="alert">
      <div>
        <strong>WhatsApp desconectado</strong>
        <span>
          {friendlyReason(conn.interruptReason) ?? 'As mensagens não estão chegando nem saindo.'}
          {conn.interruptedAt ? ` · desde ${formatWhen(conn.interruptedAt)}` : ''}
        </span>
      </div>
      {isOwner ? (
        <Button
          className="panel-btn-secondary panel-btn-compact"
          onPress={() =>
            navigatePanel({
              kind: 'area',
              area: 'clinica',
              tenantId,
              section: 'whatsapp',
            })
          }
        >
          Reconectar
        </Button>
      ) : (
        <span className="clinic-footnote">Avise o responsável pela clínica</span>
      )}
    </div>
  )
}
