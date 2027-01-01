import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Vehicle fuel level and immutable mileage/fuel history. Historical readings are not rewritten. */
export const migration061VehicleManagement: MigrationDefinition = {
  id: '061_vehicle_management',
  name: 'Vehicle fuel level and mileage history indexes',
  async up({ db }) {
    await ensureIndex(db.collection('vehicle_mileage_history'), {
      organizationId: 1,
      vehicleId: 1,
      occurredAt: -1,
    })
  },
}
