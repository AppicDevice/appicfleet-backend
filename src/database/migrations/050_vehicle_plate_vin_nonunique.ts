import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

function isPlateOrVinKey(key: Record<string, unknown> | undefined): boolean {
  if (!key) return false
  const fields = Object.keys(key)
  if (fields.length !== 2 || key.organizationId !== 1) return false
  return key.plateNumber === 1 || key.vin === 1
}

/**
 * Plate and VIN are lookup fields. Duplicate values are allowed, including across
 * active vehicles in the same organization.
 */
export const migration050VehiclePlateVinNonunique: MigrationDefinition = {
  id: '050_vehicle_plate_vin_nonunique',
  name: 'Drop unique plate and VIN indexes',
  async up({ db }) {
    const vehicles = db.collection('vehicles')
    const indexes = await vehicles.indexes()
    for (const index of indexes) {
      if (!index.name || index.name === '_id_') continue
      if (index.unique && isPlateOrVinKey(index.key as Record<string, unknown>)) {
        await vehicles.dropIndex(index.name)
      }
    }
    await dropIndexIfExists(vehicles, ['organizationId_1_plateNumber_1', 'organizationId_1_vin_1'])
    await ensureIndex(vehicles, { organizationId: 1, plateNumber: 1 })
    await ensureIndex(vehicles, { organizationId: 1, vin: 1 })
  },
  async down({ db }) {
    const vehicles = db.collection('vehicles')
    await dropIndexIfExists(vehicles, 'organizationId_1_plateNumber_1')
    await dropIndexIfExists(vehicles, 'organizationId_1_vin_1')
    await ensureIndex(
      vehicles,
      { organizationId: 1, plateNumber: 1 },
      { unique: true, partialFilterExpression: { deletedAt: null } },
    )
    await ensureIndex(
      vehicles,
      { organizationId: 1, vin: 1 },
      { unique: true, partialFilterExpression: { vin: { $type: 'string' }, deletedAt: null } },
    )
  },
}
