import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * Soft-delete for contracts (Active ↔ Trash):
 * - deletedAt / deletedBy (records are never hard-removed)
 * - unique contractNumber / bookingId only among non-deleted rows
 */
export const migration037ContractSoftDelete: MigrationDefinition = {
  id: '037_contract_soft_delete',
  name: 'Add contract soft-delete fields and partial unique indexes',
  async up({ db }) {
    const contracts = db.collection('contracts')
    await contracts.updateMany(
      { deletedAt: { $exists: false } },
      { $set: { deletedAt: null, deletedBy: null } },
    )
    await dropIndexIfExists(contracts, 'organizationId_1_contractNumber_1')
    await dropIndexIfExists(contracts, 'bookingId_1')
    await ensureIndex(
      contracts,
      { organizationId: 1, contractNumber: 1 },
      { unique: true, partialFilterExpression: { deletedAt: null } },
    )
    await ensureIndex(
      contracts,
      { bookingId: 1 },
      {
        unique: true,
        partialFilterExpression: { bookingId: { $type: 'objectId' }, deletedAt: null },
      },
    )
    await ensureIndex(contracts, { organizationId: 1, deletedAt: 1 })
    await ensureIndex(contracts, {
      organizationId: 1,
      branchId: 1,
      status: 1,
      startsAt: 1,
      deletedAt: 1,
    })
  },
  async down({ db }) {
    const contracts = db.collection('contracts')
    await dropIndexIfExists(contracts, 'organizationId_1_contractNumber_1')
    await dropIndexIfExists(contracts, 'bookingId_1')
    await dropIndexIfExists(contracts, 'organizationId_1_deletedAt_1')
    await dropIndexIfExists(contracts, 'organizationId_1_branchId_1_status_1_startsAt_1_deletedAt_1')
    await ensureIndex(contracts, { organizationId: 1, contractNumber: 1 }, { unique: true })
    await ensureIndex(
      contracts,
      { bookingId: 1 },
      { unique: true, partialFilterExpression: { bookingId: { $type: 'objectId' } } },
    )
  },
}
