import { act, cleanup, render, screen } from '@testing-library/react'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ShellIdentity } from '../shell/ShellIdentity'
import type { RealtimeState } from './connection'
import {
  CONNECTION_LABEL,
  ConnectionStatusProvider,
  ReconnectingNotice,
  deriveConnectionStatus,
  useReportRealtimeState,
} from './connectionStatus'

const STATES: RealtimeState[] = ['idle', 'connecting', 'live', 'reconnecting', 'access_revoked', 'closed']

function Reporter({ state }: { state: RealtimeState }) {
  useReportRealtimeState(state)
  return null
}

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value })
}

afterEach(() => {
  cleanup()
  setOnline(true)
})

/** O indicador do menu (ShellIdentity) e o aviso do Início, lado a lado, como no painel. */
function Panel({ realtime }: { realtime: RealtimeState[] }) {
  return (
    <ConnectionStatusProvider>
      {realtime.map((state, i) => (
        <Reporter key={i} state={state} />
      ))}
      <ShellIdentity tenantId="t1" name="Clínica Demo" area="inicio" tenants={[]} variant="nav" />
      <ReconnectingNotice className="inicio-reconnecting" />
    </ConnectionStatusProvider>
  )
}

describe('estado único da ligação (menu e aviso do Início)', () => {
  // Todas as combinações de rede e de até duas ligações (áreas guardadas em <Activity>).
  const combos: Array<{ online: boolean; realtime: RealtimeState[] }> = []
  for (const online of [true, false]) {
    combos.push({ online, realtime: [] })
    for (const a of STATES) {
      combos.push({ online, realtime: [a] })
      for (const b of STATES) combos.push({ online, realtime: [a, b] })
    }
  }

  it.each(combos)('online=$online realtime=$realtime: o menu e o aviso dizem o mesmo', ({ online, realtime }) => {
    setOnline(online)
    const { container } = render(<Panel realtime={realtime} />)
    const status = deriveConnectionStatus(online, realtime)
    const live = container.querySelector('.panel-live')!
    expect(live.getAttribute('data-status')).toBe(status)
    expect(live.textContent).toBe(CONNECTION_LABEL[status])
    const notice = container.querySelector('.inicio-reconnecting')
    // Nunca «Ao vivo» no menu com «Reconectando…» por cima do conteúdo, nem o contrário.
    expect(notice !== null).toBe(live.textContent === CONNECTION_LABEL.reconnecting)
    if (live.textContent === CONNECTION_LABEL.live) expect(notice).toBeNull()
  })

  it('segue a rede e a ligação quando mudam', () => {
    function Live({ state }: { state: RealtimeState }) {
      return <Panel realtime={[state]} />
    }
    const { rerender } = render(<Live state="live" />)
    expect(screen.getByText('Ao vivo')).toBeTruthy()
    rerender(<Live state="reconnecting" />)
    expect(screen.getByText('Reconectando…')).toBeTruthy()
    expect(screen.getByText(/as informações podem estar desatualizadas/)).toBeTruthy()
    act(() => {
      setOnline(false)
      window.dispatchEvent(new Event('offline'))
    })
    expect(screen.getByText('Sem conexão')).toBeTruthy()
    expect(screen.queryByText(/as informações podem estar desatualizadas/)).toBeNull()
    act(() => {
      setOnline(true)
      window.dispatchEvent(new Event('online'))
    })
    rerender(<Live state="live" />)
    expect(screen.getByText('Ao vivo')).toBeTruthy()
  })

  it('uma ligação que desmonta deixa de contar', () => {
    const { rerender } = render(<Panel realtime={['reconnecting']} />)
    expect(screen.getByText('Reconectando…')).toBeTruthy()
    rerender(<Panel realtime={[]} />)
    expect(screen.getByText('Ao vivo')).toBeTruthy()
  })
})

/** Nenhuma tela volta a ler a rede ou o WebSocket por conta própria para mostrar o estado. */
describe('cerca: o estado mostrado só sai de connectionStatus', () => {
  const root = join(__dirname, '..')
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p, out)
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
    }
    return out
  }
  // «Sem conexão» também é texto de erro de pedido (copy/errors.ts), por isso fica de fora.
  it('«Ao vivo» e «Reconectando…» só se escrevem em connectionStatus.tsx', () => {
    const offenders = walk(root).filter((file) => {
      if (file.endsWith('connectionStatus.tsx')) return false
      const src = readFileSync(file, 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')
      return /['"`>]\s*(Ao vivo|Reconectando…)/.test(src)
    })
    expect(offenders).toEqual([])
  })
  it('nenhuma tela compara o estado do WebSocket com «reconnecting» para mostrar aviso', () => {
    const offenders = walk(root).filter((file) => {
      if (/realtime[\\/](connection|connectionStatus)\.tsx?$/.test(file)) return false
      return /===\s*'reconnecting'/.test(readFileSync(file, 'utf8'))
    })
    expect(offenders).toEqual([])
  })
})
