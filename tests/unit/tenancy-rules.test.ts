import { describe, expect, it } from 'vitest'
import { isCrossTenantSubstitution, resolveTenantRecord } from '../../src/services/platform/tenancy-rules.js'

describe('D012 tenancy rules', () => {
  const tenantA = 'org-a'
  const tenantB = 'org-b'

  it('returns no data on cross-tenant ID substitution', () => {
    const record = { id: '1', organizationId: tenantB }
    expect(resolveTenantRecord(record, tenantA)).toBeNull()
    expect(isCrossTenantSubstitution(tenantB, tenantA)).toBe(true)
  })

  it('returns the record for the matching tenant', () => {
    const record = { id: '1', organizationId: tenantA }
    expect(resolveTenantRecord(record, tenantA)).toEqual(record)
    expect(isCrossTenantSubstitution(tenantA, tenantA)).toBe(false)
  })

  it('allows platform-wide actors to read any tenant record', () => {
    const record = { id: '1', organizationId: tenantB }
    expect(resolveTenantRecord(record, tenantA, true)).toEqual(record)
    expect(isCrossTenantSubstitution(tenantB, tenantA, true)).toBe(false)
  })

  it('denies tenants with no organization context', () => {
    expect(resolveTenantRecord({ organizationId: tenantA }, null)).toBeNull()
  })
})
