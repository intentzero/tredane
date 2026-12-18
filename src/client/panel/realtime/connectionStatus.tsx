import { RotateCw } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { RealtimeState } from './connection'

/**
 * Estado da ligação mostrado ao utilizador: um só para o painel inteiro.
 *
 * Até 18/12/2026 o menu lia só `navigator.onLine` («Ao vivo») e o Início lia o
 * estado do WebSocket da área («Reconectando…»): com a rede de pé e o WebSocket a
 * religar, os dois diziam o contrário. Agora o shell junta as duas fontes aqui e
 * todo indicador lê `useConnectionStatus()`; nenhum lê `navigator.onLine` nem o
 * estado do WebSocket por conta própria (`connectionStatus.test.tsx`).
 */
export type ConnectionStatus = 'live' | 'reconnecting' | 'offline'

/** `navigator.onLine` reativo: a rede, uma das fontes do estado. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

/** Junta a rede e os WebSockets das áreas à vista num só estado. */
export function deriveConnectionStatus(
  online: boolean,
  realtime: Iterable<RealtimeState>,
): ConnectionStatus {
  if (!online) return 'offline'
  for (const state of realtime) if (state === 'reconnecting') return 'reconnecting'
  return 'live'
}

/** Texto do indicador do menu e do cabeçalho para cada estado. */
export const CONNECTION_LABEL: Record<ConnectionStatus, string> = {
  live: 'Ao vivo',
  reconnecting: 'Reconectando…',
  offline: 'Sem conexão',
}

/**
 * Classes do indicador: `--offline` marca «não está ao vivo» (cor e texto sempre visível,
 * também no celular); religar acrescenta `--reconnecting` (âmbar).
 */
export const CONNECTION_CLASS: Record<ConnectionStatus, string> = {
  live: 'panel-live',
  reconnecting: 'panel-live panel-live--offline panel-live--reconnecting',
  offline: 'panel-live panel-live--offline',
}

type Ctx = {
  status: ConnectionStatus
  report(id: string, state: RealtimeState | null): void
}

const ConnectionStatusContext = createContext<Ctx | null>(null)

/** No shell: guarda o estado de cada ligação em tempo real aberta e a rede. */
export function ConnectionStatusProvider({ children }: { children: ReactNode }) {
  const online = useOnline()
  const [states, setStates] = useState<ReadonlyMap<string, RealtimeState>>(() => new Map())
  const report = useCallback((id: string, state: RealtimeState | null) => {
    setStates((prev) => {
      if (state === null ? !prev.has(id) : prev.get(id) === state) return prev
      const next = new Map(prev)
      if (state === null) next.delete(id)
      else next.set(id, state)
      return next
    })
  }, [])
  const status = deriveConnectionStatus(online, states.values())
  const value = useMemo(() => ({ status, report }), [status, report])
  return <ConnectionStatusContext.Provider value={value}>{children}</ConnectionStatusContext.Provider>
}

/** Fora do shell (testes de uma tela) só a rede conta. */
export function useConnectionStatus(): ConnectionStatus {
  const ctx = useContext(ConnectionStatusContext)
  const online = useOnline()
  return ctx ? ctx.status : deriveConnectionStatus(online, [])
}

/** Cada ligação em tempo real declara o seu estado ao shell enquanto está montada. */
export function useReportRealtimeState(state: RealtimeState): void {
  const report = useContext(ConnectionStatusContext)?.report
  const id = useId()
  useEffect(() => {
    if (!report) return
    report(id, state)
  }, [report, id, state])
  useEffect(() => {
    if (!report) return
    return () => report(id, null)
  }, [report, id])
}

/** Aviso por cima do conteúdo enquanto o tempo real religa (o mesmo estado do menu). */
export function ReconnectingNotice({ className }: { className: string }) {
  if (useConnectionStatus() !== 'reconnecting') return null
  return (
    <p className={className} role="status">
      <RotateCw aria-hidden="true" size={16} />
      Reconectando… as informações podem estar desatualizadas.
    </p>
  )
}
