import type { AuditResult } from '../../interfaces/audit-event.interface.js'
import { AuditEvent } from '../../models/audit-event.model.js'
import { computeAuditIntegrityHash } from '../../services/audit/audit-integrity.js'
import { toObjectId } from '../object-id.js'

export type NewAuditEvent = {
  actorUserId?: string
  action: string
  entityType: string
  entityId?: string
  organizationId?: string
  branchId?: string
  requestId?: string
  correlationId?: string
  result: AuditResult
  metadata: Record<string, unknown>
  ip?: string
  userAgent?: string
}

export async function insertAuditEvent(event: NewAuditEvent): Promise<void> {
  const organizationFilter = event.organizationId
    ? { organizationId: toObjectId(event.organizationId) }
    : { organizationId: null }
  const previous = await AuditEvent.findOne(organizationFilter)
    .sort({ createdAt: -1, _id: -1 })
    .select({ integrityHash: 1 })
    .lean()
  const previousHash = previous?.integrityHash ? String(previous.integrityHash) : null
  const createdAt = new Date()
  const integrityHash = computeAuditIntegrityHash({
    previousHash,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    organizationId: event.organizationId,
    actorUserId: event.actorUserId,
    result: event.result,
    metadata: event.metadata,
    createdAt: createdAt.toISOString(),
  })

  await AuditEvent.create({
    actorUserId: event.actorUserId ? (toObjectId(event.actorUserId) ?? undefined) : undefined,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    organizationId: event.organizationId ? (toObjectId(event.organizationId) ?? undefined) : undefined,
    branchId: event.branchId ? (toObjectId(event.branchId) ?? undefined) : undefined,
    requestId: event.requestId,
    correlationId: event.correlationId,
    result: event.result,
    metadata: event.metadata,
    ip: event.ip,
    userAgent: event.userAgent,
    previousHash,
    integrityHash,
    createdAt,
  })
}

export async function listAuditEventsByEntity(entityType: string, entityId: string, limit = 50) {
  const docs = await AuditEvent.find({ entityType, entityId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    action: String(doc.action),
    result: String(doc.result),
    actorUserId: doc.actorUserId ? String(doc.actorUserId) : null,
    createdAt: (doc.createdAt as Date).toISOString(),
    metadata: (doc.metadata ?? {}) as Record<string, unknown>,
    integrityHash: doc.integrityHash ? String(doc.integrityHash) : null,
  }))
}

export async function listAuditEvents(filter: {
  organizationId?: string
  action?: string
  entityType?: string
  page: number
  pageSize: number
}) {
  const query: Record<string, unknown> = {}
  if (filter.organizationId) {
    const organizationId = toObjectId(filter.organizationId)
    if (organizationId) query.organizationId = organizationId
  }
  if (filter.action) query.action = filter.action
  if (filter.entityType) query.entityType = filter.entityType
  const skip = (filter.page - 1) * filter.pageSize
  const [items, total] = await Promise.all([
    AuditEvent.find(query).sort({ createdAt: -1 }).skip(skip).limit(filter.pageSize).lean(),
    AuditEvent.countDocuments(query),
  ])
  return {
    items: items.map((doc) => ({
      id: doc._id.toString(),
      action: String(doc.action),
      entityType: String(doc.entityType),
      entityId: doc.entityId ? String(doc.entityId) : null,
      result: String(doc.result),
      actorUserId: doc.actorUserId ? String(doc.actorUserId) : null,
      organizationId: doc.organizationId ? String(doc.organizationId) : null,
      correlationId: doc.correlationId ? String(doc.correlationId) : null,
      createdAt: (doc.createdAt as Date).toISOString(),
      metadata: (doc.metadata ?? {}) as Record<string, unknown>,
      previousHash: doc.previousHash ? String(doc.previousHash) : null,
      integrityHash: doc.integrityHash ? String(doc.integrityHash) : null,
    })),
    total,
    page: filter.page,
    pageSize: filter.pageSize,
  }
}

/** Verifies the newest N events in an organization chain. Ordinary admins cannot edit audit rows. */
export async function verifyAuditIntegrity(organizationId: string | undefined, limit = 200) {
  const query: Record<string, unknown> = {}
  if (organizationId) {
    const id = toObjectId(organizationId)
    if (id) query.organizationId = id
  } else {
    query.organizationId = null
  }
  const docs = await AuditEvent.find(query).sort({ createdAt: 1, _id: 1 }).limit(limit).lean()
  let previousHash: string | null = null
  let checked = 0
  for (const doc of docs) {
    checked += 1
    const expected = computeAuditIntegrityHash({
      previousHash,
      action: String(doc.action),
      entityType: String(doc.entityType),
      entityId: doc.entityId ? String(doc.entityId) : undefined,
      organizationId: doc.organizationId ? String(doc.organizationId) : undefined,
      actorUserId: doc.actorUserId ? String(doc.actorUserId) : undefined,
      result: String(doc.result),
      metadata: (doc.metadata ?? {}) as Record<string, unknown>,
      createdAt: (doc.createdAt as Date).toISOString(),
    })
    const actual = doc.integrityHash ? String(doc.integrityHash) : ''
    if (!actual || actual !== expected) {
      return {
        ok: false,
        checked,
        brokenAtId: doc._id.toString(),
        expected,
        actual: actual || null,
      }
    }
    previousHash = actual
  }
  return { ok: true, checked, brokenAtId: null as string | null, expected: null, actual: null }
}
