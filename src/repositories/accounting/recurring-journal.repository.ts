import type { FilterQuery } from 'mongoose'
import {
  RECURRING_JOURNAL_FREQUENCIES,
  RECURRING_JOURNAL_STATUSES,
  type JournalType,
  type RecurringJournalFrequency,
  type RecurringJournalStatus,
} from '../../constants/accounting.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import { RecurringJournalTemplate } from '../../models/accounting.model.js'
import { toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function oid(value?: string) {
  return value ? toObjectId(value) : undefined
}
function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

export type RecurringLineInput = {
  accountId: string
  debit: string
  credit: string
  description?: string
}

function toTemplate(doc: Lean) {
  const lines = Array.isArray(doc.lines)
    ? (doc.lines as Array<Record<string, unknown>>).map((line) => ({
        accountId: sid(line.accountId),
        debit: String(line.debit ?? '0.00'),
        credit: String(line.credit ?? '0.00'),
        description: line.description ? String(line.description) : undefined,
      }))
    : []
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    name: String(doc.name),
    description: String(doc.description),
    journalType: doc.journalType as JournalType,
    frequency: doc.frequency as RecurringJournalFrequency,
    dayOfMonth: Number(doc.dayOfMonth ?? 1),
    currency: String(doc.currency),
    lines,
    nextRunDate: doc.nextRunDate as Date,
    lastRunAt: doc.lastRunAt as Date | undefined,
    lastJournalId: doc.lastJournalId ? sid(doc.lastJournalId) : undefined,
    autoPost: Boolean(doc.autoPost),
    status: doc.status as RecurringJournalStatus,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type RecurringJournalTemplateRecord = ReturnType<typeof toTemplate>

export async function insertRecurringTemplate(
  input: Omit<RecurringJournalTemplateRecord, 'id' | 'createdAt' | 'updatedAt' | 'lastRunAt' | 'lastJournalId'>,
) {
  try {
    const doc = await RecurringJournalTemplate.create({
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      name: input.name,
      description: input.description,
      journalType: input.journalType,
      frequency: input.frequency ?? RECURRING_JOURNAL_FREQUENCIES.MONTHLY,
      dayOfMonth: input.dayOfMonth,
      currency: input.currency,
      lines: input.lines.map((line) => ({
        accountId: oid(line.accountId),
        debit: line.debit,
        credit: line.credit,
        description: line.description,
      })),
      nextRunDate: input.nextRunDate,
      autoPost: input.autoPost,
      status: input.status ?? RECURRING_JOURNAL_STATUSES.ACTIVE,
      createdBy: oid(input.createdBy),
      updatedBy: oid(input.updatedBy),
    })
    return toTemplate(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Recurring journal template could not be saved.')
  }
}

export async function findRecurringTemplateById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await RecurringJournalTemplate.findById(objectId).lean()
  return doc ? toTemplate(doc as Lean) : null
}

export async function listRecurringTemplates(input: {
  organizationId: string
  legalEntityId?: string
  status?: RecurringJournalStatus
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    RecurringJournalTemplate.find(filter).sort({ nextRunDate: 1, name: 1 }).skip(input.skip).limit(input.take).lean(),
    RecurringJournalTemplate.countDocuments(filter),
  ])
  return { items: items.map((doc) => toTemplate(doc as Lean)), total }
}

export async function updateRecurringTemplate(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const set: Record<string, unknown> = { ...patch }
  if (patch.updatedBy) set.updatedBy = oid(String(patch.updatedBy))
  if (patch.lastJournalId) set.lastJournalId = oid(String(patch.lastJournalId))
  if (Array.isArray(patch.lines)) {
    set.lines = (patch.lines as RecurringLineInput[]).map((line) => ({
      accountId: oid(line.accountId),
      debit: line.debit,
      credit: line.credit,
      description: line.description,
    }))
  }
  const doc = await RecurringJournalTemplate.findByIdAndUpdate(objectId, { $set: set }, { returnDocument: 'after' }).lean()
  return doc ? toTemplate(doc as Lean) : null
}

export async function listDueRecurringTemplates(organizationId: string, asOf: Date, take = 50) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const docs = await RecurringJournalTemplate.find({
    organizationId: orgId,
    status: RECURRING_JOURNAL_STATUSES.ACTIVE,
    nextRunDate: { $lte: asOf },
  })
    .sort({ nextRunDate: 1 })
    .limit(take)
    .lean()
  return docs.map((doc) => toTemplate(doc as Lean))
}
