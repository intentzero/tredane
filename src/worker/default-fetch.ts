/**
 * O `fetch` do Worker (e do browser) só funciona chamado sem receptor ou com `globalThis`.
 * Guardado num objeto e chamado como método (`this.fetchImpl(...)`, `input.fetchImpl(...)`),
 * o workerd lança «Illegal invocation: function called with incorrect `this` reference».
 *
 * Classe de defeito (14/12/2026): os testes injetam um `fetchImpl` falso e nunca exercem o
 * padrão; só o Worker real falha. Por isso nenhum módulo passa o `fetch` global como valor:
 * usa `defaultFetch`, que chama `fetch` sem receptor. `default-fetch.test.ts` recusa o padrão.
 */
export const defaultFetch: typeof fetch = (input, init) => fetch(input, init)
