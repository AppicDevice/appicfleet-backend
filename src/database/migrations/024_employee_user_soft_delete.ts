import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Adds soft-delete indexes and permits reusing emails from deleted accounts. */
export const migration024EmployeeUserSoftDelete: MigrationDefinition = {
  id: '024_employee_user_soft_delete',
  name: 'Add employee and user soft-delete support',
  async up({ db }) {
    const employees = db.collection('employees')
    const users = db.collection('users')

    await employees.updateMany(
      { deletedAt: { $exists: false } },
      { $set: { deletedAt: null, deletedBy: null } },
    )
    await employees.updateMany(
      { employeeCategory: { $exists: false } },
      { $set: { employeeCategory: 'STAFF' } },
    )
    await users.updateMany(
      { deletedAt: { $exists: false } },
      { $set: { deletedAt: null, deletedBy: null } },
    )

    await dropIndexIfExists(employees, 'organizationId_1_userId_1')
    await ensureIndex(
      employees,
      { organizationId: 1, userId: 1 },
      {
        unique: true,
        partialFilterExpression: { userId: { $type: 'objectId' }, deletedAt: null },
      },
    )
    await ensureIndex(employees, { organizationId: 1, deletedAt: 1, branchId: 1 })
    await dropIndexIfExists(users, 'email_1')
    await ensureIndex(
      users,
      { email: 1 },
      { unique: true, partialFilterExpression: { deletedAt: null } },
    )
  },
}
