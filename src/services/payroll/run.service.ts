import { createHash } from 'node:crypto'
import {
  CLOSED_PAYROLL_STATUSES,
  PAYROLL_CALCULATION_VERSION,
  PAYROLL_FORMULA_STATUSES,
  PAYROLL_PAYMENT_METHODS,
  PAYROLL_PAYMENT_STATUSES,
  PAYROLL_PERIOD_STATUSES,
  PAYROLL_RUN_STATUSES,
  PAYSLIP_STATUSES,
} from '../../constants/payroll.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { WORKING_EMPLOYMENT_STATUSES } from '../../constants/hr.js'
import { ADVANCE_KINDS } from '../../constants/hr-finance.js'
import { ATTENDANCE_STATUSES, LEAVE_REQUEST_STATUSES } from '../../constants/workforce.js'
import { findEmployeeById, listEmployees } from '../../repositories/hr/hr.repository.js'
import {
  deleteCalculationsForRun,
  applyAdvancePayrollRepayment,
  findActivePrimaryAssignment,
  findLatestRunForPeriod,
  findPayrollFormula,
  findPayrollPeriodById,
  findPayrollRunById,
  findPreviousPayrollPeriod,
  findRunByBankFileHash,
  insertPayrollApproval,
  insertPayrollPayment,
  insertPayrollRun,
  insertPayslip,
  listActiveAdvancesForEmployees,
  listApprovedAdjustmentsForPeriod,
  listApprovedBonusesForPeriod,
  listApprovedDeductionsForPeriod,
  listApprovedOvertimeForPeriod,
  listCalculationsForRun,
  listPaymentsForRun,
  listPayrollRuns,
  lockPayslipsForRun,
  nextPayrollSequence,
  findPaymentByIdempotency,
  findPayslipByRunEmployee,
  transitionPayment,
  transitionPayrollRun,
  updatePayrollPeriod,
  updatePayrollRun,
  upsertPayrollCalculation,
} from '../../repositories/payroll/payroll.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, forbiddenError, invalidField, notFound } from '../../utils/httpErrors.js'
import { addMoney } from '../../utils/money.js'
import { assertPermission, hasPermission } from '../authorization/authorization.service.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { postPayrollAccrual, postPayrollPaymentClearing } from './accounting-bridge.service.js'
import { calculateEmployeePayroll } from './calculation.engine.js'
import {
  applyRecoveryFromPayroll,
  loadPayrollFinanceInputs,
  markCommissionPaid,
  markCommissionPayrollAllocated,
  markEncashmentPaid,
  markEncashmentPayrollAllocated,
} from '../hr-finance/hr-finance.service.js'
import { findOpenSettlementForEmployee } from '../../repositories/hr-finance/hr-finance.repository.js'
import {
  findLeaveTypeById,
  listAttendance,
  listLeaveRequests,
} from '../../repositories/workforce/workforce.repository.js'
import {
  assertBranchInOrg,
  branchScopeForList,
  requirePayrollOrganization,
} from './payroll-access.js'
import { mapCalculation, mapPayment, mapPayslip, mapRun } from './payroll.mapper.js'
import { emitPayrollNotificationIntent } from './payroll-notifications.js'

function parsePage(query: { page?: number; pageSize?: number }) {
  const page = Math.max(1, Number(query.page ?? 1))
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20)))
  return { page, pageSize, skip: (page - 1) * pageSize }
}

async function loadAccessibleRun(ctx: AccessContext, id: string) {
  const run = await findPayrollRunById(id)
  if (!run) throw notFound('Payroll run was not found.')
  await requirePayrollOrganization(ctx, run.organizationId)
  if (run.branchId) {
    const { hasBranchAccess } = await import('../authorization/authorization.service.js')
    if (!hasBranchAccess(ctx, run.branchId, run.organizationId)) {
      throw notFound('Payroll run was not found.')
    }
  }
  return run
}

export async function createPayrollRun(
  ctx: AccessContext,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_CREATE)
  const period = await findPayrollPeriodById(String(body.payrollPeriodId))
  if (!period) throw notFound('Payroll period was not found.')
  await requirePayrollOrganization(ctx, period.organizationId)
  if (period.status === PAYROLL_PERIOD_STATUSES.CANCELLED) {
    throw conflict('Cannot create a run for a cancelled period.')
  }
  if (
    CLOSED_PAYROLL_STATUSES.includes(period.status as (typeof CLOSED_PAYROLL_STATUSES)[number]) ||
    period.status === PAYROLL_PERIOD_STATUSES.PAID
  ) {
    throw conflict('Cannot create a run for a closed payroll period.')
  }
  const existingRun = await findLatestRunForPeriod(period.organizationId, period.id)
  if (existingRun) {
    throw conflict('A payroll run already exists for this period.')
  }
  if (body.branchId) await assertBranchInOrg(String(body.branchId), period.organizationId)

  const seq = await nextPayrollSequence(period.organizationId, 'payroll_run')
  const runNumber = `PR-${String(seq).padStart(6, '0')}`

  const created = await insertPayrollRun({
    organizationId: period.organizationId,
    legalEntityId: period.legalEntityId,
    branchId: body.branchId ?? period.branchId,
    payrollPeriodId: period.id,
    runNumber,
    status: PAYROLL_RUN_STATUSES.OPEN,
    currency: period.currency,
    calculationVersion: PAYROLL_CALCULATION_VERSION,
    notes: body.notes ? String(body.notes).trim() : undefined,
    createdBy: ctx.userId,
  })

  await updatePayrollPeriod(period.id, {
    status: PAYROLL_PERIOD_STATUSES.PROCESSING,
    updatedBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_RUN_CREATED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId: period.organizationId,
    metadata: { runNumber, payrollPeriodId: period.id },
    meta,
  })

  await emitPayrollNotificationIntent({
    organizationId: period.organizationId,
    payrollRunId: created.id,
    kind: 'payroll.run.created',
    intentKey: `payroll.run.created:${created.id}`,
    payload: { runNumber },
    meta,
  })

  return mapRun(created, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW))
}

export async function listPayrollRunsService(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_VIEW)
  const organizationId = await requirePayrollOrganization(ctx, query.organizationId as string | undefined)
  const { page, pageSize, skip } = parsePage(query as { page?: number; pageSize?: number })
  const result = await listPayrollRuns({
    organizationId,
    payrollPeriodId: query.payrollPeriodId ? String(query.payrollPeriodId) : undefined,
    status: query.status ? String(query.status).toUpperCase() : undefined,
    limit: pageSize,
    skip,
  })
  const sensitive = hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW)
  return {
    items: result.items.map((row) => mapRun(row, sensitive)),
    page,
    pageSize,
    total: result.total,
  }
}

export async function getPayrollRunService(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_VIEW)
  const run = await loadAccessibleRun(ctx, id)
  return mapRun(run, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW))
}

export async function calculatePayrollRun(
  ctx: AccessContext,
  id: string,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_CALCULATE)
  const run = await loadAccessibleRun(ctx, id)
  const editable = [
    PAYROLL_RUN_STATUSES.OPEN,
    PAYROLL_RUN_STATUSES.PROCESSING,
    PAYROLL_RUN_STATUSES.CALCULATED,
  ]
  if (!editable.includes(run.status as (typeof editable)[number])) {
    throw conflict('Payroll run cannot be recalculated in its current status.')
  }

  const period = await findPayrollPeriodById(run.payrollPeriodId)
  if (!period) throw notFound('Payroll period was not found.')
  if (CLOSED_PAYROLL_STATUSES.includes(period.status as (typeof CLOSED_PAYROLL_STATUSES)[number])) {
    throw conflict('Closed payroll periods cannot be recalculated.')
  }

  const locked = await transitionPayrollRun(run.id, editable, {
    status: PAYROLL_RUN_STATUSES.PROCESSING,
    updatedBy: ctx.userId,
  })
  if (!locked) throw conflict('Payroll run is being processed by another user.')

  const isRecalc = run.status === PAYROLL_RUN_STATUSES.CALCULATED
  if (isRecalc) {
    await deleteCalculationsForRun(run.id)
  }

  const branchIds = run.branchId ? [run.branchId] : branchScopeForList(ctx)
  const employees = await listEmployees({
    organizationId: run.organizationId,
    legalEntityId: run.legalEntityId,
    branchIds,
    statuses: [...WORKING_EMPLOYMENT_STATUSES, 'ON_LEAVE'],
    skip: 0,
    take: 5000,
  })

  const employeeById = new Map(employees.items.map((row) => [row.id, row]))
  for (const approval of run.inactiveExceptionApprovals ?? []) {
    if (employeeById.has(approval.employeeId)) continue
    const extra = await findEmployeeById(approval.employeeId)
    if (extra && extra.organizationId === run.organizationId) employeeById.set(extra.id, extra)
  }
  const payrollEmployees = [...employeeById.values()]
  const employeeIds = payrollEmployees.map((e) => e.id)
  const [bonuses, deductions, adjustments, overtime, advances, financeInputs] = await Promise.all([
    listApprovedBonusesForPeriod(run.organizationId, period.id, employeeIds),
    listApprovedDeductionsForPeriod(run.organizationId, period.id, employeeIds),
    listApprovedAdjustmentsForPeriod(run.organizationId, period.id, employeeIds),
    listApprovedOvertimeForPeriod(
      run.organizationId,
      period.id,
      employeeIds,
      period.startDate,
      period.endDate,
    ),
    listActiveAdvancesForEmployees(run.organizationId, employeeIds),
    loadPayrollFinanceInputs(run.organizationId, period.id, employeeIds),
  ])
  const formula = await findPayrollFormula(run.organizationId)
  if (!formula || formula.status !== PAYROLL_FORMULA_STATUSES.APPROVED) {
    throw conflict('Approve payroll formulas with HR, legal, and finance before calculating.')
  }
  const leave = await listLeaveRequests({
    organizationId: run.organizationId,
    status: LEAVE_REQUEST_STATUSES.APPROVED,
    fromDate: period.startDate.toISOString().slice(0, 10),
    toDate: period.endDate.toISOString().slice(0, 10),
    skip: 0,
    limit: 5000,
  })
  const unpaidDaysByEmployee = new Map<string, string>()
  for (const request of leave.items) {
    const leaveType = await findLeaveTypeById(request.leaveTypeId)
    if (!leaveType || leaveType.paid) continue
    const current = unpaidDaysByEmployee.get(request.employeeId) ?? '0.00'
    unpaidDaysByEmployee.set(
      request.employeeId,
      addMoney(current, request.daysRequested.includes('.') ? request.daysRequested : `${request.daysRequested}.00`),
    )
  }
  const absences = await listAttendance({
    organizationId: run.organizationId,
    fromDate: period.startDate.toISOString().slice(0, 10),
    toDate: period.endDate.toISOString().slice(0, 10),
    skip: 0,
    limit: 5000,
  })
  const employeeIdSet = new Set(employeeIds)
  for (const row of absences.items) {
    if (!employeeIdSet.has(row.employeeId)) continue
    const extra =
      row.status === ATTENDANCE_STATUSES.ABSENT
        ? '1.00'
        : row.status === ATTENDANCE_STATUSES.HALF_DAY
          ? '0.50'
          : null
    if (!extra) continue
    const current = unpaidDaysByEmployee.get(row.employeeId) ?? '0.00'
    unpaidDaysByEmployee.set(row.employeeId, addMoney(current, extra))
  }

  const asOf = period.endDate
  let grossTotal = '0.00'
  let reimbursementTotal = '0.00'
  let deductionTotal = '0.00'
  let netTotal = '0.00'
  let employerCostTotal = '0.00'
  let exceptionCount = 0

  for (const employee of payrollEmployees) {
    const settlement = await findOpenSettlementForEmployee(run.organizationId, employee.id)
    if (settlement && (settlement.status === 'POSTED' || settlement.status === 'PAID')) {
      continue
    }
    const assignments = await findActivePrimaryAssignment(
      run.organizationId,
      employee.id,
      asOf,
    )
    const assignment = assignments[0] ?? null
    const result = calculateEmployeePayroll({
      employee,
      assignment,
      duplicateAssignment: assignments.length > 1,
      currency: run.currency,
      bonuses: bonuses.filter((b) => b.employeeId === employee.id),
      deductions: deductions.filter((d) => d.employeeId === employee.id),
      adjustments: adjustments.filter((a) => a.employeeId === employee.id),
      overtime: overtime.filter((o) => o.employeeId === employee.id),
      advances: advances.filter(
        (a) =>
          a.employeeId === employee.id &&
          (a.kind === ADVANCE_KINDS.SALARY_ADVANCE || a.kind === ADVANCE_KINDS.LOAN),
      ),
      unpaidLeaveDays: unpaidDaysByEmployee.get(employee.id),
      unpaidLeaveDivisor: formula.unpaidLeaveDivisor,
      dailyRateBasis: formula.dailyRateBasis,
      inactiveExceptionApproved: (run.inactiveExceptionApprovals ?? []).some(
        (row) => row.employeeId === employee.id,
      ),
      commissions: financeInputs.commissions.filter((row) => row.employeeId === employee.id),
      recoveries: financeInputs.recoveries.filter((row) => row.employeeId === employee.id),
      encashments: financeInputs.encashments.filter((row) => row.employeeId === employee.id),
    })

    await upsertPayrollCalculation({
      organizationId: run.organizationId,
      legalEntityId: result.legalEntityId,
      branchId: result.branchId,
      payrollPeriodId: period.id,
      payrollRunId: run.id,
      employeeId: result.employeeId,
      employeeNumber: result.employeeNumber,
      compensationAssignmentId: result.compensationAssignmentId,
      calculationVersion: result.calculationVersion,
      currency: result.currency,
      earnings: result.earnings,
      reimbursements: result.reimbursements,
      deductions: result.deductions,
      employerContributions: result.employerContributions,
      grossPay: result.grossPay,
      reimbursementTotal: result.reimbursementTotal,
      totalDeductions: result.totalDeductions,
      netPay: result.netPay,
      employerCost: result.employerCost,
      exceptions: result.exceptions,
      hasExceptions: result.hasExceptions,
      snapshot: result.snapshot,
      calculatedAt: new Date(),
      calculatedBy: ctx.userId,
    })

    if (!result.hasExceptions) {
      grossTotal = addMoney(grossTotal, result.grossPay)
      reimbursementTotal = addMoney(reimbursementTotal, result.reimbursementTotal)
      deductionTotal = addMoney(deductionTotal, result.totalDeductions)
      netTotal = addMoney(netTotal, result.netPay)
      employerCostTotal = addMoney(employerCostTotal, result.employerCost)
    } else {
      exceptionCount += 1
    }
  }

  const updated = await transitionPayrollRun(run.id, PAYROLL_RUN_STATUSES.PROCESSING, {
    status: PAYROLL_RUN_STATUSES.CALCULATED,
    employeeCount: payrollEmployees.length,
    exceptionCount,
    grossTotal,
    reimbursementTotal,
    deductionTotal,
    netTotal,
    employerCostTotal,
    calculatedAt: new Date(),
    calculatedBy: ctx.userId,
    calculationVersion: PAYROLL_CALCULATION_VERSION,
    recalculationCount: isRecalc ? run.recalculationCount + 1 : run.recalculationCount,
    lastRecalculationReason: isRecalc
      ? String(body.reason ?? 'Recalculation after input correction')
      : undefined,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Failed to finalize payroll calculation.')

  await updatePayrollPeriod(period.id, {
    status: PAYROLL_PERIOD_STATUSES.CALCULATED,
    updatedBy: ctx.userId,
  })

  await recordAuditEvent({
    action: isRecalc ? AUDIT_ACTIONS.PAYROLL_RUN_RECALCULATED : AUDIT_ACTIONS.PAYROLL_RUN_CALCULATED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: {
      employeeCount: payrollEmployees.length,
      exceptionCount,
      recalculation: isRecalc,
    },
    meta,
  })

  await emitPayrollNotificationIntent({
    organizationId: run.organizationId,
    payrollRunId: run.id,
    kind: 'payroll.run.calculated',
    intentKey: `payroll.run.calculated:${run.id}:${updated.recalculationCount}`,
    payload: { runNumber: run.runNumber, exceptionCount },
    meta,
  })

  return mapRun(updated, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW))
}

export async function reviewPayrollRun(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_VIEW)
  const run = await loadAccessibleRun(ctx, id)
  const calculations = await listCalculationsForRun(run.id)
  const sensitive = hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW)
  const period = await findPayrollPeriodById(run.payrollPeriodId)
  const previousPeriod = period
    ? await findPreviousPayrollPeriod(run.organizationId, run.legalEntityId, period.startDate)
    : null
  const previousRun = previousPeriod
    ? await findLatestRunForPeriod(run.organizationId, previousPeriod.id)
    : null
  const previousCalcs = previousRun ? await listCalculationsForRun(previousRun.id) : []
  const previousByEmployee = new Map(previousCalcs.map((row) => [row.employeeId, row]))
  return {
    run: mapRun(run, sensitive),
    calculations: calculations.map((c) => {
      const mapped = mapCalculation(c, sensitive)
      const previous = previousByEmployee.get(c.employeeId)
      return {
        ...mapped,
        previousNetPay: sensitive ? previous?.netPay ?? null : undefined,
        previousGrossPay: sensitive ? previous?.grossPay ?? null : undefined,
      }
    }),
    exceptions: calculations.filter((c) => c.hasExceptions).map((c) => mapCalculation(c, false)),
  }
}

export async function submitPayrollRun(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_CALCULATE)
  const run = await loadAccessibleRun(ctx, id)
  if (run.exceptionCount > 0) {
    throw conflict('Resolve calculation exceptions before submitting for approval.')
  }
  const updated = await transitionPayrollRun(run.id, PAYROLL_RUN_STATUSES.CALCULATED, {
    status: PAYROLL_RUN_STATUSES.HR_REVIEW,
    submittedAt: new Date(),
    submittedBy: ctx.userId,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Payroll run cannot be submitted in its current status.')

  await updatePayrollPeriod(run.payrollPeriodId, {
    status: PAYROLL_PERIOD_STATUSES.HR_REVIEW,
    updatedBy: ctx.userId,
  })

  await insertPayrollApproval({
    organizationId: run.organizationId,
    payrollRunId: run.id,
    action: 'SUBMIT',
    actorUserId: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_RUN_SUBMITTED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    meta,
  })

  await emitPayrollNotificationIntent({
    organizationId: run.organizationId,
    payrollRunId: run.id,
    kind: 'payroll.run.pending_approval',
    intentKey: `payroll.run.pending_approval:${run.id}`,
    payload: { runNumber: run.runNumber },
    meta,
  })

  return mapRun(updated, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW))
}

/** Org Admin / Branch Manager may complete payroll in their own tenant (including self-approve). */
function canBypassPayrollSeparationOfDuties(ctx: AccessContext): boolean {
  if (ctx.accessAllOrganizations) return true
  const codes = new Set(ctx.roleCodes.map((code) => code.toUpperCase()))
  return (
    codes.has('ORG_ADMIN') ||
    codes.has('ADMIN') ||
    codes.has('BRANCH_MANAGER') ||
    codes.has('MANAGER')
  )
}

export async function hrReviewPayrollRun(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_APPROVE)
  const run = await loadAccessibleRun(ctx, id)
  const from: Array<(typeof PAYROLL_RUN_STATUSES)[keyof typeof PAYROLL_RUN_STATUSES]> = [
    PAYROLL_RUN_STATUSES.HR_REVIEW,
    PAYROLL_RUN_STATUSES.PENDING_APPROVAL,
  ]
  if (!from.includes(run.status as (typeof from)[number])) {
    throw conflict('Payroll run is not waiting for HR review.')
  }
  const updated = await transitionPayrollRun(run.id, from, {
    status: PAYROLL_RUN_STATUSES.FINANCE_APPROVAL,
    hrReviewedAt: new Date(),
    hrReviewedBy: ctx.userId,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Payroll run cannot complete HR review in its current status.')
  await updatePayrollPeriod(run.payrollPeriodId, {
    status: PAYROLL_PERIOD_STATUSES.FINANCE_APPROVAL,
    updatedBy: ctx.userId,
  })
  await insertPayrollApproval({
    organizationId: run.organizationId,
    payrollRunId: run.id,
    action: 'HR_REVIEW',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_RUN_APPROVED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { stage: 'hr_review' },
    meta,
  })
  return mapRun(updated, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW))
}

export async function approvePayrollRun(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_APPROVE)
  const run = await loadAccessibleRun(ctx, id)

  // Separation of duties: keep for limited roles; org admin/manager may approve their own run.
  if (!canBypassPayrollSeparationOfDuties(ctx)) {
    if (run.submittedBy && run.submittedBy === ctx.userId) {
      throw forbiddenError('You cannot approve a payroll run you submitted.')
    }
    if (run.calculatedBy && run.calculatedBy === ctx.userId) {
      throw forbiddenError('You cannot approve a payroll run you calculated.')
    }
  }

  const period = await findPayrollPeriodById(run.payrollPeriodId)
  if (!period) throw notFound('Payroll period was not found.')

  const alreadyApproved =
    run.status === PAYROLL_RUN_STATUSES.APPROVED || run.status === PAYROLL_RUN_STATUSES.POSTED
  if (!alreadyApproved) {
    const financeReady = [
      PAYROLL_RUN_STATUSES.FINANCE_APPROVAL,
      PAYROLL_RUN_STATUSES.PENDING_APPROVAL,
    ]
    if (!financeReady.includes(run.status as (typeof financeReady)[number])) {
      throw conflict('Payroll run cannot be approved in its current status.')
    }
    const updated = await transitionPayrollRun(run.id, financeReady, {
      status: PAYROLL_RUN_STATUSES.POSTED,
      approvedAt: new Date(),
      approvedBy: ctx.userId,
      financeApprovedAt: new Date(),
      financeApprovedBy: ctx.userId,
      updatedBy: ctx.userId,
    })
    if (!updated) throw conflict('Payroll run cannot be approved in its current status.')
    await insertPayrollApproval({
      organizationId: run.organizationId,
      payrollRunId: run.id,
      action: 'FINANCE_APPROVE',
      actorUserId: ctx.userId,
    })
  }

  const calculations = await listCalculationsForRun(run.id)
  const commissionIds = calculations.flatMap((calc) =>
    calc.earnings.concat(calc.deductions).filter((line) => line.source === 'commission' && line.sourceId).map((line) => String(line.sourceId)),
  )
  const encashmentIds = calculations.flatMap((calc) =>
    calc.earnings.filter((line) => line.source === 'encashment' && line.sourceId).map((line) => String(line.sourceId)),
  )
  await markCommissionPayrollAllocated(commissionIds, run.id)
  await markEncashmentPayrollAllocated(encashmentIds)
  for (const calc of calculations) {
    if (calc.hasExceptions) continue
    const existingPayslip = await findPayslipByRunEmployee(run.id, calc.employeeId)
    if (!existingPayslip) {
      const seq = await nextPayrollSequence(run.organizationId, 'payslip')
      const payslipNumber = `PS-${period.periodNumber}-${String(seq).padStart(5, '0')}`
      await insertPayslip({
        organizationId: run.organizationId,
        legalEntityId: calc.legalEntityId,
        branchId: calc.branchId,
        payrollPeriodId: period.id,
        payrollRunId: run.id,
        payrollCalculationId: calc.id,
        employeeId: calc.employeeId,
        employeeNumber: calc.employeeNumber,
        payslipNumber,
        currency: calc.currency,
        payDate: period.payDate,
        earnings: calc.earnings,
        reimbursements: calc.reimbursements,
        deductions: calc.deductions,
        employerContributions: calc.employerContributions,
        grossSalary: calc.grossPay,
        reimbursementTotal: calc.reimbursementTotal,
        totalDeductions: calc.totalDeductions,
        netSalary: calc.netPay,
        employerCost: calc.employerCost,
        status: PAYSLIP_STATUSES.AVAILABLE,
        documentPayload: {
          payslipNumber,
          employeeNumber: calc.employeeNumber,
          currency: calc.currency,
          payDate: period.payDate.toISOString(),
          periodName: period.name,
          earnings: calc.earnings,
          reimbursements: calc.reimbursements,
          reimbursementTotal: calc.reimbursementTotal,
          deductions: calc.deductions,
          grossSalary: calc.grossPay,
          netSalary: calc.netPay,
          locale: { en: true, ar: true },
        },
        generatedAt: new Date(),
        generatedBy: ctx.userId,
      })
    }

    await emitPayrollNotificationIntent({
      organizationId: run.organizationId,
      employeeId: calc.employeeId,
      payrollRunId: run.id,
      kind: 'payroll.payslip.available',
      intentKey: `payroll.payslip.available:${run.id}:${calc.employeeId}`,
      payload: { message: 'Your payslip is available.' },
      meta,
    })
  }

  // Post accrual journal through accounting module (idempotent)
  let journalId: string | undefined = run.accountingJournalId
  try {
    if (!journalId) {
      const branchId = run.branchId ?? calculations[0]?.branchId
      if (!branchId) throw invalidField('branchId', 'Branch is required for accounting posting.')
      const journal = await postPayrollAccrual(
        ctx,
        {
          organizationId: run.organizationId,
          legalEntityId: run.legalEntityId,
          branchId,
          payrollRunId: run.id,
          accountingDate: period.payDate,
          grossTotal: run.grossTotal,
          reimbursementTotal: run.reimbursementTotal,
          deductionTotal: run.deductionTotal,
          netTotal: run.netTotal,
          employerCostTotal: run.employerCostTotal,
          currency: run.currency,
          description: `Payroll accrual ${run.runNumber}`,
        },
        meta,
      )
      journalId = journal.id
      await updatePayrollRun(run.id, { accountingJournalId: journalId, updatedBy: ctx.userId })
    }
  } catch (error) {
    await recordAuditEvent({
      action: AUDIT_ACTIONS.PAYROLL_RUN_APPROVED,
      entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
      entityId: run.id,
      actorUserId: ctx.userId,
      organizationId: run.organizationId,
      metadata: {
        accountingPostFailed: true,
        error: error instanceof Error ? error.message : 'accounting_error',
      },
      meta,
    })
    throw error
  }

  await updatePayrollPeriod(period.id, {
    status: PAYROLL_PERIOD_STATUSES.POSTED,
    updatedBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_RUN_APPROVED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { accountingJournalId: journalId },
    meta,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_PAYSLIP_GENERATED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { count: calculations.filter((c) => !c.hasExceptions).length },
    meta,
  })

  await emitPayrollNotificationIntent({
    organizationId: run.organizationId,
    payrollRunId: run.id,
    kind: 'payroll.run.approved',
    intentKey: `payroll.run.approved:${run.id}`,
    payload: { runNumber: run.runNumber },
    meta,
  })

  const refreshed = await findPayrollRunById(run.id)
  return mapRun(refreshed!, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW))
}

export async function cancelPayrollRun(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_CANCEL)
  const run = await loadAccessibleRun(ctx, id)
  if (
    CLOSED_PAYROLL_STATUSES.includes(run.status as (typeof CLOSED_PAYROLL_STATUSES)[number])
  ) {
    throw conflict('Approved or paid payroll runs cannot be cancelled. Use controlled corrections.')
  }
  const updated = await transitionPayrollRun(
    run.id,
    [
      PAYROLL_RUN_STATUSES.OPEN,
      PAYROLL_RUN_STATUSES.PROCESSING,
      PAYROLL_RUN_STATUSES.CALCULATED,
      PAYROLL_RUN_STATUSES.PENDING_APPROVAL,
      PAYROLL_RUN_STATUSES.HR_REVIEW,
      PAYROLL_RUN_STATUSES.FINANCE_APPROVAL,
    ],
    {
      status: PAYROLL_RUN_STATUSES.CANCELLED,
      updatedBy: ctx.userId,
    },
  )
  if (!updated) throw conflict('Payroll run cannot be cancelled in its current status.')

  await insertPayrollApproval({
    organizationId: run.organizationId,
    payrollRunId: run.id,
    action: 'CANCEL',
    actorUserId: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_RUN_CANCELLED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    meta,
  })

  return mapRun(updated, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW))
}

export async function payPayrollRun(
  ctx: AccessContext,
  id: string,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_PAY)
  const run = await loadAccessibleRun(ctx, id)
  if (
    run.status !== PAYROLL_RUN_STATUSES.PAYMENT_PREPARED &&
    run.status !== PAYROLL_RUN_STATUSES.PAID
  ) {
    throw conflict('Prepare the payroll payment file before marking the run paid.')
  }

  const period = await findPayrollPeriodById(run.payrollPeriodId)
  if (!period) throw notFound('Payroll period was not found.')

  const calculations = (await listCalculationsForRun(run.id)).filter((c) => !c.hasExceptions)
  const paymentMethod = String(
    body.paymentMethod ?? PAYROLL_PAYMENT_METHODS.BANK_TRANSFER,
  ).toUpperCase()
  const createdPayments = []

  for (const calc of calculations) {
    const idempotencyKey = `payroll-pay:${run.id}:${calc.employeeId}`
    const existing = await findPaymentByIdempotency(run.organizationId, idempotencyKey)
    if (existing) {
      createdPayments.push(existing)
      continue
    }
    const payment = await insertPayrollPayment({
      organizationId: run.organizationId,
      legalEntityId: calc.legalEntityId,
      branchId: calc.branchId,
      payrollRunId: run.id,
      payrollPeriodId: period.id,
      employeeId: calc.employeeId,
      amount: calc.netPay,
      currency: calc.currency,
      paymentMethod,
      status: PAYROLL_PAYMENT_STATUSES.PENDING,
      idempotencyKey,
      provider: body.provider ? String(body.provider) : 'internal',
      createdBy: ctx.userId,
    })
    createdPayments.push(payment)

    await recordAuditEvent({
      action: AUDIT_ACTIONS.PAYROLL_PAYMENT_CREATED,
      entityType: AUDIT_ENTITY_TYPES.PAYROLL_PAYMENT,
      entityId: payment.id,
      actorUserId: ctx.userId,
      organizationId: run.organizationId,
      metadata: { payrollRunId: run.id, employeeId: calc.employeeId },
      meta,
    })
  }

  // Mark payments as paid (internal provider). External providers would process asynchronously.
  for (const payment of createdPayments) {
    if (payment.status === PAYROLL_PAYMENT_STATUSES.PAID) continue
    await transitionPayment(payment.id, PAYROLL_PAYMENT_STATUSES.PENDING, {
      status: PAYROLL_PAYMENT_STATUSES.PAID,
      paymentDate: new Date(),
      updatedBy: ctx.userId,
    })
    await recordAuditEvent({
      action: AUDIT_ACTIONS.PAYROLL_PAYMENT_COMPLETED,
      entityType: AUDIT_ENTITY_TYPES.PAYROLL_PAYMENT,
      entityId: payment.id,
      actorUserId: ctx.userId,
      organizationId: run.organizationId,
      metadata: { payrollRunId: run.id },
      meta,
    })
    await emitPayrollNotificationIntent({
      organizationId: run.organizationId,
      employeeId: payment.employeeId,
      payrollRunId: run.id,
      kind: 'payroll.payment.completed',
      intentKey: `payroll.payment.completed:${payment.id}`,
      payload: { message: 'Payroll payment completed.' },
      meta,
    })
  }

  const payments = await listPaymentsForRun(run.id)
  for (const payment of payments) {
    if (payment.status !== PAYROLL_PAYMENT_STATUSES.PAID) continue
    const calculation = calculations.find((row) => row.employeeId === payment.employeeId)
    if (!calculation) continue
    for (const deduction of calculation.deductions) {
      if ((deduction.source === 'advance' || deduction.source === 'loan') && deduction.sourceId) {
        const updatedAdvance = await applyAdvancePayrollRepayment(
          deduction.sourceId,
          deduction.amount,
          `payroll-advance:${run.id}:${deduction.sourceId}`,
        )
        if (!updatedAdvance) {
          throw conflict('Paid payroll advance repayment could not be reconciled; review the advance balance.')
        }
      }
      if (deduction.source === 'recovery' && deduction.sourceId) {
        const updatedRecovery = await applyRecoveryFromPayroll(
          deduction.sourceId,
          deduction.amount,
          `payroll-recovery:${run.id}:${deduction.sourceId}`,
        )
        if (!updatedRecovery) {
          throw conflict('Paid payroll recovery could not be reconciled; review the recovery balance.')
        }
      }
    }
    await markCommissionPaid(
      calculation.earnings
        .concat(calculation.deductions)
        .filter((line) => line.source === 'commission' && line.sourceId)
        .map((line) => String(line.sourceId)),
    )
    await markEncashmentPaid(
      calculation.earnings
        .filter((line) => line.source === 'encashment' && line.sourceId)
        .map((line) => String(line.sourceId)),
    )
  }
  const allPaid = payments.every((p) => p.status === PAYROLL_PAYMENT_STATUSES.PAID)

  if (allPaid && run.status === PAYROLL_RUN_STATUSES.PAYMENT_PREPARED) {
    const branchId = run.branchId ?? payments[0]?.branchId
    if (!branchId) throw invalidField('branchId', 'Branch is required for payroll payment posting.')
    try {
      const journal = await postPayrollPaymentClearing(
        ctx,
        {
          organizationId: run.organizationId,
          legalEntityId: run.legalEntityId,
          branchId,
          payrollRunId: run.id,
          accountingDate: new Date(),
          netTotal: run.netTotal,
          currency: run.currency,
          description: `Payroll payment ${run.runNumber}`,
          useBank: paymentMethod !== PAYROLL_PAYMENT_METHODS.CASH,
        },
        meta,
      )
      await updatePayrollRun(run.id, {
        paymentJournalId: journal.id,
        updatedBy: ctx.userId,
      })
    } catch (error) {
      await recordAuditEvent({
        action: AUDIT_ACTIONS.PAYROLL_PAYMENT_FAILED,
        entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
        entityId: run.id,
        actorUserId: ctx.userId,
        organizationId: run.organizationId,
        metadata: {
          accountingPostFailed: true,
          error: error instanceof Error ? error.message : 'accounting_error',
        },
        meta,
      })
      throw error
    }

    await lockPayslipsForRun(run.id)
    await transitionPayrollRun(run.id, PAYROLL_RUN_STATUSES.PAYMENT_PREPARED, {
      status: PAYROLL_RUN_STATUSES.PAID,
      paidAt: new Date(),
      paidBy: ctx.userId,
      updatedBy: ctx.userId,
    })
    await updatePayrollPeriod(period.id, {
      status: PAYROLL_PERIOD_STATUSES.PAID,
      updatedBy: ctx.userId,
    })
  }

  const refreshed = await findPayrollRunById(run.id)
  return {
    run: mapRun(refreshed!, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW)),
    payments: payments.map(mapPayment),
  }
}

function payrollBankFile(calculations: Array<{ employeeNumber: string; netPay: string; currency: string }>) {
  return calculations
    .map((row) => `${row.employeeNumber},${row.netPay},${row.currency}`)
    .sort()
    .join('\n')
}

export async function preparePayrollPayment(
  ctx: AccessContext,
  id: string,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_PAY)
  const run = await loadAccessibleRun(ctx, id)
  const ready = [PAYROLL_RUN_STATUSES.POSTED, PAYROLL_RUN_STATUSES.APPROVED]
  if (!ready.includes(run.status as (typeof ready)[number]) && run.status !== PAYROLL_RUN_STATUSES.PAYMENT_PREPARED) {
    throw conflict('Only posted payroll runs can prepare payment.')
  }
  const calculations = (await listCalculationsForRun(run.id)).filter((c) => !c.hasExceptions)
  const file = payrollBankFile(calculations)
  const bankFileHash = createHash('sha256').update(file).digest('hex')
  const duplicate = await findRunByBankFileHash(run.organizationId, bankFileHash)
  if (duplicate && duplicate.id !== run.id) {
    throw conflict('A duplicate payroll bank payment file already exists.')
  }
  const period = await findPayrollPeriodById(run.payrollPeriodId)
  if (!period) throw notFound('Payroll period was not found.')
  const paymentMethod = String(body.paymentMethod ?? PAYROLL_PAYMENT_METHODS.BANK_TRANSFER).toUpperCase()
  for (const calc of calculations) {
    const idempotencyKey = `payroll-pay:${run.id}:${calc.employeeId}`
    const existing = await findPaymentByIdempotency(run.organizationId, idempotencyKey)
    if (existing) continue
    await insertPayrollPayment({
      organizationId: run.organizationId,
      legalEntityId: calc.legalEntityId,
      branchId: calc.branchId,
      payrollRunId: run.id,
      payrollPeriodId: period.id,
      employeeId: calc.employeeId,
      amount: calc.netPay,
      currency: calc.currency,
      paymentMethod,
      status: PAYROLL_PAYMENT_STATUSES.PENDING,
      idempotencyKey,
      provider: 'internal',
      createdBy: ctx.userId,
    })
  }
  const updated = await transitionPayrollRun(
    run.id,
    [...ready, PAYROLL_RUN_STATUSES.PAYMENT_PREPARED],
    {
      status: PAYROLL_RUN_STATUSES.PAYMENT_PREPARED,
      bankFileHash,
      bankFileGeneratedAt: new Date(),
      updatedBy: ctx.userId,
    },
  )
  if (!updated) throw conflict('Payroll payment could not be prepared.')
  await updatePayrollPeriod(period.id, {
    status: PAYROLL_PERIOD_STATUSES.PAYMENT_PREPARED,
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_PAYMENT_CREATED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { bankFileHash },
    meta,
  })
  return { run: mapRun(updated, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW)), bankFile: file }
}

export async function reconcilePayrollRun(
  ctx: AccessContext,
  id: string,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_PAY)
  const run = await loadAccessibleRun(ctx, id)
  if (run.status !== PAYROLL_RUN_STATUSES.PAID && run.status !== PAYROLL_RUN_STATUSES.RECONCILED) {
    throw conflict('Only a paid payroll run can be reconciled.')
  }
  const reference = String(body.reconciliationReference ?? '').trim()
  if (!reference) throw invalidField('reconciliationReference', 'A bank reconciliation reference is required.')
  const payments = await listPaymentsForRun(run.id)
  for (const payment of payments) {
    await transitionPayment(payment.id, [PAYROLL_PAYMENT_STATUSES.PAID], {
      reconciliationReference: reference,
      updatedBy: ctx.userId,
    })
  }
  const updated = await transitionPayrollRun(run.id, PAYROLL_RUN_STATUSES.PAID, {
    status: PAYROLL_RUN_STATUSES.RECONCILED,
    reconciledAt: new Date(),
    reconciledBy: ctx.userId,
    updatedBy: ctx.userId,
  })
  await updatePayrollPeriod(run.payrollPeriodId, {
    status: PAYROLL_PERIOD_STATUSES.RECONCILED,
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_PAYMENT_COMPLETED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { reconciliationReference: reference },
    meta,
  })
  return mapRun(updated ?? run, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW))
}

export async function approveInactivePayrollException(
  ctx: AccessContext,
  id: string,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_APPROVE)
  const run = await loadAccessibleRun(ctx, id)
  if (
    ![
      PAYROLL_RUN_STATUSES.OPEN,
      PAYROLL_RUN_STATUSES.CALCULATED,
      PAYROLL_RUN_STATUSES.PROCESSING,
    ].includes(run.status as never)
  ) {
    throw conflict('Inactive payment exceptions can only be approved before HR review.')
  }
  const employeeId = String(body.employeeId ?? '')
  const reason = String(body.reason ?? '').trim()
  if (!employeeId) throw invalidField('employeeId', 'Employee is required.')
  if (!reason) throw invalidField('reason', 'An exception reason is required.')
  const approvals = [
    ...(run.inactiveExceptionApprovals ?? []).filter((row) => row.employeeId !== employeeId),
    { employeeId, reason, approvedBy: ctx.userId, approvedAt: new Date() },
  ]
  const updated = await updatePayrollRun(run.id, {
    inactiveExceptionApprovals: approvals,
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_RUN_RECALCULATED,
    entityType: AUDIT_ENTITY_TYPES.PAYROLL_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { inactiveException: employeeId, reason },
    meta,
  })
  return mapRun(updated ?? run, hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW))
}

export async function listPayslipsForRunService(ctx: AccessContext, runId: string) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_PAYSLIP_VIEW)
  const run = await loadAccessibleRun(ctx, runId)
  const { listPayslips } = await import('../../repositories/payroll/payroll.repository.js')
  const result = await listPayslips({
    organizationId: run.organizationId,
    payrollRunId: run.id,
    limit: 500,
    skip: 0,
  })
  const sensitive = hasPermission(ctx, PERMISSIONS.PAYROLL_SENSITIVE_VIEW)
  return { items: result.items.map((p) => mapPayslip(p, sensitive)), total: result.total }
}
