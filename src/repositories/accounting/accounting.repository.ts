import type { FilterQuery, SortOrder } from 'mongoose'
import {
  ACCOUNT_STATUSES,
  type AccountRole,
  type AccountStatus,
  type AccountType,
  type JournalStatus,
  type JournalType,
  type PeriodStatus,
} from '../../constants/accounting.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import {
  AccountBalance,
  AccountMapping,
  AccountingCounter,
  AccountingStatusEvent,
  FiscalPeriod,
  FiscalYear,
  GlAccount,
  JournalEntry,
  JournalLine,
} from '../../models/accounting.model.js'
import { addMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { escapeRegex, toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function oid(value?: string) {
  return value ? toObjectId(value) : undefined
}
function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

export async function allocateAccountingNumber(organizationId: string, name: 'journal'): Promise<string> {
  const orgId = toObjectId(organizationId)
  if (!orgId) throw new Error('Invalid organization')
  const prefixes = { journal: 'JE' } as const
  const doc = await AccountingCounter.findOneAndUpdate(
    { organizationId: orgId, name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  ).lean()
  const seq = Number((doc as { seq?: number } | null)?.seq ?? 1)
  return `${prefixes[name]}-${String(seq).padStart(6, '0')}`
}

export async function recordAccountingStatusEvent(input: {
  entityType: string
  entityId: string
  organizationId: string
  branchId?: string
  fromStatus?: string
  toStatus: string
  reason?: string
  actorUserId: string
}) {
  return AccountingStatusEvent.create({
    entityType: input.entityType,
    entityId: oid(input.entityId),
    organizationId: oid(input.organizationId),
    branchId: oid(input.branchId),
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
    reason: input.reason,
    actorUserId: oid(input.actorUserId),
  })
}

export async function listAccountingStatusEvents(entityType: string, entityId: string) {
  const id = toObjectId(entityId)
  if (!id) return []
  return AccountingStatusEvent.find({ entityType, entityId: id }).sort({ createdAt: 1 }).lean()
}

function toAccount(doc: Lean) {
  const status = (doc.status ? String(doc.status) : doc.isActive === false ? ACCOUNT_STATUSES.ARCHIVED : ACCOUNT_STATUSES.ACTIVE) as AccountStatus
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: doc.legalEntityId ? sid(doc.legalEntityId) : undefined,
    branchId: doc.branchId ? sid(doc.branchId) : undefined,
    code: String(doc.code),
    name: String(doc.name),
    accountType: doc.accountType as AccountType,
    normalBalance: String(doc.normalBalance),
    parentAccountId: doc.parentAccountId ? sid(doc.parentAccountId) : undefined,
    description: doc.description ? String(doc.description) : undefined,
    currency: doc.currency ? String(doc.currency) : undefined,
    isSystem: Boolean(doc.isSystem),
    systemRole: doc.systemRole ? String(doc.systemRole) : undefined,
    isPostable: doc.isPostable === undefined ? true : Boolean(doc.isPostable),
    status,
    isActive: status === ACCOUNT_STATUSES.ACTIVE && Boolean(doc.isActive !== false),
    openingBalance: doc.openingBalance ? String(doc.openingBalance) : '0.00',
    allowOpeningBalance: Boolean(doc.allowOpeningBalance),
    version: Number(doc.version ?? 1),
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: (doc.createdAt as Date) ?? new Date(0),
    updatedAt: (doc.updatedAt as Date) ?? (doc.createdAt as Date) ?? new Date(0),
  }
}
export type GlAccountRecord = ReturnType<typeof toAccount>

export async function insertAccount(
  input: Omit<
    GlAccountRecord,
    'id' | 'createdAt' | 'updatedAt' | 'version' | 'openingBalance' | 'allowOpeningBalance' | 'branchId'
  > & {
    version?: number
    openingBalance?: string
    allowOpeningBalance?: boolean
    branchId?: string
  },
) {
  try {
    const status = input.status ?? (input.isActive === false ? ACCOUNT_STATUSES.ARCHIVED : ACCOUNT_STATUSES.ACTIVE)
    const doc = await GlAccount.create({
      ...input,
      status,
      isActive: status === ACCOUNT_STATUSES.ACTIVE,
      isPostable: input.isPostable !== false,
      version: input.version ?? 1,
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      parentAccountId: oid(input.parentAccountId),
      openingBalance: input.openingBalance ?? '0.00',
      allowOpeningBalance: Boolean(input.allowOpeningBalance),
      createdBy: oid(input.createdBy),
      updatedBy: oid(input.updatedBy),
    })
    return toAccount(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Account could not be saved. The code may already exist.')
  }
}

export async function findAccountById(id: string): Promise<GlAccountRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await GlAccount.findById(objectId).lean()
  return doc ? toAccount(doc as Lean) : null
}

export async function findAccountByCode(organizationId: string, code: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await GlAccount.findOne({ organizationId: orgId, code: code.toUpperCase() }).lean()
  return doc ? toAccount(doc as Lean) : null
}

export async function findAccountByRole(organizationId: string, role: AccountRole) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await GlAccount.findOne({ organizationId: orgId, systemRole: role }).lean()
  return doc ? toAccount(doc as Lean) : null
}

export async function findAccountByNameAndType(
  organizationId: string,
  name: string,
  accountType: AccountType,
) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await GlAccount.findOne({
    organizationId: orgId,
    accountType,
    name: { $regex: `^${escapeRegex(name.trim())}$`, $options: 'i' },
  }).lean()
  return doc ? toAccount(doc as Lean) : null
}

export async function updateAccount(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = {
    ...patch,
    parentAccountId:
      patch.parentAccountId
        ? oid(String(patch.parentAccountId))
        : patch.parentAccountId === null
          ? null
          : undefined,
    updatedBy: patch.updatedBy ? oid(String(patch.updatedBy)) : undefined,
  }
  if (patch.status !== undefined) {
    $set.isActive = patch.status === ACCOUNT_STATUSES.ACTIVE
  } else if (patch.isActive !== undefined) {
    $set.status = patch.isActive ? ACCOUNT_STATUSES.ACTIVE : ACCOUNT_STATUSES.INACTIVE
  }
  if (patch.version !== undefined) {
    $set.version = Number(patch.version)
  } else {
    delete $set.version
  }
  const doc = await GlAccount.findByIdAndUpdate(
    objectId,
    {
      $set,
      ...(patch.version === undefined ? { $inc: { version: 1 } } : {}),
    },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toAccount(doc as Lean) : null
}

export async function countChildAccounts(parentAccountId: string): Promise<number> {
  const objectId = toObjectId(parentAccountId)
  if (!objectId) return 0
  return GlAccount.countDocuments({ parentAccountId: objectId })
}

export async function listChildAccountIds(organizationId: string): Promise<Map<string, number>> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return new Map()
  const rows = await GlAccount.aggregate<{ _id: { toString(): string }; count: number }>([
    { $match: { organizationId: orgId, parentAccountId: { $ne: null } } },
    { $group: { _id: '$parentAccountId', count: { $sum: 1 } } },
  ])
  return new Map(rows.map((row) => [row._id.toString(), row.count]))
}

export async function listAccounts(input: {
  organizationId: string
  skip: number
  take: number
  search?: string
  accountType?: AccountType
  isActive?: boolean
  sort?: 'code' | 'name' | 'accountType' | 'createdAt'
  order?: 'asc' | 'desc'
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.accountType) filter.accountType = input.accountType
  if (input.isActive !== undefined) filter.isActive = input.isActive
  if (input.search?.trim()) {
    const rx = new RegExp(escapeRegex(input.search.trim()), 'i')
    filter.$or = [{ code: rx }, { name: rx }]
  }
  const sortField = input.sort ?? 'code'
  const sort: Record<string, SortOrder> = { [sortField]: input.order === 'desc' ? -1 : 1 }
  const [items, total] = await Promise.all([
    GlAccount.find(filter).sort(sort).skip(input.skip).limit(input.take).lean(),
    GlAccount.countDocuments(filter),
  ])
  return { items: items.map((doc) => toAccount(doc as Lean)), total }
}

export async function listAllAccounts(organizationId: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const items = await GlAccount.find({ organizationId: orgId }).sort({ code: 1 }).lean()
  return items.map((doc) => toAccount(doc as Lean))
}

function toFiscalYear(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    name: String(doc.name),
    startDate: doc.startDate as Date,
    endDate: doc.endDate as Date,
    status: doc.status as PeriodStatus,
    createdBy: sid(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type FiscalYearRecord = ReturnType<typeof toFiscalYear>

export async function insertFiscalYear(input: Omit<FiscalYearRecord, 'id' | 'createdAt' | 'updatedAt'>) {
  const doc = await FiscalYear.create({
    ...input,
    organizationId: oid(input.organizationId),
    legalEntityId: oid(input.legalEntityId),
    createdBy: oid(input.createdBy),
  })
  return toFiscalYear(doc.toObject() as Lean)
}

export async function findFiscalYearById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FiscalYear.findById(objectId).lean()
  return doc ? toFiscalYear(doc as Lean) : null
}

export async function listFiscalYears(organizationId: string, legalEntityId?: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (legalEntityId) filter.legalEntityId = toObjectId(legalEntityId)
  const items = await FiscalYear.find(filter).sort({ startDate: -1 }).lean()
  return items.map((doc) => toFiscalYear(doc as Lean))
}

function toFiscalPeriod(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    fiscalYearId: sid(doc.fiscalYearId),
    name: String(doc.name),
    periodNumber: Number(doc.periodNumber),
    startDate: doc.startDate as Date,
    endDate: doc.endDate as Date,
    status: doc.status as PeriodStatus,
    closedAt: doc.closedAt as Date | undefined,
    closedBy: doc.closedBy ? sid(doc.closedBy) : undefined,
    closeReason: doc.closeReason ? String(doc.closeReason) : undefined,
    reopenedAt: doc.reopenedAt as Date | undefined,
    reopenedBy: doc.reopenedBy ? sid(doc.reopenedBy) : undefined,
    reopenReason: doc.reopenReason ? String(doc.reopenReason) : undefined,
    createdBy: sid(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type FiscalPeriodRecord = ReturnType<typeof toFiscalPeriod>

export async function insertFiscalPeriod(input: Omit<FiscalPeriodRecord, 'id' | 'createdAt' | 'updatedAt' | 'closedAt' | 'closedBy' | 'closeReason' | 'reopenedAt' | 'reopenedBy' | 'reopenReason'>) {
  const doc = await FiscalPeriod.create({
    ...input,
    organizationId: oid(input.organizationId),
    legalEntityId: oid(input.legalEntityId),
    fiscalYearId: oid(input.fiscalYearId),
    createdBy: oid(input.createdBy),
  })
  return toFiscalPeriod(doc.toObject() as Lean)
}

export async function findFiscalPeriodById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FiscalPeriod.findById(objectId).lean()
  return doc ? toFiscalPeriod(doc as Lean) : null
}

export async function findOpenPeriodCovering(organizationId: string, legalEntityId: string, accountingDate: Date) {
  const orgId = toObjectId(organizationId)
  const leId = toObjectId(legalEntityId)
  if (!orgId || !leId) return null
  const doc = await FiscalPeriod.findOne({
    organizationId: orgId,
    legalEntityId: leId,
    status: 'OPEN',
    startDate: { $lte: accountingDate },
    endDate: { $gte: accountingDate },
  }).lean()
  return doc ? toFiscalPeriod(doc as Lean) : null
}

export async function transitionFiscalPeriod(
  id: string,
  from: PeriodStatus,
  to: PeriodStatus,
  meta: Record<string, unknown> = {},
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FiscalPeriod.findOneAndUpdate(
    { _id: objectId, status: from },
    { $set: { status: to, ...meta } },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toFiscalPeriod(doc as Lean) : null
}

export async function listFiscalPeriods(organizationId: string, legalEntityId?: string, fiscalYearId?: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (legalEntityId) filter.legalEntityId = toObjectId(legalEntityId)
  if (fiscalYearId) filter.fiscalYearId = toObjectId(fiscalYearId)
  const items = await FiscalPeriod.find(filter).sort({ startDate: 1 }).lean()
  return items.map((doc) => toFiscalPeriod(doc as Lean))
}

function toJournal(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    journalNumber: doc.journalNumber ? String(doc.journalNumber) : undefined,
    journalType: doc.journalType as JournalType,
    accountingDate: doc.accountingDate as Date,
    postingDate: doc.postingDate as Date | undefined,
    description: String(doc.description),
    reference: doc.reference ? String(doc.reference) : undefined,
    sourceModule: String(doc.sourceModule),
    sourceType: doc.sourceType ? String(doc.sourceType) : undefined,
    sourceId: doc.sourceId ? sid(doc.sourceId) : undefined,
    sourceIdempotencyKey: doc.sourceIdempotencyKey ? String(doc.sourceIdempotencyKey) : undefined,
    customerId: doc.customerId ? sid(doc.customerId) : undefined,
    fiscalPeriodId: doc.fiscalPeriodId ? sid(doc.fiscalPeriodId) : undefined,
    status: doc.status as JournalStatus,
    currency: String(doc.currency),
    totalDebit: String(doc.totalDebit),
    totalCredit: String(doc.totalCredit),
    postedAt: doc.postedAt as Date | undefined,
    postedBy: doc.postedBy ? sid(doc.postedBy) : undefined,
    reversedJournalId: doc.reversedJournalId ? sid(doc.reversedJournalId) : undefined,
    reversalOfJournalId: doc.reversalOfJournalId ? sid(doc.reversalOfJournalId) : undefined,
    reversalReason: doc.reversalReason ? String(doc.reversalReason) : undefined,
    cancelledReason: doc.cancelledReason ? String(doc.cancelledReason) : undefined,
    requiresApproval: Boolean(doc.requiresApproval),
    approvalId: doc.approvalId ? sid(doc.approvalId) : undefined,
    approvedAt: doc.approvedAt as Date | undefined,
    approvedBy: doc.approvedBy ? sid(doc.approvedBy) : undefined,
    rejectionReason: doc.rejectionReason ? String(doc.rejectionReason) : undefined,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type JournalRecord = ReturnType<typeof toJournal>

function toJournalLine(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    journalId: sid(doc.journalId),
    lineNumber: Number(doc.lineNumber),
    accountId: sid(doc.accountId),
    accountCode: String(doc.accountCode),
    accountName: String(doc.accountName),
    debit: String(doc.debit),
    credit: String(doc.credit),
    description: doc.description ? String(doc.description) : undefined,
    branchId: doc.branchId ? sid(doc.branchId) : undefined,
    customerId: doc.customerId ? sid(doc.customerId) : undefined,
    vendorId: doc.vendorId ? sid(doc.vendorId) : undefined,
    vehicleId: doc.vehicleId ? sid(doc.vehicleId) : undefined,
    contractId: doc.contractId ? sid(doc.contractId) : undefined,
    invoiceId: doc.invoiceId ? sid(doc.invoiceId) : undefined,
    paymentId: doc.paymentId ? sid(doc.paymentId) : undefined,
    reference: doc.reference ? String(doc.reference) : undefined,
  }
}
export type JournalLineRecord = ReturnType<typeof toJournalLine>

export async function insertJournal(input: Omit<JournalRecord, 'id' | 'createdAt' | 'updatedAt' | 'journalNumber'> & { journalNumber?: string }) {
  try {
    const doc = await JournalEntry.create({
      ...input,
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      sourceId: oid(input.sourceId),
      customerId: oid(input.customerId),
      fiscalPeriodId: oid(input.fiscalPeriodId),
      createdBy: oid(input.createdBy),
      updatedBy: oid(input.updatedBy),
    })
    return toJournal(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Journal could not be saved. A duplicate source key may exist.')
  }
}

export async function findJournalById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await JournalEntry.findById(objectId).lean()
  return doc ? toJournal(doc as Lean) : null
}

export async function findJournalBySourceKey(organizationId: string, sourceIdempotencyKey: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await JournalEntry.findOne({ organizationId: orgId, sourceIdempotencyKey }).lean()
  return doc ? toJournal(doc as Lean) : null
}

export async function listJournalsBySourceId(organizationId: string, sourceId: string) {
  const orgId = toObjectId(organizationId)
  const id = toObjectId(sourceId)
  if (!orgId || !id) return []
  const docs = await JournalEntry.find({ organizationId: orgId, sourceId: id }).lean()
  return docs.map((doc) => toJournal(doc as Lean))
}

/** Undo posted balances and hard-remove a journal created by a failed contract submit. */
export async function purgeOperationalJournal(journalId: string, organizationId: string) {
  const id = toObjectId(journalId)
  const orgId = toObjectId(organizationId)
  if (!id || !orgId) return
  const journal = await findJournalById(journalId)
  if (!journal || journal.organizationId !== organizationId) return
  if (journal.status === 'POSTED' && journal.fiscalPeriodId) {
    const lines = await listJournalLines(journal.id)
    await reversePeriodBalanceDeltas(
      journal.organizationId,
      journal.legalEntityId,
      journal.fiscalPeriodId,
      journal.branchId,
      lines.map((line) => ({ accountId: line.accountId, debit: line.debit, credit: line.credit })),
    )
  }
  await JournalLine.deleteMany({ journalId: id })
  await AccountingStatusEvent.deleteMany({ entityType: 'journal', entityId: id })
  await JournalEntry.deleteOne({ _id: id, organizationId: orgId })
}

export async function replaceJournalLines(
  journalId: string,
  organizationId: string,
  lines: Array<{
    lineNumber: number
    accountId: string
    accountCode: string
    accountName: string
    debit: string
    credit: string
    description?: string
    branchId?: string
    customerId?: string
    vendorId?: string
    vehicleId?: string
    contractId?: string
    invoiceId?: string
    paymentId?: string
    reference?: string
  }>,
) {
  const jid = toObjectId(journalId)
  const orgId = toObjectId(organizationId)
  if (!jid || !orgId) return []
  await JournalLine.deleteMany({ journalId: jid })
  if (lines.length === 0) return []
  const docs = await JournalLine.insertMany(
    lines.map((line) => ({
      organizationId: orgId,
      journalId: jid,
      lineNumber: line.lineNumber,
      accountId: oid(line.accountId),
      accountCode: line.accountCode,
      accountName: line.accountName,
      debit: normalizeMoney(line.debit),
      credit: normalizeMoney(line.credit),
      description: line.description,
      branchId: oid(line.branchId),
      customerId: oid(line.customerId),
      vendorId: oid(line.vendorId),
      vehicleId: oid(line.vehicleId),
      contractId: oid(line.contractId),
      invoiceId: oid(line.invoiceId),
      paymentId: oid(line.paymentId),
      reference: line.reference,
    })),
  )
  return docs.map((doc) => toJournalLine(doc.toObject() as Lean))
}

export async function listJournalLines(journalId: string) {
  const id = toObjectId(journalId)
  if (!id) return []
  const docs = await JournalLine.find({ journalId: id }).sort({ lineNumber: 1 }).lean()
  return docs.map((doc) => toJournalLine(doc as Lean))
}

export async function updateJournalDraft(id: string, patch: Record<string, unknown>) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await JournalEntry.findOneAndUpdate(
    { _id: objectId, status: 'DRAFT' },
    { $set: { ...patch, updatedBy: patch.updatedBy ? oid(String(patch.updatedBy)) : undefined } },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toJournal(doc as Lean) : null
}

export async function transitionJournal(
  id: string,
  from: JournalStatus,
  to: JournalStatus,
  meta: Record<string, unknown> = {},
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const set: Record<string, unknown> = { status: to, ...meta }
  if (meta.postedBy) set.postedBy = oid(String(meta.postedBy))
  if (meta.approvedBy) set.approvedBy = oid(String(meta.approvedBy))
  if (meta.approvalId) set.approvalId = oid(String(meta.approvalId))
  if (meta.updatedBy) set.updatedBy = oid(String(meta.updatedBy))
  if (meta.reversedJournalId) set.reversedJournalId = oid(String(meta.reversedJournalId))
  if (meta.reversalOfJournalId) set.reversalOfJournalId = oid(String(meta.reversalOfJournalId))
  if (meta.fiscalPeriodId) set.fiscalPeriodId = oid(String(meta.fiscalPeriodId))
  const doc = await JournalEntry.findOneAndUpdate(
    { _id: objectId, status: from },
    { $set: set },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toJournal(doc as Lean) : null
}

export async function listJournals(input: {
  organizationId: string
  branchIds?: string[]
  legalEntityIds?: string[]
  skip: number
  take: number
  search?: string
  status?: JournalStatus
  journalType?: JournalType
  branchId?: string
  legalEntityId?: string
  sourceModule?: string
  accountingFrom?: Date
  accountingTo?: Date
  sort?: 'journalNumber' | 'accountingDate' | 'createdAt' | 'status'
  order?: 'asc' | 'desc'
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.branchId) filter.branchId = toObjectId(input.branchId)
  else if (input.branchIds?.length) filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  else if (input.legalEntityIds?.length) {
    filter.legalEntityId = { $in: input.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.status) filter.status = input.status
  if (input.journalType) filter.journalType = input.journalType
  if (input.sourceModule) filter.sourceModule = input.sourceModule.toUpperCase()
  if (input.accountingFrom || input.accountingTo) {
    filter.accountingDate = {}
    if (input.accountingFrom) (filter.accountingDate as Record<string, Date>).$gte = input.accountingFrom
    if (input.accountingTo) (filter.accountingDate as Record<string, Date>).$lte = input.accountingTo
  }
  if (input.search?.trim()) {
    const rx = new RegExp(escapeRegex(input.search.trim()), 'i')
    filter.$or = [{ journalNumber: rx }, { description: rx }, { reference: rx }, { sourceId: rx }]
  }
  const sortField = input.sort ?? 'createdAt'
  const sort: Record<string, SortOrder> = { [sortField]: input.order === 'asc' ? 1 : -1 }
  const [items, total] = await Promise.all([
    JournalEntry.find(filter).sort(sort).skip(input.skip).limit(input.take).lean(),
    JournalEntry.countDocuments(filter),
  ])
  return { items: items.map((doc) => toJournal(doc as Lean)), total }
}

async function reversePeriodBalanceDeltas(
  organizationId: string,
  legalEntityId: string,
  fiscalPeriodId: string,
  branchId: string,
  lines: Array<{ accountId: string; debit: string; credit: string }>,
) {
  for (const line of lines) {
    const filter = {
      organizationId: oid(organizationId),
      legalEntityId: oid(legalEntityId),
      fiscalPeriodId: oid(fiscalPeriodId),
      accountId: oid(line.accountId),
      branchId: oid(branchId),
    }
    const existing = await AccountBalance.findOne(filter).lean()
    if (!existing) continue
    await AccountBalance.updateOne(filter, {
      $set: {
        periodDebit: subtractMoney(String(existing.periodDebit), normalizeMoney(line.debit), true),
        periodCredit: subtractMoney(String(existing.periodCredit), normalizeMoney(line.credit), true),
      },
    })
  }
}

export async function applyPeriodBalanceDeltas(
  organizationId: string,
  legalEntityId: string,
  fiscalPeriodId: string,
  branchId: string,
  lines: Array<{ accountId: string; debit: string; credit: string }>,
) {
  for (const line of lines) {
    const filter = {
      organizationId: oid(organizationId),
      legalEntityId: oid(legalEntityId),
      fiscalPeriodId: oid(fiscalPeriodId),
      accountId: oid(line.accountId),
      branchId: oid(branchId),
    }
    const existing = await AccountBalance.findOne(filter).lean()
    if (!existing) {
      await AccountBalance.create({
        ...filter,
        periodDebit: normalizeMoney(line.debit),
        periodCredit: normalizeMoney(line.credit),
      })
    } else {
      await AccountBalance.updateOne(filter, {
        $set: {
          periodDebit: addMoney(String(existing.periodDebit), normalizeMoney(line.debit)),
          periodCredit: addMoney(String(existing.periodCredit), normalizeMoney(line.credit)),
        },
      })
    }
  }
}

/** Period balances for one account across many periods (D041 opening balance carry-forward). */
export async function listAccountBalancesAcrossPeriods(
  organizationId: string,
  accountId: string,
  fiscalPeriodIds: string[],
) {
  const orgId = toObjectId(organizationId)
  const accId = toObjectId(accountId)
  const periodIds = fiscalPeriodIds.map((id) => toObjectId(id)).filter(Boolean)
  if (!orgId || !accId || periodIds.length === 0) return []
  const docs = await AccountBalance.find({
    organizationId: orgId,
    accountId: accId,
    fiscalPeriodId: { $in: periodIds },
  }).lean()
  return docs.map((doc) => ({
    accountId: sid(doc.accountId),
    fiscalPeriodId: sid(doc.fiscalPeriodId),
    periodDebit: String(doc.periodDebit),
    periodCredit: String(doc.periodCredit),
  }))
}

export async function listPeriodBalances(organizationId: string, fiscalPeriodId: string, legalEntityId?: string) {
  const orgId = toObjectId(organizationId)
  const periodId = toObjectId(fiscalPeriodId)
  if (!orgId || !periodId) return []
  const filter: FilterQuery<unknown> = { organizationId: orgId, fiscalPeriodId: periodId }
  if (legalEntityId) filter.legalEntityId = toObjectId(legalEntityId)
  return AccountBalance.find(filter).lean()
}

export async function listLedgerLines(input: {
  organizationId: string
  accountId: string
  from?: Date
  to?: Date
  branchId?: string
  legalEntityId?: string
  customerId?: string
  vendorId?: string
  sourceType?: string
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  const accountId = toObjectId(input.accountId)
  if (!orgId || !accountId) return { items: [], total: 0 }

  const journalFilter: FilterQuery<unknown> = {
    organizationId: orgId,
    status: { $in: ['POSTED', 'REVERSED'] },
  }
  if (input.branchId) journalFilter.branchId = toObjectId(input.branchId)
  if (input.legalEntityId) journalFilter.legalEntityId = toObjectId(input.legalEntityId)
  if (input.sourceType) journalFilter.sourceType = String(input.sourceType).toUpperCase()
  if (input.from || input.to) {
    journalFilter.accountingDate = {}
    if (input.from) (journalFilter.accountingDate as Record<string, Date>).$gte = input.from
    if (input.to) (journalFilter.accountingDate as Record<string, Date>).$lte = input.to
  }
  const journals = await JournalEntry.find(journalFilter).select({ _id: 1, accountingDate: 1, journalNumber: 1, description: 1, reference: 1, status: 1 }).lean()
  const journalIds = journals.map((j) => j._id)
  if (journalIds.length === 0) return { items: [], total: 0 }

  const lineFilter: FilterQuery<unknown> = {
    organizationId: orgId,
    accountId,
    journalId: { $in: journalIds },
  }
  if (input.customerId) lineFilter.customerId = toObjectId(input.customerId)
  if (input.vendorId) lineFilter.vendorId = toObjectId(input.vendorId)

  const [lines, total] = await Promise.all([
    JournalLine.find(lineFilter).sort({ createdAt: 1 }).skip(input.skip).limit(input.take).lean(),
    JournalLine.countDocuments(lineFilter),
  ])
  const journalMap = new Map(journals.map((j) => [String(j._id), j]))
  return {
    items: lines.map((line) => {
      const journal = journalMap.get(sid(line.journalId))
      return {
        ...toJournalLine(line as Lean),
        accountingDate: journal?.accountingDate as Date | undefined,
        journalNumber: journal?.journalNumber ? String(journal.journalNumber) : undefined,
        journalDescription: journal?.description ? String(journal.description) : undefined,
        journalReference: journal?.reference ? String(journal.reference) : undefined,
        journalStatus: journal?.status ? String(journal.status) : undefined,
      }
    }),
    total,
  }
}

function toAccountMapping(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    role: String(doc.role) as AccountRole,
    accountId: sid(doc.accountId),
    effectiveFrom: doc.effectiveFrom as Date,
    effectiveTo: doc.effectiveTo ? (doc.effectiveTo as Date) : undefined,
    version: Number(doc.version ?? 1),
    updatedBy: sid(doc.updatedBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type AccountMappingRecord = ReturnType<typeof toAccountMapping>

/**
 * D002 effective mapping: close the open mapping (if any) and open a new version.
 * Idempotent when the open mapping already points at the same account.
 */
export async function upsertAccountMapping(input: {
  organizationId: string
  legalEntityId: string
  role: AccountRole
  accountId: string
  updatedBy: string
  effectiveFrom?: Date
}): Promise<AccountMappingRecord> {
  const orgId = oid(input.organizationId)
  const leId = oid(input.legalEntityId)
  const accountId = oid(input.accountId)
  const actorId = oid(input.updatedBy)
  if (!orgId || !leId || !accountId || !actorId) {
    throw new Error('Invalid account mapping identifiers.')
  }

  const effectiveFrom = input.effectiveFrom ?? new Date()
  const open = await AccountMapping.findOne({
    organizationId: orgId,
    legalEntityId: leId,
    role: input.role,
    effectiveTo: null,
  }).lean()

  if (open && sid((open as Lean).accountId) === input.accountId) {
    return toAccountMapping(open as Lean)
  }

  if (open) {
    const openFrom = (open as Lean).effectiveFrom as Date
    const closeAt =
      effectiveFrom.getTime() <= openFrom.getTime()
        ? new Date(openFrom.getTime() + 1)
        : effectiveFrom
    await AccountMapping.updateOne(
      { _id: (open as Lean)._id },
      {
        $set: {
          effectiveTo: closeAt,
          updatedBy: actorId,
        },
        $inc: { version: 1 },
      },
    )
  }

  try {
    const doc = await AccountMapping.create({
      organizationId: orgId,
      legalEntityId: leId,
      role: input.role,
      accountId,
      effectiveFrom,
      effectiveTo: null,
      version: open ? Number((open as Lean).version ?? 1) + 1 : 1,
      updatedBy: actorId,
    })
    return toAccountMapping(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Account mapping could not be saved.')
  }
}

export async function listAccountMappings(
  organizationId: string,
  legalEntityId: string,
  options?: { asOf?: Date; includeHistory?: boolean },
): Promise<AccountMappingRecord[]> {
  const orgId = toObjectId(organizationId)
  const leId = toObjectId(legalEntityId)
  if (!orgId || !leId) return []
  const asOf = options?.asOf ?? new Date()
  const filter: FilterQuery<unknown> = { organizationId: orgId, legalEntityId: leId }
  if (!options?.includeHistory) {
    filter.$and = [
      {
        $or: [
          { effectiveFrom: { $exists: false } },
          { effectiveFrom: null },
          { effectiveFrom: { $lte: asOf } },
        ],
      },
      {
        $or: [{ effectiveTo: null }, { effectiveTo: { $exists: false } }, { effectiveTo: { $gt: asOf } }],
      },
    ]
  }
  const docs = await AccountMapping.find(filter).sort({ role: 1, effectiveFrom: -1 }).lean()
  return docs.map((doc) =>
    toAccountMapping({
      ...(doc as Lean),
      effectiveFrom: (doc as Lean).effectiveFrom ?? (doc as Lean).createdAt ?? asOf,
    } as Lean),
  )
}

export async function findMappedAccountId(
  organizationId: string,
  legalEntityId: string,
  role: AccountRole,
  asOf: Date = new Date(),
) {
  const orgId = toObjectId(organizationId)
  const leId = toObjectId(legalEntityId)
  if (!orgId || !leId) return null
  const mapping = await AccountMapping.findOne({
    organizationId: orgId,
    legalEntityId: leId,
    role,
    effectiveFrom: { $lte: asOf },
    $or: [{ effectiveTo: null }, { effectiveTo: { $gt: asOf } }],
  })
    .sort({ effectiveFrom: -1 })
    .lean()
  if (mapping?.accountId) return sid(mapping.accountId)
  // Legacy rows created before effective dating may lack effectiveFrom.
  const legacy = await AccountMapping.findOne({
    organizationId: orgId,
    legalEntityId: leId,
    role,
    effectiveFrom: { $exists: false },
  }).lean()
  if (legacy?.accountId) return sid(legacy.accountId)
  const byRole = await findAccountByRole(organizationId, role)
  return byRole?.id ?? null
}

export async function listPostedJournals(organizationId: string, legalEntityId?: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const filter: FilterQuery<unknown> = { organizationId: orgId, status: 'POSTED' }
  if (legalEntityId) filter.legalEntityId = toObjectId(legalEntityId)
  const docs = await JournalEntry.find(filter).lean()
  return docs.map((doc) => toJournal(doc as Lean))
}

export async function listJournalLinesByJournalIds(journalIds: string[]) {
  const ids = journalIds.map((id) => toObjectId(id)).filter(Boolean)
  if (ids.length === 0) return []
  const docs = await JournalLine.find({ journalId: { $in: ids } }).lean()
  return docs.map((doc) => toJournalLine(doc as Lean))
}
