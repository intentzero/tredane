import { act, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoadingState, resetLoadingChainForTests } from './StatusScreens'

/**
 * DEC-359 (iii): abrir a ficha pela folha da etapa passava por vários carregandos seguidos
 * («Identificando você…», «Abrindo contato…», «Carregando contato…»), cada um com a roda a
 * recomeçar e outro texto. A classe é «um carregando que substitui outro no mesmo lugar»; a
 * camada é o `LoadingState`: o sucessor continua o texto do primeiro e a roda segue um relógio
 * comum. Um carregando noutro lugar, ou depois de uma pausa, é outro carregamento.
 */

function Resolver({ step }: { step: number }) {
  // Cada passo é um componente diferente, como ConversasArea → ContactViaConversation → InboxContactScreen.
  if (step === 0) return <StepA />
  if (step === 1) return <StepB />
  if (step === 2) return <StepC />
  return <p>Ficha</p>
}
const StepA = () => <LoadingState label="Identificando você…" />
const StepB = () => <LoadingState label="Abrindo contato…" />
const StepC = () => <LoadingState label="Carregando contato…" />

function Chain() {
  const [step, setStep] = useState(0)
  return (
    <div data-testid="lugar">
      <button type="button" onClick={() => setStep((s) => s + 1)}>
        seguir
      </button>
      <Resolver step={step} />
    </div>
  )
}

let clock = 1000
beforeEach(() => {
  resetLoadingChainForTests()
  clock = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('LoadingState em cadeia', () => {
  it('o carregando que substitui outro no mesmo lugar guarda o texto do primeiro', () => {
    render(<Chain />)
    expect(screen.getByRole('status').textContent).toBe('Identificando você…')
    act(() => screen.getByText('seguir').click())
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status').textContent).toBe('Identificando você…')
    clock += 40
    act(() => screen.getByText('seguir').click())
    expect(screen.getByRole('status').textContent).toBe('Identificando você…')
    act(() => screen.getByText('seguir').click())
    expect(screen.getByText('Ficha')).toBeTruthy()
  })

  it('depois de uma pausa é outro carregamento, com o seu texto', () => {
    function Later() {
      const [on, setOn] = useState<'a' | 'none' | 'b'>('a')
      return (
        <div>
          <button type="button" onClick={() => setOn(on === 'a' ? 'none' : 'b')}>
            seguir
          </button>
          {on === 'a' ? <StepA /> : on === 'b' ? <StepC /> : <p>Lista</p>}
        </div>
      )
    }
    render(<Later />)
    act(() => screen.getByText('seguir').click())
    clock += 2000
    act(() => screen.getByText('seguir').click())
    expect(screen.getByRole('status').textContent).toBe('Carregando contato…')
  })

  it('um carregando noutro lugar não herda o texto', () => {
    function TwoPanes() {
      const [list, setList] = useState(true)
      return (
        <>
          <button type="button" onClick={() => setList(false)}>
            seguir
          </button>
          <section>{list ? <LoadingState label="Carregando conversas…" /> : <p>Lista</p>}</section>
          <section>{list ? null : <LoadingState label="Carregando mensagens…" />}</section>
        </>
      )
    }
    render(<TwoPanes />)
    act(() => screen.getByText('seguir').click())
    expect(screen.getByRole('status').textContent).toBe('Carregando mensagens…')
  })

  it('a roda segue o relógio comum: o sucessor continua a volta em vez de recomeçar', () => {
    render(<Chain />)
    const first = document.querySelector('.panel-spin') as SVGElement
    expect(first.style.animationDelay).toBe('-100ms') // 1000 % 900
    clock += 250
    act(() => screen.getByText('seguir').click())
    const second = document.querySelector('.panel-spin') as SVGElement
    expect(second.style.animationDelay).toBe('-350ms')
  })
})
