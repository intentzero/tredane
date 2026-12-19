import { cleanup, render, screen } from '@testing-library/react'
import { Users } from 'lucide-react'
import { afterEach, describe, expect, it } from 'vitest'
import { Badge } from './Badge'
import { Banner } from './Banner'
import { ListSkeleton } from './ListSkeleton'
import { OfflineStrip } from './OfflineStrip'
import { EmptyState, ErrorState } from './StatusScreens'

afterEach(cleanup)

describe('Banner', () => {
  it('erro anuncia como alerta e liga o título à região', () => {
    render(
      <Banner tone="error" title="O WhatsApp parou de funcionar">
        <p>As mensagens não estão chegando.</p>
      </Banner>,
    )
    const region = screen.getByRole('alert')
    expect(region.className).toContain('panel-banner-error')
    expect(region.getAttribute('aria-labelledby')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'O WhatsApp parou de funcionar' })).toBeTruthy()
  })

  it('aviso, ok e info não anunciam sozinhos; role pode ser pedido', () => {
    render(
      <>
        <Banner tone="warn" title="Falta pouco" />
        <Banner tone="ok" title="Pronta para atender" />
        <Banner tone="info" title="Como funciona" role="status" />
      </>,
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status').className).toContain('panel-banner-info')
  })

  it('mostra a ação principal', () => {
    render(
      <Banner tone="warn" title="T" action={<button type="button">Reconectar</button>} />,
    )
    expect(screen.getByRole('button', { name: 'Reconectar' })).toBeTruthy()
  })

  it('aviso em linha: sem título não tem cabeçalho nem nome vazio', () => {
    render(
      <Banner tone="error" inline>
        <p>Não foi possível guardar.</p>
      </Banner>,
    )
    const region = screen.getByRole('alert')
    expect(region.className).toContain('panel-banner--inline')
    expect(region.hasAttribute('aria-labelledby')).toBe(false)
    expect(screen.queryByRole('heading')).toBeNull()
    expect(region.textContent).toBe('Não foi possível guardar.')
  })
})

describe('Banner plain (DEC-377 (5))', () => {
  it('é só uma frase com ícone na cor do tom, sem caixa nem título', () => {
    render(
      <Banner tone="warn" plain role="note" id="nota" testId="nota-t">
        A pergunta ainda espera a aprovação.
      </Banner>,
    )
    const note = screen.getByRole('note')
    expect(note.tagName).toBe('P')
    expect(note.className).toContain('panel-banner--plain')
    expect(note.className).toContain('panel-banner-warn')
    expect(note.id).toBe('nota')
    expect(screen.getByTestId('nota-t')).toBe(note)
    expect(note.querySelector('h2')).toBeNull()
    expect(note.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('erro só texto continua a anunciar como alerta', () => {
    render(<Banner tone="error" plain>Não foi possível salvar.</Banner>)
    expect(screen.getByRole('alert').textContent).toBe('Não foi possível salvar.')
  })
})

describe('EmptyState compact (DEC-377 (4))', () => {
  it('uma linha sem ícone nem título; ação opcional em botão fantasma', () => {
    let pressed = 0
    render(
      <EmptyState
        compact
        description="Nenhum convite pendente."
        actionLabel="Convidar"
        onAction={() => {
          pressed += 1
        }}
      />,
    )
    const line = screen.getByRole('status')
    expect(line.tagName).toBe('P')
    expect(line.className).toBe('panel-empty-compact')
    expect(line.querySelector('svg')).toBeNull()
    expect(screen.queryByRole('heading')).toBeNull()
    const button = screen.getByRole('button', { name: 'Convidar' })
    expect(button.className).toContain('panel-btn-ghost')
    button.click()
    expect(pressed).toBe(1)
  })

  it('dentro da lista é um item com o recuo da linha, sem status', () => {
    render(
      <ul>
        <EmptyState compact as="li" description="Nada marcado daqui para a frente." />
      </ul>,
    )
    const item = screen.getByRole('listitem')
    expect(item.className).toContain('panel-empty-compact--inset')
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('EmptyState', () => {
  it('aceita o ícone da tela e conteúdo por baixo da frase', () => {
    render(
      <EmptyState icon={Users} title="Escolha um cliente" description="A ficha aparece aqui.">
        <button type="button">Ver atalhos</button>
      </EmptyState>,
    )
    expect(screen.getByRole('heading', { name: 'Escolha um cliente' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ver atalhos' })).toBeTruthy()
  })
})

describe('Badge', () => {
  it('sempre tem texto, nunca só cor', () => {
    render(<Badge tone="wait">Aguardando Pix</Badge>)
    const el = screen.getByText('Aguardando Pix')
    expect(el.className).toContain('panel-badge-wait')
  })
})

describe('ListSkeleton', () => {
  it('é um status ocupado com rótulo só para leitor de tela', () => {
    const { container } = render(<ListSkeleton label="Carregando conversas…" rows={3} />)
    const status = screen.getByRole('status')
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(screen.getByText('Carregando conversas…').className).toContain('panel-sr-only')
    expect(container.querySelectorAll('.panel-skeleton-row')).toHaveLength(3)
  })
})

describe('OfflineStrip', () => {
  it('explica o que muda sem conexão', () => {
    render(<OfflineStrip />)
    const strip = screen.getByRole('status')
    expect(strip.textContent).toContain('Sem conexão')
    expect(strip.textContent).toContain('agenda e pagamento')
  })
})

describe('estados vazio e erro', () => {
  it('estado vazio sem ação não mostra botão', () => {
    render(<EmptyState title="Nenhuma conversa ainda" description="Quando um cliente escrever, aparece aqui." />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('erro mostra os detalhes para o suporte recolhidos', () => {
    render(<ErrorState title="Ops" description="Tente de novo." detail="invalid_body · HTTP 400" />)
    expect(screen.getByText('Detalhes para o suporte')).toBeTruthy()
    expect(screen.getByText('invalid_body · HTTP 400')).toBeTruthy()
  })

  it('erro sem causa conhecida usa o ícone de falha, nunca o de sem rede (icons.md)', () => {
    const { container } = render(<ErrorState title="Ops" description="Tente de novo." />)
    expect(container.querySelector('.lucide-triangle-alert')).toBeTruthy()
    expect(container.querySelector('.lucide-wifi-off')).toBeNull()
  })
})
