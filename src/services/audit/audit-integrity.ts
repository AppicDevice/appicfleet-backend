import { createHash } from 'node:crypto'

/** Stable JSON for hash chaining (sorted keys, no undefined). */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortValue(value))
}

function sortValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(sortValue)
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  const out: Record<string, unknown> = {}
  for (const [key, item] of entries) out[key] = sortValue(item)
  return out
}

export function computeAuditIntegrityHash(input: {
  previousHash: string | null
  action: string
  entityType: string
  entityId?: string
  organizationId?: string
  actorUserId?: string
  result: string
  metadata: Record<string, unknown>
  createdAt: string
}): string {
  const payload = canonicalize({
    previousHash: input.previousHash ?? 'GENESIS',
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    organizationId: input.organizationId ?? null,
    actorUserId: input.actorUserId ?? null,
    result: input.result,
    metadata: input.metadata,
    createdAt: input.createdAt,
  })
  return createHash('sha256').update(payload).digest('hex')
}
