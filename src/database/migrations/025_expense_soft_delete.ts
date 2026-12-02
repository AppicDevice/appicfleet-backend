import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * Soft-delete for expenses + finalize workflow:
 * - deletedAt / deletedBy (documents are never hard-removed)
 * - unique documentNumber only among non-deleted rows
 * - existing rows get deletedAt: null; non-cancelled drafts move to POSTED
 */
export const migration025ExpenseSoftDelete: MigrationDefinition = {
  id: '025_expense_soft_delete',
  name: 'Add expense soft-delete and finalize saved status',
  async up({ db }) {
    const expenses = db.collection('expenses')
    await expenses.updateMany(
      { deletedAt: { $exists: false } },
      { $set: { deletedAt: null, deletedBy: null } },
    )
    await expenses.updateMany(
      { status: { $in: ['DRAFT', 'SUBMITTED', 'APPROVED'] } },
      { $set: { status: 'POSTED', postedAt: new Date() } },
    )
    await dropIndexIfExists(expenses, 'organizationId_1_documentNumber_1')
    await dropIndexIfExists(expenses, 'organizationId_1_branchId_1_status_1_expenseDate_1')
    await ensureIndex(
      expenses,
      { organizationId: 1, documentNumber: 1 },
      {
        unique: true,
        partialFilterExpression: { documentNumber: { $type: 'string' }, deletedAt: null },
      },
    )
    await ensureIndex(expenses, { organizationId: 1, deletedAt: 1 })
    await ensureIndex(expenses, { organizationId: 1, branchId: 1, expenseDate: 1, deletedAt: 1 })
  },
  async down({ db }) {
    const expenses = db.collection('expenses')
    await dropIndexIfExists(expenses, 'organizationId_1_documentNumber_1')
    await dropIndexIfExists(expenses, 'organizationId_1_deletedAt_1')
    await dropIndexIfExists(expenses, 'organizationId_1_branchId_1_expenseDate_1_deletedAt_1')
    await ensureIndex(
      expenses,
      { organizationId: 1, documentNumber: 1 },
      { unique: true, partialFilterExpression: { documentNumber: { $type: 'string' } } },
    )
    await ensureIndex(expenses, { organizationId: 1, branchId: 1, status: 1, expenseDate: 1 })
  },
}
