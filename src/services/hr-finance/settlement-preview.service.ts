import { ADVANCE_STATUSES, PAYROLL_RUN_STATUSES } from '../../constants/payroll.js'
import { COMMISSION_STATUSES, ENCASHMENT_STATUSES } from '../../constants/hr-finance.js'
import { ADVANCE_KINDS } from '../../constants/hr-finance.js'
import {
  listApprovedRecoveriesForEmployees,
  listCommissionEntries,
  listEncashments,
} from '../../repositories/hr-finance/hr-finance.repository.js'
import {
  findActivePrimaryAssignment,
  findPayrollFormula,
  findPayrollRunById,
  listAdvances,
  listPayslips,
} from '../../repositories/payroll/payroll.repository.js'
import { PAYROLL_FORMULA_STATUSES } from '../../constants/payroll.js'
import type { AccessContext } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, percentOfMoney, prorateMoneyByCount } from '../../utils/money.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { forbiddenError } from '../../utils/httpErrors.js'
import { loadAccessibleEmployee } from '../hr/hr-access.js'
import { settlementNet } from './commission-calc.js'

function addAll(values: string[]) {
  return values.reduce((sum, value) => addMoney(sum, normalizeMoney(value)), '0.00')
}

export async function previewSettlementAmounts(
  ctx: AccessContext,
  query: {
    organizationId?: string
    employeeId: string
    payrollAlreadySettled?: boolean
    lastWorkingDate?: string
  },
) {
  if (
    !hasPermission(ctx, PERMISSIONS.HR_SETTLEMENT_VIEW) &&
    !hasPermission(ctx, PERMISSIONS.HR_SETTLEMENT_MANAGE)
  ) {
    throw forbiddenError('You do not have permission to preview final settlement.')
  }
  const employee = await loadAccessibleEmployee(ctx, query.employeeId, query.organizationId)

  let outstandingSalary = '0.00'
  if (!query.payrollAlreadySettled) {
    const payslips = await listPayslips({
      organizationId: employee.organizationId,
      employeeId: employee.id,
      limit: 200,
      skip: 0,
    })
    const unpaid: string[] = []
    for (const payslip of payslips.items) {
      if (String(payslip.status).toUpperCase() === 'CANCELLED') continue
      const run = await findPayrollRunById(payslip.payrollRunId)
      if (
        !run ||
        run.status === PAYROLL_RUN_STATUSES.PAID ||
        run.status === PAYROLL_RUN_STATUSES.RECONCILED ||
        run.status === PAYROLL_RUN_STATUSES.CANCELLED
      ) {
        continue
      }
      unpaid.push(payslip.netSalary)
    }
    outstandingSalary = addAll(unpaid)
  }

  const commissions = await listCommissionEntries({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    status: COMMISSION_STATUSES.APPROVED,
    skip: 0,
    limit: 200,
  })
  const eligibleCommission = addAll(commissions.items.map((row) => row.amount))

  const advances = await listAdvances({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    skip: 0,
    limit: 200,
  })
  const openAdvance = (kind: string) =>
    advances.items.filter(
      (row) =>
        row.kind === kind &&
        (row.status === ADVANCE_STATUSES.APPROVED || row.status === ADVANCE_STATUSES.ACTIVE) &&
        compareMoney(normalizeMoney(row.remainingBalance), '0.00') > 0,
    )
  const outstandingAdvances = addAll(
    [...openAdvance(ADVANCE_KINDS.SALARY_ADVANCE), ...openAdvance(ADVANCE_KINDS.LOAN)].map(
      (row) => row.remainingBalance,
    ),
  )
  const approvedReimbursements = addAll(
    openAdvance(ADVANCE_KINDS.REIMBURSEMENT).map((row) => row.remainingBalance),
  )

  const recoveries = await listApprovedRecoveriesForEmployees(employee.organizationId, [employee.id])
  const authorizedRecoveries = addAll(recoveries.map((row) => row.remainingAmount))

  const encashments = await listEncashments({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    status: ENCASHMENT_STATUSES.APPROVED,
    skip: 0,
    limit: 200,
  })
  const leaveEncashment = addAll(encashments.items.map((row) => row.amount))

  let gratuityAmount = '0.00'
  let notes =
    'Salary, commission, advances, loans, reimbursements, leave encashment and approved recoveries are loaded from HR records. Gratuity stays manual until a legally reviewed rule is configured.'
  const formula = await findPayrollFormula(employee.organizationId)
  const lastWorkingDate = query.lastWorkingDate ? new Date(query.lastWorkingDate) : undefined
  if (
    formula?.status === PAYROLL_FORMULA_STATUSES.APPROVED &&
    formula.eosDaysPerYear &&
    employee.hireDate &&
    lastWorkingDate &&
    !Number.isNaN(lastWorkingDate.getTime())
  ) {
    let years = lastWorkingDate.getUTCFullYear() - employee.hireDate.getUTCFullYear()
    const anniversary = new Date(
      Date.UTC(lastWorkingDate.getUTCFullYear(), employee.hireDate.getUTCMonth(), employee.hireDate.getUTCDate()),
    )
    if (lastWorkingDate < anniversary) years -= 1
    years = Math.max(0, years)
    const daysPerYearUnits = Math.round(Number(formula.eosDaysPerYear) * 100)
    let eosDayUnits = years * daysPerYearUnits
    if (formula.eosMaxDays) {
      eosDayUnits = Math.min(eosDayUnits, Math.round(Number(formula.eosMaxDays) * 100))
    }
    const assignment = (await findActivePrimaryAssignment(employee.organizationId, employee.id, lastWorkingDate))[0]
    if (assignment && eosDayUnits > 0) {
      const basis =
        String(formula.eosSalaryBasis).toUpperCase() === 'GROSS'
          ? assignment.lines
              .filter((line) => line.componentType === 'EARNING')
              .reduce((sum, line) => {
                const amount =
                  line.calculationMethod === 'PERCENT_OF_BASIC' && line.percentage
                    ? percentOfMoney(assignment.basicSalary, line.percentage)
                    : normalizeMoney(line.fixedAmount ?? '0.00')
                return addMoney(sum, amount)
              }, '0.00')
          : assignment.basicSalary
      const divisorUnits = Math.round(Number(formula.unpaidLeaveDivisor) * 100)
      gratuityAmount = prorateMoneyByCount(basis, eosDayUnits, divisorUnits)
      notes = `End-of-service uses the approved formula (${formula.eosDaysPerYear} days per completed year). Review the amount before HR and legal approval.`
    }
  }

  const amounts = {
    outstandingSalary,
    eligibleCommission,
    approvedReimbursements,
    leaveEncashment,
    gratuityAmount,
    outstandingAdvances,
    authorizedRecoveries,
  }

  return {
    employeeId: employee.id,
    currency: 'AED',
    source: 'hr_records',
    payrollAlreadySettled: Boolean(query.payrollAlreadySettled),
    ...amounts,
    netPayable: settlementNet(amounts),
    notes,
  }
}
