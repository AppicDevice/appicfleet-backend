import type { FilterQuery, SortOrder } from 'mongoose'
import type {
  AdjustmentApprovalStatus,
  AdjustmentStatus,
  AdjustmentType,
} from '../../constants/financial-adjustments.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import {
  AdjustmentAllocation,
  AdjustmentApproval,
  AdjustmentApprovalRule,
  AdjustmentReason,
  CustomerCreditBalance,
  CustomerCreditMovement,
  FinancialAdjustment,
  FinancialAdjustmentLine,
  SupplierAdjustment,
} from '../../models/financial-adjustment.model.js'
import { addMoney, compareMoney, subtractMoney } from '../../utils/money.js'
import { escapeRegex, toObjectId } from '../object-id.js'

type LeanDoc = { _id: { toString(): string }; [key: string]: unknown }

function oid(value?: string) {
  return value ? toObjectId(value) : undefined
}
function strId(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

export type FinancialAdjustmentRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  adjustmentNumber?: string
  adjustmentType: AdjustmentType
  adjustmentDirection: string
  sourceModule: string
  sourceType: string
  sourceId: string
  originalDocumentType?: string
  originalDocumentId?: string
  originalDocumentNumber?: string
  issuedDocumentType?: string
  issuedDocumentId?: string
  issuedDocumentNumber?: string
  customerId?: string
  customerDisplayName?: string
  supplierId?: string
  supplierDisplayName?: string
  contractId?: string
  vehicleId?: string
  investorId?: string
  currency: string
  exchangeRate: string
  adjustmentReasonId?: string
  adjustmentReasonCode?: string
  adjustmentDescription: string
  subtotal: string
  discountAmount: string
  taxableAmount: string
  vatAmount: string
  totalAmount: string
  allocatedAmount: string
  remainingAmount: string
  issueDate?: Date
  accountingDate?: Date
  status: AdjustmentStatus
  approvalStatus: AdjustmentApprovalStatus
  postingStatus: string
  taxStatus: string
  aspStatus: string
  allocationStatus: string
  supplierAcknowledgementStatus?: string
  vatDeadlineAt?: Date
  vatDeadlineTriggered?: boolean
  notes?: string
  idempotencyKey?: string
  accountingJournalId?: string
  refundId?: string
  createdBy: string
  approvedBy?: string
  issuedBy?: string
  postedBy?: string
  issuedAt?: Date
  postedAt?: Date
  createdAt: Date
  updatedAt: Date
}

function toAdjustment(doc: LeanDoc): FinancialAdjustmentRecord {
  return {
    id: doc._id.toString(),
    organizationId: strId(doc.organizationId),
    legalEntityId: strId(doc.legalEntityId),
    branchId: strId(doc.branchId),
    adjustmentNumber: doc.adjustmentNumber ? String(doc.adjustmentNumber) : undefined,
    adjustmentType: doc.adjustmentType as AdjustmentType,
    adjustmentDirection: String(doc.adjustmentDirection),
    sourceModule: String(doc.sourceModule),
    sourceType: String(doc.sourceType),
    sourceId: String(doc.sourceId),
    originalDocumentType: doc.originalDocumentType ? String(doc.originalDocumentType) : undefined,
    originalDocumentId: doc.originalDocumentId ? strId(doc.originalDocumentId) : undefined,
    originalDocumentNumber: doc.originalDocumentNumber ? String(doc.originalDocumentNumber) : undefined,
    issuedDocumentType: doc.issuedDocumentType ? String(doc.issuedDocumentType) : undefined,
    issuedDocumentId: doc.issuedDocumentId ? strId(doc.issuedDocumentId) : undefined,
    issuedDocumentNumber: doc.issuedDocumentNumber ? String(doc.issuedDocumentNumber) : undefined,
    customerId: doc.customerId ? strId(doc.customerId) : undefined,
    customerDisplayName: doc.customerDisplayName ? String(doc.customerDisplayName) : undefined,
    supplierId: doc.supplierId ? strId(doc.supplierId) : undefined,
    supplierDisplayName: doc.supplierDisplayName ? String(doc.supplierDisplayName) : undefined,
    contractId: doc.contractId ? strId(doc.contractId) : undefined,
    vehicleId: doc.vehicleId ? strId(doc.vehicleId) : undefined,
    investorId: doc.investorId ? strId(doc.investorId) : undefined,
    currency: String(doc.currency),
    exchangeRate: String(doc.exchangeRate ?? '1.00'),
    adjustmentReasonId: doc.adjustmentReasonId ? strId(doc.adjustmentReasonId) : undefined,
    adjustmentReasonCode: doc.adjustmentReasonCode ? String(doc.adjustmentReasonCode) : undefined,
    adjustmentDescription: String(doc.adjustmentDescription),
    subtotal: String(doc.subtotal),
    discountAmount: String(doc.discountAmount ?? '0.00'),
    taxableAmount: String(doc.taxableAmount),
    vatAmount: String(doc.vatAmount),
    totalAmount: String(doc.totalAmount),
    allocatedAmount: String(doc.allocatedAmount ?? '0.00'),
    remainingAmount: String(doc.remainingAmount ?? doc.totalAmount),
    issueDate: doc.issueDate as Date | undefined,
    accountingDate: doc.accountingDate as Date | undefined,
    status: doc.status as AdjustmentStatus,
    approvalStatus: doc.approvalStatus as AdjustmentApprovalStatus,
    postingStatus: String(doc.postingStatus),
    taxStatus: String(doc.taxStatus),
    aspStatus: String(doc.aspStatus),
    allocationStatus: String(doc.allocationStatus),
    supplierAcknowledgementStatus: doc.supplierAcknowledgementStatus
      ? String(doc.supplierAcknowledgementStatus)
      : undefined,
    vatDeadlineAt: doc.vatDeadlineAt as Date | undefined,
    vatDeadlineTriggered: Boolean(doc.vatDeadlineTriggered),
    notes: doc.notes ? String(doc.notes) : undefined,
    idempotencyKey: doc.idempotencyKey ? String(doc.idempotencyKey) : undefined,
    accountingJournalId: doc.accountingJournalId ? strId(doc.accountingJournalId) : undefined,
    refundId: doc.refundId ? strId(doc.refundId) : undefined,
    createdBy: strId(doc.createdBy),
    approvedBy: doc.approvedBy ? strId(doc.approvedBy) : undefined,
    issuedBy: doc.issuedBy ? strId(doc.issuedBy) : undefined,
    postedBy: doc.postedBy ? strId(doc.postedBy) : undefined,
    issuedAt: doc.issuedAt as Date | undefined,
    postedAt: doc.postedAt as Date | undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

export async function insertFinancialAdjustment(
  input: Omit<FinancialAdjustmentRecord, 'id' | 'createdAt' | 'updatedAt' | 'adjustmentNumber'> & {
    adjustmentNumber?: string
  },
): Promise<FinancialAdjustmentRecord> {
  try {
    const doc = await FinancialAdjustment.create({
      ...input,
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      originalDocumentId: oid(input.originalDocumentId),
      issuedDocumentId: oid(input.issuedDocumentId),
      customerId: oid(input.customerId),
      supplierId: oid(input.supplierId),
      contractId: oid(input.contractId),
      vehicleId: oid(input.vehicleId),
      investorId: oid(input.investorId),
      adjustmentReasonId: oid(input.adjustmentReasonId),
      createdBy: oid(input.createdBy),
    })
    return toAdjustment(doc.toObject() as LeanDoc)
  } catch (error) {
    rethrowDatabaseError(error, 'The financial adjustment could not be saved.')
  }
}

export async function findFinancialAdjustmentById(id: string): Promise<FinancialAdjustmentRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FinancialAdjustment.findById(objectId).lean()
  return doc ? toAdjustment(doc as LeanDoc) : null
}

export async function findFinancialAdjustmentByIdempotency(organizationId: string, key: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await FinancialAdjustment.findOne({ organizationId: orgId, idempotencyKey: key }).lean()
  return doc ? toAdjustment(doc as LeanDoc) : null
}

export async function findOpenAdjustmentBySource(
  organizationId: string,
  sourceType: string,
  sourceId: string,
  adjustmentType: string,
) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await FinancialAdjustment.findOne({
    organizationId: orgId,
    sourceType,
    sourceId,
    adjustmentType,
    status: { $in: ['DRAFT', 'REQUESTED', 'PENDING_APPROVAL', 'APPROVED', 'ISSUED'] },
  }).lean()
  return doc ? toAdjustment(doc as LeanDoc) : null
}

export async function replaceAdjustmentLines(
  adjustmentId: string,
  organizationId: string,
  lines: Array<Record<string, unknown>>,
) {
  const adjId = toObjectId(adjustmentId)
  const orgId = toObjectId(organizationId)
  if (!adjId || !orgId) throw new Error('adjustmentId required')
  await FinancialAdjustmentLine.deleteMany({ adjustmentId: adjId })
  if (!lines.length) return []
  return FinancialAdjustmentLine.insertMany(
    lines.map((line) => ({
      ...line,
      adjustmentId: adjId,
      organizationId: orgId,
      originalInvoiceLineId: oid(line.originalInvoiceLineId as string | undefined),
      vehicleId: oid(line.vehicleId as string | undefined),
      contractId: oid(line.contractId as string | undefined),
    })),
  )
}

export async function listAdjustmentLines(adjustmentId: string) {
  const id = toObjectId(adjustmentId)
  if (!id) return []
  return FinancialAdjustmentLine.find({ adjustmentId: id }).sort({ sortOrder: 1 }).lean()
}

export async function updateFinancialAdjustment(
  id: string,
  fromStatuses: AdjustmentStatus[],
  patch: Record<string, unknown>,
): Promise<FinancialAdjustmentRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const set: Record<string, unknown> = { ...patch }
  for (const key of [
    'approvedBy',
    'issuedBy',
    'postedBy',
    'cancelledBy',
    'issuedDocumentId',
    'accountingJournalId',
    'refundId',
  ]) {
    if (typeof set[key] === 'string') set[key] = oid(set[key] as string)
  }
  const doc = await FinancialAdjustment.findOneAndUpdate(
    { _id: objectId, status: { $in: fromStatuses } },
    { $set: set },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toAdjustment(doc as LeanDoc) : null
}

export async function listFinancialAdjustments(input: {
  organizationId: string
  branchIds?: string[]
  legalEntityIds?: string[]
  skip: number
  take: number
  search?: string
  status?: string
  adjustmentType?: string
  branchId?: string
  customerId?: string
  supplierId?: string
  contractId?: string
  vehicleId?: string
  reasonCode?: string
  currency?: string
  documentFrom?: Date
  documentTo?: Date
  order?: 'asc' | 'desc'
}): Promise<{ items: FinancialAdjustmentRecord[]; total: number }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.branchIds) filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  if (input.legalEntityIds) {
    filter.legalEntityId = { $in: input.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.branchId) filter.branchId = oid(input.branchId)
  if (input.customerId) filter.customerId = oid(input.customerId)
  if (input.supplierId) filter.supplierId = oid(input.supplierId)
  if (input.contractId) filter.contractId = oid(input.contractId)
  if (input.vehicleId) filter.vehicleId = oid(input.vehicleId)
  if (input.status) filter.status = input.status
  if (input.adjustmentType) {
    const types = input.adjustmentType
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    filter.adjustmentType = types.length > 1 ? { $in: types } : types[0]
  }
  if (input.reasonCode) filter.adjustmentReasonCode = input.reasonCode
  if (input.currency) filter.currency = input.currency
  if (input.documentFrom || input.documentTo) {
    filter.createdAt = {
      ...(input.documentFrom ? { $gte: input.documentFrom } : {}),
      ...(input.documentTo ? { $lt: input.documentTo } : {}),
    }
  }
  if (input.search) {
    filter.$or = [
      { adjustmentNumber: { $regex: escapeRegex(input.search), $options: 'i' } },
      { customerDisplayName: { $regex: escapeRegex(input.search), $options: 'i' } },
      { supplierDisplayName: { $regex: escapeRegex(input.search), $options: 'i' } },
      { originalDocumentNumber: { $regex: escapeRegex(input.search), $options: 'i' } },
      { adjustmentDescription: { $regex: escapeRegex(input.search), $options: 'i' } },
    ]
  }
  const sort: Record<string, SortOrder> = { createdAt: input.order === 'asc' ? 1 : -1 }
  const [items, total] = await Promise.all([
    FinancialAdjustment.find(filter).sort(sort).skip(input.skip).limit(input.take).lean(),
    FinancialAdjustment.countDocuments(filter),
  ])
  return { items: items.map((doc) => toAdjustment(doc as LeanDoc)), total }
}

export async function insertAdjustmentApproval(input: Record<string, unknown>) {
  const doc = await AdjustmentApproval.create({
    ...input,
    adjustmentId: oid(String(input.adjustmentId)),
    organizationId: oid(String(input.organizationId)),
    assignedUserId: oid(input.assignedUserId as string | undefined),
    actorUserId: oid(input.actorUserId as string | undefined),
  })
  return doc.toObject()
}

export async function listAdjustmentApprovals(adjustmentId: string) {
  const id = toObjectId(adjustmentId)
  if (!id) return []
  return AdjustmentApproval.find({ adjustmentId: id }).sort({ createdAt: 1 }).lean()
}

export async function insertAdjustmentAllocation(input: Record<string, unknown>) {
  const doc = await AdjustmentAllocation.create({
    ...input,
    adjustmentId: oid(String(input.adjustmentId)),
    organizationId: oid(String(input.organizationId)),
    targetDocumentId: oid(String(input.targetDocumentId)),
    allocatedBy: oid(String(input.allocatedBy)),
  })
  return doc.toObject()
}

export async function listAdjustmentAllocations(adjustmentId: string) {
  const id = toObjectId(adjustmentId)
  if (!id) return []
  return AdjustmentAllocation.find({ adjustmentId: id }).sort({ createdAt: 1 }).lean()
}

export async function listAdjustmentReasons(organizationId: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  return AdjustmentReason.find({ organizationId: orgId, isActive: true }).sort({ code: 1 }).lean()
}

export async function upsertAdjustmentReason(input: {
  organizationId: string
  code: string
  name: string
  nameAr?: string
  requiresApproval: boolean
  createdBy?: string
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) throw new Error('organizationId required')
  const doc = await AdjustmentReason.findOneAndUpdate(
    { organizationId: orgId, code: input.code },
    {
      $setOnInsert: {
        organizationId: orgId,
        code: input.code,
        createdBy: oid(input.createdBy),
      },
      $set: { name: input.name, nameAr: input.nameAr, requiresApproval: input.requiresApproval, isActive: true },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean()
  return doc
}

export async function listApprovalRules(organizationId: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  return AdjustmentApprovalRule.find({ organizationId: orgId, isActive: true }).lean()
}

export async function getCustomerCreditBalance(input: {
  organizationId: string
  legalEntityId: string
  customerId: string
  currency: string
}) {
  const doc = await CustomerCreditBalance.findOne({
    organizationId: oid(input.organizationId),
    legalEntityId: oid(input.legalEntityId),
    customerId: oid(input.customerId),
    currency: input.currency,
  }).lean()
  return {
    availableAmount: doc ? String(doc.availableAmount) : '0.00',
    reservedAmount: doc ? String(doc.reservedAmount) : '0.00',
  }
}

export async function applyCustomerCreditDelta(input: {
  organizationId: string
  legalEntityId: string
  customerId: string
  currency: string
  delta: string
  kind: string
  actorUserId: string
  adjustmentId?: string
  invoiceId?: string
  refundId?: string
  sourceId?: string
}) {
  if (input.sourceId) {
    try {
      await CustomerCreditMovement.create({
        organizationId: oid(input.organizationId),
        customerId: oid(input.customerId),
        legalEntityId: oid(input.legalEntityId),
        currency: input.currency,
        kind: input.kind,
        amount: input.delta,
        adjustmentId: oid(input.adjustmentId),
        invoiceId: oid(input.invoiceId),
        refundId: oid(input.refundId),
        sourceId: input.sourceId,
        actorUserId: oid(input.actorUserId),
      })
    } catch (error) {
      if (error && typeof error === 'object' && (error as { code?: number }).code === 11000) {
        return getCustomerCreditBalance(input).then((row) => row.availableAmount)
      }
      throw error
    }
  }
  const current = await getCustomerCreditBalance(input)
  const next =
    compareMoney(input.delta, '0.00') >= 0
      ? addMoney(current.availableAmount, input.delta)
      : subtractMoney(current.availableAmount, input.delta.replace('-', ''))
  if (compareMoney(next, '0.00') < 0) {
    throw new Error('Customer credit cannot become negative.')
  }
  await CustomerCreditBalance.findOneAndUpdate(
    {
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      customerId: oid(input.customerId),
      currency: input.currency,
    },
    {
      $set: { availableAmount: next },
      $setOnInsert: { reservedAmount: '0.00' },
    },
    { upsert: true },
  )
  if (!input.sourceId) {
    await CustomerCreditMovement.create({
      organizationId: oid(input.organizationId),
      customerId: oid(input.customerId),
      legalEntityId: oid(input.legalEntityId),
      currency: input.currency,
      kind: input.kind,
      amount: input.delta,
      adjustmentId: oid(input.adjustmentId),
      invoiceId: oid(input.invoiceId),
      refundId: oid(input.refundId),
      actorUserId: oid(input.actorUserId),
    })
  }
  return next
}

export async function findCustomerCreditMovementByRefund(refundId: string, kind?: string) {
  const id = toObjectId(refundId)
  if (!id) return null
  return CustomerCreditMovement.findOne({ refundId: id, ...(kind ? { kind } : {}) }).lean()
}

export async function findFinancialAdjustmentByRefundId(refundId: string) {
  const id = toObjectId(refundId)
  if (!id) return null
  const doc = await FinancialAdjustment.findOne({ refundId: id }).lean()
  return doc ? toAdjustment(doc as LeanDoc) : null
}

export async function reserveCustomerCredit(input: {
  organizationId: string
  legalEntityId: string
  customerId: string
  currency: string
  amount: string
  actorUserId: string
  adjustmentId?: string
  refundId?: string
}) {
  const current = await getCustomerCreditBalance(input)
  if (compareMoney(current.availableAmount, input.amount) < 0) {
    throw new Error(`Refund cannot exceed available customer credit (${current.availableAmount}).`)
  }
  const availableAmount = subtractMoney(current.availableAmount, input.amount)
  const reservedAmount = addMoney(current.reservedAmount, input.amount)
  await CustomerCreditBalance.findOneAndUpdate(
    {
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      customerId: oid(input.customerId),
      currency: input.currency,
    },
    { $set: { availableAmount, reservedAmount } },
    { upsert: true },
  )
  await CustomerCreditMovement.create({
    organizationId: oid(input.organizationId),
    customerId: oid(input.customerId),
    legalEntityId: oid(input.legalEntityId),
    currency: input.currency,
    kind: 'REFUND_RESERVED',
    amount: `-${input.amount}`,
    adjustmentId: oid(input.adjustmentId),
    refundId: oid(input.refundId),
    actorUserId: oid(input.actorUserId),
  })
  return { availableAmount, reservedAmount }
}

export async function consumeReservedCustomerCredit(input: {
  organizationId: string
  legalEntityId: string
  customerId: string
  currency: string
  amount: string
  actorUserId: string
  adjustmentId?: string
  refundId?: string
}) {
  const current = await getCustomerCreditBalance(input)
  if (compareMoney(current.reservedAmount, input.amount) < 0) {
    throw new Error(`Reserved customer credit is insufficient (${current.reservedAmount}).`)
  }
  const reservedAmount = subtractMoney(current.reservedAmount, input.amount)
  await CustomerCreditBalance.findOneAndUpdate(
    {
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      customerId: oid(input.customerId),
      currency: input.currency,
    },
    { $set: { reservedAmount } },
  )
  await CustomerCreditMovement.create({
    organizationId: oid(input.organizationId),
    customerId: oid(input.customerId),
    legalEntityId: oid(input.legalEntityId),
    currency: input.currency,
    kind: 'REFUND_EXECUTED',
    amount: `-${input.amount}`,
    adjustmentId: oid(input.adjustmentId),
    refundId: oid(input.refundId),
    actorUserId: oid(input.actorUserId),
  })
  return { availableAmount: current.availableAmount, reservedAmount }
}

export async function releaseReservedCustomerCredit(input: {
  organizationId: string
  legalEntityId: string
  customerId: string
  currency: string
  amount: string
  actorUserId: string
  adjustmentId?: string
  refundId?: string
}) {
  const current = await getCustomerCreditBalance(input)
  if (compareMoney(current.reservedAmount, input.amount) < 0) {
    throw new Error(`Reserved customer credit is insufficient (${current.reservedAmount}).`)
  }
  const reservedAmount = subtractMoney(current.reservedAmount, input.amount)
  const availableAmount = addMoney(current.availableAmount, input.amount)
  await CustomerCreditBalance.findOneAndUpdate(
    {
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      customerId: oid(input.customerId),
      currency: input.currency,
    },
    { $set: { availableAmount, reservedAmount } },
  )
  await CustomerCreditMovement.create({
    organizationId: oid(input.organizationId),
    customerId: oid(input.customerId),
    legalEntityId: oid(input.legalEntityId),
    currency: input.currency,
    kind: 'REFUND_RELEASED',
    amount: input.amount,
    adjustmentId: oid(input.adjustmentId),
    refundId: oid(input.refundId),
    actorUserId: oid(input.actorUserId),
  })
  return { availableAmount, reservedAmount }
}

export async function insertSupplierAdjustment(input: Record<string, unknown>) {
  const doc = await SupplierAdjustment.create({
    ...input,
    organizationId: oid(String(input.organizationId)),
    legalEntityId: oid(String(input.legalEntityId)),
    branchId: oid(String(input.branchId)),
    adjustmentId: oid(String(input.adjustmentId)),
    supplierId: oid(String(input.supplierId)),
    originalBillId: oid(input.originalBillId as string | undefined),
    createdBy: oid(String(input.createdBy)),
  })
  return doc.toObject()
}

export async function findSupplierAdjustmentByAdjustmentId(adjustmentId: string) {
  const id = toObjectId(adjustmentId)
  if (!id) return null
  return SupplierAdjustment.findOne({ adjustmentId: id }).lean()
}

export async function updateSupplierAdjustment(adjustmentId: string, patch: Record<string, unknown>) {
  const id = toObjectId(adjustmentId)
  if (!id) return null
  return SupplierAdjustment.findOneAndUpdate({ adjustmentId: id }, { $set: patch }, { returnDocument: 'after' }).lean()
}

export async function dashboardAdjustmentStats(input: {
  organizationId: string
  branchIds?: string[]
  legalEntityIds?: string[]
}) {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) {
    return {
      totalCreditNotes: 0,
      totalDebitNotes: 0,
      pending: 0,
      approved: 0,
      issued: 0,
      rejected: 0,
      totalCreditAmount: '0.00',
      totalDebitAmount: '0.00',
    }
  }
  const match: Record<string, unknown> = { organizationId }
  if (input.branchIds) match.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  if (input.legalEntityIds) {
    match.legalEntityId = { $in: input.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  const rows = await FinancialAdjustment.find(match).select('adjustmentType status totalAmount').lean()
  let totalCreditAmount = '0.00'
  let totalDebitAmount = '0.00'
  const stats = {
    totalCreditNotes: 0,
    totalDebitNotes: 0,
    pending: 0,
    approved: 0,
    issued: 0,
    rejected: 0,
    totalCreditAmount,
    totalDebitAmount,
  }
  for (const row of rows) {
    const type = String(row.adjustmentType)
    const status = String(row.status)
    if (type.includes('CREDIT')) {
      stats.totalCreditNotes += 1
      if (status === 'POSTED' || status === 'PARTIALLY_ALLOCATED' || status === 'FULLY_ALLOCATED') {
        totalCreditAmount = addMoney(totalCreditAmount, String(row.totalAmount))
      }
    }
    if (type.includes('DEBIT') || type === 'ADDITIONAL_TAX_INVOICE') {
      stats.totalDebitNotes += 1
      if (status === 'POSTED' || status === 'PARTIALLY_ALLOCATED' || status === 'FULLY_ALLOCATED') {
        totalDebitAmount = addMoney(totalDebitAmount, String(row.totalAmount))
      }
    }
    if (status === 'PENDING_APPROVAL' || status === 'REQUESTED' || status === 'DRAFT') stats.pending += 1
    if (status === 'APPROVED') stats.approved += 1
    if (status === 'ISSUED' || status === 'POSTED' || status === 'PARTIALLY_ALLOCATED' || status === 'FULLY_ALLOCATED') {
      stats.issued += 1
    }
    if (status === 'REJECTED') stats.rejected += 1
  }
  stats.totalCreditAmount = totalCreditAmount
  stats.totalDebitAmount = totalDebitAmount
  return stats
}

const OPEN_CREDIT_STATUSES = ['DRAFT', 'REQUESTED', 'PENDING_APPROVAL', 'APPROVED', 'ISSUED']
const CREDIT_ADJUSTMENT_TYPES = [
  'CUSTOMER_CREDIT_NOTE',
  'PARTIAL_INVOICE_REVERSAL',
  'FULL_INVOICE_REVERSAL',
  'INVOICE_CORRECTION',
]

export async function sumOpenAdjustmentCreditsForInvoice(
  invoiceId: string,
  excludeAdjustmentId?: string,
): Promise<string> {
  const invoiceObjectId = toObjectId(invoiceId)
  if (!invoiceObjectId) return '0.00'
  const filter: Record<string, unknown> = {
    originalDocumentId: invoiceObjectId,
    status: { $in: OPEN_CREDIT_STATUSES },
    adjustmentType: { $in: CREDIT_ADJUSTMENT_TYPES },
  }
  if (excludeAdjustmentId) {
    const exclude = toObjectId(excludeAdjustmentId)
    if (exclude) filter._id = { $ne: exclude }
  }
  const rows = await FinancialAdjustment.find(filter).select('totalAmount').lean()
  let total = '0.00'
  for (const row of rows) total = addMoney(total, String(row.totalAmount))
  return total
}

export async function sumOpenAdjustmentCreditsForLine(
  invoiceId: string,
  lineId: string,
  excludeAdjustmentId?: string,
): Promise<string> {
  const invoiceObjectId = toObjectId(invoiceId)
  const lineObjectId = toObjectId(lineId)
  if (!invoiceObjectId || !lineObjectId) return '0.00'
  const parentFilter: Record<string, unknown> = {
    originalDocumentId: invoiceObjectId,
    status: { $in: OPEN_CREDIT_STATUSES },
    adjustmentType: { $in: CREDIT_ADJUSTMENT_TYPES },
  }
  if (excludeAdjustmentId) {
    const exclude = toObjectId(excludeAdjustmentId)
    if (exclude) parentFilter._id = { $ne: exclude }
  }
  const parents = await FinancialAdjustment.find(parentFilter).select('_id').lean()
  if (!parents.length) return '0.00'
  const lines = await FinancialAdjustmentLine.find({
    adjustmentId: { $in: parents.map((row) => row._id) },
    originalInvoiceLineId: lineObjectId,
  })
    .select('currentCreditAmount totalAmount')
    .lean()
  let total = '0.00'
  for (const line of lines) {
    total = addMoney(total, String(line.currentCreditAmount ?? line.totalAmount ?? '0.00'))
  }
  return total
}

export async function sumCustomerAvailableCredit(organizationId: string, customerId: string): Promise<string> {
  const orgId = toObjectId(organizationId)
  const custId = toObjectId(customerId)
  if (!orgId || !custId) return '0.00'
  const rows = await CustomerCreditBalance.find({ organizationId: orgId, customerId: custId })
    .select('availableAmount')
    .lean()
  let total = '0.00'
  for (const row of rows) total = addMoney(total, String(row.availableAmount ?? '0.00'))
  return total
}
