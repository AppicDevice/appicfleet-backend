import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * Supplier fields + soft-delete on vendors:
 * - isVatRegistered, licenseExpiresOn, vat certificate metadata
 * - deletedAt / deletedBy (documents are never hard-removed)
 */
export const migration026VendorSupplierFields: MigrationDefinition = {
  id: '026_vendor_supplier_fields',
  name: 'Add supplier fields and soft-delete to vendors',
  async up({ db }) {
    const vendors = db.collection('vendors')
    await vendors.updateMany(
      { deletedAt: { $exists: false } },
      {
        $set: {
          deletedAt: null,
          deletedBy: null,
          isVatRegistered: false,
        },
      },
    )
    await dropIndexIfExists(vendors, 'organizationId_1_vendorCode_1')
    await ensureIndex(
      vendors,
      { organizationId: 1, vendorCode: 1 },
      { unique: true, partialFilterExpression: { deletedAt: null } },
    )
    await ensureIndex(vendors, { organizationId: 1, deletedAt: 1 })
  },
  async down({ db }) {
    const vendors = db.collection('vendors')
    await dropIndexIfExists(vendors, 'organizationId_1_vendorCode_1')
    await dropIndexIfExists(vendors, 'organizationId_1_deletedAt_1')
    await ensureIndex(vendors, { organizationId: 1, vendorCode: 1 }, { unique: true })
  },
}
