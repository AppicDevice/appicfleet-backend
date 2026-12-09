import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

export const migration036PayrollOvertimeSource: MigrationDefinition = {
  id: '036_payroll_overtime_source',
  name: 'Prevent duplicate payroll overtime from attendance approvals',
  async up({ db }) {
    await ensureIndex(
      db.collection('payroll_overtime'),
      { sourceAttendanceOvertimeId: 1 },
      {
        unique: true,
        partialFilterExpression: { sourceAttendanceOvertimeId: { $type: 'objectId' } },
      },
    )
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('payroll_overtime'), 'sourceAttendanceOvertimeId_1')
  },
}
