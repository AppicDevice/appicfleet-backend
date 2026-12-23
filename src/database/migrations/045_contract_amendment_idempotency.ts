import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * Retry-safe contract amendments: unique client keys on extend / replace / amend,
 * and lookup indexes for completed idempotency records.
 */
export const migration045ContractAmendmentIdempotency: MigrationDefinition = {
  id: '045_contract_amendment_idempotency',
  name: 'Add contract amendment idempotency indexes',
  async up({ db }) {
    await ensureIndex(
      db.collection('contract_extensions'),
      { contractId: 1, idempotencyKey: 1 },
      {
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: 'string' } },
      },
    )
    await ensureIndex(
      db.collection('contract_replacements'),
      { contractId: 1, idempotencyKey: 1 },
      {
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: 'string' } },
      },
    )
    await ensureIndex(
      db.collection('contract_pricing_amendments'),
      { contractId: 1, idempotencyKey: 1 },
      {
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: 'string' } },
      },
    )
    await ensureIndex(db.collection('contract_idempotency_keys'), { organizationId: 1, status: 1, createdAt: 1 })
  },
}
