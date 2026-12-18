/**
 * Setup do projeto jsdom: o jsdom não implementa scrollIntoView, e sem
 * `globals` a Testing Library não desmonta sozinha entre testes — árvores
 * React vivas depois do teardown davam «window is not defined» (AccountMenu).
 */
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach } from 'vitest'
import { trackTimers } from './pendingTimers'

if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {}
}

// O padrão (1 s) é curto para `findBy*`/`waitFor` quando o ecrã vem de `lazy(import())`:
// o primeiro teste de cada ficheiro paga a transformação do módulo e, com a suíte inteira
// a correr em paralelo, passava de 1 s (falhas intermitentes nos testes do admin).
// Fica abaixo dos 5 s do teste, para o erro continuar a ser o da consulta.
configure({ asyncUtilTimeout: 4000 })

afterEach(() => {
  cleanup()
})

// Temporizadores de módulo agendados durante o ficheiro (ex.: a abertura solta no `cleanup`) não
// podem disparar depois de o jsdom ser desmontado: cancela-os no fim de cada ficheiro.
const timers = trackTimers()
afterAll(() => {
  timers.clearAll()
})
