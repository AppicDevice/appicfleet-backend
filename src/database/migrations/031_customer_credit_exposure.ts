import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * D031 — Customer 360 credit limit + org-scoped blacklist defaults.
 * Blacklist is never global: indexes and queries always pair with organizationId.
 */
export const migration031CustomerCreditExposure: MigrationDefinition = {
  id: '031_customer_credit_exposure',
  name: 'Backfill customer credit/blacklist fields and org-scoped blacklist index',
  async up({ db }) {
    const customers = db.collection('customers')
    await customers.updateMany(
      { blacklisted: { $exists: false } },
      { $set: { blacklisted: false, creditLimitAmount: null } },
    )
    await ensureIndex(customers, { organizationId: 1, blacklisted: 1 })
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('customers'), 'organizationId_1_blacklisted_1')
  },
}
