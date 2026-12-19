/**
 * M-14 — Instalar PWA e ativar avisos (#42 / DEC-040; recorte DEC-173).
 * Preferências extras (atribuída / falha) ficam Propostas (Q-UX-05).
 */
import { Share } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from 'react-aria-components'
import { useAuthSession } from '../auth/AuthContext'
import {
  detectInstallPlatform,
  getDeferredInstallPrompt,
  getExistingPushSubscription,
  isPushSupported,
  isStandaloneDisplay,
  subscribePush,
  unsubscribePush,
  clearDeferredInstallPrompt,
  notifyPushSubscriptionChanged,
} from '../pwa'
import {
  DEVICE_PUSH_STATE_TEXT,
  getDevicePushState,
  type DevicePushState,
} from '../pushHealth'
import { navigatePanel } from '../routes'
import { isSoundEnabled, playMessageSound, setSoundEnabled } from '../sound'
import { useChannelName } from '../tenant/TenantContext'
import { Banner } from '../states/Banner'

type Props = {
  tenantId: string
  clinicName: string
}

type Status =
  | { phase: 'idle' }
  | { phase: 'working' }
  | { phase: 'ok'; message: string }
  | { phase: 'denied'; message: string }
  | { phase: 'unsupported'; message: string }
  | { phase: 'error'; message: string }

export function AvisosScreen({ tenantId, clinicName }: Props) {
  const channel = useChannelName()
  const { api } = useAuthSession()
  const [notifyNew, setNotifyNew] = useState(true)
  const [soundOn, setSoundOn] = useState(isSoundEnabled())
  const [status, setStatus] = useState<Status>({ phase: 'idle' })
  const [installed, setInstalled] = useState(isStandaloneDisplay())
  const platform = detectInstallPlatform()
  const pushOk = isPushSupported()
  const [active, setActive] = useState(false)
  /** Estado real neste aparelho (DEC-248(1)); null enquanto verifica. */
  const [deviceState, setDeviceState] = useState<DevicePushState | null>(null)
  const [testing, setTesting] = useState(false)

  const recheck = useCallback(async () => {
    if (!api) return
    const state = await getDevicePushState(api, tenantId, { force: true })
    setDeviceState(state)
    setActive(state === 'active')
  }, [api, tenantId])

  useEffect(() => {
    void recheck()
  }, [recheck])

  useEffect(() => {
    const onChange = () => setInstalled(isStandaloneDisplay())
    window.matchMedia('(display-mode: standalone)').addEventListener('change', onChange)
    return () =>
      window
        .matchMedia('(display-mode: standalone)')
        .removeEventListener('change', onChange)
  }, [])

  const goBack = useCallback(() => {
    navigatePanel({
      kind: 'area',
      area: 'conversas',
      tenantId,
      section: 'lista',
    })
  }, [tenantId])

  const onInstallAndroid = useCallback(async () => {
    const prompt = getDeferredInstallPrompt()
    if (!prompt) {
      setStatus({
        phase: 'error',
        message:
          'No Chrome Android, use o menu do navegador → «Instalar aplicação» ou «Adicionar à tela inicial».',
      })
      return
    }
    await prompt.prompt()
    const choice = await prompt.userChoice
    clearDeferredInstallPrompt()
    if (choice.outcome === 'accepted') setInstalled(true)
  }, [])

  const onActivate = useCallback(async () => {
    if (!api) {
      setStatus({ phase: 'error', message: 'Sessão indisponível. Entre de novo.' })
      return
    }
    if (!pushOk) {
      setStatus({
        phase: 'unsupported',
        message:
          'Este navegador não suporta avisos push. O painel continua utilizável sem avisos.',
      })
      return
    }
    setStatus({ phase: 'working' })
    try {
      const vapid = await api.getPushVapidPublicKey()
      if (!vapid.supported || !vapid.publicKey) {
        setStatus({
          phase: 'unsupported',
          message: 'Avisos push ainda não estão configurados neste ambiente.',
        })
        return
      }
      const sub = await subscribePush(vapid.publicKey)
      if (!sub) {
        setStatus({
          phase: 'denied',
          message:
            'Permissão de avisos negada. O painel continua funcionando; você pode ativar depois nas configurações do celular.',
        })
        return
      }
      const json = sub.toJSON()
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        setStatus({ phase: 'error', message: 'Não foi possível ativar os avisos agora. Tente de novo.' })
        return
      }
      await api.subscribePush(tenantId, {
        subscription: {
          endpoint: json.endpoint,
          expirationTime: json.expirationTime ?? null,
          keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        },
        notifyNewConversation: notifyNew,
      })
      setActive(true)
      setDeviceState('active')
      notifyPushSubscriptionChanged()
      setStatus({
        phase: 'ok',
        message: `Avisos ativos. Recebe marcação confirmada, remarcação ou cancelamento feitos pelo cliente, «Precisa de alguém» e mensagens só em conversas que você (ou a equipe) está atendendo — com o nome do cliente e da clínica, sem o texto da mensagem.`,
      })
    } catch {
      setStatus({
        phase: 'error',
        message: 'Não foi possível ativar os avisos. Tente de novo com ligação estável.',
      })
    }
  }, [api, clinicName, notifyNew, pushOk, tenantId])

  const onDeactivate = useCallback(async () => {
    setStatus({ phase: 'working' })
    try {
      const sub = await getExistingPushSubscription()
      const endpoint = sub?.endpoint
      if (api && endpoint) {
        try {
          await api.unsubscribePush(tenantId, endpoint)
        } catch {
          // Segue com a remoção local; o servidor descarta endpoints inválidos.
        }
      }
      await unsubscribePush()
      setActive(false)
      setDeviceState('off')
      notifyPushSubscriptionChanged()
      setStatus({ phase: 'ok', message: 'Avisos desativados neste aparelho.' })
    } catch {
      setStatus({
        phase: 'error',
        message: 'Não foi possível desativar os avisos. Tente de novo.',
      })
    }
  }, [api, tenantId])

  const onTest = useCallback(async () => {
    if (!api) return
    setTesting(true)
    try {
      const sub = await getExistingPushSubscription()
      if (!sub) {
        await recheck()
        setStatus({ phase: 'error', message: DEVICE_PUSH_STATE_TEXT.off })
        return
      }
      const res = await api.sendTestPush(tenantId, sub.endpoint)
      if (res.delivered) {
        setStatus({
          phase: 'ok',
          message:
            'Aviso de teste enviado. Se não aparecer em alguns segundos, veja se o modo Foco ou Não perturbe está ligado no celular.',
        })
      } else if (res.error === 'push_not_configured') {
        setStatus({ phase: 'unsupported', message: DEVICE_PUSH_STATE_TEXT.server_unavailable })
      } else if (!res.found) {
        // O servidor não conhecia este aparelho: a verificação regista-o.
        await recheck()
        setStatus({
          phase: 'error',
          message: 'Este aparelho não estava registrado. Já registramos; toque de novo para testar.',
        })
      } else if (res.gone) {
        await recheck()
        setStatus({
          phase: 'error',
          message: 'O serviço de avisos do celular recusou este aparelho. Ative os avisos de novo.',
        })
      } else {
        setStatus({ phase: 'error', message: 'O aviso de teste não saiu. Tente de novo daqui a pouco.' })
      }
    } catch {
      setStatus({ phase: 'error', message: 'O aviso de teste não saiu. Tente de novo daqui a pouco.' })
    } finally {
      setTesting(false)
    }
  }, [api, recheck, tenantId])

  return (
    <div className="panel-avisos" lang="pt-BR">
      <header className="panel-avisos-header">
        <Button className="panel-icon-btn" onPress={goBack} aria-label="Voltar">
          ←
        </Button>
        <h1 className="panel-title-md">Avisos no celular</h1>
      </header>

      <div className="panel-avisos-body">
        {deviceState ? (
          <Banner
            tone={deviceState === 'active' ? 'ok' : 'warn'}
            inline
            testId="avisos-device-state"
          >
            <p>{DEVICE_PUSH_STATE_TEXT[deviceState]}</p>
          </Banner>
        ) : null}

        <section className="panel-card" aria-labelledby="inst-t">
          <h2 id="inst-t" className="panel-title-md">
            1. Instale o Tredane na tela inicial
          </h2>
          <p className="panel-muted">
            No iPhone, os avisos só funcionam com o app instalado. No Android, o
            navegador também oferece instalar.
          </p>
          {installed ? (
            <Banner tone="ok" plain>
              App já aberto a partir da tela inicial.
            </Banner>
          ) : platform === 'ios' ? (
            <ol className="panel-avisos-steps">
              <li>
                <span className="panel-step-n">1</span>
                <span>
                  Toque em Compartilhar <Share size={18} aria-hidden="true" />
                </span>
              </li>
              <li>
                <span className="panel-step-n">2</span>
                <span>Escolha «Adicionar à Tela de Início»</span>
              </li>
              <li>
                <span className="panel-step-n">3</span>
                <span>Abra o Tredane pelo novo ícone</span>
              </li>
            </ol>
          ) : platform === 'android' ? (
            <div className="panel-avisos-android">
              <p className="panel-muted">
                No Chrome, toque em «Instalar» quando aparecer, ou use o menu do
                navegador.
              </p>
              <Button className="panel-btn-secondary" onPress={() => void onInstallAndroid()}>
                Instalar aplicação
              </Button>
            </div>
          ) : (
            <p className="panel-muted">
              Em computador, use o ícone de instalação do navegador (quando
              disponível) ou abra no celular da recepção.
            </p>
          )}
        </section>

        <section className="panel-card" aria-labelledby="av-t">
          <h2 id="av-t" className="panel-title-md">
            2. Quais avisos receber
          </h2>
          <label className="panel-switch-row">
            <span>
              <span className="panel-switch-label">Avisos da clínica</span>
              <span className="panel-muted-sm">
                Marcação confirmada, remarcação ou cancelamento pelo cliente,
                chamada de atendente e mensagens em conversas assumidas ou passadas à equipe
              </span>
            </span>
            <input
              type="checkbox"
              className="panel-checkbox"
              checked={notifyNew}
              onChange={(e) => setNotifyNew(e.target.checked)}
              aria-label="Avisos da clínica"
            />
          </label>
          <label className="panel-switch-row panel-switch-row--proposed">
            <span>
              <span className="panel-switch-label">Só as minhas conversas</span>
              <span className="panel-muted-sm">Em breve</span>
            </span>
            <input
              type="checkbox"
              className="panel-checkbox"
              checked
              disabled
              aria-label="Só as minhas conversas (proposta)"
            />
          </label>
          <label className="panel-switch-row panel-switch-row--proposed">
            <span>
              <span className="panel-switch-label">Mensagem não enviada</span>
              <span className="panel-muted-sm">Em breve</span>
            </span>
            <input
              type="checkbox"
              className="panel-checkbox"
              checked
              disabled
              aria-label="Mensagem não enviada (proposta)"
            />
          </label>
        </section>

        <section className="panel-card" aria-labelledby="som-t">
          <h2 id="som-t" className="panel-title-md">
            Som com o app aberto
          </h2>
          <label className="panel-switch-row">
            <span>
              <span className="panel-switch-label">Tocar som em mensagem recebida</span>
              <span className="panel-muted-sm">
                Vale só neste aparelho. Com o app fechado, o som é o do aviso do celular.
              </span>
            </span>
            <input
              type="checkbox"
              className="panel-checkbox"
              checked={soundOn}
              onChange={(e) => {
                setSoundOn(e.target.checked)
                setSoundEnabled(e.target.checked)
                if (e.target.checked) playMessageSound()
              }}
              aria-label="Tocar som em mensagem recebida"
            />
          </label>
        </section>

        <p className="panel-card panel-muted-sm">
          Em {clinicName}, o aviso pode mostrar o nome do cliente e da clínica
          («Ana · {clinicName}»), sem o texto da mensagem do {channel}.
          Não notifica cada mensagem da IA automática — só quando a equipe
          precisa agir.
        </p>

        {active ? (
          <div className="panel-avisos-android">
            <Banner tone="ok" plain>
              Avisos ativos neste aparelho
            </Banner>
            <Button
              className="panel-btn-secondary"
              onPress={() => void onTest()}
              isDisabled={testing || status.phase === 'working'}
            >
              {testing ? 'Enviando…' : 'Enviar aviso de teste'}
            </Button>
          </div>
        ) : null}

        {status.phase !== 'idle' && status.phase !== 'working' ? (
          <Banner
            tone={status.phase === 'ok' ? 'ok' : status.phase === 'error' ? 'error' : 'warn'}
            plain
            role="status"
          >
            {status.message}
          </Banner>
        ) : null}
      </div>

      <footer className="panel-avisos-footer">
        <Button
          className="panel-btn-primary"
          onPress={() => void onActivate()}
          isDisabled={status.phase === 'working'}
        >
          {status.phase === 'working'
            ? active
              ? 'Salvando…'
              : 'Ativando…'
            : active
              ? 'Salvar alterações'
              : 'Ativar avisos'}
        </Button>
        {active ? (
          <Button
            className="panel-btn-secondary"
            onPress={() => void onDeactivate()}
            isDisabled={status.phase === 'working'}
          >
            Desativar avisos
          </Button>
        ) : (
          <Button className="panel-btn-ghost" onPress={goBack}>
            Agora não
          </Button>
        )}
      </footer>
    </div>
  )
}
