import { Types } from 'mongoose'
import { DOC_STATUSES, PAYMENT_STATUSES } from '../../constants/finance.js'
import {
  COMMISSION_BASES,
  COMMISSION_STATUSES,
  COMMISSION_TIER_MODES,
  ENCASHMENT_STATUSES,
  RECOVERY_STATUSES,
  SETTLEMENT_STATUSES,
  type CommissionBasis,
} from '../../constants/hr-finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { LEAVE_BALANCE_TX_TYPES } from '../../constants/workforce.js'
import { CreditNote, Invoice, Payment, PaymentAllocation } from '../../models/finance.model.js'
import { findEmployeeById } from '../../repositories/hr/hr.repository.js'
import {
  applyRecoveryPayroll,
  findActiveCommissionAssignment,
  findAttribution,
  findCommissionEntryById,
  findCommissionPlanById,
  findEncashmentById,
  findOpenSettlementForEmployee,
  findPayrollInputLock,
  findRecoveryById,
  findSettlementById,
  insertCommissionAssignment,
  insertCommissionEntry,
  insertCommissionPlan,
  insertEncashment,
  insertRecovery,
  insertRecoveryLedger,
  insertSettlement,
  listApprovedCommissionsForPeriod,
  listApprovedEncashmentsForPeriod,
  listApprovedRecoveriesForEmployees,
  listCommissionAssignments,
  listCommissionEntries,
  listCommissionPlans,
  listEncashments,
  listPayrollInputLocks,
  listRecoveries,
  listSettlements,
  nextHrFinanceNumber,
  updateCommissionEntry,
  updateEncashment,
  updateRecovery,
  updateSettlement,
  upsertAttribution,
  upsertPayrollInputLock,
} from '../../repositories/hr-finance/hr-finance.repository.js'
import { findPayrollPeriodById } from '../../repositories/payroll/payroll.repository.js'
import {
  findLeaveBalance,
  findLeaveBalanceById,
  findLeaveTypeById,
  insertLeaveBalanceTx,
  updateLeaveBalanceOptimistic,
} from '../../repositories/workforce/workforce.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { compareLeaveDays, isLeaveDaysString, normalizeLeaveDays, subtractLeaveDays, addLeaveDays } from '../../utils/leave-days.js'
import { addMoney, compareMoney, isMoneyString, multiplyMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { loadAccessibleEmployee, requireHrOrganization } from '../hr/hr-access.js'
import { changeEmployeeStatus } from '../hr/employee.service.js'
import { EMPLOYMENT_STATUSES } from '../../constants/hr.js'
import { previewSettlementAmounts } from './settlement-preview.service.js'
import {
  assertShareTotal,
  commissionAmount,
  eligibleCollectionAmount,
  eligibleRevenueAmount,
  isSameRateReplacementSource,
  settlementNet,
  splitAmount,
} from './commission-calc.js'

function pageOf(query: Record<string, unknown>) {
  const page = Math.max(1, Number(query.page ?? 1))
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20)))
  return { page, pageSize, skip: (page - 1) * pageSize }
}

function moneyOf(field: string, value: unknown) {
  if (!value || !isMoneyString(String(value))) throw invalidField(field, 'A valid money amount is required.')
  return normalizeMoney(String(value))
}

function dateKey(value: Date) {
  return value.toISOString().slice(0, 10)
}

export async function assertAttendancePeriodUnlocked(
  organizationId: string,
  legalEntityId: string,
  businessDate: string,
) {
  const lock = await findPayrollInputLock(organizationId, legalEntityId, businessDate)
  if (lock) {
    throw conflict('Attendance for this payroll period is locked and cannot be changed.')
  }
}

export async function createCommissionPlan(ctx: AccessContext, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_COMMISSION_MANAGE)
  const organizationId = await requireHrOrganization(ctx, body.organizationId as string | undefined)
  const basis = String(body.basis).toUpperCase()
  if (basis === COMMISSION_BASES.TIER && (!Array.isArray(body.tiers) || body.tiers.length === 0)) {
    throw invalidField('tiers', 'Add at least one commission range for a tiered plan.')
  }
  const created = await insertCommissionPlan({
    organizationId,
    legalEntityId: body.legalEntityId,
    code: String(body.code).trim().toUpperCase(),
    name: String(body.name).trim(),
    basis,
    ratePercent: body.ratePercent ? moneyOf('ratePercent', body.ratePercent) : undefined,
    fixedAmount: body.fixedAmount ? moneyOf('fixedAmount', body.fixedAmount) : undefined,
    targetAmount: body.targetAmount ? moneyOf('targetAmount', body.targetAmount) : undefined,
    tierMode: String(body.tierMode ?? COMMISSION_TIER_MODES.WHOLE_AMOUNT).toUpperCase(),
    tiers: Array.isArray(body.tiers)
      ? body.tiers.map((row) => {
          const tier = row as { fromAmount: string; toAmount?: string; ratePercent: string }
          return {
            fromAmount: moneyOf('tiers.fromAmount', tier.fromAmount),
            toAmount: tier.toAmount ? moneyOf('tiers.toAmount', tier.toAmount) : undefined,
            ratePercent: moneyOf('tiers.ratePercent', tier.ratePercent),
          }
        })
      : [],
    currency: String(body.currency ?? 'AED').toUpperCase(),
    status: 'ACTIVE',
    effectiveFrom: new Date(String(body.effectiveFrom ?? new Date().toISOString())),
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_COMMISSION_PLAN_CREATED,
    entityType: AUDIT_ENTITY_TYPES.COMMISSION_PLAN,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId,
    meta,
  })
  return {
    ...created,
    basis: toPublicEnum(created.basis as never),
    tierMode: toPublicEnum((created.tierMode ?? COMMISSION_TIER_MODES.WHOLE_AMOUNT) as never),
    status: toPublicEnum(created.status as never),
  }
}

export async function listCommissionPlansService(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.HR_COMMISSION_VIEW)
  const organizationId = await requireHrOrganization(ctx, query.organizationId as string | undefined)
  const items = await listCommissionPlans(organizationId)
  return {
    items: items.map((row) => ({
      ...row,
      basis: toPublicEnum(row.basis as never),
      tierMode: toPublicEnum((row.tierMode ?? COMMISSION_TIER_MODES.WHOLE_AMOUNT) as never),
      status: toPublicEnum(row.status as never),
    })),
  }
}

export async function assignCommissionPlan(ctx: AccessContext, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_COMMISSION_MANAGE)
  const employee = await loadAccessibleEmployee(ctx, String(body.employeeId), body.organizationId as string | undefined)
  const plan = await findCommissionPlanById(String(body.commissionPlanId))
  if (!plan || plan.organizationId !== employee.organizationId) throw notFound('Commission plan was not found.')
  const created = await insertCommissionAssignment({
    organizationId: employee.organizationId,
    legalEntityId: employee.legalEntityId,
    branchId: employee.branchId,
    employeeId: employee.id,
    commissionPlanId: plan.id,
    effectiveFrom: new Date(String(body.effectiveFrom ?? new Date().toISOString())),
    status: 'ACTIVE',
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_COMMISSION_ASSIGNED,
    entityType: AUDIT_ENTITY_TYPES.COMMISSION_PLAN,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId: employee.organizationId,
    meta,
  })
  return created
}

export async function listCommissionAssignmentsService(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.HR_COMMISSION_VIEW)
  const organizationId = await requireHrOrganization(ctx, query.organizationId as string | undefined)
  return { items: await listCommissionAssignments(organizationId, query.employeeId ? String(query.employeeId) : undefined) }
}

export async function saveCommissionAttribution(ctx: AccessContext, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_COMMISSION_MANAGE)
  const organizationId = await requireHrOrganization(ctx, body.organizationId as string | undefined)
  const splits = (Array.isArray(body.splits) ? body.splits : []) as Array<{ employeeId: string; sharePercent: string }>
  if (!splits.length) throw invalidField('splits', 'At least one employee share is required.')
  try {
    assertShareTotal(splits.map((split) => String(split.sharePercent)))
  } catch {
    throw invalidField('splits', 'Commission shares must total 100.00.')
  }
  for (const split of splits) {
    await loadAccessibleEmployee(ctx, split.employeeId, organizationId)
  }
  const saved = await upsertAttribution({
    organizationId,
    contractId: String(body.contractId),
    splits: splits.map((split) => ({
      employeeId: split.employeeId,
      sharePercent: normalizeMoney(String(split.sharePercent)),
    })),
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_COMMISSION_ATTRIBUTED,
    entityType: AUDIT_ENTITY_TYPES.COMMISSION_ENTRY,
    entityId: saved.id,
    actorUserId: ctx.userId,
    organizationId,
    meta,
  })
  return saved
}

async function writeEntry(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  employeeId: string
  planId?: string
  periodId?: string
  basis: string
  sourceType: string
  sourceId: string
  sourceDocumentNumber?: string
  contractId?: string
  eligibleAmount: string
  sharePercent: string
  amount: string
  currency: string
  createdBy: string
  notes?: string
}) {
  return insertCommissionEntry({
    ...input,
    commissionPlanId: input.planId,
    payrollPeriodId: input.periodId,
    status: COMMISSION_STATUSES.EARNED,
    idempotencyKey: `commission:${input.employeeId}:${input.sourceType}:${input.sourceId}:${input.basis}`,
  })
}

export async function generatePeriodCommission(ctx: AccessContext, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_COMMISSION_MANAGE)
  const organizationId = await requireHrOrganization(ctx, body.organizationId as string | undefined)
  const period = await findPayrollPeriodById(String(body.payrollPeriodId))
  if (!period || period.organizationId !== organizationId) throw notFound('Payroll period was not found.')

  const invoices = await Invoice.find({
    organizationId: new Types.ObjectId(organizationId),
    status: DOC_STATUSES.POSTED,
    documentDate: { $gte: period.startDate, $lte: period.endDate },
    contractId: { $type: 'objectId' },
  }).lean()

  let createdCount = 0
  for (const invoice of invoices) {
    const source = invoice.source ? String(invoice.source) : ''
    if (isSameRateReplacementSource(source)) continue
    const attribution = await findAttribution(organizationId, String(invoice.contractId))
    if (!attribution) continue
    const eligible = eligibleRevenueAmount(String(invoice.subtotal), String(invoice.taxAmount), String(invoice.totalAmount))
    for (const split of attribution.splits) {
      const employee = await findEmployeeById(split.employeeId)
      if (!employee || employee.organizationId !== organizationId) continue
      const assignment = await findActiveCommissionAssignment(organizationId, employee.id, period.endDate)
      if (!assignment) continue
      const plan = await findCommissionPlanById(assignment.commissionPlanId)
      if (!plan) continue
      const basis = plan.basis as CommissionBasis
      if (basis === COMMISSION_BASES.PERCENT_COLLECTION) continue
      const raw =
        basis === COMMISSION_BASES.FIXED_CONTRACT
          ? commissionAmount({ basis, eligibleAmount: eligible, fixedAmount: plan.fixedAmount, contractCount: 1 })
          : commissionAmount({
              basis,
              eligibleAmount: eligible,
              ratePercent: plan.ratePercent,
              targetAmount: plan.targetAmount,
              tiers: plan.tiers,
              tierMode: plan.tierMode as never,
            })
      const amount = splitAmount(raw, split.sharePercent)
      if (compareMoney(amount, '0.00') <= 0) continue
      const fixed = basis === COMMISSION_BASES.FIXED_CONTRACT
      const created = await writeEntry({
        organizationId,
        legalEntityId: employee.legalEntityId,
        branchId: employee.branchId,
        employeeId: employee.id,
        planId: plan.id,
        periodId: period.id,
        basis,
        sourceType: fixed ? 'CONTRACT' : 'INVOICE',
        sourceId: fixed ? String(invoice.contractId) : String(invoice._id),
        sourceDocumentNumber: invoice.documentNumber ? String(invoice.documentNumber) : undefined,
        contractId: String(invoice.contractId),
        eligibleAmount: eligible,
        sharePercent: split.sharePercent,
        amount,
        currency: String(invoice.currency),
        createdBy: ctx.userId,
      })
      if (created) createdCount += 1
    }
  }

  const creditNotes = await CreditNote.find({
    organizationId: new Types.ObjectId(organizationId),
    status: DOC_STATUSES.POSTED,
    documentDate: { $gte: period.startDate, $lte: period.endDate },
    contractId: { $type: 'objectId' },
  }).lean()
  for (const note of creditNotes) {
    const attribution = await findAttribution(organizationId, String(note.contractId))
    if (!attribution) continue
    const eligible = eligibleRevenueAmount(String(note.subtotal), String(note.taxAmount), String(note.totalAmount))
    for (const split of attribution.splits) {
      const employee = await findEmployeeById(split.employeeId)
      if (!employee) continue
      const assignment = await findActiveCommissionAssignment(organizationId, employee.id, period.endDate)
      if (!assignment) continue
      const plan = await findCommissionPlanById(assignment.commissionPlanId)
      if (!plan || plan.basis === COMMISSION_BASES.PERCENT_COLLECTION || plan.basis === COMMISSION_BASES.FIXED_CONTRACT) {
        continue
      }
      const raw = commissionAmount({
        basis: plan.basis as CommissionBasis,
        eligibleAmount: eligible,
        ratePercent: plan.ratePercent,
        targetAmount: plan.targetAmount,
        tiers: plan.tiers,
        tierMode: plan.tierMode as never,
      })
      const amount = splitAmount(raw, split.sharePercent)
      if (compareMoney(amount, '0.00') <= 0) continue
      const created = await writeEntry({
        organizationId,
        legalEntityId: employee.legalEntityId,
        branchId: employee.branchId,
        employeeId: employee.id,
        planId: plan.id,
        periodId: period.id,
        basis: plan.basis,
        sourceType: 'CREDIT_NOTE',
        sourceId: String(note._id),
        sourceDocumentNumber: note.documentNumber ? String(note.documentNumber) : undefined,
        contractId: String(note.contractId),
        eligibleAmount: eligible,
        sharePercent: split.sharePercent,
        amount: `-${amount}`,
        currency: String(note.currency),
        createdBy: ctx.userId,
        notes: 'Credit note reduced eligible revenue.',
      })
      if (created) createdCount += 1
    }
  }

  const payments = await Payment.find({
    organizationId: new Types.ObjectId(organizationId),
    status: { $in: [PAYMENT_STATUSES.COMPLETED, PAYMENT_STATUSES.REVERSED] },
    paymentDate: { $gte: period.startDate, $lte: period.endDate },
  }).lean()
  for (const payment of payments) {
    const allocations = await PaymentAllocation.find({ paymentId: payment._id }).lean()
    for (const allocation of allocations) {
      const invoice = await Invoice.findById(allocation.invoiceId).lean()
      if (!invoice?.contractId) continue
      const attribution = await findAttribution(organizationId, String(invoice.contractId))
      if (!attribution) continue
      const collected = eligibleCollectionAmount(
        String(allocation.amount),
        invoice.subtotal ? String(invoice.subtotal) : undefined,
        invoice.taxAmount ? String(invoice.taxAmount) : undefined,
        invoice.totalAmount ? String(invoice.totalAmount) : undefined,
      )
      const signed = payment.status === PAYMENT_STATUSES.REVERSED ? `-${collected}` : collected
      for (const split of attribution.splits) {
        const employee = await findEmployeeById(split.employeeId)
        if (!employee) continue
        const assignment = await findActiveCommissionAssignment(organizationId, employee.id, period.endDate)
        if (!assignment) continue
        const plan = await findCommissionPlanById(assignment.commissionPlanId)
        if (!plan || plan.basis !== COMMISSION_BASES.PERCENT_COLLECTION) continue
        const raw = commissionAmount({
          basis: COMMISSION_BASES.PERCENT_COLLECTION,
          eligibleAmount: collected,
          ratePercent: plan.ratePercent,
        })
        const amount = splitAmount(raw, split.sharePercent)
        const created = await writeEntry({
          organizationId,
          legalEntityId: employee.legalEntityId,
          branchId: employee.branchId,
          employeeId: employee.id,
          planId: plan.id,
          periodId: period.id,
          basis: plan.basis,
          sourceType: payment.status === PAYMENT_STATUSES.REVERSED ? 'PAYMENT_REVERSAL' : 'PAYMENT',
          sourceId: `${String(payment._id)}:${String(allocation._id)}`,
          sourceDocumentNumber: payment.paymentNumber ? String(payment.paymentNumber) : undefined,
          contractId: String(invoice.contractId),
          eligibleAmount: collected,
          sharePercent: split.sharePercent,
          amount: payment.status === PAYMENT_STATUSES.REVERSED ? `-${amount}` : amount,
          currency: String(payment.currency),
          createdBy: ctx.userId,
          notes: signed,
        })
        if (created) createdCount += 1
      }
    }
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_COMMISSION_GENERATED,
    entityType: AUDIT_ENTITY_TYPES.COMMISSION_ENTRY,
    entityId: period.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { createdCount, payrollPeriodId: period.id },
    meta,
  })
  return { createdCount, payrollPeriodId: period.id }
}

export async function createManualCommission(ctx: AccessContext, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_COMMISSION_MANAGE)
  const employee = await loadAccessibleEmployee(ctx, String(body.employeeId), body.organizationId as string | undefined)
  const amount = moneyOf('amount', body.amount)
  const created = await insertCommissionEntry({
    organizationId: employee.organizationId,
    legalEntityId: employee.legalEntityId,
    branchId: employee.branchId,
    employeeId: employee.id,
    payrollPeriodId: body.payrollPeriodId,
    basis: COMMISSION_BASES.FIXED_CONTRACT,
    sourceType: 'MANUAL',
    sourceId: String(body.sourceId ?? `manual:${Date.now()}`),
    eligibleAmount: amount,
    sharePercent: '100.00',
    amount,
    currency: String(body.currency ?? 'AED').toUpperCase(),
    status: COMMISSION_STATUSES.EARNED,
    idempotencyKey: `commission:${employee.id}:MANUAL:${String(body.sourceId ?? Date.now())}`,
    notes: body.notes ? String(body.notes) : 'Approved manual incentive',
    createdBy: ctx.userId,
  })
  if (!created) throw conflict('This commission source was already recorded.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_COMMISSION_GENERATED,
    entityType: AUDIT_ENTITY_TYPES.COMMISSION_ENTRY,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId: employee.organizationId,
    meta,
  })
  return created
}

export async function approveCommission(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_COMMISSION_APPROVE)
  const row = await findCommissionEntryById(id)
  if (!row) throw notFound('Commission entry was not found.')
  await requireHrOrganization(ctx, row.organizationId)
  if (row.status !== COMMISSION_STATUSES.EARNED && row.status !== COMMISSION_STATUSES.POTENTIAL) {
    throw conflict('Only earned commission can be approved.')
  }
  const updated = await updateCommissionEntry(id, {
    status: COMMISSION_STATUSES.APPROVED,
    approvedBy: ctx.userId,
    approvedAt: new Date(),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_COMMISSION_APPROVED,
    entityType: AUDIT_ENTITY_TYPES.COMMISSION_ENTRY,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: row.organizationId,
    meta,
  })
  return updated
}

export async function listCommissionsService(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.HR_COMMISSION_VIEW)
  const organizationId = await requireHrOrganization(ctx, query.organizationId as string | undefined)
  const { page, pageSize, skip } = pageOf(query)
  const result = await listCommissionEntries({
    organizationId,
    employeeId: query.employeeId ? String(query.employeeId) : undefined,
    status: query.status ? String(query.status).toUpperCase() : undefined,
    payrollPeriodId: query.payrollPeriodId ? String(query.payrollPeriodId) : undefined,
    skip,
    limit: pageSize,
  })
  return {
    items: result.items.map((row) => ({
      ...row,
      basis: toPublicEnum(row.basis as never),
      status: toPublicEnum(row.status as never),
    })),
    page,
    pageSize,
    total: result.total,
  }
}

export async function createRecovery(ctx: AccessContext, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_RECOVERY_MANAGE)
  const employee = await loadAccessibleEmployee(ctx, String(body.employeeId), body.organizationId as string | undefined)
  const original = moneyOf('originalAmount', body.originalAmount)
  const installment = moneyOf('installmentAmount', body.installmentAmount ?? original)
  const recoveryNumber = await nextHrFinanceNumber(employee.organizationId, 'recovery', 'REC')
  const created = await insertRecovery({
    organizationId: employee.organizationId,
    legalEntityId: employee.legalEntityId,
    branchId: employee.branchId,
    employeeId: employee.id,
    recoveryNumber,
    sourceType: String(body.sourceType).toUpperCase(),
    sourceId: String(body.sourceId),
    sourceReference: body.sourceReference,
    vehicleId: body.vehicleId,
    originalAmount: original,
    approvedAmount: '0.00',
    disputedAmount: '0.00',
    recoveredAmount: '0.00',
    remainingAmount: original,
    installmentAmount: installment,
    currency: String(body.currency ?? 'AED').toUpperCase(),
    status: RECOVERY_STATUSES.PENDING_APPROVAL,
    evidenceNote: body.evidenceNote,
    employeeAcknowledged: Boolean(body.employeeAcknowledged),
    deductionLimitPercent: body.deductionLimitPercent,
    createdBy: ctx.userId,
  })
  if (!created) throw conflict('This employee recovery source was already recorded.')
  await insertRecoveryLedger({
    organizationId: employee.organizationId,
    recoveryId: created.id,
    employeeId: employee.id,
    kind: 'LIABILITY',
    amount: original,
    remainingAfter: original,
    idempotencyKey: `recovery-liability:${created.id}`,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_RECOVERY_CREATED,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE_RECOVERY,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId: employee.organizationId,
    meta,
  })
  return created
}

export async function disputeRecovery(ctx: AccessContext, id: string, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_RECOVERY_MANAGE)
  const row = await findRecoveryById(id)
  if (!row) throw notFound('Recovery was not found.')
  await loadAccessibleEmployee(ctx, row.employeeId, row.organizationId)
  if (
    row.status === RECOVERY_STATUSES.RECOVERED ||
    row.status === RECOVERY_STATUSES.CANCELLED ||
    compareMoney(row.recoveredAmount, '0.00') > 0
  ) {
    throw conflict('A recovery that has already been collected or cancelled cannot be disputed.')
  }
  const disputed = moneyOf('disputedAmount', body.disputedAmount ?? row.originalAmount)
  const updated = await updateRecovery(id, {
    status: RECOVERY_STATUSES.DISPUTED,
    disputedAmount: disputed,
  })
  await insertRecoveryLedger({
    organizationId: row.organizationId,
    recoveryId: id,
    employeeId: row.employeeId,
    kind: 'DISPUTE',
    amount: disputed,
    remainingAfter: row.remainingAmount,
    idempotencyKey: `recovery-dispute:${id}:${Date.now()}`,
    note: body.note ? String(body.note) : undefined,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_RECOVERY_DISPUTED,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE_RECOVERY,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: row.organizationId,
    meta,
  })
  return updated
}

export async function approveRecovery(ctx: AccessContext, id: string, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_RECOVERY_APPROVE)
  const row = await findRecoveryById(id)
  if (!row) throw notFound('Recovery was not found.')
  await loadAccessibleEmployee(ctx, row.employeeId, row.organizationId)
  if (row.status === RECOVERY_STATUSES.DISPUTED && !body.resolveDispute) {
    throw conflict('Disputed recoveries cannot be approved until the dispute is resolved.')
  }
  if (!row.employeeAcknowledged && !body.employeeAcknowledged) {
    throw conflict('Employee acknowledgement is required before recovery approval.')
  }
  const approved = moneyOf('approvedAmount', body.approvedAmount ?? row.originalAmount)
  if (compareMoney(approved, row.originalAmount) > 0) {
    throw invalidField('approvedAmount', 'Approved amount cannot exceed the original liability.')
  }
  const updated = await updateRecovery(id, {
    status: RECOVERY_STATUSES.APPROVED,
    approvedAmount: approved,
    remainingAmount: approved,
    employeeAcknowledged: true,
    approvedBy: ctx.userId,
    approvedAt: new Date(),
  })
  await insertRecoveryLedger({
    organizationId: row.organizationId,
    recoveryId: id,
    employeeId: row.employeeId,
    kind: 'APPROVAL',
    amount: approved,
    remainingAfter: approved,
    idempotencyKey: `recovery-approval:${id}`,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_RECOVERY_APPROVED,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE_RECOVERY,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: row.organizationId,
    meta,
  })
  return updated
}

export async function cancelRecovery(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_RECOVERY_APPROVE)
  const row = await findRecoveryById(id)
  if (!row) throw notFound('Recovery was not found.')
  if (compareMoney(row.recoveredAmount, '0.00') > 0) {
    throw conflict('A recovered liability needs a repayment or credit adjustment instead of cancellation.')
  }
  const updated = await updateRecovery(id, {
    status: RECOVERY_STATUSES.CANCELLED,
    remainingAmount: '0.00',
  })
  await insertRecoveryLedger({
    organizationId: row.organizationId,
    recoveryId: id,
    employeeId: row.employeeId,
    kind: 'CANCEL',
    amount: row.remainingAmount,
    remainingAfter: '0.00',
    idempotencyKey: `recovery-cancel:${id}`,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_RECOVERY_CANCELLED,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE_RECOVERY,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: row.organizationId,
    meta,
  })
  return updated
}

export async function repayRecovery(ctx: AccessContext, id: string, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_RECOVERY_MANAGE)
  const row = await findRecoveryById(id)
  if (!row) throw notFound('Recovery was not found.')
  if (row.status !== RECOVERY_STATUSES.APPROVED && row.status !== RECOVERY_STATUSES.PARTIALLY_RECOVERED) {
    throw conflict('Only approved recoveries can receive a direct repayment.')
  }
  const amount = moneyOf('amount', body.amount)
  if (compareMoney(amount, row.remainingAmount) > 0) {
    throw invalidField('amount', 'Repayment cannot exceed the remaining balance.')
  }
  const remaining = subtractMoney(row.remainingAmount, amount)
  const nextRecovered = addMoney(row.recoveredAmount, amount)
  const updated = await updateRecovery(id, {
    remainingAmount: remaining,
    recoveredAmount: nextRecovered,
    status: compareMoney(remaining, '0.00') === 0 ? RECOVERY_STATUSES.RECOVERED : RECOVERY_STATUSES.PARTIALLY_RECOVERED,
  })
  await insertRecoveryLedger({
    organizationId: row.organizationId,
    recoveryId: id,
    employeeId: row.employeeId,
    kind: 'DIRECT_REPAYMENT',
    amount,
    remainingAfter: remaining,
    idempotencyKey: `recovery-direct:${id}:${String(body.reference ?? Date.now())}`,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_RECOVERY_REPAID,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE_RECOVERY,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: row.organizationId,
    meta,
  })
  return updated
}

export async function listRecoveriesService(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.HR_RECOVERY_VIEW)
  const organizationId = await requireHrOrganization(ctx, query.organizationId as string | undefined)
  const { page, pageSize, skip } = pageOf(query)
  const result = await listRecoveries({
    organizationId,
    employeeId: query.employeeId ? String(query.employeeId) : undefined,
    status: query.status ? String(query.status).toUpperCase() : undefined,
    skip,
    limit: pageSize,
  })
  return {
    items: result.items.map((row) => ({ ...row, status: toPublicEnum(row.status as never), sourceType: toPublicEnum(row.sourceType as never) })),
    page,
    pageSize,
    total: result.total,
  }
}

export async function createEncashment(ctx: AccessContext, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_ENCASHMENT_MANAGE)
  const employee = await loadAccessibleEmployee(ctx, String(body.employeeId), body.organizationId as string | undefined)
  if (!isLeaveDaysString(String(body.days))) throw invalidField('days', 'Leave days must be a decimal day value.')
  const days = normalizeLeaveDays(String(body.days))
  const dailyRate = moneyOf('dailyRate', body.dailyRate)
  const year = Number(body.periodYear ?? new Date().getUTCFullYear())
  const leaveType = await findLeaveTypeById(String(body.leaveTypeId))
  if (!leaveType || leaveType.organizationId !== employee.organizationId) throw notFound('Leave type was not found.')
  const balance = await findLeaveBalance(employee.organizationId, employee.id, leaveType.id, year)
  if (!balance) throw notFound('Leave balance was not found.')
  if (compareLeaveDays(days, balance.availableDays) > 0) {
    throw invalidField('days', 'Encashment cannot exceed the available leave balance.')
  }
  const dayCount = Number(days)
  if (!Number.isInteger(dayCount) || dayCount <= 0) {
    throw invalidField('days', 'Encashment currently requires a whole number of days.')
  }
  const amount = multiplyMoney(dailyRate, dayCount)
  const created = await insertEncashment({
    organizationId: employee.organizationId,
    legalEntityId: employee.legalEntityId,
    branchId: employee.branchId,
    employeeId: employee.id,
    leaveTypeId: leaveType.id,
    leaveBalanceId: balance.id,
    payrollPeriodId: body.payrollPeriodId,
    days,
    dailyRate,
    amount,
    currency: String(body.currency ?? 'AED').toUpperCase(),
    status: ENCASHMENT_STATUSES.DRAFT,
    idempotencyKey: `encash:${employee.id}:${leaveType.id}:${year}:${days}:${dailyRate}`,
    createdBy: ctx.userId,
  })
  if (!created) throw conflict('This leave encashment was already recorded.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_ENCASHMENT_CREATED,
    entityType: AUDIT_ENTITY_TYPES.LEAVE_ENCASHMENT,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId: employee.organizationId,
    meta,
  })
  return created
}

export async function approveEncashment(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.LEAVE_APPROVE)
  const row = await findEncashmentById(id)
  if (!row) throw notFound('Leave encashment was not found.')
  if (row.status !== ENCASHMENT_STATUSES.DRAFT) throw conflict('Only draft encashments can be approved.')
  const current = await findLeaveBalanceById(row.leaveBalanceId)
  if (!current || current.organizationId !== row.organizationId || current.employeeId !== row.employeeId) {
    throw notFound('Leave balance was not found.')
  }
  if (compareLeaveDays(row.days, current.availableDays) > 0) {
    throw conflict('Available leave changed before encashment approval.')
  }
  const nextAvailable = subtractLeaveDays(current.availableDays, row.days)
  const nextUsed = addLeaveDays(current.usedDays, row.days)
  const updatedBalance = await updateLeaveBalanceOptimistic(current.id, current.version, {
    availableDays: nextAvailable,
    usedDays: nextUsed,
  })
  if (!updatedBalance) throw conflict('Leave balance changed. Retry the encashment approval.')
  await insertLeaveBalanceTx({
    organizationId: row.organizationId,
    employeeId: row.employeeId,
    leaveTypeId: row.leaveTypeId,
    leaveBalanceId: current.id,
    type: LEAVE_BALANCE_TX_TYPES.USAGE,
    days: row.days,
    balanceAfter: nextAvailable,
    idempotencyKey: `encash-usage:${id}`,
    note: 'Leave encashment',
    createdBy: ctx.userId,
  })
  const updated = await updateEncashment(id, {
    status: ENCASHMENT_STATUSES.APPROVED,
    approvedBy: ctx.userId,
    approvedAt: new Date(),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_ENCASHMENT_APPROVED,
    entityType: AUDIT_ENTITY_TYPES.LEAVE_ENCASHMENT,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: row.organizationId,
    meta,
  })
  return updated
}

export async function listEncashmentsService(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.LEAVE_VIEW)
  const organizationId = await requireHrOrganization(ctx, query.organizationId as string | undefined)
  const { page, pageSize, skip } = pageOf(query)
  const result = await listEncashments({
    organizationId,
    employeeId: query.employeeId ? String(query.employeeId) : undefined,
    status: query.status ? String(query.status).toUpperCase() : undefined,
    skip,
    limit: pageSize,
  })
  return {
    items: result.items.map((row) => ({ ...row, status: toPublicEnum(row.status as never) })),
    page,
    pageSize,
    total: result.total,
  }
}

export async function createSettlement(ctx: AccessContext, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_SETTLEMENT_MANAGE)
  const employee = await loadAccessibleEmployee(ctx, String(body.employeeId), body.organizationId as string | undefined)
  const existing = await findOpenSettlementForEmployee(employee.organizationId, employee.id)
  if (existing) throw conflict('This employee already has an open or completed final settlement.')
  const preview = await previewSettlementAmounts(ctx, {
    organizationId: employee.organizationId,
    employeeId: employee.id,
    payrollAlreadySettled: Boolean(body.payrollAlreadySettled),
    lastWorkingDate: String(body.lastWorkingDate),
  })
  const amounts = {
    outstandingSalary: preview.outstandingSalary,
    eligibleCommission: preview.eligibleCommission,
    approvedReimbursements: preview.approvedReimbursements,
    leaveEncashment: preview.leaveEncashment,
    gratuityAmount: moneyOf(
      'gratuityAmount',
      body.gratuityAmount && String(body.gratuityAmount) !== '0.00'
        ? body.gratuityAmount
        : preview.gratuityAmount,
    ),
    outstandingAdvances: preview.outstandingAdvances,
    authorizedRecoveries: preview.authorizedRecoveries,
  }
  const netPayable = settlementNet(amounts)
  const settlementNumber = await nextHrFinanceNumber(employee.organizationId, 'settlement', 'FS')
  const created = await insertSettlement({
    organizationId: employee.organizationId,
    legalEntityId: employee.legalEntityId,
    branchId: employee.branchId,
    employeeId: employee.id,
    settlementNumber,
    reason: String(body.reason).toUpperCase(),
    lastWorkingDate: new Date(String(body.lastWorkingDate)),
    noticeDays: Number(body.noticeDays ?? 0),
    ...amounts,
    netPayable,
    currency: String(body.currency ?? 'AED').toUpperCase(),
    assetClearance: Boolean(body.assetClearance),
    cashierClearance: Boolean(body.cashierClearance),
    notes: body.notes,
    status: SETTLEMENT_STATUSES.DRAFT,
    payrollAlreadySettled: Boolean(body.payrollAlreadySettled),
    createdBy: ctx.userId,
  })
  if (!created) throw conflict('This employee already has an open or completed final settlement.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_SETTLEMENT_CREATED,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE_SETTLEMENT,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId: employee.organizationId,
    meta,
  })
  return created
}

export async function approveSettlement(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_SETTLEMENT_APPROVE)
  const row = await findSettlementById(id)
  if (!row) throw notFound('Final settlement was not found.')
  if (
    row.status !== SETTLEMENT_STATUSES.DRAFT &&
    row.status !== SETTLEMENT_STATUSES.PENDING_APPROVAL &&
    row.status !== SETTLEMENT_STATUSES.HR_APPROVED
  ) {
    throw conflict('Only a draft or HR-approved settlement can be approved.')
  }
  const elevated = ctx.roleCodes.some((code) =>
    ['SUPER_ADMIN', 'ADMIN', 'ORG_ADMIN', 'MANAGER', 'BRANCH_MANAGER'].includes(code),
  )
  if (row.createdBy === ctx.userId && !ctx.accessAllOrganizations && !elevated) {
    throw conflict('The settlement preparer cannot approve the same settlement.')
  }
  const hrStep = row.status !== SETTLEMENT_STATUSES.HR_APPROVED
  if (
    !hrStep &&
    row.hrApprovedBy === ctx.userId &&
    !ctx.accessAllOrganizations &&
    !elevated
  ) {
    throw conflict('Legal approval must be completed by a different approver.')
  }
  const updated = await updateSettlement(id, hrStep
    ? {
        status: SETTLEMENT_STATUSES.HR_APPROVED,
        hrApprovedBy: ctx.userId,
        hrApprovedAt: new Date(),
      }
    : {
        status: SETTLEMENT_STATUSES.APPROVED,
        legalApprovedBy: ctx.userId,
        legalApprovedAt: new Date(),
        approvedBy: ctx.userId,
        approvedAt: new Date(),
      })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_SETTLEMENT_APPROVED,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE_SETTLEMENT,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: row.organizationId,
    meta,
  })
  return updated
}

export async function postSettlement(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_SETTLEMENT_APPROVE)
  const row = await findSettlementById(id)
  if (!row) throw notFound('Final settlement was not found.')
  if (row.status !== SETTLEMENT_STATUSES.APPROVED) throw conflict('Only an approved settlement can be posted.')
  const employee = await findEmployeeById(row.employeeId)
  if (
    employee &&
    ['ACTIVE', 'PROBATION', 'CONFIRMED', 'ON_LEAVE', 'SUSPENDED'].includes(employee.status)
  ) {
    await changeEmployeeStatus(
      ctx,
      employee.id,
      {
        status: row.reason === 'RESIGNATION' ? EMPLOYMENT_STATUSES.RESIGNED : EMPLOYMENT_STATUSES.TERMINATED,
        reason: `Final settlement ${row.settlementNumber}`,
      },
      meta,
    )
  }
  const updated = await updateSettlement(id, { status: SETTLEMENT_STATUSES.POSTED })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_SETTLEMENT_POSTED,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE_SETTLEMENT,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: row.organizationId,
    metadata: { netPayable: row.netPayable },
    meta,
  })
  return updated
}

export async function previewSettlementService(
  ctx: AccessContext,
  query: { organizationId?: string; employeeId: string; payrollAlreadySettled?: boolean; lastWorkingDate?: string },
) {
  return previewSettlementAmounts(ctx, query)
}

export async function listSettlementsService(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.HR_SETTLEMENT_VIEW)
  const organizationId = await requireHrOrganization(ctx, query.organizationId as string | undefined)
  const { page, pageSize, skip } = pageOf(query)
  const result = await listSettlements({
    organizationId,
    employeeId: query.employeeId ? String(query.employeeId) : undefined,
    status: query.status ? String(query.status).toUpperCase() : undefined,
    skip,
    limit: pageSize,
  })
  return {
    items: result.items.map((row) => ({
      ...row,
      status: toPublicEnum(row.status as never),
      reason: toPublicEnum(row.reason as never),
    })),
    page,
    pageSize,
    total: result.total,
  }
}

export async function lockPayrollInputs(ctx: AccessContext, body: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ATTENDANCE_APPROVE)
  const organizationId = await requireHrOrganization(ctx, body.organizationId as string | undefined)
  const locked = await upsertPayrollInputLock({
    organizationId,
    legalEntityId: String(body.legalEntityId),
    periodStart: String(body.periodStart).slice(0, 10),
    periodEnd: String(body.periodEnd).slice(0, 10),
    lockedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_PAYROLL_INPUTS_LOCKED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_INPUT_LOCK,
    entityId: locked.id,
    actorUserId: ctx.userId,
    organizationId,
    meta,
  })
  return locked
}

export async function listPayrollInputLocksService(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ATTENDANCE_VIEW)
  const organizationId = await requireHrOrganization(ctx, query.organizationId as string | undefined)
  return { items: await listPayrollInputLocks(organizationId) }
}

export async function loadPayrollFinanceInputs(organizationId: string, payrollPeriodId: string, employeeIds: string[]) {
  const [commissions, recoveries, encashments] = await Promise.all([
    listApprovedCommissionsForPeriod(organizationId, payrollPeriodId, employeeIds),
    listApprovedRecoveriesForEmployees(organizationId, employeeIds),
    listApprovedEncashmentsForPeriod(organizationId, payrollPeriodId, employeeIds),
  ])
  return { commissions, recoveries, encashments }
}

export async function markCommissionPayrollAllocated(ids: string[], payrollRunId: string) {
  for (const id of ids) {
    await updateCommissionEntry(id, { status: COMMISSION_STATUSES.PAYROLL_ALLOCATED, payrollRunId })
  }
}

export async function markCommissionPaid(ids: string[]) {
  for (const id of ids) {
    await updateCommissionEntry(id, { status: COMMISSION_STATUSES.PAID })
  }
}

export async function markEncashmentPayrollAllocated(ids: string[]) {
  for (const id of ids) {
    await updateEncashment(id, { status: ENCASHMENT_STATUSES.PAYROLL_ALLOCATED })
  }
}

export async function markEncashmentPaid(ids: string[]) {
  for (const id of ids) {
    await updateEncashment(id, { status: ENCASHMENT_STATUSES.PAID })
  }
}

export async function applyRecoveryFromPayroll(recoveryId: string, amount: string, operationKey: string) {
  const row = await findRecoveryById(recoveryId)
  if (!row) return null
  if (row.processedPayrollKeys.includes(operationKey)) return row
  const remaining = subtractMoney(row.remainingAmount, amount)
  const recovered = addMoney(row.recoveredAmount, amount)
  return applyRecoveryPayroll(
    recoveryId,
    amount,
    remaining,
    recovered,
    compareMoney(remaining, '0.00') === 0 ? RECOVERY_STATUSES.RECOVERED : RECOVERY_STATUSES.PARTIALLY_RECOVERED,
    operationKey,
  )
}

export { dateKey }
