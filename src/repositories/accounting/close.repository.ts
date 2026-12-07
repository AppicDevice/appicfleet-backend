import {
  CLOSE_RUN_STATUSES,
  RECONCILIATION_STATUSES,
  type CloseRunStatus,
  type ReconciliationType,
} from '../../constants/accounting.js'
import { CloseRun, PeriodReconciliation } from '../../models/accounting.model.js'
import { toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

function toCloseRun(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    fiscalPeriodId: sid(doc.fiscalPeriodId),
    status: doc.status as CloseRunStatus,
    checklist: Array.isArray(doc.checklist)
      ? (doc.checklist as Array<Record<string, unknown>>).map((row) => ({
          code: String(row.code),
          label: String(row.label),
          done: Boolean(row.done),
          notes: row.notes ? String(row.notes) : undefined,
        }))
      : [],
    submittedAt: doc.submittedAt as Date | undefined,
    submittedBy: doc.submittedBy ? sid(doc.submittedBy) : undefined,
    approvedAt: doc.approvedAt as Date | undefined,
    approvedBy: doc.approvedBy ? sid(doc.approvedBy) : undefined,
    completedAt: doc.completedAt as Date | undefined,
    lockedPeriod: Boolean(doc.lockedPeriod),
    notes: doc.notes ? String(doc.notes) : undefined,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type CloseRunRecord = ReturnType<typeof toCloseRun>

function toReconciliation(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    closeRunId: sid(doc.closeRunId),
    fiscalPeriodId: sid(doc.fiscalPeriodId),
    type: String(doc.type) as ReconciliationType,
    label: String(doc.label),
    expectedBalance: String(doc.expectedBalance),
    actualBalance: String(doc.actualBalance),
    variance: String(doc.variance),
    status: String(doc.status),
    notes: doc.notes ? String(doc.notes) : undefined,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type PeriodReconciliationRecord = ReturnType<typeof toReconciliation>

export async function insertCloseRun(input: {
  organizationId: string
  legalEntityId: string
  fiscalPeriodId: string
  checklist: Array<{ code: string; label: string; done?: boolean; notes?: string }>
  notes?: string
  createdBy: string
}) {
  const doc = await CloseRun.create({
    organizationId: toObjectId(input.organizationId),
    legalEntityId: toObjectId(input.legalEntityId),
    fiscalPeriodId: toObjectId(input.fiscalPeriodId),
    status: CLOSE_RUN_STATUSES.DRAFT,
    checklist: input.checklist.map((row) => ({ ...row, done: Boolean(row.done) })),
    notes: input.notes,
    createdBy: toObjectId(input.createdBy),
  })
  return toCloseRun(doc.toObject() as Lean)
}

export async function findCloseRunById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await CloseRun.findById(objectId).lean()
  return doc ? toCloseRun(doc as Lean) : null
}

export async function listCloseRuns(input: {
  organizationId: string
  legalEntityId?: string
  fiscalPeriodId?: string
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  if (input.fiscalPeriodId) filter.fiscalPeriodId = toObjectId(input.fiscalPeriodId)
  const [items, total] = await Promise.all([
    CloseRun.find(filter).sort({ createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    CloseRun.countDocuments(filter),
  ])
  return { items: items.map((doc) => toCloseRun(doc as Lean)), total }
}

export async function updateCloseRun(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = { ...patch }
  if (patch.updatedBy) $set.updatedBy = toObjectId(String(patch.updatedBy))
  if (patch.submittedBy) $set.submittedBy = toObjectId(String(patch.submittedBy))
  if (patch.approvedBy) $set.approvedBy = toObjectId(String(patch.approvedBy))
  const doc = await CloseRun.findByIdAndUpdate(objectId, { $set }, { returnDocument: 'after' }).lean()
  return doc ? toCloseRun(doc as Lean) : null
}

export async function insertReconciliation(input: {
  organizationId: string
  closeRunId: string
  fiscalPeriodId: string
  type: ReconciliationType
  label: string
  expectedBalance: string
  actualBalance: string
  variance: string
  status?: string
  notes?: string
  createdBy: string
}) {
  const doc = await PeriodReconciliation.create({
    organizationId: toObjectId(input.organizationId),
    closeRunId: toObjectId(input.closeRunId),
    fiscalPeriodId: toObjectId(input.fiscalPeriodId),
    type: input.type,
    label: input.label,
    expectedBalance: input.expectedBalance,
    actualBalance: input.actualBalance,
    variance: input.variance,
    status: input.status ?? RECONCILIATION_STATUSES.OPEN,
    notes: input.notes,
    createdBy: toObjectId(input.createdBy),
  })
  return toReconciliation(doc.toObject() as Lean)
}

export async function listReconciliations(closeRunId: string) {
  const id = toObjectId(closeRunId)
  if (!id) return []
  const docs = await PeriodReconciliation.find({ closeRunId: id }).sort({ type: 1 }).lean()
  return docs.map((doc) => toReconciliation(doc as Lean))
}
