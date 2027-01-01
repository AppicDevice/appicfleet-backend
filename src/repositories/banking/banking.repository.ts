import type { FilterQuery, SortOrder } from 'mongoose'
import {
  BANK_ACCOUNT_STATUSES,
  BANK_CHEQUE_STATUSES,
  BANK_LINE_MATCH_STATUSES,
  BANK_STATEMENT_STATUSES,
  BANK_TRANSFER_STATUSES,
  type BankAccountStatus,
  type BankChequeStatus,
  type BankLineMatchStatus,
  type BankMatchTargetType,
  type BankStatementStatus,
  type BankTransferStatus,
} from '../../constants/banking.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import {
  BankAccount,
  BankCheque,
  BankMatch,
  BankStatement,
  BankStatementLine,
  BankTransfer,
} from '../../models/banking.model.js'
import { escapeRegex, toObjectId } from '../object-id.js'

type LeanDoc = Record<string, unknown> & { _id: { toString(): string } }

function sid(value: unknown): string | undefined {
  if (value == null) return undefined
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null && 'toString' in value) {
    return (value as { toString(): string }).toString()
  }
  return undefined
}

function oid(value: string | undefined) {
  return value ? toObjectId(value) : undefined
}

export type BankAccountRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  name: string
  accountNumber: string
  bankName: string
  currency: string
  glAccountId: string
  iban?: string
  swiftCode?: string
  openingBalance: string
  status: BankAccountStatus
  notes?: string
  createdAt: Date
  updatedAt: Date
}

export type BankStatementRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  bankAccountId: string
  statementDate: Date
  periodStart: Date
  periodEnd: Date
  openingBalance: string
  closingBalance: string
  currency: string
  status: BankStatementStatus
  externalReference?: string
  lineCount: number
  matchedCount: number
  createdAt: Date
}

export type BankStatementLineRecord = {
  id: string
  organizationId: string
  statementId: string
  bankAccountId: string
  lineDate: Date
  description: string
  amount: string
  reference?: string
  counterparty?: string
  bankTransactionId?: string
  matchStatus: BankLineMatchStatus
  ignoreReason?: string
  unmatchedBucket?: string
  sortOrder: number
}

export type BankTransferRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  transferNumber: string
  fromBankAccountId: string
  toBankAccountId: string
  amount: string
  currency: string
  transferDate: Date
  description?: string
  status: BankTransferStatus
  createsRevenue: boolean
  journalId?: string
  sourceIdempotencyKey?: string
  createdAt: Date
}

export type BankChequeRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  bankAccountId: string
  chequeNumber: string
  payee: string
  amount: string
  currency: string
  issueDate: Date
  clearDate?: Date
  status: BankChequeStatus
  memo?: string
  createdAt: Date
}

function toAccount(doc: LeanDoc): BankAccountRecord {
  return {
    id: String(doc._id),
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: String(doc.branchId),
    name: String(doc.name),
    accountNumber: String(doc.accountNumber),
    bankName: String(doc.bankName),
    currency: String(doc.currency),
    glAccountId: String(doc.glAccountId),
    iban: doc.iban ? String(doc.iban) : undefined,
    swiftCode: doc.swiftCode ? String(doc.swiftCode) : undefined,
    openingBalance: String(doc.openingBalance),
    status: String(doc.status) as BankAccountStatus,
    notes: doc.notes ? String(doc.notes) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toStatement(doc: LeanDoc): BankStatementRecord {
  return {
    id: String(doc._id),
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: String(doc.branchId),
    bankAccountId: String(doc.bankAccountId),
    statementDate: doc.statementDate as Date,
    periodStart: doc.periodStart as Date,
    periodEnd: doc.periodEnd as Date,
    openingBalance: String(doc.openingBalance),
    closingBalance: String(doc.closingBalance),
    currency: String(doc.currency),
    status: String(doc.status) as BankStatementStatus,
    externalReference: doc.externalReference ? String(doc.externalReference) : undefined,
    lineCount: Number(doc.lineCount ?? 0),
    matchedCount: Number(doc.matchedCount ?? 0),
    createdAt: doc.createdAt as Date,
  }
}

function toLine(doc: LeanDoc): BankStatementLineRecord {
  return {
    id: String(doc._id),
    organizationId: String(doc.organizationId),
    statementId: String(doc.statementId),
    bankAccountId: String(doc.bankAccountId),
    lineDate: doc.lineDate as Date,
    description: String(doc.description),
    amount: String(doc.amount),
    reference: doc.reference ? String(doc.reference) : undefined,
    counterparty: doc.counterparty ? String(doc.counterparty) : undefined,
    bankTransactionId: doc.bankTransactionId ? String(doc.bankTransactionId) : undefined,
    matchStatus: String(doc.matchStatus) as BankLineMatchStatus,
    ignoreReason: doc.ignoreReason ? String(doc.ignoreReason) : undefined,
    unmatchedBucket: doc.unmatchedBucket ? String(doc.unmatchedBucket) : undefined,
    sortOrder: Number(doc.sortOrder ?? 0),
  }
}

function toTransfer(doc: LeanDoc): BankTransferRecord {
  return {
    id: String(doc._id),
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: String(doc.branchId),
    transferNumber: String(doc.transferNumber),
    fromBankAccountId: String(doc.fromBankAccountId),
    toBankAccountId: String(doc.toBankAccountId),
    amount: String(doc.amount),
    currency: String(doc.currency),
    transferDate: doc.transferDate as Date,
    description: doc.description ? String(doc.description) : undefined,
    status: String(doc.status) as BankTransferStatus,
    createsRevenue: Boolean(doc.createsRevenue),
    journalId: sid(doc.journalId),
    sourceIdempotencyKey: doc.sourceIdempotencyKey ? String(doc.sourceIdempotencyKey) : undefined,
    createdAt: doc.createdAt as Date,
  }
}

function toCheque(doc: LeanDoc): BankChequeRecord {
  return {
    id: String(doc._id),
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: String(doc.branchId),
    bankAccountId: String(doc.bankAccountId),
    chequeNumber: String(doc.chequeNumber),
    payee: String(doc.payee),
    amount: String(doc.amount),
    currency: String(doc.currency),
    issueDate: doc.issueDate as Date,
    clearDate: doc.clearDate ? (doc.clearDate as Date) : undefined,
    status: String(doc.status) as BankChequeStatus,
    memo: doc.memo ? String(doc.memo) : undefined,
    createdAt: doc.createdAt as Date,
  }
}

export async function findBankAccountById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await BankAccount.findById(objectId).lean()
  return doc ? toAccount(doc as LeanDoc) : null
}

export async function findBankAccountByNumber(organizationId: string, accountNumber: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await BankAccount.findOne({ organizationId: orgId, accountNumber }).lean()
  return doc ? toAccount(doc as LeanDoc) : null
}

export async function listActiveBankAccountsForLegalEntity(organizationId: string, legalEntityId: string) {
  const orgId = toObjectId(organizationId)
  const leId = toObjectId(legalEntityId)
  if (!orgId || !leId) return []
  const items = await BankAccount.find({
    organizationId: orgId,
    legalEntityId: leId,
    status: BANK_ACCOUNT_STATUSES.ACTIVE,
  })
    .sort({ createdAt: 1 })
    .lean()
  return items.map((doc) => toAccount(doc as LeanDoc))
}

export async function listBankAccounts(input: {
  organizationId: string
  branchIds?: string[]
  legalEntityIds?: string[]
  skip: number
  take: number
  search?: string
  status?: BankAccountStatus
  legalEntityId?: string
  branchId?: string
}): Promise<{ items: BankAccountRecord[]; total: number }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.branchIds) filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  if (input.legalEntityIds) {
    filter.legalEntityId = { $in: input.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.branchId) filter.branchId = oid(input.branchId)
  if (input.legalEntityId) filter.legalEntityId = oid(input.legalEntityId)
  if (input.status) filter.status = input.status
  if (input.search) {
    const pattern = { $regex: escapeRegex(input.search), $options: 'i' }
    filter.$or = [{ name: pattern }, { accountNumber: pattern }, { bankName: pattern }, { iban: pattern }]
  }
  const [items, total] = await Promise.all([
    BankAccount.find(filter).sort({ createdAt: -1 as SortOrder }).skip(input.skip).limit(input.take).lean(),
    BankAccount.countDocuments(filter),
  ])
  return { items: items.map((doc) => toAccount(doc as LeanDoc)), total }
}

export async function countBankAccountStats(input: {
  organizationId: string
  branchIds?: string[]
  legalEntityIds?: string[]
}) {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { total: 0, active: 0, inactive: 0, closed: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.branchIds) filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  if (input.legalEntityIds) {
    filter.legalEntityId = { $in: input.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  const [total, active, inactive, closed] = await Promise.all([
    BankAccount.countDocuments(filter),
    BankAccount.countDocuments({ ...filter, status: BANK_ACCOUNT_STATUSES.ACTIVE }),
    BankAccount.countDocuments({ ...filter, status: BANK_ACCOUNT_STATUSES.INACTIVE }),
    BankAccount.countDocuments({ ...filter, status: BANK_ACCOUNT_STATUSES.CLOSED }),
  ])
  return { total, active, inactive, closed }
}

export async function insertBankAccount(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  name: string
  accountNumber: string
  bankName: string
  currency: string
  glAccountId: string
  iban?: string
  swiftCode?: string
  openingBalance: string
  notes?: string
  createdBy: string
}) {
  try {
    const doc = await BankAccount.create({
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      name: input.name,
      accountNumber: input.accountNumber,
      bankName: input.bankName,
      currency: input.currency.toUpperCase(),
      glAccountId: oid(input.glAccountId),
      iban: input.iban,
      swiftCode: input.swiftCode,
      openingBalance: input.openingBalance,
      status: BANK_ACCOUNT_STATUSES.ACTIVE,
      notes: input.notes,
      createdBy: oid(input.createdBy),
    })
    return toAccount(doc.toObject() as LeanDoc)
  } catch (error) {
    rethrowDatabaseError(error)
  }
}

export async function updateBankAccount(
  id: string,
  patch: Partial<{
    name: string
    bankName: string
    iban: string | null
    swiftCode: string | null
    notes: string | null
    status: BankAccountStatus
    updatedBy: string
  }>,
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = {}
  if (patch.name !== undefined) $set.name = patch.name
  if (patch.bankName !== undefined) $set.bankName = patch.bankName
  if (patch.iban !== undefined) $set.iban = patch.iban
  if (patch.swiftCode !== undefined) $set.swiftCode = patch.swiftCode
  if (patch.notes !== undefined) $set.notes = patch.notes
  if (patch.status !== undefined) $set.status = patch.status
  if (patch.updatedBy) $set.updatedBy = oid(patch.updatedBy)
  const doc = await BankAccount.findByIdAndUpdate(objectId, { $set }, { returnDocument: 'after' }).lean()
  return doc ? toAccount(doc as LeanDoc) : null
}

export async function findBankStatementById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await BankStatement.findById(objectId).lean()
  return doc ? toStatement(doc as LeanDoc) : null
}

export async function listBankStatements(input: {
  organizationId: string
  branchIds?: string[]
  skip: number
  take: number
  bankAccountId?: string
  status?: BankStatementStatus
}) {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [] as BankStatementRecord[], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.branchIds) filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  if (input.bankAccountId) filter.bankAccountId = oid(input.bankAccountId)
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    BankStatement.find(filter).sort({ statementDate: -1 }).skip(input.skip).limit(input.take).lean(),
    BankStatement.countDocuments(filter),
  ])
  return { items: items.map((doc) => toStatement(doc as LeanDoc)), total }
}

export async function insertBankStatement(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  bankAccountId: string
  statementDate: Date
  periodStart: Date
  periodEnd: Date
  openingBalance: string
  closingBalance: string
  currency: string
  externalReference?: string
  createdBy: string
  lines: Array<{
    lineDate: Date
    description: string
    amount: string
    reference?: string
    counterparty?: string
    bankTransactionId?: string
  }>
}) {
  try {
    const statement = await BankStatement.create({
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      bankAccountId: oid(input.bankAccountId),
      statementDate: input.statementDate,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      openingBalance: input.openingBalance,
      closingBalance: input.closingBalance,
      currency: input.currency.toUpperCase(),
      status: BANK_STATEMENT_STATUSES.IMPORTED,
      externalReference: input.externalReference,
      lineCount: input.lines.length,
      matchedCount: 0,
      createdBy: oid(input.createdBy),
    })
    if (input.lines.length) {
      await BankStatementLine.insertMany(
        input.lines.map((line, index) => ({
          organizationId: oid(input.organizationId),
          statementId: statement._id,
          bankAccountId: oid(input.bankAccountId),
          lineDate: line.lineDate,
          description: line.description,
          amount: line.amount,
          reference: line.reference,
          counterparty: line.counterparty,
          bankTransactionId: line.bankTransactionId,
          matchStatus: BANK_LINE_MATCH_STATUSES.UNMATCHED,
          sortOrder: index,
        })),
      )
    }
    return toStatement(statement.toObject() as LeanDoc)
  } catch (error) {
    rethrowDatabaseError(error)
  }
}

export async function listStatementLines(statementId: string) {
  const objectId = toObjectId(statementId)
  if (!objectId) return []
  const items = await BankStatementLine.find({ statementId: objectId }).sort({ sortOrder: 1 }).lean()
  return items.map((doc) => toLine(doc as LeanDoc))
}

export async function findStatementLineById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await BankStatementLine.findById(objectId).lean()
  return doc ? toLine(doc as LeanDoc) : null
}

export async function setStatementLineMatch(
  lineId: string,
  matchStatus: BankLineMatchStatus,
  statementId: string,
  matchedDelta: number,
  extra?: { ignoreReason?: string; unmatchedBucket?: string | null },
) {
  const lineObjectId = toObjectId(lineId)
  const statementObjectId = toObjectId(statementId)
  if (!lineObjectId || !statementObjectId) return null
  const $set: Record<string, unknown> = { matchStatus }
  if (extra?.ignoreReason !== undefined) $set.ignoreReason = extra.ignoreReason
  if (extra?.unmatchedBucket !== undefined) $set.unmatchedBucket = extra.unmatchedBucket
  const line = await BankStatementLine.findByIdAndUpdate(
    lineObjectId,
    { $set },
    { returnDocument: 'after' },
  ).lean()
  if (!line) return null
  await BankStatement.findByIdAndUpdate(statementObjectId, {
    $inc: { matchedCount: matchedDelta },
    $set: {
      status: matchedDelta > 0 ? BANK_STATEMENT_STATUSES.IN_PROGRESS : undefined,
    },
  })
  return toLine(line as LeanDoc)
}

export async function insertBankMatch(input: {
  organizationId: string
  statementLineId: string
  bankAccountId: string
  targetType: BankMatchTargetType
  targetId: string
  amount: string
  matchedBy: string
  notes?: string
}) {
  try {
    const doc = await BankMatch.create({
      organizationId: oid(input.organizationId),
      statementLineId: oid(input.statementLineId),
      bankAccountId: oid(input.bankAccountId),
      targetType: input.targetType,
      targetId: input.targetId,
      amount: input.amount,
      matchedAt: new Date(),
      matchedBy: oid(input.matchedBy),
      notes: input.notes,
    })
    return {
      id: String(doc._id),
      statementLineId: input.statementLineId,
      targetType: input.targetType,
      targetId: input.targetId,
      amount: input.amount,
    }
  } catch (error) {
    rethrowDatabaseError(error)
  }
}

export async function markStatementReconciled(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await BankStatement.findByIdAndUpdate(
    objectId,
    { $set: { status: BANK_STATEMENT_STATUSES.RECONCILED } },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toStatement(doc as LeanDoc) : null
}

export async function findBankTransferById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await BankTransfer.findById(objectId).lean()
  return doc ? toTransfer(doc as LeanDoc) : null
}

export async function listBankTransfers(input: {
  organizationId: string
  branchIds?: string[]
  skip: number
  take: number
  status?: BankTransferStatus
}) {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [] as BankTransferRecord[], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.branchIds) filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    BankTransfer.find(filter).sort({ transferDate: -1 }).skip(input.skip).limit(input.take).lean(),
    BankTransfer.countDocuments(filter),
  ])
  return { items: items.map((doc) => toTransfer(doc as LeanDoc)), total }
}

export async function nextTransferNumber(organizationId: string) {
  const count = await BankTransfer.countDocuments({ organizationId: oid(organizationId) })
  return `BTR-${String(count + 1).padStart(6, '0')}`
}

export async function insertBankTransfer(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  transferNumber: string
  fromBankAccountId: string
  toBankAccountId: string
  amount: string
  currency: string
  transferDate: Date
  description?: string
  sourceIdempotencyKey?: string
  createdBy: string
}) {
  try {
    const doc = await BankTransfer.create({
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      transferNumber: input.transferNumber,
      fromBankAccountId: oid(input.fromBankAccountId),
      toBankAccountId: oid(input.toBankAccountId),
      amount: input.amount,
      currency: input.currency.toUpperCase(),
      transferDate: input.transferDate,
      description: input.description,
      status: BANK_TRANSFER_STATUSES.DRAFT,
      createsRevenue: false,
      sourceIdempotencyKey: input.sourceIdempotencyKey,
      createdBy: oid(input.createdBy),
    })
    return toTransfer(doc.toObject() as LeanDoc)
  } catch (error) {
    rethrowDatabaseError(error)
  }
}

export async function markTransferPosted(id: string, journalId: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await BankTransfer.findOneAndUpdate(
    { _id: objectId, status: BANK_TRANSFER_STATUSES.DRAFT },
    {
      $set: {
        status: BANK_TRANSFER_STATUSES.POSTED,
        journalId: oid(journalId),
        createsRevenue: false,
      },
    },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toTransfer(doc as LeanDoc) : null
}

export async function findBankChequeById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await BankCheque.findById(objectId).lean()
  return doc ? toCheque(doc as LeanDoc) : null
}

export async function listBankCheques(input: {
  organizationId: string
  branchIds?: string[]
  skip: number
  take: number
  bankAccountId?: string
  status?: BankChequeStatus
}) {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [] as BankChequeRecord[], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.branchIds) filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  if (input.bankAccountId) filter.bankAccountId = oid(input.bankAccountId)
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    BankCheque.find(filter).sort({ issueDate: -1 }).skip(input.skip).limit(input.take).lean(),
    BankCheque.countDocuments(filter),
  ])
  return { items: items.map((doc) => toCheque(doc as LeanDoc)), total }
}

export async function insertBankCheque(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  bankAccountId: string
  chequeNumber: string
  payee: string
  amount: string
  currency: string
  issueDate: Date
  memo?: string
  createdBy: string
}) {
  try {
    const doc = await BankCheque.create({
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      bankAccountId: oid(input.bankAccountId),
      chequeNumber: input.chequeNumber,
      payee: input.payee,
      amount: input.amount,
      currency: input.currency.toUpperCase(),
      issueDate: input.issueDate,
      status: BANK_CHEQUE_STATUSES.ISSUED,
      memo: input.memo,
      createdBy: oid(input.createdBy),
    })
    return toCheque(doc.toObject() as LeanDoc)
  } catch (error) {
    rethrowDatabaseError(error)
  }
}

export async function updateBankChequeStatus(
  id: string,
  from: BankChequeStatus,
  to: BankChequeStatus,
  clearDate?: Date,
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = { status: to }
  if (clearDate) $set.clearDate = clearDate
  const doc = await BankCheque.findOneAndUpdate(
    { _id: objectId, status: from },
    { $set },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toCheque(doc as LeanDoc) : null
}
