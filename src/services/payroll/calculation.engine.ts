import {
  CALCULATION_METHODS,
  PAYROLL_ADJUSTMENT_DIRECTIONS,
  PAYROLL_CALCULATION_VERSION,
  PAYROLL_EXCEPTION_CODES,
  SALARY_COMPONENT_CATEGORIES,
  SALARY_COMPONENT_TYPES,
  type PayrollExceptionCode,
} from '../../constants/payroll.js'
import type { EmployeeRecord } from '../../repositories/hr/hr.repository.js'
import type {
  AssignmentLineRecord,
  CompensationAssignmentRecord,
  EmployeeAdvanceRecord,
  PayrollAdjustmentRecord,
  PayrollBonusRecord,
  PayrollDeductionRecord,
  PayrollOvertimeRecord,
} from '../../repositories/payroll/payroll.repository.js'
import { WORKING_EMPLOYMENT_STATUSES } from '../../constants/hr.js'
import {
  addMoney,
  compareMoney,
  normalizeMoney,
  percentOfMoney,
  prorateMoneyByCount,
  subtractMoney,
} from '../../utils/money.js'

export type CalcLine = {
  salaryComponentId?: string
  sourceId?: string
  code: string
  name: string
  componentType: string
  category: string
  amount: string
  source: string
}

export type EmployeeCalcResult = {
  employeeId: string
  employeeNumber: string
  legalEntityId: string
  branchId: string
  compensationAssignmentId?: string
  calculationVersion: number
  currency: string
  earnings: CalcLine[]
  reimbursements: CalcLine[]
  deductions: CalcLine[]
  employerContributions: CalcLine[]
  grossPay: string
  reimbursementTotal: string
  totalDeductions: string
  netPay: string
  employerCost: string
  exceptions: Array<{ code: PayrollExceptionCode; message: string }>
  hasExceptions: boolean
  snapshot: Record<string, unknown>
}

export type EmployeeCalcInput = {
  employee: EmployeeRecord
  assignment: CompensationAssignmentRecord | null
  duplicateAssignment: boolean
  currency: string
  bonuses: PayrollBonusRecord[]
  deductions: PayrollDeductionRecord[]
  adjustments: PayrollAdjustmentRecord[]
  overtime: PayrollOvertimeRecord[]
  advances: EmployeeAdvanceRecord[]
  commissions?: Array<{ id: string; amount: string; currency: string; sourceDocumentNumber?: string }>
  recoveries?: Array<{
    id: string
    remainingAmount: string
    installmentAmount: string
    currency: string
    recoveryNumber: string
    deductionLimitPercent?: string
  }>
  encashments?: Array<{ id: string; amount: string; currency: string }>
  allowNegativeNet?: boolean
  inactiveExceptionApproved?: boolean
  unpaidLeaveDays?: string
  unpaidLeaveDivisor?: string
  dailyRateBasis?: string
}

function lineAmount(line: AssignmentLineRecord, basicSalary: string): string {
  if (line.calculationMethod === CALCULATION_METHODS.PERCENT_OF_BASIC) {
    if (!line.percentage) return '0.00'
    return percentOfMoney(basicSalary, line.percentage)
  }
  if (line.fixedAmount) return normalizeMoney(line.fixedAmount)
  return '0.00'
}

/**
 * Deterministic payroll calculation for a single employee.
 * Uses decimal-safe money utilities; never JS floating point.
 */
export function calculateEmployeePayroll(input: EmployeeCalcInput): EmployeeCalcResult {
  const exceptions: Array<{ code: PayrollExceptionCode; message: string }> = []
  const earnings: CalcLine[] = []
  const reimbursements: CalcLine[] = []
  const deductions: CalcLine[] = []
  const employerContributions: CalcLine[] = []

  const payable = new Set<string>([...WORKING_EMPLOYMENT_STATUSES, 'ON_LEAVE'])
  if (!payable.has(input.employee.status) && !input.inactiveExceptionApproved) {
    exceptions.push({
      code: PAYROLL_EXCEPTION_CODES.EMPLOYEE_INACTIVE,
      message: 'Employee is not active for payroll.',
    })
  }

  if (!input.assignment) {
    exceptions.push({
      code: PAYROLL_EXCEPTION_CODES.MISSING_COMPENSATION,
      message:
        'No active primary compensation assignment for the payroll period. Effective-from must be on or before the period end date.',
    })
  }

  if (input.duplicateAssignment) {
    exceptions.push({
      code: PAYROLL_EXCEPTION_CODES.DUPLICATE_COMPENSATION,
      message: 'Multiple active primary compensation assignments overlap the payroll date.',
    })
  }

  if (!input.currency) {
    exceptions.push({
      code: PAYROLL_EXCEPTION_CODES.MISSING_CURRENCY,
      message: 'Payroll currency is missing.',
    })
  }

  const currency = (input.assignment?.currency ?? input.currency).toUpperCase()
  if (input.assignment && input.assignment.currency.toUpperCase() !== input.currency.toUpperCase()) {
    exceptions.push({
      code: PAYROLL_EXCEPTION_CODES.CURRENCY_MISMATCH,
      message: 'Compensation currency does not match payroll run currency.',
    })
  }

  let basicSalary = '0.00'
  if (input.assignment) {
    basicSalary = normalizeMoney(input.assignment.basicSalary)
    for (const line of input.assignment.lines) {
      try {
        const amount = lineAmount(line, basicSalary)
        const base = {
          salaryComponentId: line.salaryComponentId,
          code: line.code,
          name: line.name,
          componentType: line.componentType,
          category: line.category,
          amount,
          source: 'compensation',
        }
        if (line.componentType === SALARY_COMPONENT_TYPES.EARNING) {
          earnings.push(base)
        } else if (line.componentType === SALARY_COMPONENT_TYPES.REIMBURSEMENT) {
          reimbursements.push(base)
        } else if (line.componentType === SALARY_COMPONENT_TYPES.DEDUCTION) {
          deductions.push(base)
        } else if (line.componentType === SALARY_COMPONENT_TYPES.EMPLOYER_CONTRIBUTION) {
          employerContributions.push(base)
        } else {
          exceptions.push({
            code: PAYROLL_EXCEPTION_CODES.INVALID_COMPONENT,
            message: `Unsupported component type for ${line.code}.`,
          })
        }
      } catch {
        exceptions.push({
          code: PAYROLL_EXCEPTION_CODES.INVALID_COMPONENT,
          message: `Invalid amount configuration for component ${line.code}.`,
        })
      }
    }
  }

  for (const bonus of input.bonuses) {
    if (bonus.currency.toUpperCase() !== currency) {
      exceptions.push({
        code: PAYROLL_EXCEPTION_CODES.CURRENCY_MISMATCH,
        message: `Bonus currency mismatch for employee ${input.employee.employeeNumber}.`,
      })
      continue
    }
    earnings.push({
      code: `BONUS_${bonus.bonusType}`,
      name: `Bonus (${bonus.bonusType})`,
      componentType: SALARY_COMPONENT_TYPES.EARNING,
      category: SALARY_COMPONENT_CATEGORIES.BONUS,
      amount: normalizeMoney(bonus.amount),
      source: 'bonus',
    })
  }

  for (const ot of input.overtime) {
    if (ot.currency.toUpperCase() !== currency) {
      exceptions.push({
        code: PAYROLL_EXCEPTION_CODES.CURRENCY_MISMATCH,
        message: `Overtime currency mismatch for employee ${input.employee.employeeNumber}.`,
      })
      continue
    }
    let amount = normalizeMoney(ot.amount)
    if (compareMoney(amount, '0.00') === 0 && input.assignment) {
      const hoursHundredths = Math.round(Number(ot.hours) * 100)
      const divisor = Number(input.unpaidLeaveDivisor ?? 30)
      const denom = Math.round(divisor * 8 * 100)
      if (hoursHundredths > 0 && denom > 0) {
        amount = prorateMoneyByCount(basicSalary, hoursHundredths, denom)
      }
    }
    earnings.push({
      code: 'OVERTIME',
      name: 'Overtime',
      componentType: SALARY_COMPONENT_TYPES.EARNING,
      category: SALARY_COMPONENT_CATEGORIES.OVERTIME,
      amount,
      source: 'overtime',
    })
  }

  for (const adj of input.adjustments) {
    if (adj.currency.toUpperCase() !== currency) {
      exceptions.push({
        code: PAYROLL_EXCEPTION_CODES.CURRENCY_MISMATCH,
        message: `Adjustment currency mismatch for employee ${input.employee.employeeNumber}.`,
      })
      continue
    }
    if (adj.direction === PAYROLL_ADJUSTMENT_DIRECTIONS.POSITIVE) {
      earnings.push({
        code: 'ADJ_POS',
        name: 'Positive adjustment',
        componentType: SALARY_COMPONENT_TYPES.EARNING,
        category: SALARY_COMPONENT_CATEGORIES.OTHER_EARNING,
        amount: normalizeMoney(adj.amount),
        source: 'adjustment',
      })
    } else {
      deductions.push({
        code: 'ADJ_NEG',
        name: 'Negative adjustment',
        componentType: SALARY_COMPONENT_TYPES.DEDUCTION,
        category: SALARY_COMPONENT_CATEGORIES.OTHER_DEDUCTION,
        amount: normalizeMoney(adj.amount),
        source: 'adjustment',
      })
    }
  }

  for (const ded of input.deductions) {
    if (ded.currency.toUpperCase() !== currency) {
      exceptions.push({
        code: PAYROLL_EXCEPTION_CODES.CURRENCY_MISMATCH,
        message: `Deduction currency mismatch for employee ${input.employee.employeeNumber}.`,
      })
      continue
    }
    deductions.push({
      code: `DED_${ded.deductionType}`,
      name: `Deduction (${ded.deductionType})`,
      componentType: SALARY_COMPONENT_TYPES.DEDUCTION,
      category: SALARY_COMPONENT_CATEGORIES.OTHER_DEDUCTION,
      amount: normalizeMoney(ded.amount),
      source: 'deduction',
    })
  }

  for (const commission of input.commissions ?? []) {
    if (commission.currency.toUpperCase() !== currency) {
      exceptions.push({
        code: PAYROLL_EXCEPTION_CODES.CURRENCY_MISMATCH,
        message: `Commission currency mismatch for employee ${input.employee.employeeNumber}.`,
      })
      continue
    }
    const signed = commission.amount.startsWith('-')
      ? commission.amount
      : normalizeMoney(commission.amount)
    if (signed.startsWith('-')) {
      deductions.push({
        code: 'COMMISSION_ADJ',
        name: `Commission adjustment ${commission.sourceDocumentNumber ?? ''}`.trim(),
        componentType: SALARY_COMPONENT_TYPES.DEDUCTION,
        category: SALARY_COMPONENT_CATEGORIES.COMMISSION,
        amount: signed.slice(1),
        source: 'commission',
        sourceId: commission.id,
      })
    } else if (compareMoney(signed, '0.00') > 0) {
      earnings.push({
        code: 'COMMISSION',
        name: `Commission ${commission.sourceDocumentNumber ?? ''}`.trim(),
        componentType: SALARY_COMPONENT_TYPES.EARNING,
        category: SALARY_COMPONENT_CATEGORIES.COMMISSION,
        amount: signed,
        source: 'commission',
        sourceId: commission.id,
      })
    }
  }

  for (const encashment of input.encashments ?? []) {
    if (encashment.currency.toUpperCase() !== currency) {
      exceptions.push({
        code: PAYROLL_EXCEPTION_CODES.CURRENCY_MISMATCH,
        message: `Leave encashment currency mismatch for employee ${input.employee.employeeNumber}.`,
      })
      continue
    }
    earnings.push({
      code: 'LEAVE_ENCASH',
      name: 'Leave encashment',
      componentType: SALARY_COMPONENT_TYPES.EARNING,
      category: SALARY_COMPONENT_CATEGORIES.OTHER_EARNING,
      amount: normalizeMoney(encashment.amount),
      source: 'encashment',
      sourceId: encashment.id,
    })
  }

  for (const advance of input.advances) {
    if (advance.currency.toUpperCase() !== currency) {
      exceptions.push({
        code: PAYROLL_EXCEPTION_CODES.CURRENCY_MISMATCH,
        message: `Advance currency mismatch for employee ${input.employee.employeeNumber}.`,
      })
      continue
    }
    const installment = normalizeMoney(advance.installmentAmount)
    const remaining = normalizeMoney(advance.remainingBalance)
    const amount = compareMoney(installment, remaining) > 0 ? remaining : installment
    if (compareMoney(amount, '0.00') > 0) {
      const isLoan = String(advance.kind).toUpperCase() === 'LOAN'
      deductions.push({
        code: isLoan ? 'LOAN_REPAY' : 'ADVANCE_REPAY',
        name: isLoan ? 'Loan repayment' : 'Advance repayment',
        componentType: SALARY_COMPONENT_TYPES.DEDUCTION,
        category: isLoan ? SALARY_COMPONENT_CATEGORIES.LOAN : SALARY_COMPONENT_CATEGORIES.ADVANCE,
        amount,
        source: isLoan ? 'loan' : 'advance',
        sourceId: advance.id,
      })
    }
  }

  const grossBeforeRecoveries = earnings.length ? addMoney(...earnings.map((e) => e.amount)) : '0.00'
  if (compareMoney(normalizeMoney(input.unpaidLeaveDays ?? '0.00'), '0.00') > 0) {
    if (!input.unpaidLeaveDivisor) {
      exceptions.push({
        code: PAYROLL_EXCEPTION_CODES.UNAPPROVED_FORMULA,
        message: 'Approve the unpaid-leave payroll formula before calculating this run.',
      })
    } else if (input.assignment) {
      const basis =
        String(input.dailyRateBasis ?? 'BASIC').toUpperCase() === 'GROSS'
          ? grossBeforeRecoveries
          : basicSalary
      const dayUnits = Math.round(Number(input.unpaidLeaveDays ?? '0') * 100)
      const divisorUnits = Math.round(Number(input.unpaidLeaveDivisor) * 100)
      const amount = prorateMoneyByCount(basis, dayUnits, divisorUnits)
      if (compareMoney(amount, '0.00') > 0) {
        deductions.push({
          code: 'UNPAID_LEAVE',
          name: `Unpaid leave (${input.unpaidLeaveDays} days)`,
          componentType: SALARY_COMPONENT_TYPES.DEDUCTION,
          category: SALARY_COMPONENT_CATEGORIES.ABSENCE,
          amount,
          source: 'unpaid_leave',
        })
      }
    }
  }
  for (const recovery of input.recoveries ?? []) {
    if (recovery.currency.toUpperCase() !== currency) {
      exceptions.push({
        code: PAYROLL_EXCEPTION_CODES.CURRENCY_MISMATCH,
        message: `Recovery currency mismatch for employee ${input.employee.employeeNumber}.`,
      })
      continue
    }
    const installment = normalizeMoney(recovery.installmentAmount)
    const remaining = normalizeMoney(recovery.remainingAmount)
    let amount = compareMoney(installment, remaining) > 0 ? remaining : installment
    if (recovery.deductionLimitPercent) {
      const cap = percentOfMoney(grossBeforeRecoveries, recovery.deductionLimitPercent)
      if (compareMoney(amount, cap) > 0) amount = cap
    }
    if (compareMoney(amount, '0.00') > 0) {
      deductions.push({
        code: 'EMP_RECOVERY',
        name: `Employee recovery ${recovery.recoveryNumber}`,
        componentType: SALARY_COMPONENT_TYPES.DEDUCTION,
        category: SALARY_COMPONENT_CATEGORIES.OTHER_DEDUCTION,
        amount,
        source: 'recovery',
        sourceId: recovery.id,
      })
    }
  }

  const grossPay = earnings.length ? addMoney(...earnings.map((e) => e.amount)) : '0.00'
  const reimbursementTotal = reimbursements.length
    ? addMoney(...reimbursements.map((line) => line.amount))
    : '0.00'
  const totalDeductions = deductions.length
    ? addMoney(...deductions.map((d) => d.amount))
    : '0.00'
  const employerCost = employerContributions.length
    ? addMoney(...employerContributions.map((e) => e.amount))
    : '0.00'
  const netPay = subtractMoney(addMoney(grossPay, reimbursementTotal), totalDeductions, true)

  if (!input.allowNegativeNet && compareMoney(netPay, '0.00') < 0) {
    exceptions.push({
      code: PAYROLL_EXCEPTION_CODES.NEGATIVE_NET_PAY,
      message: 'Net pay is negative.',
    })
  }

  return {
    employeeId: input.employee.id,
    employeeNumber: input.employee.employeeNumber,
    legalEntityId: input.employee.legalEntityId,
    branchId: input.employee.branchId,
    compensationAssignmentId: input.assignment?.id,
    calculationVersion: PAYROLL_CALCULATION_VERSION,
    currency,
    earnings,
    reimbursements,
    deductions,
    employerContributions,
    grossPay,
    reimbursementTotal,
    totalDeductions,
    netPay,
    employerCost,
    exceptions,
    hasExceptions: exceptions.length > 0,
    snapshot: {
      calculationVersion: PAYROLL_CALCULATION_VERSION,
      basicSalary,
      assignmentId: input.assignment?.id,
      earningCount: earnings.length,
      reimbursementCount: reimbursements.length,
      deductionCount: deductions.length,
      employerContributionCount: employerContributions.length,
      allowanceTotal: earnings
        .filter((line) =>
          ['HOUSING', 'TRANSPORT', 'MEAL', 'COMMUNICATION', 'ALLOWANCE'].includes(line.category),
        )
        .reduce((sum, line) => addMoney(sum, line.amount), '0.00'),
      overtimeTotal: earnings
        .filter((line) => line.category === SALARY_COMPONENT_CATEGORIES.OVERTIME)
        .reduce((sum, line) => addMoney(sum, line.amount), '0.00'),
      unpaidLeaveDays: input.unpaidLeaveDays ?? 0,
      calculatedAt: new Date().toISOString(),
    },
  }
}
