import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Adds customer profile classification and soft-delete lookup support. */
export const migration023CustomerProfileSoftDelete: MigrationDefinition = {
  id: '023_customer_profile_soft_delete',
  name: 'Add customer profile fields and soft-delete index',
  async up({ db }) {
    const customers = db.collection('customers')
    await customers.updateMany(
      { customerType: { $exists: false }, type: 'CORPORATE' },
      { $set: { customerType: 'ORGANIZATION', deletedAt: null, deletedBy: null } },
    )
    await customers.updateMany(
      { customerType: { $exists: false }, type: { $ne: 'CORPORATE' } },
      { $set: { customerType: 'INDIVIDUAL', deletedAt: null, deletedBy: null } },
    )
    await ensureIndex(customers, { organizationId: 1, deletedAt: 1 })
    await ensureIndex(customers, { organizationId: 1, customerType: 1, deletedAt: 1 })
  },
  async down({ db }) {
    const customers = db.collection('customers')
    await dropIndexIfExists(customers, 'organizationId_1_deletedAt_1')
    await dropIndexIfExists(customers, 'organizationId_1_customerType_1_deletedAt_1')
  },
}
