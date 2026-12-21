import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * HR finance engines for commission, recoveries, encashment, settlement and payroll locks.
 * Index-only. Does not rewrite employee, payroll or charges history.
 */
export const migration039HrFinance: MigrationDefinition = {
  id: '039_hr_finance',
  name: 'Create HR finance indexes for commission, recovery, settlement and payroll locks',
  async up({ db }) {
    await ensureIndex(db.collection('commission_plans'), { organizationId: 1, code: 1 }, { unique: true })
    await ensureIndex(db.collection('employee_commission_assignments'), {
      organizationId: 1,
      employeeId: 1,
      status: 1,
      effectiveFrom: -1,
    })
    await ensureIndex(
      db.collection('commission_attributions'),
      { organizationId: 1, contractId: 1 },
      { unique: true },
    )
    await ensureIndex(
      db.collection('commission_entries'),
      { organizationId: 1, idempotencyKey: 1 },
      { unique: true },
    )
    await ensureIndex(db.collection('commission_entries'), {
      organizationId: 1,
      employeeId: 1,
      status: 1,
      createdAt: -1,
    })
    await ensureIndex(db.collection('commission_entries'), {
      organizationId: 1,
      payrollPeriodId: 1,
      status: 1,
    })
    await ensureIndex(
      db.collection('employee_recoveries'),
      { organizationId: 1, recoveryNumber: 1 },
      { unique: true },
    )
    await ensureIndex(
      db.collection('employee_recoveries'),
      { organizationId: 1, sourceType: 1, sourceId: 1, employeeId: 1 },
      { unique: true },
    )
    await ensureIndex(db.collection('employee_recoveries'), {
      organizationId: 1,
      employeeId: 1,
      status: 1,
    })
    await ensureIndex(
      db.collection('employee_recovery_ledger'),
      { organizationId: 1, idempotencyKey: 1 },
      { unique: true },
    )
    await ensureIndex(db.collection('employee_recovery_ledger'), { recoveryId: 1, createdAt: 1 })
    await ensureIndex(
      db.collection('leave_encashments'),
      { organizationId: 1, idempotencyKey: 1 },
      { unique: true },
    )
    await ensureIndex(db.collection('leave_encashments'), {
      organizationId: 1,
      employeeId: 1,
      status: 1,
    })
    await ensureIndex(
      db.collection('employee_final_settlements'),
      { organizationId: 1, settlementNumber: 1 },
      { unique: true },
    )
    await ensureIndex(
      db.collection('employee_final_settlements'),
      { organizationId: 1, employeeId: 1 },
      {
        unique: true,
        partialFilterExpression: {
          status: { $in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'POSTED', 'PAID'] },
        },
      },
    )
    await ensureIndex(
      db.collection('payroll_input_locks'),
      { organizationId: 1, legalEntityId: 1, periodStart: 1, periodEnd: 1 },
      { unique: true },
    )
    await ensureIndex(
      db.collection('hr_finance_counters'),
      { organizationId: 1, name: 1 },
      { unique: true },
    )
  },
  async down() {
    // Non-destructive: indexes remain. Collections are not dropped.
  },
}
