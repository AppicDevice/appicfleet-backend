import type { ClientSession } from 'mongoose'
import { VehicleMileageHistory } from '../../models/vehicle-fleet.model.js'
import { Vehicle } from '../../models/vehicle.model.js'
import { toObjectId } from '../../repositories/object-id.js'
import {
  advanceVehicleMileage,
  findVehicleById,
  type VehicleRecord,
} from '../../repositories/vehicles/vehicle.repository.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'

export async function recordMileageHistory(input: {
  organizationId: string
  vehicleId: string
  mileageKm: number
  fuelPercent?: number
  source: 'CREATE' | 'HANDOVER' | 'RETURN' | 'REPLACEMENT' | 'INSPECTION' | 'CORRECTION' | 'MASTER'
  contractId?: string
  occurredAt?: Date
  reason?: string
  createdBy: string
  session?: ClientSession | null
}) {
  const payload = {
    organizationId: toObjectId(input.organizationId),
    vehicleId: toObjectId(input.vehicleId),
    mileageKm: input.mileageKm,
    fuelPercent: input.fuelPercent,
    source: input.source,
    contractId: input.contractId ? toObjectId(input.contractId) : undefined,
    occurredAt: input.occurredAt ?? new Date(),
    reason: input.reason ?? '',
    createdBy: toObjectId(input.createdBy),
  }
  if (input.session) {
    await VehicleMileageHistory.create([payload], { session: input.session })
    return
  }
  await VehicleMileageHistory.create(payload)
}

export async function applyVehicleCustodyReading(input: {
  vehicleId: string
  organizationId: string
  mileageKm: number
  fuelPercent?: number
  source: 'HANDOVER' | 'RETURN' | 'REPLACEMENT' | 'INSPECTION' | 'MASTER'
  contractId?: string
  occurredAt?: Date
  createdBy: string
  session?: ClientSession | null
}): Promise<VehicleRecord> {
  const live = await findVehicleById(input.vehicleId)
  if (!live || live.organizationId !== input.organizationId) {
    throw notFound('Vehicle was not found.')
  }
  if (!Number.isInteger(input.mileageKm) || input.mileageKm < 0) {
    throw invalidField('mileageKm', 'Enter a valid mileage.')
  }
  if (input.mileageKm < live.mileageKm) {
    throw conflict(
      `Mileage cannot be lower than the last recorded reading (${live.mileageKm} km). Use an authorized mileage correction.`,
    )
  }
  const saved = await advanceVehicleMileage(
    input.vehicleId,
    input.organizationId,
    input.mileageKm,
    input.session,
  )
  if (!saved) throw notFound('Vehicle was not found.')
  if (input.fuelPercent != null) {
    await Vehicle.updateOne(
      { _id: toObjectId(input.vehicleId), organizationId: toObjectId(input.organizationId) },
      { $set: { fuelPercent: input.fuelPercent } },
      { session: input.session ?? undefined },
    )
  }
  await recordMileageHistory({
    organizationId: input.organizationId,
    vehicleId: input.vehicleId,
    mileageKm: input.mileageKm,
    fuelPercent: input.fuelPercent,
    source: input.source,
    contractId: input.contractId,
    occurredAt: input.occurredAt,
    createdBy: input.createdBy,
    session: input.session,
  })
  return (await findVehicleById(input.vehicleId)) ?? saved
}

export async function setVehicleMileageCorrection(input: {
  vehicleId: string
  organizationId: string
  mileageKm: number
  fuelPercent?: number
  reason: string
  createdBy: string
}): Promise<VehicleRecord> {
  const live = await findVehicleById(input.vehicleId)
  if (!live || live.organizationId !== input.organizationId) throw notFound('Vehicle was not found.')
  if (!Number.isInteger(input.mileageKm) || input.mileageKm < 0) {
    throw invalidField('mileageKm', 'Enter a valid mileage.')
  }
  await Vehicle.updateOne(
    { _id: toObjectId(input.vehicleId), organizationId: toObjectId(input.organizationId), deletedAt: null },
    {
      $set: {
        mileageKm: input.mileageKm,
        ...(input.fuelPercent != null ? { fuelPercent: input.fuelPercent } : {}),
      },
    },
  )
  await recordMileageHistory({
    organizationId: input.organizationId,
    vehicleId: input.vehicleId,
    mileageKm: input.mileageKm,
    fuelPercent: input.fuelPercent,
    source: 'CORRECTION',
    reason: input.reason,
    createdBy: input.createdBy,
  })
  const saved = await findVehicleById(input.vehicleId)
  if (!saved) throw notFound('Vehicle was not found.')
  return saved
}

export async function listVehicleMileageHistory(organizationId: string, vehicleId: string) {
  const orgId = toObjectId(organizationId)
  const id = toObjectId(vehicleId)
  if (!orgId || !id) return []
  const rows = await VehicleMileageHistory.find({ organizationId: orgId, vehicleId: id })
    .sort({ occurredAt: -1, _id: -1 })
    .limit(200)
    .lean()
  return rows.map((row) => ({
    id: String(row._id),
    mileageKm: row.mileageKm,
    fuelPercent: row.fuelPercent ?? null,
    source: String(row.source).toLowerCase(),
    contractId: row.contractId ? String(row.contractId) : null,
    occurredAt: row.occurredAt.toISOString(),
    reason: row.reason || '',
    createdBy: String(row.createdBy),
  }))
}
