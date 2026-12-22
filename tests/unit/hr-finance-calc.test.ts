import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { COMMISSION_BASES, COMMISSION_TIER_MODES } from '../../src/constants/hr-finance.js'
import {
  commissionAmount,
  eligibleCollectionAmount,
  eligibleRevenueAmount,
  isSameRateReplacementSource,
  settlementNet,
  splitAmount,
} from '../../src/services/hr-finance/commission-calc.js'
import { calculateEmployeePayroll } from '../../src/services/payroll/calculation.engine.js'
import type { EmployeeRecord } from '../../src/repositories/hr/hr.repository.js'
import type { CompensationAssignmentRecord } from '../../src/repositories/payroll/payroll.repository.js'
import {
  CALCULATION_METHODS,
  SALARY_COMPONENT_CATEGORIES,
  SALARY_COMPONENT_TYPES,
} from '../../src/constants/payroll.js'

describe('HR finance calculations', () => {
  it('excludes VAT by using invoice subtotal', () => {
    assert.equal(eligibleRevenueAmount('100.00', '5.00', '105.00'), '100.00')
  })

  it('excludes VAT from collection-based commission', () => {
    assert.equal(eligibleCollectionAmount('105.00', '100.00', '5.00', '105.00'), '100.00')
  })

  it('does not create extra commission for same-rate replacement invoices', () => {
    assert.equal(isSameRateReplacementSource('VEHICLE_REPLACEMENT'), true)
    assert.equal(isSameRateReplacementSource('CONTRACT'), false)
  })

  it('calculates fixed, revenue and shared commission with decimal-safe money', () => {
    assert.equal(
      commissionAmount({
        basis: COMMISSION_BASES.FIXED_CONTRACT,
        eligibleAmount: '1000.00',
        fixedAmount: '50.00',
        contractCount: 2,
      }),
      '100.00',
    )
    assert.equal(
      commissionAmount({
        basis: COMMISSION_BASES.PERCENT_REVENUE,
        eligibleAmount: '1000.00',
        ratePercent: '5.00',
      }),
      '50.00',
    )
    assert.equal(splitAmount('50.00', '40.00'), '20.00')
  })

  it('calculates whole-amount and incremental tier commission separately', () => {
    const tiers = [
      { fromAmount: '0.00', toAmount: '10000.00', ratePercent: '2.00' },
      { fromAmount: '10000.00', toAmount: '20000.00', ratePercent: '5.00' },
    ]
    assert.equal(
      commissionAmount({
        basis: COMMISSION_BASES.TIER,
        eligibleAmount: '15000.00',
        tiers,
        tierMode: COMMISSION_TIER_MODES.WHOLE_AMOUNT,
      }),
      '750.00',
    )
    assert.equal(
      commissionAmount({
        basis: COMMISSION_BASES.TIER,
        eligibleAmount: '15000.00',
        tiers,
        tierMode: COMMISSION_TIER_MODES.INCREMENTAL,
      }),
      '450.00',
    )
  })

  it('prepares final settlement net from HR-sourced amounts', () => {
    assert.equal(
      settlementNet({
        outstandingSalary: '2000.00',
        eligibleCommission: '150.00',
        approvedReimbursements: '50.00',
        leaveEncashment: '100.00',
        gratuityAmount: '500.00',
        outstandingAdvances: '200.00',
        authorizedRecoveries: '75.00',
      }),
      '2525.00',
    )
  })

  it('adds approved commission and excludes recoveries above the remaining balance path', () => {
    const employee = {
      id: '64a000000000000000000001',
      organizationId: '64a000000000000000000010',
      legalEntityId: '64a000000000000000000011',
      branchId: '64a000000000000000000012',
      employeeNumber: 'EMP-000001',
      firstName: 'Ada',
      lastName: 'Lovelace',
      status: 'ACTIVE',
      employmentType: 'FULL_TIME',
      addresses: [],
      emergencyContacts: [],
      moduleAccess: [],
      createdBy: '64a000000000000000000099',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as EmployeeRecord
    const assignment = {
      id: '64a000000000000000000021',
      organizationId: employee.organizationId,
      legalEntityId: employee.legalEntityId,
      branchId: employee.branchId,
      employeeId: employee.id,
      currency: 'AED',
      effectiveFrom: new Date(),
      status: 'ACTIVE',
      isPrimary: true,
      basicSalary: '5000.00',
      lines: [
        {
          salaryComponentId: '64a000000000000000000031',
          componentType: SALARY_COMPONENT_TYPES.EARNING,
          category: SALARY_COMPONENT_CATEGORIES.BASIC,
          code: 'BASIC',
          name: 'Basic',
          calculationMethod: CALCULATION_METHODS.FIXED,
          fixedAmount: '5000.00',
          taxable: true,
        },
      ],
      createdBy: employee.createdBy,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as CompensationAssignmentRecord

    const result = calculateEmployeePayroll({
      employee,
      assignment,
      duplicateAssignment: false,
      currency: 'AED',
      bonuses: [],
      deductions: [],
      adjustments: [],
      overtime: [],
      advances: [],
      commissions: [{ id: 'c1', amount: '250.00', currency: 'AED' }],
      recoveries: [
        {
          id: 'r1',
          remainingAmount: '80.00',
          installmentAmount: '100.00',
          currency: 'AED',
          recoveryNumber: 'REC-000001',
        },
      ],
      encashments: [{ id: 'e1', amount: '100.00', currency: 'AED' }],
    })

    assert.equal(result.grossPay, '5350.00')
    assert.equal(result.totalDeductions, '80.00')
    assert.equal(result.netPay, '5270.00')
  })
})
