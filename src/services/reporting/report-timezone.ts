import type { AccessContext } from '../../types/access.js'
import { findBranchById } from '../../repositories/branches/branch.repository.js'
import { findLegalEntityById } from '../../repositories/legal-entities/legal-entity.repository.js'

function validTimeZone(value?: string | null): string | undefined {
  const raw = value?.trim()
  if (!raw) return undefined
  try {
    Intl.DateTimeFormat('en-US', { timeZone: raw }).format(new Date())
    return raw
  } catch {
    return undefined
  }
}

/**
 * Report clocks follow the selected branch, then a single scoped branch,
 * then the selected legal entity. Unscoped multi-branch reports stay on UTC.
 */
export async function resolveReportTimezone(
  ctx: AccessContext,
  query: { timezone?: string; branchId?: string; legalEntityId?: string },
): Promise<string> {
  if (query.branchId) {
    const branch = await findBranchById(query.branchId)
    const zone = validTimeZone(branch?.timezone)
    if (zone) return zone
  }
  if (!ctx.accessAllBranches && ctx.branchIds.length === 1) {
    const branch = await findBranchById(ctx.branchIds[0]!)
    const zone = validTimeZone(branch?.timezone)
    if (zone) return zone
  }
  if (query.legalEntityId) {
    const entity = await findLegalEntityById(query.legalEntityId)
    const zone = validTimeZone(entity?.timezone)
    if (zone) return zone
  }
  return validTimeZone(query.timezone) ?? 'UTC'
}

export async function resolveSharedBranchTimezone(branchIds: readonly string[]): Promise<string | undefined> {
  if (!branchIds.length) return undefined
  const zones = new Set<string>()
  for (const id of branchIds) {
    const branch = await findBranchById(id)
    const zone = validTimeZone(branch?.timezone)
    if (zone) zones.add(zone)
  }
  return zones.size === 1 ? [...zones][0] : undefined
}
