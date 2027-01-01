import type { FilterQuery } from 'mongoose'
import {
  CommissionAttributionModel,
  CommissionEntryModel,
  CommissionPlanModel,
  EmployeeCommissionAssignmentModel,
  EmployeeFinalSettlementModel,
  EmployeeRecoveryLedgerModel,
  EmployeeRecoveryModel,
  HrFinanceCounterModel,
  LeaveEncashmentModel,
  PayrollInputLockModel,
} from '../../models/hr-finance.model.js'
import { toObjectId } from '../object-id.js'

type LeanDoc = Record<string, unknown> & { _id: { toString(): string } }

function sid(value: unknown) {
  return String(value)
}
function oid(value?: string | null) {
  return value ? toObjectId(value) : undefined
}
function isDuplicate(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: number }).code === 11000)
}

export async function nextHrFinanceNumber(organizationId: string, name: string, prefix: string) {
  const updated = await HrFinanceCounterModel.findOneAndUpdate(
    { organizationId: oid(organizationId), name },
    { $inc: { seq: 1 } },
    { upsert: true, new: true },
  ).lean()
  const seq = Number(updated?.seq ?? 1)
  return `${prefix}-${String(seq).padStart(6, '0')}`
}

function mapPlan(doc: LeanDoc) {
  return {
    id: sid(doc._id),
    organizationId: sid(doc.organizationId),
    legalEntityId: doc.legalEntityId ? sid(doc.legalEntityId) : undefined,
    code: sid(doc.code),
    name: sid(doc.name),
    basis: sid(doc.basis),
    ratePercent: doc.ratePercent ? sid(doc.ratePercent) : undefined,
    fixedAmount: doc.fixedAmount ? sid(doc.fixedAmount) : undefined,
    targetAmount: doc.targetAmount ? sid(doc.targetAmount) : undefined,
    tierMode: doc.tierMode ? sid(doc.tierMode) : 'WHOLE_AMOUNT',
    tiers: (doc.tiers as Array<{ fromAmount: string; toAmount?: string; ratePercent: string }>) ?? [],
    currency: sid(doc.currency),
    status: sid(doc.status),
    effectiveFrom: doc.effectiveFrom as Date,
    effectiveTo: doc.effectiveTo as Date | undefined,
    createdAt: doc.createdAt as Date,
  }
}

export async function insertCommissionPlan(data: Record<string, unknown>) {
  const doc = await CommissionPlanModel.create({
    ...data,
    organizationId: oid(String(data.organizationId)),
    legalEntityId: oid(data.legalEntityId as string | undefined),
    createdBy: oid(String(data.createdBy)),
  })
  return mapPlan(doc.toObject() as LeanDoc)
}

export async function listCommissionPlans(organizationId: string) {
  const docs = await CommissionPlanModel.find({ organizationId: oid(organizationId) }).sort({ code: 1 }).lean()
  return (docs as LeanDoc[]).map(mapPlan)
}

export async function findCommissionPlanById(id: string) {
  const doc = await CommissionPlanModel.findById(oid(id)).lean()
  return doc ? mapPlan(doc as LeanDoc) : null
}

function mapAssignment(doc: LeanDoc) {
  return {
    id: sid(doc._id),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    employeeId: sid(doc.employeeId),
    commissionPlanId: sid(doc.commissionPlanId),
    effectiveFrom: doc.effectiveFrom as Date,
    effectiveTo: doc.effectiveTo as Date | undefined,
    status: sid(doc.status),
  }
}

export async function insertCommissionAssignment(data: Record<string, unknown>) {
  const doc = await EmployeeCommissionAssignmentModel.create({
    ...data,
    organizationId: oid(String(data.organizationId)),
    legalEntityId: oid(String(data.legalEntityId)),
    branchId: oid(String(data.branchId)),
    employeeId: oid(String(data.employeeId)),
    commissionPlanId: oid(String(data.commissionPlanId)),
    createdBy: oid(String(data.createdBy)),
  })
  return mapAssignment(doc.toObject() as LeanDoc)
}

export async function listCommissionAssignments(organizationId: string, employeeId?: string) {
  const query: FilterQuery<typeof EmployeeCommissionAssignmentModel> = { organizationId: oid(organizationId) }
  if (employeeId) query.employeeId = oid(employeeId)
  const docs = await EmployeeCommissionAssignmentModel.find(query).sort({ effectiveFrom: -1 }).lean()
  return (docs as LeanDoc[]).map(mapAssignment)
}

export async function findActiveCommissionAssignment(organizationId: string, employeeId: string, asOf: Date) {
  const doc = await EmployeeCommissionAssignmentModel.findOne({
    organizationId: oid(organizationId),
    employeeId: oid(employeeId),
    status: 'ACTIVE',
    effectiveFrom: { $lte: asOf },
    $or: [{ effectiveTo: null }, { effectiveTo: { $gte: asOf } }],
  })
    .sort({ effectiveFrom: -1 })
    .lean()
  return doc ? mapAssignment(doc as LeanDoc) : null
}

export async function upsertAttribution(data: {
  organizationId: string
  contractId: string
  splits: Array<{ employeeId: string; sharePercent: string }>
  createdBy: string
}) {
  const doc = await CommissionAttributionModel.findOneAndUpdate(
    { organizationId: oid(data.organizationId), contractId: oid(data.contractId) },
    {
      $set: {
        splits: data.splits.map((split) => ({
          employeeId: oid(split.employeeId),
          sharePercent: split.sharePercent,
        })),
        createdBy: oid(data.createdBy),
      },
    },
    { upsert: true, new: true },
  ).lean()
  return {
    id: sid(doc!._id),
    contractId: sid(doc!.contractId),
    splits: ((doc!.splits as Array<{ employeeId: unknown; sharePercent: string }>) ?? []).map((split) => ({
      employeeId: sid(split.employeeId),
      sharePercent: String(split.sharePercent),
    })),
  }
}

export async function findAttribution(organizationId: string, contractId: string) {
  const doc = await CommissionAttributionModel.findOne({
    organizationId: oid(organizationId),
    contractId: oid(contractId),
  }).lean()
  if (!doc) return null
  return {
    id: sid(doc._id),
    contractId: sid(doc.contractId),
    splits: ((doc.splits as Array<{ employeeId: unknown; sharePercent: string }>) ?? []).map((split) => ({
      employeeId: sid(split.employeeId),
      sharePercent: String(split.sharePercent),
    })),
  }
}

function mapEntry(doc: LeanDoc) {
  return {
    id: sid(doc._id),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    employeeId: sid(doc.employeeId),
    commissionPlanId: doc.commissionPlanId ? sid(doc.commissionPlanId) : undefined,
    payrollPeriodId: doc.payrollPeriodId ? sid(doc.payrollPeriodId) : undefined,
    payrollRunId: doc.payrollRunId ? sid(doc.payrollRunId) : undefined,
    basis: sid(doc.basis),
    sourceType: sid(doc.sourceType),
    sourceId: sid(doc.sourceId),
    sourceDocumentNumber: doc.sourceDocumentNumber ? sid(doc.sourceDocumentNumber) : undefined,
    contractId: doc.contractId ? sid(doc.contractId) : undefined,
    eligibleAmount: sid(doc.eligibleAmount),
    sharePercent: sid(doc.sharePercent),
    amount: sid(doc.amount),
    currency: sid(doc.currency),
    status: sid(doc.status),
    idempotencyKey: sid(doc.idempotencyKey),
    notes: doc.notes ? sid(doc.notes) : undefined,
    createdAt: doc.createdAt as Date,
  }
}

export async function insertCommissionEntry(data: Record<string, unknown>) {
  try {
    const doc = await CommissionEntryModel.create({
      ...data,
      organizationId: oid(String(data.organizationId)),
      legalEntityId: oid(String(data.legalEntityId)),
      branchId: oid(String(data.branchId)),
      employeeId: oid(String(data.employeeId)),
      commissionPlanId: oid(data.commissionPlanId as string | undefined),
      payrollPeriodId: oid(data.payrollPeriodId as string | undefined),
      contractId: oid(data.contractId as string | undefined),
      createdBy: oid(String(data.createdBy)),
    })
    return mapEntry(doc.toObject() as LeanDoc)
  } catch (error) {
    if (isDuplicate(error)) return null
    throw error
  }
}

export async function listCommissionEntries(filter: {
  organizationId: string
  employeeId?: string
  status?: string
  payrollPeriodId?: string
  skip: number
  limit: number
}) {
  const query: FilterQuery<typeof CommissionEntryModel> = { organizationId: oid(filter.organizationId) }
  if (filter.employeeId) query.employeeId = oid(filter.employeeId)
  if (filter.status) query.status = filter.status
  if (filter.payrollPeriodId) query.payrollPeriodId = oid(filter.payrollPeriodId)
  const [items, total] = await Promise.all([
    CommissionEntryModel.find(query).sort({ createdAt: -1 }).skip(filter.skip).limit(filter.limit).lean(),
    CommissionEntryModel.countDocuments(query),
  ])
  return { items: (items as LeanDoc[]).map(mapEntry), total }
}

export async function findCommissionEntryById(id: string) {
  const doc = await CommissionEntryModel.findById(oid(id)).lean()
  return doc ? mapEntry(doc as LeanDoc) : null
}

export async function updateCommissionEntry(id: string, patch: Record<string, unknown>) {
  const doc = await CommissionEntryModel.findByIdAndUpdate(oid(id), { $set: patch }, { new: true }).lean()
  return doc ? mapEntry(doc as LeanDoc) : null
}

export async function listApprovedCommissionsForPeriod(
  organizationId: string,
  payrollPeriodId: string,
  employeeIds: string[],
) {
  if (!employeeIds.length) return []
  const docs = await CommissionEntryModel.find({
    organizationId: oid(organizationId),
    employeeId: { $in: employeeIds.map((id) => oid(id)) },
    status: 'APPROVED',
    $or: [{ payrollPeriodId: oid(payrollPeriodId) }, { payrollPeriodId: null }],
  }).lean()
  return (docs as LeanDoc[]).map(mapEntry)
}

function mapRecovery(doc: LeanDoc) {
  return {
    id: sid(doc._id),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    employeeId: sid(doc.employeeId),
    recoveryNumber: sid(doc.recoveryNumber),
    sourceType: sid(doc.sourceType),
    sourceId: sid(doc.sourceId),
    sourceReference: doc.sourceReference ? sid(doc.sourceReference) : undefined,
    originalAmount: sid(doc.originalAmount),
    approvedAmount: sid(doc.approvedAmount ?? '0.00'),
    disputedAmount: sid(doc.disputedAmount ?? '0.00'),
    recoveredAmount: sid(doc.recoveredAmount ?? '0.00'),
    remainingAmount: sid(doc.remainingAmount),
    installmentAmount: sid(doc.installmentAmount),
    currency: sid(doc.currency),
    status: sid(doc.status),
    evidenceNote: doc.evidenceNote ? sid(doc.evidenceNote) : undefined,
    employeeAcknowledged: Boolean(doc.employeeAcknowledged),
    deductionLimitPercent: doc.deductionLimitPercent ? sid(doc.deductionLimitPercent) : undefined,
    processedPayrollKeys: (doc.processedPayrollKeys as string[]) ?? [],
    createdAt: doc.createdAt as Date,
  }
}

export async function insertRecovery(data: Record<string, unknown>) {
  try {
    const doc = await EmployeeRecoveryModel.create({
      ...data,
      organizationId: oid(String(data.organizationId)),
      legalEntityId: oid(String(data.legalEntityId)),
      branchId: oid(String(data.branchId)),
      employeeId: oid(String(data.employeeId)),
      vehicleId: oid(data.vehicleId as string | undefined),
      createdBy: oid(String(data.createdBy)),
    })
    return mapRecovery(doc.toObject() as LeanDoc)
  } catch (error) {
    if (isDuplicate(error)) return null
    throw error
  }
}

export async function findRecoveryById(id: string) {
  const doc = await EmployeeRecoveryModel.findById(oid(id)).lean()
  return doc ? mapRecovery(doc as LeanDoc) : null
}

export async function updateRecovery(id: string, patch: Record<string, unknown>) {
  const doc = await EmployeeRecoveryModel.findByIdAndUpdate(oid(id), { $set: patch }, { new: true }).lean()
  return doc ? mapRecovery(doc as LeanDoc) : null
}

export async function listRecoveries(filter: {
  organizationId: string
  employeeId?: string
  status?: string
  skip: number
  limit: number
}) {
  const query: FilterQuery<typeof EmployeeRecoveryModel> = { organizationId: oid(filter.organizationId) }
  if (filter.employeeId) query.employeeId = oid(filter.employeeId)
  if (filter.status) query.status = filter.status
  const [items, total] = await Promise.all([
    EmployeeRecoveryModel.find(query).sort({ createdAt: -1 }).skip(filter.skip).limit(filter.limit).lean(),
    EmployeeRecoveryModel.countDocuments(query),
  ])
  return { items: (items as LeanDoc[]).map(mapRecovery), total }
}

export async function listApprovedRecoveriesForEmployees(organizationId: string, employeeIds: string[]) {
  if (!employeeIds.length) return []
  const docs = await EmployeeRecoveryModel.find({
    organizationId: oid(organizationId),
    employeeId: { $in: employeeIds.map((id) => oid(id)) },
    status: { $in: ['APPROVED', 'PARTIALLY_RECOVERED'] },
  }).lean()
  return (docs as LeanDoc[]).map(mapRecovery)
}

export async function insertRecoveryLedger(data: Record<string, unknown>) {
  try {
    await EmployeeRecoveryLedgerModel.create({
      ...data,
      organizationId: oid(String(data.organizationId)),
      recoveryId: oid(String(data.recoveryId)),
      employeeId: oid(String(data.employeeId)),
      createdBy: oid(data.createdBy as string | undefined),
    })
    return true
  } catch (error) {
    if (isDuplicate(error)) return false
    throw error
  }
}

export async function applyRecoveryPayroll(
  id: string,
  amount: string,
  remainingAfter: string,
  recoveredAmount: string,
  status: string,
  operationKey: string,
) {
  const doc = await EmployeeRecoveryModel.findOneAndUpdate(
    { _id: oid(id), processedPayrollKeys: { $ne: operationKey } },
    {
      $set: { remainingAmount: remainingAfter, recoveredAmount, status },
      $addToSet: { processedPayrollKeys: operationKey },
    },
    { new: true },
  ).lean()
  if (!doc) {
    const existing = await findRecoveryById(id)
    return existing?.processedPayrollKeys.includes(operationKey) ? existing : null
  }
  await insertRecoveryLedger({
    organizationId: sid(doc.organizationId),
    recoveryId: id,
    employeeId: sid(doc.employeeId),
    kind: 'PAYROLL',
    amount,
    remainingAfter,
    idempotencyKey: operationKey,
  })
  return mapRecovery(doc as LeanDoc)
}

function mapEncashment(doc: LeanDoc) {
  return {
    id: sid(doc._id),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    employeeId: sid(doc.employeeId),
    leaveTypeId: sid(doc.leaveTypeId),
    leaveBalanceId: sid(doc.leaveBalanceId),
    payrollPeriodId: doc.payrollPeriodId ? sid(doc.payrollPeriodId) : undefined,
    days: sid(doc.days),
    dailyRate: sid(doc.dailyRate),
    amount: sid(doc.amount),
    currency: sid(doc.currency),
    status: sid(doc.status),
    createdAt: doc.createdAt as Date,
  }
}

export async function insertEncashment(data: Record<string, unknown>) {
  try {
    const doc = await LeaveEncashmentModel.create({
      ...data,
      organizationId: oid(String(data.organizationId)),
      legalEntityId: oid(String(data.legalEntityId)),
      branchId: oid(String(data.branchId)),
      employeeId: oid(String(data.employeeId)),
      leaveTypeId: oid(String(data.leaveTypeId)),
      leaveBalanceId: oid(String(data.leaveBalanceId)),
      payrollPeriodId: oid(data.payrollPeriodId as string | undefined),
      createdBy: oid(String(data.createdBy)),
    })
    return mapEncashment(doc.toObject() as LeanDoc)
  } catch (error) {
    if (isDuplicate(error)) return null
    throw error
  }
}

export async function findEncashmentById(id: string) {
  const doc = await LeaveEncashmentModel.findById(oid(id)).lean()
  return doc ? mapEncashment(doc as LeanDoc) : null
}

export async function updateEncashment(id: string, patch: Record<string, unknown>) {
  const doc = await LeaveEncashmentModel.findByIdAndUpdate(oid(id), { $set: patch }, { new: true }).lean()
  return doc ? mapEncashment(doc as LeanDoc) : null
}

export async function listEncashments(filter: {
  organizationId: string
  employeeId?: string
  status?: string
  skip: number
  limit: number
}) {
  const query: FilterQuery<typeof LeaveEncashmentModel> = { organizationId: oid(filter.organizationId) }
  if (filter.employeeId) query.employeeId = oid(filter.employeeId)
  if (filter.status) query.status = filter.status
  const [items, total] = await Promise.all([
    LeaveEncashmentModel.find(query).sort({ createdAt: -1 }).skip(filter.skip).limit(filter.limit).lean(),
    LeaveEncashmentModel.countDocuments(query),
  ])
  return { items: (items as LeanDoc[]).map(mapEncashment), total }
}

export async function listApprovedEncashmentsForPeriod(
  organizationId: string,
  payrollPeriodId: string,
  employeeIds: string[],
) {
  if (!employeeIds.length) return []
  const docs = await LeaveEncashmentModel.find({
    organizationId: oid(organizationId),
    employeeId: { $in: employeeIds.map((id) => oid(id)) },
    status: 'APPROVED',
    $or: [{ payrollPeriodId: oid(payrollPeriodId) }, { payrollPeriodId: null }],
  }).lean()
  return (docs as LeanDoc[]).map(mapEncashment)
}

function mapSettlement(doc: LeanDoc) {
  return {
    id: sid(doc._id),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    employeeId: sid(doc.employeeId),
    settlementNumber: sid(doc.settlementNumber),
    reason: sid(doc.reason),
    lastWorkingDate: doc.lastWorkingDate as Date,
    noticeDays: Number(doc.noticeDays ?? 0),
    outstandingSalary: sid(doc.outstandingSalary),
    eligibleCommission: sid(doc.eligibleCommission),
    approvedReimbursements: sid(doc.approvedReimbursements),
    leaveEncashment: sid(doc.leaveEncashment),
    gratuityAmount: sid(doc.gratuityAmount),
    outstandingAdvances: sid(doc.outstandingAdvances),
    authorizedRecoveries: sid(doc.authorizedRecoveries),
    netPayable: sid(doc.netPayable),
    currency: sid(doc.currency),
    assetClearance: Boolean(doc.assetClearance),
    cashierClearance: Boolean(doc.cashierClearance),
    notes: doc.notes ? sid(doc.notes) : undefined,
    status: sid(doc.status),
    payrollAlreadySettled: Boolean(doc.payrollAlreadySettled),
    createdBy: doc.createdBy ? sid(doc.createdBy) : undefined,
    hrApprovedBy: doc.hrApprovedBy ? sid(doc.hrApprovedBy) : undefined,
    createdAt: doc.createdAt as Date,
  }
}

export async function insertSettlement(data: Record<string, unknown>) {
  try {
    const doc = await EmployeeFinalSettlementModel.create({
      ...data,
      organizationId: oid(String(data.organizationId)),
      legalEntityId: oid(String(data.legalEntityId)),
      branchId: oid(String(data.branchId)),
      employeeId: oid(String(data.employeeId)),
      createdBy: oid(String(data.createdBy)),
    })
    return mapSettlement(doc.toObject() as LeanDoc)
  } catch (error) {
    if (isDuplicate(error)) return null
    throw error
  }
}

export async function findSettlementById(id: string) {
  const doc = await EmployeeFinalSettlementModel.findById(oid(id)).lean()
  return doc ? mapSettlement(doc as LeanDoc) : null
}

export async function findOpenSettlementForEmployee(organizationId: string, employeeId: string) {
  const doc = await EmployeeFinalSettlementModel.findOne({
    organizationId: oid(organizationId),
    employeeId: oid(employeeId),
    status: { $in: ['DRAFT', 'PENDING_APPROVAL', 'HR_APPROVED', 'APPROVED', 'POSTED', 'PAID'] },
  }).lean()
  return doc ? mapSettlement(doc as LeanDoc) : null
}

export async function updateSettlement(id: string, patch: Record<string, unknown>) {
  const doc = await EmployeeFinalSettlementModel.findByIdAndUpdate(oid(id), { $set: patch }, { new: true }).lean()
  return doc ? mapSettlement(doc as LeanDoc) : null
}

export async function listSettlements(filter: {
  organizationId: string
  employeeId?: string
  status?: string
  skip: number
  limit: number
}) {
  const query: FilterQuery<typeof EmployeeFinalSettlementModel> = { organizationId: oid(filter.organizationId) }
  if (filter.employeeId) query.employeeId = oid(filter.employeeId)
  if (filter.status) query.status = filter.status
  const [items, total] = await Promise.all([
    EmployeeFinalSettlementModel.find(query).sort({ createdAt: -1 }).skip(filter.skip).limit(filter.limit).lean(),
    EmployeeFinalSettlementModel.countDocuments(query),
  ])
  return { items: (items as LeanDoc[]).map(mapSettlement), total }
}

export async function upsertPayrollInputLock(data: {
  organizationId: string
  legalEntityId: string
  periodStart: string
  periodEnd: string
  lockedBy: string
}) {
  const doc = await PayrollInputLockModel.findOneAndUpdate(
    {
      organizationId: oid(data.organizationId),
      legalEntityId: oid(data.legalEntityId),
      periodStart: data.periodStart,
      periodEnd: data.periodEnd,
    },
    {
      $set: {
        locked: true,
        lockedBy: oid(data.lockedBy),
        lockedAt: new Date(),
      },
    },
    { upsert: true, new: true },
  ).lean()
  return {
    id: sid(doc!._id),
    periodStart: sid(doc!.periodStart),
    periodEnd: sid(doc!.periodEnd),
    locked: Boolean(doc!.locked),
  }
}

export async function findPayrollInputLock(
  organizationId: string,
  legalEntityId: string,
  businessDate: string,
) {
  const doc = await PayrollInputLockModel.findOne({
    organizationId: oid(organizationId),
    legalEntityId: oid(legalEntityId),
    locked: true,
    periodStart: { $lte: businessDate },
    periodEnd: { $gte: businessDate },
  }).lean()
  return doc
    ? {
        id: sid(doc._id),
        periodStart: sid(doc.periodStart),
        periodEnd: sid(doc.periodEnd),
      }
    : null
}

export async function listPayrollInputLocks(organizationId: string) {
  const docs = await PayrollInputLockModel.find({ organizationId: oid(organizationId) })
    .sort({ periodStart: -1 })
    .lean()
  return (docs as LeanDoc[]).map((doc) => ({
    id: sid(doc._id),
    legalEntityId: sid(doc.legalEntityId),
    periodStart: sid(doc.periodStart),
    periodEnd: sid(doc.periodEnd),
    locked: Boolean(doc.locked),
    lockedAt: (doc.lockedAt as Date).toISOString(),
  }))
}
