import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** D021–D030 fleet ops collections (extends existing vehicles module). */
export const migration030VehicleFleetOps: MigrationDefinition = {
  id: '030_vehicle_fleet_ops',
  name: 'Create indexes for vehicle plate history, inspections, transfers, fuel, claims, price rules',
  async up({ db }) {
    await ensureIndex(db.collection('vehicle_plate_history'), {
      organizationId: 1,
      vehicleId: 1,
      createdAt: -1,
    })
    await ensureIndex(db.collection('vehicle_inspections'), {
      organizationId: 1,
      vehicleId: 1,
      occurredAt: -1,
    })
    await ensureIndex(db.collection('vehicle_transfers'), { organizationId: 1, vehicleId: 1, status: 1 })
    await ensureIndex(db.collection('vehicle_fuel_logs'), {
      organizationId: 1,
      vehicleId: 1,
      occurredAt: -1,
    })
    await ensureIndex(db.collection('vehicle_claims'), { organizationId: 1, vehicleId: 1, createdAt: -1 })
    await ensureIndex(db.collection('vehicle_claims'), { organizationId: 1, claimNumber: 1 }, { unique: true })
    await ensureIndex(db.collection('vehicle_price_rules'), { organizationId: 1, status: 1, createdAt: -1 })
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('vehicle_plate_history'), 'organizationId_1_vehicleId_1_createdAt_-1')
    await dropIndexIfExists(db.collection('vehicle_inspections'), 'organizationId_1_vehicleId_1_occurredAt_-1')
    await dropIndexIfExists(db.collection('vehicle_transfers'), 'organizationId_1_vehicleId_1_status_1')
    await dropIndexIfExists(db.collection('vehicle_fuel_logs'), 'organizationId_1_vehicleId_1_occurredAt_-1')
    await dropIndexIfExists(db.collection('vehicle_claims'), 'organizationId_1_vehicleId_1_createdAt_-1')
    await dropIndexIfExists(db.collection('vehicle_claims'), 'organizationId_1_claimNumber_1')
    await dropIndexIfExists(db.collection('vehicle_price_rules'), 'organizationId_1_status_1_createdAt_-1')
  },
}
