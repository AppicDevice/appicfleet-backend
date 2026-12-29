import mongoose from 'mongoose'
import { logger } from '../../lib/logger/index.js'

function isPlateKey(key: Record<string, unknown>): boolean {
  return key.organizationId === 1 && key.plateNumber === 1 && Object.keys(key).length === 2
}

function isVinKey(key: Record<string, unknown>): boolean {
  return key.organizationId === 1 && key.vin === 1 && Object.keys(key).length === 2
}

/** Plate and VIN are lookup fields only. Duplicate values are allowed. */
export async function ensureVehicleLookupIndexes(): Promise<void> {
  const db = mongoose.connection.db
  if (!db) return

  const vehicles = db.collection('vehicles')
  const indexes = await vehicles.indexes()
  for (const index of indexes) {
    if (!index.name || index.name === '_id_') continue
    const key = (index.key ?? {}) as Record<string, unknown>
    if ((isPlateKey(key) || isVinKey(key)) && index.unique) {
      await vehicles.dropIndex(index.name)
    }
  }

  await vehicles.createIndex({ organizationId: 1, plateNumber: 1 }, { name: 'organizationId_1_plateNumber_1' })
  await vehicles.createIndex({ organizationId: 1, vin: 1 }, { name: 'organizationId_1_vin_1' })
}

export async function ensureVehicleLookupIndexesSafe(): Promise<void> {
  try {
    await ensureVehicleLookupIndexes()
  } catch (error) {
    logger.warn('Vehicle lookup indexes could not be aligned', {
      module: 'database',
      name: error instanceof Error ? error.name : 'Error',
    })
  }
}
