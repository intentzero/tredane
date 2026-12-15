/**
 * Setup do projeto jsdom: o jsdom não implementa scrollIntoView, e sem
 * `globals` a Testing Library não desmonta sozinha entre testes — árvores
 * React vivas depois do teardown davam «window is not defined» (AccountMenu).
 */
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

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
