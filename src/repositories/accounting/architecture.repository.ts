import type { LedgerStatus } from '../../constants/accounting.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import {
  AccountingLedger,
  JournalEntry,
  LedgerBranchDimension,
} from '../../models/accounting.model.js'
import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import { addMoney } from '../../utils/money.js'
import { escapeRegex, toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

function oid(value?: string) {
  return value ? toObjectId(value) : undefined
}

function toLedger(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    code: String(doc.code),
    name: String(doc.name),
    baseCurrency: String(doc.baseCurrency),
    status: String(doc.status) as LedgerStatus,
    branchDimensionEnabled: Boolean(doc.branchDimensionEnabled),
    consolidationEnabled: Boolean(doc.consolidationEnabled),
    version: Number(doc.version ?? 1),
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type AccountingLedgerRecord = ReturnType<typeof toLedger>

function toDimension(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    ledgerId: sid(doc.ledgerId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    isActive: Boolean(doc.isActive),
    includeInConsolidation: Boolean(doc.includeInConsolidation),
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type LedgerBranchDimensionRecord = ReturnType<typeof toDimension>

export async function insertLedger(
  input: Omit<AccountingLedgerRecord, 'id' | 'createdAt' | 'updatedAt' | 'version'> & {
    version?: number
  },
): Promise<AccountingLedgerRecord> {
  try {
    const doc = await AccountingLedger.create({
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      code: input.code,
      name: input.name,
      baseCurrency: input.baseCurrency,
      status: input.status,
      branchDimensionEnabled: input.branchDimensionEnabled,
      consolidationEnabled: input.consolidationEnabled,
      version: input.version ?? 1,
      createdBy: oid(input.createdBy),
      updatedBy: oid(input.updatedBy),
    })
    return toLedger(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Ledger could not be saved. It may already exist for this legal entity.')
  }
}

export async function findLedgerById(id: string): Promise<AccountingLedgerRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await AccountingLedger.findById(objectId).lean()
  return doc ? toLedger(doc as Lean) : null
}

export async function findLedgerByLegalEntity(
  organizationId: string,
  legalEntityId: string,
): Promise<AccountingLedgerRecord | null> {
  const orgId = toObjectId(organizationId)
  const entityId = toObjectId(legalEntityId)
  if (!orgId || !entityId) return null
  const doc = await AccountingLedger.findOne({ organizationId: orgId, legalEntityId: entityId }).lean()
  return doc ? toLedger(doc as Lean) : null
}

export async function listLedgers(input: {
  organizationId: string
  search?: string
  status?: LedgerStatus
  legalEntityId?: string
  skip: number
  take: number
}): Promise<{ items: AccountingLedgerRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (input.status) filter.status = input.status
  if (input.legalEntityId) {
    const legalEntityId = toObjectId(input.legalEntityId)
    if (!legalEntityId) return { items: [], total: 0 }
    filter.legalEntityId = legalEntityId
  }
  if (input.search?.trim()) {
    const term = escapeRegex(input.search.trim())
    filter.$or = [{ code: { $regex: term, $options: 'i' } }, { name: { $regex: term, $options: 'i' } }]
  }
  const [items, total] = await Promise.all([
    AccountingLedger.find(filter).sort({ code: 1 }).skip(input.skip).limit(input.take).lean(),
    AccountingLedger.countDocuments(filter),
  ])
  return { items: (items as Lean[]).map(toLedger), total }
}

export async function updateLedger(
  id: string,
  patch: Partial<{
    name: string
    status: LedgerStatus
    consolidationEnabled: boolean
    branchDimensionEnabled: boolean
    updatedBy: string
  }>,
  expectedVersion?: number,
): Promise<AccountingLedgerRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const filter: Record<string, unknown> = { _id: objectId }
  if (expectedVersion !== undefined) filter.version = expectedVersion
  const $set: Record<string, unknown> = {}
  if (patch.name !== undefined) $set.name = patch.name
  if (patch.status !== undefined) $set.status = patch.status
  if (patch.consolidationEnabled !== undefined) $set.consolidationEnabled = patch.consolidationEnabled
  if (patch.branchDimensionEnabled !== undefined) $set.branchDimensionEnabled = patch.branchDimensionEnabled
  if (patch.updatedBy !== undefined) $set.updatedBy = oid(patch.updatedBy)
  const doc = await AccountingLedger.findOneAndUpdate(
    filter,
    { $set, $inc: { version: 1 } },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toLedger(doc as Lean) : null
}

export async function upsertBranchDimension(input: {
  organizationId: string
  ledgerId: string
  legalEntityId: string
  branchId: string
  isActive: boolean
  includeInConsolidation: boolean
  actorUserId: string
}): Promise<LedgerBranchDimensionRecord> {
  try {
    const doc = await LedgerBranchDimension.findOneAndUpdate(
      {
        ledgerId: oid(input.ledgerId),
        branchId: oid(input.branchId),
      },
      {
        $set: {
          organizationId: oid(input.organizationId),
          legalEntityId: oid(input.legalEntityId),
          isActive: input.isActive,
          includeInConsolidation: input.includeInConsolidation,
          updatedBy: oid(input.actorUserId),
        },
        $setOnInsert: {
          createdBy: oid(input.actorUserId),
        },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean()
    return toDimension(doc as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Branch dimension could not be saved.')
  }
}

export async function listBranchDimensions(ledgerId: string): Promise<LedgerBranchDimensionRecord[]> {
  const id = toObjectId(ledgerId)
  if (!id) return []
  const docs = await LedgerBranchDimension.find({ ledgerId: id }).sort({ createdAt: 1 }).lean()
  return (docs as Lean[]).map(toDimension)
}

export async function findActiveBranchDimension(
  organizationId: string,
  legalEntityId: string,
  branchId: string,
): Promise<LedgerBranchDimensionRecord | null> {
  const orgId = toObjectId(organizationId)
  const entityId = toObjectId(legalEntityId)
  const branchObjectId = toObjectId(branchId)
  if (!orgId || !entityId || !branchObjectId) return null
  const doc = await LedgerBranchDimension.findOne({
    organizationId: orgId,
    legalEntityId: entityId,
    branchId: branchObjectId,
    isActive: true,
  }).lean()
  return doc ? toDimension(doc as Lean) : null
}

/** Posted debit/credit totals by branch for one legal entity (reconciliation helper). */
export async function sumPostedTotalsByBranch(organizationId: string, legalEntityId: string) {
  const orgId = toObjectId(organizationId)
  const entityId = toObjectId(legalEntityId)
  if (!orgId || !entityId) return []
  const rows = await JournalEntry.aggregate<{
    _id: { toString(): string }
    totalDebit: string[]
    totalCredit: string[]
  }>([
    {
      $match: {
        organizationId: orgId,
        legalEntityId: entityId,
        status: JOURNAL_STATUSES.POSTED,
      },
    },
    {
      $group: {
        _id: '$branchId',
        totalDebit: { $push: '$totalDebit' },
        totalCredit: { $push: '$totalCredit' },
      },
    },
  ])

  return rows.map((row) => {
    const debit = (row.totalDebit ?? []).reduce((sum, value) => addMoney(sum, String(value)), '0.00')
    const credit = (row.totalCredit ?? []).reduce((sum, value) => addMoney(sum, String(value)), '0.00')
    return {
      branchId: sid(row._id),
      totalDebit: debit,
      totalCredit: credit,
    }
  })
}
