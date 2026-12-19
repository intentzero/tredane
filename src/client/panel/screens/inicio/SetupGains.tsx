import { CalendarCheck, Check, MessageCircle, Sun } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { SetupStep, SetupStepKey } from '../clinic/setupSteps'

type Gain = {
  key: string
  icon: LucideIcon
  title: string
  text: string
  /** Passos de que o ganho depende; pronto quando todos os que estão na lista estão feitos. */
  needs: SetupStepKey[]
}

const AGENDA_STEPS: SetupStepKey[] = ['horario', 'salas', 'profissionais', 'servicos']

/**
 * DEC-386: o que cada passo destrava, dito pelo que já existe no painel. Nada aqui promete o que
 * a clínica ainda não ligou: a assistente «pode» responder porque se liga à parte, no Assistente.
 */
export const SETUP_GAINS: Gain[] = [
  {
    key: 'agendar',
    icon: CalendarCheck,
    title: 'Marcar em segundos',
    text: 'O Agendar mostra só os horários livres de quem faz cada serviço.',
    needs: AGENDA_STEPS,
  },
  {
    key: 'dia',
    icon: Sun,
    title: 'Seu dia aqui no Início',
    text: 'Os próximos horários e quem precisa de você, assim que abrir o painel.',
    needs: AGENDA_STEPS,
  },
  {
    key: 'conversas',
    icon: MessageCircle,
    title: 'As conversas num só lugar',
    text: 'As mensagens das clientes chegam aqui, e a assistente pode responder às dúvidas de preço e horário.',
    needs: ['whatsapp'],
  },
]

export function gainReady(gain: Gain, steps: Pick<SetupStep, 'key' | 'ok'>[]): boolean {
  return steps.filter((s) => gain.needs.includes(s.key)).every((s) => s.ok)
}

/**
 * DEC-386: no desktop, a coluna da direita do Início de uma clínica por preparar diz o que ela
 * ganha quando terminar, em vez de ficar vazia. Só leitura: o único botão é o do passo, à esquerda.
 */
export function SetupGains({ steps }: { steps: Pick<SetupStep, 'key' | 'ok'>[] }) {
  return (
    <section className="inicio-card inicio-gains" aria-labelledby="inicio-gains-t">
      <h2 id="inicio-gains-t" className="inicio-gains-title">
        Quando a clínica estiver pronta
      </h2>
      <ul className="inicio-gains-list">
        {SETUP_GAINS.map((g) => {
          const ready = gainReady(g, steps)
          const Icon = ready ? Check : g.icon
          return (
            <li key={g.key} className="inicio-gain" data-ready={ready ? 'true' : undefined}>
              <span className="inicio-gain-icon" aria-hidden="true">
                <Icon size={18} strokeWidth={2} />
              </span>
              <span className="inicio-gain-copy">
                <strong>{g.title}</strong>
                <span>{g.text}</span>
                {ready ? <span className="panel-sr-only">Já pronto.</span> : null}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
