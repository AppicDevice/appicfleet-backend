import { ContractHandover, ContractReturn } from '../../models/contract.model.js'
import { VehicleAssignment } from '../../models/vehicle-assignment.model.js'
import { VehicleInspection } from '../../models/vehicle-fleet.model.js'
import { toObjectId, toObjectIds } from '../../repositories/object-id.js'
import {
  advanceVehicleMileage,
  type VehicleRecord,
} from '../../repositories/vehicles/vehicle.repository.js'
import { lastRecordedMileage } from './vehicle-mileage.js'

function remember(map: Map<string, number>, vehicleId: string, reading: unknown) {
  if (typeof reading !== 'number' || !Number.isInteger(reading) || reading < 0) return
  map.set(vehicleId, Math.max(map.get(vehicleId) ?? 0, reading))
}

/**
 * Latest custody odometer per vehicle: assignment KM Out/In, handover, contract return, and inspection.
 * Used to catch up a master reading that lagged behind handover or return.
 */
export async function latestCustodyMileageByVehicleIds(
  organizationId: string,
  vehicleIds: readonly string[],
): Promise<Map<string, number>> {
  const orgId = toObjectId(organizationId)
  const ids = toObjectIds(vehicleIds)
  const latest = new Map<string, number>()
  if (!orgId || ids.length === 0) return latest

  const assignments = await VehicleAssignment.find({
    organizationId: orgId,
    vehicleId: { $in: ids },
    $or: [{ kmIn: { $type: 'number' } }, { kmOut: { $type: 'number' } }],
  })
    .select({ _id: 1, vehicleId: 1, kmIn: 1, kmOut: 1 })
    .lean()

  const assignmentVehicle = new Map<string, string>()
  for (const row of assignments) {
    const vehicleId = String(row.vehicleId)
    assignmentVehicle.set(String(row._id), vehicleId)
    remember(latest, vehicleId, row.kmOut)
    remember(latest, vehicleId, row.kmIn)
  }

  const assignmentIds = assignments.map((row) => row._id)
  if (assignmentIds.length > 0) {
    const [returns, handovers] = await Promise.all([
      ContractReturn.find({
        organizationId: orgId,
        assignmentId: { $in: assignmentIds },
      })
        .select({ assignmentId: 1, mileageKm: 1 })
        .lean(),
      ContractHandover.find({
        organizationId: orgId,
        assignmentId: { $in: assignmentIds },
      })
        .select({ assignmentId: 1, mileageKm: 1 })
        .lean(),
    ])
    for (const row of returns) {
      const vehicleId = assignmentVehicle.get(String(row.assignmentId))
      if (vehicleId) remember(latest, vehicleId, row.mileageKm)
    }
    for (const row of handovers) {
      const vehicleId = assignmentVehicle.get(String(row.assignmentId))
      if (vehicleId) remember(latest, vehicleId, row.mileageKm)
    }
  }

  const inspections = await VehicleInspection.find({
    organizationId: orgId,
    vehicleId: { $in: ids },
    mileageKm: { $type: 'number' },
  })
    .select({ vehicleId: 1, mileageKm: 1 })
    .lean()
  for (const row of inspections) {
    remember(latest, String(row.vehicleId), row.mileageKm)
  }

  return latest
}

export async function reconcileVehicleMileageFromCustody(vehicle: VehicleRecord): Promise<VehicleRecord> {
  const [reconciled] = await reconcileVehiclesMileageFromCustody([vehicle])
  return reconciled ?? vehicle
}

export async function reconcileVehiclesMileageFromCustody(
  vehicles: VehicleRecord[],
): Promise<VehicleRecord[]> {
  if (vehicles.length === 0) return vehicles

  const grouped = new Map<string, VehicleRecord[]>()
  for (const vehicle of vehicles) {
    const rows = grouped.get(vehicle.organizationId) ?? []
    rows.push(vehicle)
    grouped.set(vehicle.organizationId, rows)
  }

  const updated = new Map<string, VehicleRecord>()
  for (const [organizationId, rows] of grouped) {
    const latest = await latestCustodyMileageByVehicleIds(
      organizationId,
      rows.map((row) => row.id),
    )
    for (const vehicle of rows) {
      const custodyKm = latest.get(vehicle.id)
      const target = lastRecordedMileage(vehicle.mileageKm, custodyKm)
      if (target == null || target <= vehicle.mileageKm) {
        updated.set(vehicle.id, vehicle)
        continue
      }
      const saved = await advanceVehicleMileage(vehicle.id, vehicle.organizationId, target)
      updated.set(vehicle.id, saved ?? { ...vehicle, mileageKm: target })
    }
  }

  return vehicles.map((vehicle) => updated.get(vehicle.id) ?? vehicle)
}
