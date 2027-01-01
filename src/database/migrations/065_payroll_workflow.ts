import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Payroll formula settings, bank-file uniqueness, and workflow statuses. */
export const migration065PayrollWorkflow: MigrationDefinition = {
  id: '065_payroll_workflow',
  name: 'Payroll formulas, bank file uniqueness, and settlement dual approval',
  async up({ db }) {
    await ensureIndex(db.collection('payroll_formula_settings'), { organizationId: 1 }, { unique: true })
    await ensureIndex(
      db.collection('payroll_runs'),
      { organizationId: 1, bankFileHash: 1 },
      { unique: true, partialFilterExpression: { bankFileHash: { $type: 'string' } } },
    )
  },
}
