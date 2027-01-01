import { Types } from 'mongoose'
import {
  FOUNDATION_MODULE_CODES,
  OUTBOX_STATUSES,
  SECURITY_INCIDENT_STATUSES,
  TENANT_ISOLATION_MODES,
  type ThemePreferenceValue,
} from '../../constants/platform.js'
import { AuthFactor } from '../../models/auth-factor.model.js'
import { ModuleRegistry } from '../../models/module-registry.model.js'
import { OutboxEvent } from '../../models/outbox-event.model.js'
import { SecurityIncident } from '../../models/security-incident.model.js'
import { ThemePreference } from '../../models/theme-preference.model.js'
import { Organization } from '../../models/organization.model.js'
import { toObjectId } from '../object-id.js'

type Lean = Record<string, unknown> & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date }

function oid(value?: string | null) {
  if (!value) return null
  return toObjectId(value)
}

function toOutbox(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId ? String(doc.organizationId) : null,
    eventType: String(doc.eventType),
    aggregateType: String(doc.aggregateType),
    aggregateId: String(doc.aggregateId),
    payload: (doc.payload ?? {}) as Record<string, unknown>,
    status: String(doc.status),
    attempts: Number(doc.attempts ?? 0),
    availableAt: doc.availableAt ? new Date(doc.availableAt as Date).toISOString() : null,
    processedAt: doc.processedAt ? new Date(doc.processedAt as Date).toISOString() : null,
    lastError: doc.lastError ? String(doc.lastError) : null,
    idempotencyKey: String(doc.idempotencyKey),
    correlationId: doc.correlationId ? String(doc.correlationId) : null,
    sourceModule: doc.sourceModule ? String(doc.sourceModule) : null,
    workflow: doc.workflow ? String(doc.workflow) : null,
    recoveryHint: doc.recoveryHint ? String(doc.recoveryHint) : null,
    actorUserId: doc.actorUserId ? String(doc.actorUserId) : null,
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : new Date().toISOString(),
  }
}

export async function enqueueOutboxEvent(input: {
  organizationId?: string | null
  eventType: string
  aggregateType: string
  aggregateId: string
  payload?: Record<string, unknown>
  idempotencyKey: string
  correlationId?: string
  sourceModule?: string
  workflow?: string
  recoveryHint?: string
  actorUserId?: string
}) {
  const existing = await OutboxEvent.findOne({
    organizationId: oid(input.organizationId) ?? null,
    idempotencyKey: input.idempotencyKey,
  }).lean()
  if (existing) return toOutbox(existing as Lean)

  const doc = await OutboxEvent.create({
    organizationId: oid(input.organizationId),
    eventType: input.eventType,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    payload: input.payload ?? {},
    status: OUTBOX_STATUSES.PENDING,
    idempotencyKey: input.idempotencyKey,
    correlationId: input.correlationId,
    sourceModule: input.sourceModule,
    workflow: input.workflow,
    recoveryHint: input.recoveryHint,
    actorUserId: oid(input.actorUserId),
  })
  return toOutbox(doc.toObject() as Lean)
}

export async function listOutboxEvents(filter: {
  organizationId?: string
  status?: string
  page: number
  pageSize: number
}) {
  const query: Record<string, unknown> = {}
  if (filter.organizationId) query.organizationId = oid(filter.organizationId)
  if (filter.status) query.status = filter.status
  const skip = (filter.page - 1) * filter.pageSize
  const [items, total] = await Promise.all([
    OutboxEvent.find(query).sort({ createdAt: -1 }).skip(skip).limit(filter.pageSize).lean(),
    OutboxEvent.countDocuments(query),
  ])
  return { items: items.map((doc) => toOutbox(doc as Lean)), total, page: filter.page, pageSize: filter.pageSize }
}

export async function markOutboxProcessed(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await OutboxEvent.findByIdAndUpdate(
    objectId,
    { $set: { status: OUTBOX_STATUSES.PROCESSED, processedAt: new Date(), lastError: null } },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toOutbox(doc as Lean) : null
}

export async function markOutboxFailed(id: string, error: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const current = await OutboxEvent.findById(objectId).lean()
  if (!current) return null
  const attempts = Number(current.attempts ?? 0) + 1
  const dead = attempts >= 5
  const delayMs = Math.min(60 * 60_000, 2 ** attempts * 60_000)
  const doc = await OutboxEvent.findByIdAndUpdate(
    objectId,
    {
      $set: {
        status: dead ? OUTBOX_STATUSES.DEAD : OUTBOX_STATUSES.FAILED,
        lastError: error.slice(0, 1000),
        availableAt: dead ? current.availableAt : new Date(Date.now() + delayMs),
      },
      $inc: { attempts: 1 },
    },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toOutbox(doc as Lean) : null
}

export async function claimDueOutboxEvents(limit = 20) {
  const now = new Date()
  const due = await OutboxEvent.find({
    availableAt: { $lte: now },
    attempts: { $lt: 5 },
    $or: [
      { status: OUTBOX_STATUSES.PENDING },
      { status: OUTBOX_STATUSES.FAILED, eventType: 'accounting.source.post' },
    ],
  })
    .sort({ availableAt: 1 })
    .limit(limit)
    .lean()
  const claimed = []
  for (const row of due) {
    const doc = await OutboxEvent.findOneAndUpdate(
      { _id: row._id, status: { $in: [OUTBOX_STATUSES.PENDING, OUTBOX_STATUSES.FAILED] } },
      { $set: { status: OUTBOX_STATUSES.PROCESSING } },
      { returnDocument: 'after' },
    ).lean()
    if (doc) claimed.push(toOutbox(doc as Lean))
  }
  return claimed
}

export async function requeueOutboxEvent(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await OutboxEvent.findOneAndUpdate(
    { _id: objectId, status: { $in: [OUTBOX_STATUSES.FAILED, OUTBOX_STATUSES.DEAD] } },
    { $set: { status: OUTBOX_STATUSES.PENDING, availableAt: new Date(), lastError: null } },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toOutbox(doc as Lean) : null
}

export async function listFailedOutboxEvents(filter: {
  organizationId?: string
  page: number
  pageSize: number
}) {
  const query: Record<string, unknown> = {
    status: { $in: [OUTBOX_STATUSES.FAILED, OUTBOX_STATUSES.DEAD, OUTBOX_STATUSES.PROCESSING] },
  }
  if (filter.organizationId) query.organizationId = oid(filter.organizationId)
  const skip = (filter.page - 1) * filter.pageSize
  const [items, total] = await Promise.all([
    OutboxEvent.find(query).sort({ updatedAt: -1 }).skip(skip).limit(filter.pageSize).lean(),
    OutboxEvent.countDocuments(query),
  ])
  return { items: items.map((doc) => toOutbox(doc as Lean)), total, page: filter.page, pageSize: filter.pageSize }
}

export async function ensureFoundationModules() {
  const defaults = [
    {
      code: 'D091',
      name: 'Core architecture',
      phase: 'Engineering',
      status: 'partial',
      stackNote: 'Express/Mongo modular monolith with transactional outbox adaptation',
    },
    {
      code: 'D012',
      name: 'Multi-tenancy',
      phase: 'SaaS platform',
      status: 'partial',
      stackNote: 'App-level organization isolation; Postgres RLS deferred',
    },
    {
      code: 'D092',
      name: 'Enterprise security',
      phase: 'Engineering',
      status: 'partial',
      stackNote: 'Session revocation, auth factors, security incidents; MFA/SSO staged',
    },
    {
      code: 'D072',
      name: 'Roles and permissions',
      phase: 'Configuration',
      status: 'ready',
      stackNote: 'Custom roles, grants, AccessContext merge',
    },
    {
      code: 'D079',
      name: 'Design system',
      phase: 'Configuration',
      status: 'partial',
      stackNote: 'Shared tokens, theme preference, light/dark RTL shell',
    },
    {
      code: 'D080',
      name: 'Audit',
      phase: 'Configuration',
      status: 'partial',
      stackNote: 'Append-only events with integrity hash chain',
    },
  ] as const

  for (const entry of defaults) {
    await ModuleRegistry.updateOne({ code: entry.code }, { $setOnInsert: entry }, { upsert: true })
  }
  return ModuleRegistry.find({ code: { $in: [...FOUNDATION_MODULE_CODES] } })
    .sort({ code: 1 })
    .lean()
}

export async function listModuleRegistry() {
  await ensureFoundationModules()
  const docs = await ModuleRegistry.find().sort({ code: 1 }).lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    code: String(doc.code),
    name: String(doc.name),
    phase: String(doc.phase),
    status: String(doc.status),
    stackNote: String(doc.stackNote ?? ''),
  }))
}

export async function listTenantRegistry(page: number, pageSize: number) {
  const skip = (page - 1) * pageSize
  const [items, total] = await Promise.all([
    Organization.find({}).sort({ name: 1 }).skip(skip).limit(pageSize).lean(),
    Organization.countDocuments({}),
  ])
  return {
    items: items.map((doc) => ({
      id: doc._id.toString(),
      code: String((doc as { code?: string }).code ?? ''),
      name: String(doc.name),
      status: String(doc.status),
      isolationMode: TENANT_ISOLATION_MODES.SHARED,
      membershipModel: 'organization_users',
    })),
    total,
    page,
    pageSize,
  }
}

function toIncident(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId ? String(doc.organizationId) : null,
    title: String(doc.title),
    severity: String(doc.severity),
    status: String(doc.status),
    summary: String(doc.summary),
    reportedBy: String(doc.reportedBy),
    assignedTo: doc.assignedTo ? String(doc.assignedTo) : null,
    resolvedAt: doc.resolvedAt ? new Date(doc.resolvedAt as Date).toISOString() : null,
    resolution: doc.resolution ? String(doc.resolution) : null,
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : new Date().toISOString(),
  }
}

export async function createSecurityIncident(input: {
  organizationId?: string | null
  title: string
  severity: string
  summary: string
  reportedBy: string
}) {
  const doc = await SecurityIncident.create({
    organizationId: oid(input.organizationId),
    title: input.title,
    severity: input.severity,
    summary: input.summary,
    reportedBy: oid(input.reportedBy),
    status: SECURITY_INCIDENT_STATUSES.OPEN,
  })
  return toIncident(doc.toObject() as Lean)
}

export async function listSecurityIncidents(filter: {
  organizationId?: string
  page: number
  pageSize: number
}) {
  const query: Record<string, unknown> = {}
  if (filter.organizationId) query.organizationId = oid(filter.organizationId)
  const skip = (filter.page - 1) * filter.pageSize
  const [items, total] = await Promise.all([
    SecurityIncident.find(query).sort({ createdAt: -1 }).skip(skip).limit(filter.pageSize).lean(),
    SecurityIncident.countDocuments(query),
  ])
  return {
    items: items.map((doc) => toIncident(doc as Lean)),
    total,
    page: filter.page,
    pageSize: filter.pageSize,
  }
}

export async function resolveSecurityIncident(id: string, resolution: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await SecurityIncident.findByIdAndUpdate(
    objectId,
    {
      $set: {
        status: SECURITY_INCIDENT_STATUSES.RESOLVED,
        resolvedAt: new Date(),
        resolution,
      },
    },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toIncident(doc as Lean) : null
}

export async function listAuthFactorsForUser(userId: string) {
  const id = toObjectId(userId)
  if (!id) return []
  const docs = await AuthFactor.find({ userId: id, status: { $ne: 'revoked' } }).lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    kind: String(doc.kind),
    status: String(doc.status),
    label: String(doc.label ?? ''),
    verifiedAt: doc.verifiedAt ? doc.verifiedAt.toISOString() : null,
  }))
}

export async function upsertTotpFactor(userId: string, secretHash: string, label: string) {
  const id = toObjectId(userId)
  if (!id) return null
  await AuthFactor.updateMany(
    { userId: id, kind: 'totp', status: { $ne: 'revoked' } },
    { $set: { status: 'revoked', revokedAt: new Date() } },
  )
  const doc = await AuthFactor.create({
    userId: id,
    kind: 'totp',
    status: 'pending',
    secretHash,
    label,
  })
  return {
    id: doc._id.toString(),
    kind: 'totp',
    status: 'pending',
    label,
    verifiedAt: null as string | null,
  }
}

export async function activateTotpFactor(userId: string, factorId: string) {
  const userObjectId = toObjectId(userId)
  const factorObjectId = toObjectId(factorId)
  if (!userObjectId || !factorObjectId) return null
  const doc = await AuthFactor.findOneAndUpdate(
    { _id: factorObjectId, userId: userObjectId, kind: 'totp', status: 'pending' },
    { $set: { status: 'active', verifiedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean()
  if (!doc) return null
  return {
    id: doc._id.toString(),
    kind: String(doc.kind),
    status: String(doc.status),
    label: String(doc.label ?? ''),
    verifiedAt: doc.verifiedAt ? doc.verifiedAt.toISOString() : null,
  }
}

export async function getThemePreference(userId: string) {
  const id = toObjectId(userId)
  if (!id) return null
  const doc = await ThemePreference.findOne({ userId: id }).lean()
  if (!doc) return null
  return {
    id: doc._id.toString(),
    userId: String(doc.userId),
    organizationId: doc.organizationId ? String(doc.organizationId) : null,
    theme: String(doc.theme) as ThemePreferenceValue,
    density: String(doc.density ?? 'comfortable'),
  }
}

export async function upsertThemePreference(input: {
  userId: string
  organizationId?: string | null
  theme: ThemePreferenceValue
  density?: 'comfortable' | 'compact'
}) {
  const userId = toObjectId(input.userId)
  if (!userId) return null
  const doc = await ThemePreference.findOneAndUpdate(
    { userId },
    {
      $set: {
        organizationId: oid(input.organizationId),
        theme: input.theme,
        density: input.density ?? 'comfortable',
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean()
  if (!doc) return null
  return {
    id: doc._id.toString(),
    userId: String(doc.userId),
    organizationId: doc.organizationId ? String(doc.organizationId) : null,
    theme: String(doc.theme) as ThemePreferenceValue,
    density: String(doc.density ?? 'comfortable'),
  }
}
