import { FLEET_DEFAULT_TIMEZONE } from '../../constants/vehicles.js'
import { findBranchById } from '../../repositories/branches/branch.repository.js'
import { resolveFleetTimezone } from '../vehicles/fleet-timezone.js'

export async function resolveBranchTimezone(branchId?: string | null): Promise<string> {
  if (!branchId) return FLEET_DEFAULT_TIMEZONE
  const branch = await findBranchById(branchId)
  return resolveFleetTimezone(branch?.timezone)
}

export function contractTimezoneOf(contract: { timezone?: string | null }): string {
  return resolveFleetTimezone(contract.timezone)
}

export async function resolveContractTimezone(contract: {
  timezone?: string | null
  branchId: string
}): Promise<string> {
  if (contract.timezone?.trim()) return resolveFleetTimezone(contract.timezone)
  return resolveBranchTimezone(contract.branchId)
}
