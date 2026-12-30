/**
 * Read-only review of contract clocks.
 * Timestamps are not rewritten and no blanket hour correction is applied.
 */
import { PERMISSIONS } from '../../constants/permissions.js'
import { findBranchById } from '../../repositories/branches/branch.repository.js'
import { listContracts } from '../../repositories/contracts/contract.repository.js'
import type { AccessContext } from '../../types/access.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { isOrganizationWide, resolveContractOrganization } from './contract-access.js'
import { formatFleetDate, formatFleetTime, resolveFleetTimezone } from '../vehicles/fleet-timezone.js'

export async function listContractTimezoneReview(
  ctx: AccessContext,
  query: { organizationId?: string },
) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const organizationId = resolveContractOrganization(ctx, query.organizationId)
  const orgWide = isOrganizationWide(ctx)
  const page = await listContracts({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: 0,
    take: 500,
    sort: 'startsAt',
    order: 'desc',
  })

  const items = []
  for (const contract of page.items) {
    const branch = await findBranchById(contract.branchId)
    const inferred = resolveFleetTimezone(contract.timezone || branch?.timezone)
    const displayDate = formatFleetDate(contract.startsAt, inferred)
    const displayTime = formatFleetTime(contract.startsAt, inferred)
    const utcClock = contract.startsAt.toISOString().slice(11, 16)
    const missingTimezone = !contract.timezone?.trim()
    const displayDiffersFromUtc = Boolean(displayTime && displayTime !== utcClock)
    if (!missingTimezone && !displayDiffersFromUtc) continue
    items.push({
      contractId: contract.id,
      contractNumber: contract.contractNumber,
      branchId: contract.branchId,
      storedTimezone: contract.timezone || null,
      inferredTimezone: inferred,
      storedStartsAtUtc: contract.startsAt.toISOString(),
      storedEndsAtUtc: contract.endsAt.toISOString(),
      displayStartsAt: displayDate && displayTime ? `${displayDate} ${displayTime} (${inferred})` : undefined,
      utcClockFace: utcClock,
      issue: missingTimezone
        ? 'Contract timezone was not stored. Display uses the rental branch timezone. The UTC instant was not changed.'
        : 'Stored UTC clock and branch-local display differ, which is expected for a correctly normalized instant. Review only if the agreed local time does not match the display.',
    })
  }

  return {
    rewritten: false,
    note: 'Read-only timezone review. Legacy contracts are not shifted by one hour. Missing timezone is inferred from the rental branch for display only.',
    count: items.length,
    items,
  }
}
