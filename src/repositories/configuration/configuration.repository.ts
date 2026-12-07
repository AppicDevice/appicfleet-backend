import type { FilterQuery } from 'mongoose'
import {
  ACCESS_GRANT_STATUSES,
  APPROVAL_INSTANCE_STATUSES,
  CONFIG_VERSION_STATUSES,
  FORM_SCHEMA_STATUSES,
  WORKFLOW_VERSION_STATUSES,
  type AccessGrantStatus,
  type ApprovalInstanceStatus,
  type ConfigScope,
  type ConfigVersionStatus,
  type FormSchemaStatus,
  type WorkflowModuleKey,
  type WorkflowVersionStatus,
} from '../../constants/configuration.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import {
  AccessGrant,
  ApprovalInstance,
  ConfigOverride,
  ConfigVersion,
  FormSchema,
  WorkflowVersion,
} from '../../models/configuration.model.js'
import { toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function oid(value?: string | null) {
  return value ? toObjectId(value) : undefined
}
function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}
function sids(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => sid(item)) : []
}

function toConfigVersion(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: doc.legalEntityId ? sid(doc.legalEntityId) : undefined,
    branchId: doc.branchId ? sid(doc.branchId) : undefined,
    countryCode: doc.countryCode ? String(doc.countryCode) : undefined,
    scope: doc.scope as ConfigScope,
    key: String(doc.key),
    version: Number(doc.version),
    values: (doc.values as Record<string, unknown>) ?? {},
    status: doc.status as ConfigVersionStatus,
    effectiveFrom: doc.effectiveFrom as Date,
    effectiveTo: doc.effectiveTo as Date | undefined,
    changeReason: doc.changeReason ? String(doc.changeReason) : undefined,
    approvedAt: doc.approvedAt as Date | undefined,
    approvedBy: doc.approvedBy ? sid(doc.approvedBy) : undefined,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type ConfigVersionRecord = ReturnType<typeof toConfigVersion>

export async function insertConfigVersion(input: Omit<ConfigVersionRecord, 'id' | 'createdAt' | 'updatedAt' | 'approvedAt' | 'approvedBy'>) {
  try {
    const doc = await ConfigVersion.create({
      ...input,
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      createdBy: oid(input.createdBy),
      updatedBy: oid(input.updatedBy),
    })
    return toConfigVersion(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Configuration version could not be saved.')
  }
}

export async function findConfigVersionById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await ConfigVersion.findById(objectId).lean()
  return doc ? toConfigVersion(doc as Lean) : null
}

export async function listConfigVersions(input: {
  organizationId: string
  key?: string
  status?: ConfigVersionStatus
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.key) filter.key = input.key
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    ConfigVersion.find(filter).sort({ key: 1, version: -1 }).skip(input.skip).limit(input.take).lean(),
    ConfigVersion.countDocuments(filter),
  ])
  return { items: items.map((doc) => toConfigVersion(doc as Lean)), total }
}

export async function listActiveConfigLayers(input: {
  organizationId: string
  key: string
  countryCode?: string
  legalEntityId?: string
  branchId?: string
  asOf?: Date
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return []
  const asOf = input.asOf ?? new Date()
  const filter: FilterQuery<unknown> = {
    organizationId: orgId,
    key: input.key,
    status: CONFIG_VERSION_STATUSES.ACTIVE,
    effectiveFrom: { $lte: asOf },
    $or: [{ effectiveTo: null }, { effectiveTo: { $gt: asOf } }],
  }
  const docs = await ConfigVersion.find(filter).lean()
  return docs
    .map((doc) => toConfigVersion(doc as Lean))
    .filter((row) => {
      if (row.scope === 'COUNTRY') return !input.countryCode || row.countryCode === input.countryCode
      if (row.scope === 'ORGANIZATION') return true
      if (row.scope === 'LEGAL_ENTITY') return row.legalEntityId === input.legalEntityId
      if (row.scope === 'BRANCH') return row.branchId === input.branchId
      return false
    })
}

export async function updateConfigVersion(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const set: Record<string, unknown> = { ...patch }
  if (patch.updatedBy) set.updatedBy = oid(String(patch.updatedBy))
  if (patch.approvedBy) set.approvedBy = oid(String(patch.approvedBy))
  const doc = await ConfigVersion.findByIdAndUpdate(objectId, { $set: set }, { returnDocument: 'after' }).lean()
  return doc ? toConfigVersion(doc as Lean) : null
}

export async function nextConfigVersionNumber(organizationId: string, key: string, scope: ConfigScope) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return 1
  const latest = await ConfigVersion.findOne({ organizationId: orgId, key, scope }).sort({ version: -1 }).lean()
  return latest ? Number(latest.version) + 1 : 1
}

export async function insertConfigOverride(input: {
  organizationId: string
  configVersionId: string
  scope: ConfigScope
  countryCode?: string
  legalEntityId?: string
  branchId?: string
  values: Record<string, unknown>
  createdBy: string
}) {
  const doc = await ConfigOverride.create({
    organizationId: oid(input.organizationId),
    configVersionId: oid(input.configVersionId),
    scope: input.scope,
    countryCode: input.countryCode,
    legalEntityId: oid(input.legalEntityId),
    branchId: oid(input.branchId),
    values: input.values,
    createdBy: oid(input.createdBy),
  })
  const lean = doc.toObject() as Lean
  return {
    id: lean._id.toString(),
    organizationId: sid(lean.organizationId),
    configVersionId: sid(lean.configVersionId),
    scope: lean.scope as ConfigScope,
    values: (lean.values as Record<string, unknown>) ?? {},
  }
}

function toAccessGrant(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    granteeUserId: sid(doc.granteeUserId),
    grantedByUserId: sid(doc.grantedByUserId),
    permissionKeys: Array.isArray(doc.permissionKeys) ? doc.permissionKeys.map(String) : [],
    legalEntityIds: sids(doc.legalEntityIds),
    branchIds: sids(doc.branchIds),
    recordType: doc.recordType ? String(doc.recordType) : undefined,
    recordIds: sids(doc.recordIds),
    fieldKeys: Array.isArray(doc.fieldKeys) ? doc.fieldKeys.map(String) : [],
    startsAt: doc.startsAt as Date,
    endsAt: doc.endsAt as Date | undefined,
    status: doc.status as AccessGrantStatus,
    reason: doc.reason ? String(doc.reason) : undefined,
    approvedAt: doc.approvedAt as Date | undefined,
    approvedBy: doc.approvedBy ? sid(doc.approvedBy) : undefined,
    revokedAt: doc.revokedAt as Date | undefined,
    revokedBy: doc.revokedBy ? sid(doc.revokedBy) : undefined,
    revokeReason: doc.revokeReason ? String(doc.revokeReason) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type AccessGrantRecord = ReturnType<typeof toAccessGrant>

export async function insertAccessGrant(input: Omit<AccessGrantRecord, 'id' | 'createdAt' | 'updatedAt' | 'approvedAt' | 'approvedBy' | 'revokedAt' | 'revokedBy' | 'revokeReason'>) {
  const doc = await AccessGrant.create({
    organizationId: oid(input.organizationId),
    granteeUserId: oid(input.granteeUserId),
    grantedByUserId: oid(input.grantedByUserId),
    permissionKeys: input.permissionKeys,
    legalEntityIds: input.legalEntityIds.map((id) => oid(id)),
    branchIds: input.branchIds.map((id) => oid(id)),
    recordType: input.recordType,
    recordIds: input.recordIds.map((id) => oid(id)),
    fieldKeys: input.fieldKeys,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    status: input.status ?? ACCESS_GRANT_STATUSES.PENDING_APPROVAL,
    reason: input.reason,
  })
  return toAccessGrant(doc.toObject() as Lean)
}

export async function findAccessGrantById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await AccessGrant.findById(objectId).lean()
  return doc ? toAccessGrant(doc as Lean) : null
}

export async function listAccessGrants(input: {
  organizationId: string
  granteeUserId?: string
  status?: AccessGrantStatus
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.granteeUserId) filter.granteeUserId = toObjectId(input.granteeUserId)
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    AccessGrant.find(filter).sort({ createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    AccessGrant.countDocuments(filter),
  ])
  return { items: items.map((doc) => toAccessGrant(doc as Lean)), total }
}

/**
 * Active temporary grants for auth (D072). Also marks overdue ACTIVE grants as EXPIRED.
 */
export async function listActiveAccessGrantsForUser(
  organizationId: string,
  granteeUserId: string,
  asOf: Date = new Date(),
) {
  const orgId = toObjectId(organizationId)
  const userId = toObjectId(granteeUserId)
  if (!orgId || !userId) return []

  await AccessGrant.updateMany(
    {
      organizationId: orgId,
      granteeUserId: userId,
      status: ACCESS_GRANT_STATUSES.ACTIVE,
      endsAt: { $type: 'date', $lte: asOf },
    },
    { $set: { status: ACCESS_GRANT_STATUSES.EXPIRED } },
  )

  const docs = await AccessGrant.find({
    organizationId: orgId,
    granteeUserId: userId,
    status: ACCESS_GRANT_STATUSES.ACTIVE,
    startsAt: { $lte: asOf },
    $or: [{ endsAt: null }, { endsAt: { $exists: false } }, { endsAt: { $gt: asOf } }],
  }).lean()

  return docs.map((doc) => toAccessGrant(doc as Lean))
}

export async function updateAccessGrant(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const set: Record<string, unknown> = { ...patch }
  if (patch.approvedBy) set.approvedBy = oid(String(patch.approvedBy))
  if (patch.revokedBy) set.revokedBy = oid(String(patch.revokedBy))
  const doc = await AccessGrant.findByIdAndUpdate(objectId, { $set: set }, { returnDocument: 'after' }).lean()
  return doc ? toAccessGrant(doc as Lean) : null
}

function toFormSchema(doc: Lean) {
  const fields = Array.isArray(doc.fields)
    ? (doc.fields as Array<Record<string, unknown>>).map((field) => ({
        key: String(field.key),
        fieldType: String(field.fieldType),
        labelEn: String(field.labelEn),
        labelAr: field.labelAr ? String(field.labelAr) : undefined,
        required: Boolean(field.required),
        statutory: Boolean(field.statutory),
        options: Array.isArray(field.options) ? field.options.map(String) : [],
        dependsOn: Array.isArray(field.dependsOn) ? field.dependsOn.map(String) : [],
        visibleWhen: field.visibleWhen,
        formula: field.formula ? String(field.formula) : undefined,
        sortOrder: Number(field.sortOrder ?? 0),
      }))
    : []
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    code: String(doc.code),
    nameEn: String(doc.nameEn),
    nameAr: doc.nameAr ? String(doc.nameAr) : undefined,
    moduleKey: String(doc.moduleKey),
    version: Number(doc.version),
    status: doc.status as FormSchemaStatus,
    fields,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type FormSchemaRecord = ReturnType<typeof toFormSchema>

export async function insertFormSchema(input: Omit<FormSchemaRecord, 'id' | 'createdAt' | 'updatedAt'>) {
  try {
    const doc = await FormSchema.create({
      ...input,
      organizationId: oid(input.organizationId),
      createdBy: oid(input.createdBy),
      updatedBy: oid(input.updatedBy),
      status: input.status ?? FORM_SCHEMA_STATUSES.DRAFT,
    })
    return toFormSchema(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Form schema could not be saved.')
  }
}

export async function findFormSchemaById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FormSchema.findById(objectId).lean()
  return doc ? toFormSchema(doc as Lean) : null
}

export async function listFormSchemas(input: {
  organizationId: string
  moduleKey?: string
  status?: FormSchemaStatus
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.moduleKey) filter.moduleKey = input.moduleKey
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    FormSchema.find(filter).sort({ code: 1, version: -1 }).skip(input.skip).limit(input.take).lean(),
    FormSchema.countDocuments(filter),
  ])
  return { items: items.map((doc) => toFormSchema(doc as Lean)), total }
}

export async function updateFormSchema(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const set: Record<string, unknown> = { ...patch }
  if (patch.updatedBy) set.updatedBy = oid(String(patch.updatedBy))
  const doc = await FormSchema.findByIdAndUpdate(objectId, { $set: set }, { returnDocument: 'after' }).lean()
  return doc ? toFormSchema(doc as Lean) : null
}

export async function nextFormSchemaVersion(organizationId: string, code: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return 1
  const latest = await FormSchema.findOne({ organizationId: orgId, code }).sort({ version: -1 }).lean()
  return latest ? Number(latest.version) + 1 : 1
}

function toWorkflowVersion(doc: Lean) {
  const steps = Array.isArray(doc.steps)
    ? (doc.steps as Array<Record<string, unknown>>).map((step) => ({
        stepKey: String(step.stepKey),
        name: String(step.name),
        mode: String(step.mode),
        approverRoleCodes: Array.isArray(step.approverRoleCodes) ? step.approverRoleCodes.map(String) : [],
        approverUserIds: sids(step.approverUserIds),
        minApprovals: Number(step.minApprovals ?? 1),
        amountLimit: step.amountLimit ? String(step.amountLimit) : undefined,
      }))
    : []
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    moduleKey: doc.moduleKey as WorkflowModuleKey,
    name: String(doc.name),
    version: Number(doc.version),
    status: doc.status as WorkflowVersionStatus,
    steps,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type WorkflowVersionRecord = ReturnType<typeof toWorkflowVersion>

export async function insertWorkflowVersion(input: Omit<WorkflowVersionRecord, 'id' | 'createdAt' | 'updatedAt'>) {
  try {
    const doc = await WorkflowVersion.create({
      ...input,
      organizationId: oid(input.organizationId),
      createdBy: oid(input.createdBy),
      updatedBy: oid(input.updatedBy),
      status: input.status ?? WORKFLOW_VERSION_STATUSES.DRAFT,
      steps: input.steps.map((step) => ({
        ...step,
        approverUserIds: step.approverUserIds.map((id) => oid(id)),
      })),
    })
    return toWorkflowVersion(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Workflow version could not be saved.')
  }
}

export async function findWorkflowVersionById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await WorkflowVersion.findById(objectId).lean()
  return doc ? toWorkflowVersion(doc as Lean) : null
}

export async function findActiveWorkflow(organizationId: string, moduleKey: WorkflowModuleKey) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await WorkflowVersion.findOne({
    organizationId: orgId,
    moduleKey,
    status: WORKFLOW_VERSION_STATUSES.ACTIVE,
  })
    .sort({ version: -1 })
    .lean()
  return doc ? toWorkflowVersion(doc as Lean) : null
}

export async function listWorkflowVersions(input: {
  organizationId: string
  moduleKey?: WorkflowModuleKey
  status?: WorkflowVersionStatus
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.moduleKey) filter.moduleKey = input.moduleKey
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    WorkflowVersion.find(filter).sort({ moduleKey: 1, version: -1 }).skip(input.skip).limit(input.take).lean(),
    WorkflowVersion.countDocuments(filter),
  ])
  return { items: items.map((doc) => toWorkflowVersion(doc as Lean)), total }
}

export async function updateWorkflowVersion(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const set: Record<string, unknown> = { ...patch }
  if (patch.updatedBy) set.updatedBy = oid(String(patch.updatedBy))
  if (Array.isArray(patch.steps)) {
    set.steps = (patch.steps as WorkflowVersionRecord['steps']).map((step) => ({
      ...step,
      approverUserIds: step.approverUserIds.map((id) => oid(id)),
    }))
  }
  const doc = await WorkflowVersion.findByIdAndUpdate(objectId, { $set: set }, { returnDocument: 'after' }).lean()
  return doc ? toWorkflowVersion(doc as Lean) : null
}

export async function nextWorkflowVersionNumber(organizationId: string, moduleKey: WorkflowModuleKey) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return 1
  const latest = await WorkflowVersion.findOne({ organizationId: orgId, moduleKey }).sort({ version: -1 }).lean()
  return latest ? Number(latest.version) + 1 : 1
}

function toApprovalInstance(doc: Lean) {
  const decisions = Array.isArray(doc.decisions)
    ? (doc.decisions as Array<Record<string, unknown>>).map((row) => ({
        stepKey: String(row.stepKey),
        actorUserId: sid(row.actorUserId),
        status: String(row.status),
        reason: row.reason ? String(row.reason) : undefined,
        decidedAt: row.decidedAt as Date | undefined,
      }))
    : []
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    workflowVersionId: sid(doc.workflowVersionId),
    moduleKey: doc.moduleKey as WorkflowModuleKey,
    entityType: String(doc.entityType),
    entityId: sid(doc.entityId),
    idempotencyKey: String(doc.idempotencyKey),
    payloadSnapshot: doc.payloadSnapshot,
    status: doc.status as ApprovalInstanceStatus,
    currentStepKey: doc.currentStepKey ? String(doc.currentStepKey) : undefined,
    decisions,
    subjectUserId: doc.subjectUserId ? sid(doc.subjectUserId) : undefined,
    createdBy: sid(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type ApprovalInstanceRecord = ReturnType<typeof toApprovalInstance>

export async function findApprovalByIdempotencyKey(organizationId: string, idempotencyKey: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await ApprovalInstance.findOne({ organizationId: orgId, idempotencyKey }).lean()
  return doc ? toApprovalInstance(doc as Lean) : null
}

export async function insertApprovalInstance(input: Omit<ApprovalInstanceRecord, 'id' | 'createdAt' | 'updatedAt'>) {
  try {
    const doc = await ApprovalInstance.create({
      organizationId: oid(input.organizationId),
      workflowVersionId: oid(input.workflowVersionId),
      moduleKey: input.moduleKey,
      entityType: input.entityType,
      entityId: oid(input.entityId),
      idempotencyKey: input.idempotencyKey,
      payloadSnapshot: input.payloadSnapshot,
      status: input.status ?? APPROVAL_INSTANCE_STATUSES.PENDING,
      currentStepKey: input.currentStepKey,
      decisions: input.decisions.map((row) => ({
        ...row,
        actorUserId: oid(row.actorUserId),
      })),
      subjectUserId: oid(input.subjectUserId),
      createdBy: oid(input.createdBy),
    })
    return toApprovalInstance(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Approval instance could not be saved.')
  }
}

export async function findApprovalInstanceById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await ApprovalInstance.findById(objectId).lean()
  return doc ? toApprovalInstance(doc as Lean) : null
}

export async function listApprovalInstances(input: {
  organizationId: string
  moduleKey?: WorkflowModuleKey
  status?: ApprovalInstanceStatus
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.moduleKey) filter.moduleKey = input.moduleKey
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    ApprovalInstance.find(filter).sort({ createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    ApprovalInstance.countDocuments(filter),
  ])
  return { items: items.map((doc) => toApprovalInstance(doc as Lean)), total }
}

export async function updateApprovalInstance(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const set: Record<string, unknown> = { ...patch }
  if (Array.isArray(patch.decisions)) {
    set.decisions = (patch.decisions as ApprovalInstanceRecord['decisions']).map((row) => ({
      ...row,
      actorUserId: oid(row.actorUserId),
    }))
  }
  const doc = await ApprovalInstance.findByIdAndUpdate(objectId, { $set: set }, { returnDocument: 'after' }).lean()
  return doc ? toApprovalInstance(doc as Lean) : null
}
