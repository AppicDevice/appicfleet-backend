import {
  JOURNAL_APPROVAL_STATUSES,
  type JournalApprovalStatus,
} from '../../constants/accounting.js'
import { JournalApproval } from '../../models/accounting.model.js'
import { toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

function toApproval(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    journalId: sid(doc.journalId),
    status: doc.status as JournalApprovalStatus,
    reason: doc.reason ? String(doc.reason) : undefined,
    decisionReason: doc.decisionReason ? String(doc.decisionReason) : undefined,
    requestedBy: sid(doc.requestedBy),
    decidedBy: doc.decidedBy ? sid(doc.decidedBy) : undefined,
    decidedAt: doc.decidedAt as Date | undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type JournalApprovalRecord = ReturnType<typeof toApproval>

export async function upsertPendingApproval(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  journalId: string
  requestedBy: string
  reason?: string
}) {
  const doc = await JournalApproval.findOneAndUpdate(
    { journalId: toObjectId(input.journalId) },
    {
      $set: {
        organizationId: toObjectId(input.organizationId),
        legalEntityId: toObjectId(input.legalEntityId),
        branchId: toObjectId(input.branchId),
        status: JOURNAL_APPROVAL_STATUSES.PENDING,
        reason: input.reason,
        requestedBy: toObjectId(input.requestedBy),
        decidedBy: null,
        decidedAt: null,
        decisionReason: null,
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean()
  return doc ? toApproval(doc as Lean) : null
}

export async function findApprovalByJournalId(journalId: string) {
  const id = toObjectId(journalId)
  if (!id) return null
  const doc = await JournalApproval.findOne({ journalId: id }).lean()
  return doc ? toApproval(doc as Lean) : null
}

export async function decideApproval(
  id: string,
  status: JournalApprovalStatus,
  decidedBy: string,
  decisionReason?: string,
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await JournalApproval.findOneAndUpdate(
    { _id: objectId, status: JOURNAL_APPROVAL_STATUSES.PENDING },
    {
      $set: {
        status,
        decidedBy: toObjectId(decidedBy),
        decidedAt: new Date(),
        decisionReason,
      },
    },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toApproval(doc as Lean) : null
}

export async function listPendingApprovals(organizationId: string, skip = 0, take = 50) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter = { organizationId: orgId, status: JOURNAL_APPROVAL_STATUSES.PENDING }
  const [items, total] = await Promise.all([
    JournalApproval.find(filter).sort({ createdAt: -1 }).skip(skip).limit(take).lean(),
    JournalApproval.countDocuments(filter),
  ])
  return { items: items.map((doc) => toApproval(doc as Lean)), total }
}
