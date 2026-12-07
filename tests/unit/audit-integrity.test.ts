import { describe, expect, it } from 'vitest'
import { computeAuditIntegrityHash } from '../../src/services/audit/audit-integrity.js'

describe('D080 audit integrity', () => {
  it('chains hashes so tampering changes the digest', () => {
    const base = {
      previousHash: null as string | null,
      action: 'user.update',
      entityType: 'user',
      entityId: 'u1',
      organizationId: 'o1',
      actorUserId: 'a1',
      result: 'success',
      metadata: { field: 'name' },
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    const first = computeAuditIntegrityHash(base)
    const second = computeAuditIntegrityHash({ ...base, previousHash: first })
    const tampered = computeAuditIntegrityHash({
      ...base,
      previousHash: first,
      metadata: { field: 'email' },
    })
    expect(first).not.toEqual(second)
    expect(second).not.toEqual(tampered)
  })
})
