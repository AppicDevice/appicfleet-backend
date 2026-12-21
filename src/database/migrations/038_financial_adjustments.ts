import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * Central financial adjustment engine.
 * Reuses existing credit_notes / debit_notes / invoices / journals.
 * New collections orchestrate approval, allocation, supplier docs and customer credit.
 */
export const migration038FinancialAdjustments: MigrationDefinition = {
  id: '038_financial_adjustments',
  name: 'Create financial adjustment engine indexes and extend credit notes',
  async up({ db }) {
    await ensureIndex(
      db.collection('financial_adjustments'),
      { organizationId: 1, legalEntityId: 1, adjustmentNumber: 1 },
      { unique: true, partialFilterExpression: { adjustmentNumber: { $type: 'string' } } },
    )
    await ensureIndex(
      db.collection('financial_adjustments'),
      { organizationId: 1, idempotencyKey: 1 },
      { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
    )
    await ensureIndex(db.collection('financial_adjustments'), {
      organizationId: 1,
      branchId: 1,
      status: 1,
      createdAt: -1,
    })
    await ensureIndex(db.collection('financial_adjustments'), { organizationId: 1, customerId: 1, createdAt: -1 })
    await ensureIndex(db.collection('financial_adjustments'), { organizationId: 1, originalDocumentId: 1, status: 1 })
    await ensureIndex(db.collection('financial_adjustment_lines'), { adjustmentId: 1, sortOrder: 1 })
    await ensureIndex(db.collection('financial_adjustment_lines'), { organizationId: 1, originalInvoiceLineId: 1 })
    await ensureIndex(db.collection('adjustment_approvals'), { adjustmentId: 1, approvalLevel: 1, createdAt: 1 })
    await ensureIndex(db.collection('adjustment_allocations'), { adjustmentId: 1, createdAt: 1 })
    await ensureIndex(db.collection('adjustment_reasons'), { organizationId: 1, code: 1 }, { unique: true })
    await ensureIndex(db.collection('adjustment_approval_rules'), { organizationId: 1, isActive: 1 })
    await ensureIndex(
      db.collection('customer_credit_balances'),
      { organizationId: 1, legalEntityId: 1, customerId: 1, currency: 1 },
      { unique: true },
    )
    await ensureIndex(db.collection('customer_credit_movements'), { organizationId: 1, customerId: 1, createdAt: -1 })
    await ensureIndex(db.collection('supplier_adjustments'), { organizationId: 1, adjustmentId: 1 }, { unique: true })

    await db.collection('credit_notes').updateMany(
      { allocatedAmount: { $exists: false } },
      { $set: { allocatedAmount: '0.00' } },
    )
    await db.collection('credit_note_lines').updateMany(
      { previouslyCreditedAmount: { $exists: false } },
      { $set: { previouslyCreditedAmount: '0.00' } },
    )
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('financial_adjustments'), 'organizationId_1_legalEntityId_1_adjustmentNumber_1')
    await dropIndexIfExists(db.collection('financial_adjustments'), 'organizationId_1_idempotencyKey_1')
    await dropIndexIfExists(db.collection('financial_adjustments'), 'organizationId_1_branchId_1_status_1_createdAt_-1')
    await dropIndexIfExists(db.collection('financial_adjustments'), 'organizationId_1_customerId_1_createdAt_-1')
    await dropIndexIfExists(db.collection('financial_adjustments'), 'organizationId_1_originalDocumentId_1_status_1')
    await dropIndexIfExists(db.collection('financial_adjustment_lines'), 'adjustmentId_1_sortOrder_1')
    await dropIndexIfExists(db.collection('financial_adjustment_lines'), 'organizationId_1_originalInvoiceLineId_1')
    await dropIndexIfExists(db.collection('adjustment_approvals'), 'adjustmentId_1_approvalLevel_1_createdAt_1')
    await dropIndexIfExists(db.collection('adjustment_allocations'), 'adjustmentId_1_createdAt_1')
    await dropIndexIfExists(db.collection('adjustment_reasons'), 'organizationId_1_code_1')
    await dropIndexIfExists(db.collection('adjustment_approval_rules'), 'organizationId_1_isActive_1')
    await dropIndexIfExists(
      db.collection('customer_credit_balances'),
      'organizationId_1_legalEntityId_1_customerId_1_currency_1',
    )
    await dropIndexIfExists(db.collection('customer_credit_movements'), 'organizationId_1_customerId_1_createdAt_-1')
    await dropIndexIfExists(db.collection('supplier_adjustments'), 'organizationId_1_adjustmentId_1')
  },
}
