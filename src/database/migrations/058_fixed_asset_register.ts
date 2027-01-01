import type { MigrationDefinition } from './types.js'

/**
 * Backfill fixed-asset register fields used by Module 03.
 * Existing cost remains the capitalized amount used for depreciation.
 */
export const migration058FixedAssetRegister: MigrationDefinition = {
  id: '058_fixed_asset_register',
  name: 'Fixed asset register, VAT and lifecycle fields',
  async up({ db }) {
    const assets = db.collection('fixed_assets')
    const rows = await assets.find({}).toArray()
    for (const row of rows) {
      const cost = String(row.cost ?? '0.00')
      await assets.updateOne(
        { _id: row._id },
        {
          $set: {
            category: row.category ?? (row.vehicleId ? 'VEHICLE' : 'EQUIPMENT'),
            purchaseDate: row.purchaseDate ?? row.availableForUseDate,
            acquisitionCost: row.acquisitionCost ?? cost,
            recoverableVat: row.recoverableVat ?? '0.00',
            capitalizedCost: row.capitalizedCost ?? cost,
            accumulatedImpairment: row.accumulatedImpairment ?? '0.00',
            history: Array.isArray(row.history) ? row.history : [],
          },
        },
      )
    }
  },
}
