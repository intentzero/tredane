import { useEffect, useState } from 'react'
import { buildActionQueue, navCounts, type NavCounts } from './format'
import { useAdminApi } from './useAdminApi'

/**
 * Contadores do menu (DEC-247): a mesma fila da visão geral (`buildActionQueue`), lida uma vez pelo
 * menu e relida de minuto a minuto, não a cada troca de tela. Três leituras do D1 (resumo de saúde,
 * suporte sem nomes do Clerk, lista de clínicas); nunca o DO. Se uma falhar, o menu fica sem números.
 */
const POLL_MS = 60_000

export function useNavCounts(): NavCounts | null {
  const api = useAdminApi()
  const [counts, setCounts] = useState<NavCounts | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const read = () => {
      const opts = { signal: controller.signal }
      Promise.all([api.getHealthOverview(opts), api.listSupport({ ...opts, people: false }), api.listTenants(opts)])
        .then(([health, support, tenants]) => {
          if (!controller.signal.aborted) setCounts(navCounts(buildActionQueue(health.clinics, support, tenants)))
        })
        .catch(() => {
          // Um número errado é pior que nenhum: uma falha apaga os contadores até à próxima leitura.
          if (!controller.signal.aborted) setCounts(null)
        })
    }
    read()
    const id = window.setInterval(read, POLL_MS)
    return () => {
      controller.abort()
      window.clearInterval(id)
    }
  }, [api])

  return counts
}
