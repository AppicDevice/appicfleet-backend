import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * AFV2-004 — unique logical financial events and customer-credit movements.
 * Issued documents and journals are not rewritten.
 */
export const migration053FinancialOperations: MigrationDefinition = {
  id: '053_financial_operations',
  name: 'Add financial operation uniqueness and posting recovery indexes',
  async up({ db }) {
    const operations = db.collection('financial_operations')
    await ensureIndex(
      operations,
      { organizationId: 1, legalEntityId: 1, operationType: 1, sourceEvent: 1 },
      { unique: true },
    )
    await ensureIndex(operations, { organizationId: 1, idempotencyKey: 1 }, { unique: true })
    await ensureIndex(operations, { organizationId: 1, status: 1, lockExpiresAt: 1 })
    await ensureIndex(operations, { organizationId: 1, operationType: 1, sourceId: 1 })

    await ensureIndex(
      db.collection('customer_credit_movements'),
      { organizationId: 1, kind: 1, sourceId: 1 },
      { unique: true, partialFilterExpression: { sourceId: { $type: 'string' } } },
    )
  },
}
