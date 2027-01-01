import {
  REVENUE_RECOGNITION_POLICIES,
  REVENUE_SCHEDULE_STATUSES,
  type RevenueRecognitionPolicy,
  type RevenueScheduleStatus,
} from '../../constants/accounting.js'
import { RevenueRecognition, RevenueSchedule } from '../../models/accounting.model.js'
import { toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

function toSchedule(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    contractId: doc.contractId ? sid(doc.contractId) : undefined,
    vehicleId: doc.vehicleId ? sid(doc.vehicleId) : undefined,
    assignmentId: doc.assignmentId ? sid(doc.assignmentId) : undefined,
    description: String(doc.description),
    currency: String(doc.currency),
    totalAmount: String(doc.totalAmount),
    recognizedAmount: String(doc.recognizedAmount ?? '0.00'),
    startDate: doc.startDate as Date,
    endDate: doc.endDate as Date,
    totalDays: Number(doc.totalDays),
    recognitionPolicy: (doc.recognitionPolicy as RevenueRecognitionPolicy) ?? REVENUE_RECOGNITION_POLICIES.STRAIGHT_LINE,
    status: doc.status as RevenueScheduleStatus,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type RevenueScheduleRecord = ReturnType<typeof toSchedule>

function toRecognition(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    scheduleId: sid(doc.scheduleId),
    periodStart: doc.periodStart as Date,
    periodEnd: doc.periodEnd as Date,
    days: Number(doc.days),
    amount: String(doc.amount),
    journalId: doc.journalId ? sid(doc.journalId) : undefined,
    status: String(doc.status),
    createdBy: sid(doc.createdBy),
    createdAt: doc.createdAt as Date,
  }
}
export type RevenueRecognitionRecord = ReturnType<typeof toRecognition>

export async function insertRevenueSchedule(
  input: Omit<
    RevenueScheduleRecord,
    'id' | 'createdAt' | 'updatedAt' | 'recognizedAmount' | 'status' | 'recognitionPolicy'
  > & {
    recognizedAmount?: string
    status?: RevenueScheduleStatus
    recognitionPolicy?: RevenueRecognitionPolicy
  },
) {
  const doc = await RevenueSchedule.create({
    ...input,
    recognizedAmount: input.recognizedAmount ?? '0.00',
    recognitionPolicy: input.recognitionPolicy ?? REVENUE_RECOGNITION_POLICIES.STRAIGHT_LINE,
    status: input.status ?? REVENUE_SCHEDULE_STATUSES.DRAFT,
    organizationId: toObjectId(input.organizationId),
    legalEntityId: toObjectId(input.legalEntityId),
    branchId: toObjectId(input.branchId),
    contractId: toObjectId(input.contractId),
    vehicleId: toObjectId(input.vehicleId),
    assignmentId: toObjectId(input.assignmentId),
    createdBy: toObjectId(input.createdBy),
  })
  return toSchedule(doc.toObject() as Lean)
}

export async function findRevenueScheduleById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await RevenueSchedule.findById(objectId).lean()
  return doc ? toSchedule(doc as Lean) : null
}

export async function findRevenueScheduleByContractId(organizationId: string, contractId: string) {
  const orgId = toObjectId(organizationId)
  const id = toObjectId(contractId)
  if (!orgId || !id) return null
  const doc = await RevenueSchedule.findOne({ organizationId: orgId, contractId: id }).lean()
  return doc ? toSchedule(doc as Lean) : null
}

export async function listAllRevenueSchedules(organizationId: string, legalEntityId?: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (legalEntityId) filter.legalEntityId = toObjectId(legalEntityId)
  const docs = await RevenueSchedule.find(filter).lean()
  return docs.map((doc) => toSchedule(doc as Lean))
}

export async function listRevenueSchedules(input: {
  organizationId: string
  legalEntityId?: string
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  const [items, total] = await Promise.all([
    RevenueSchedule.find(filter).sort({ startDate: -1 }).skip(input.skip).limit(input.take).lean(),
    RevenueSchedule.countDocuments(filter),
  ])
  return { items: items.map((doc) => toSchedule(doc as Lean)), total }
}

export async function updateRevenueSchedule(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await RevenueSchedule.findByIdAndUpdate(
    objectId,
    {
      $set: {
        ...patch,
        updatedBy: patch.updatedBy ? toObjectId(String(patch.updatedBy)) : undefined,
      },
    },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toSchedule(doc as Lean) : null
}

export async function insertRecognition(
  input: Omit<RevenueRecognitionRecord, 'id' | 'createdAt' | 'journalId'> & { journalId?: string },
) {
  const doc = await RevenueRecognition.create({
    ...input,
    organizationId: toObjectId(input.organizationId),
    scheduleId: toObjectId(input.scheduleId),
    journalId: toObjectId(input.journalId),
    createdBy: toObjectId(input.createdBy),
  })
  return toRecognition(doc.toObject() as Lean)
}

export async function listRecognitions(scheduleId: string) {
  const id = toObjectId(scheduleId)
  if (!id) return []
  const docs = await RevenueRecognition.find({ scheduleId: id }).sort({ periodStart: 1 }).lean()
  return docs.map((doc) => toRecognition(doc as Lean))
}

export async function findRecognitionOverlap(
  scheduleId: string,
  periodStart: Date,
  periodEnd: Date,
) {
  const id = toObjectId(scheduleId)
  if (!id) return null
  const doc = await RevenueRecognition.findOne({
    scheduleId: id,
    status: { $ne: 'CANCELLED' },
    periodStart: { $lte: periodEnd },
    periodEnd: { $gte: periodStart },
  }).lean()
  return doc ? toRecognition(doc as Lean) : null
}
