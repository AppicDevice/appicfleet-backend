/**
 * Pure D012 tenancy rules — app-level isolation on Mongo (blueprint Postgres RLS deferred).
 * Cross-tenant ID substitution must return no data.
 */

export type TenantScopedRecord = {
  organizationId: string | null | undefined
}

/**
 * Returns the record only when it belongs to the active tenant.
 * Platform-wide actors may pass `accessAllOrganizations: true`.
 */
export function resolveTenantRecord<T extends TenantScopedRecord>(
  record: T | null | undefined,
  activeOrganizationId: string | null,
  accessAllOrganizations = false,
): T | null {
  if (!record) return null
  if (accessAllOrganizations) return record
  if (!activeOrganizationId) return null
  if (!record.organizationId) return null
  if (record.organizationId !== activeOrganizationId) return null
  return record
}

/** True when a requested organization id is outside the actor's tenant. */
export function isCrossTenantSubstitution(
  requestedOrganizationId: string | null | undefined,
  activeOrganizationId: string | null,
  accessAllOrganizations = false,
): boolean {
  if (accessAllOrganizations) return false
  if (!requestedOrganizationId) return false
  if (!activeOrganizationId) return true
  return requestedOrganizationId !== activeOrganizationId
}
