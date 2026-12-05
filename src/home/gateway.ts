import type { Clock } from '../db/clock'
import { clinicHome, type ClinicCaller, type ClinicDb } from '../clinic'
import type { HomeSummary } from '../clinic/home'

/** Resumo do Início (TEL-14 / DEC-238). */
export type HomeGateway = {
  summary(caller: ClinicCaller): Promise<HomeSummary>
}

export function createMemoryHomeGateway(db: ClinicDb, clock: Clock): HomeGateway {
  return {
    async summary(caller) {
      return clinicHome.homeSummaryOp(db, caller, clock)
    },
  }
}

export function createMemoryHomeRegistry(
  getDb: (tenantId: string) => { db: ClinicDb; clock: Clock },
): (tenantId: string) => HomeGateway {
  const cache = new Map<string, HomeGateway>()
  return (tenantId: string) => {
    let gw = cache.get(tenantId)
    if (!gw) {
      const { db, clock } = getDb(tenantId)
      gw = createMemoryHomeGateway(db, clock)
      cache.set(tenantId, gw)
    }
    return gw
  }
}
